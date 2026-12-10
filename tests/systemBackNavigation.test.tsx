import { act } from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';
import { BackHandler } from 'react-native';

import { createAppDatabase } from '@/platform/database/createAppDatabase';

/**
 * Issue #73, owner decision 2026-11-29: on every screen with an on-screen back
 * control, the Android system back gesture/key lands exactly where that control
 * lands (architecture §10).
 *
 * Jest resolves `react-native` for iOS, whose `BackHandler` is a no-op, so the
 * real Android implementation is swapped in: its listeners run newest-first,
 * the first that returns `true` consumes the press, and an unconsumed press
 * calls `exitApp()`. A press is the native `hardwareBackPress` device event that
 * `ReactHostImpl.onBackPressed` → `DeviceEventManagerModule
 * .emitHardwareBackPressed` sends, so expo-router's own container listener
 * (`build/fork/useBackButton.native.js`) is live here too, exactly as on device.
 */
jest.mock('react-native/Libraries/Utilities/BackHandler', () =>
  jest.requireActual('react-native/Libraries/Utilities/BackHandler.android.js'),
);

const routes = 'src/app';

// Back up or restore (issue #123): the picked "file" is whatever a case puts
// here; the backup is the app's own library, so a restore changes nothing a
// case reads except through the remount.
let mockPickedText = '';
jest.mock('@/platform/backup/expoBackupFiles', () => ({
  createExpoBackupFiles: () => ({
    saveBackup: async (fileName: string) => ({
      ok: true,
      folderName: 'MellowMaker',
      fileName,
    }),
    pickBackupText: async () => ({ ok: true, text: mockPickedText }),
  }),
}));

async function stageOwnBackup(): Promise<void> {
  const database = await createAppDatabase();
  const created = await database.repositories.backup.createBackup();
  if (!created.ok) throw new Error('backup failed');
  mockPickedText = created.text;
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Restore from a backup' }),
  );
  await screen.findByText('Replace everything on this phone?');
}

/**
 * Every case drives the real router, and the first one in a cold Jest process
 * also pays for transforming it. Under the default 5 s timeout that first case
 * can overrun, and an overrun leaves its `act()` scope open, which reddens every
 * later case in the file (seen once by verify: 20/20 red on a cold cache, 28/28
 * green on re-run). A suite-wide budget removes the overrun at its cause; a
 * genuinely hung case still fails, just later.
 */
jest.setTimeout(30_000);

async function pressSystemBack(): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const emitter = require('react-native/Libraries/EventEmitter/RCTDeviceEventEmitter')
    .default as { emit(event: string, payload: object): void };

  await act(async () => {
    emitter.emit('hardwareBackPress', {});
  });
}

let exitApp: jest.SpyInstance;
/** What each `hardwareBackPress` listener returned, in the order it ran. */
let listenerResults: (boolean | null | undefined)[];
/**
 * How many `hardwareBackPress` listeners are registered right now: expo-router's
 * container is always one, and a focused child screen adds exactly one more.
 */
let liveListeners: number;

beforeEach(() => {
  exitApp = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
  listenerResults = [];
  liveListeners = 0;
  const addEventListener = BackHandler.addEventListener.bind(BackHandler);
  jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((eventName, handler) => {
      const subscription = addEventListener(eventName, (event) => {
        const consumed = handler(event);
        listenerResults.push(consumed);

        return consumed;
      });
      liveListeners += 1;
      let removed = false;

      return {
        remove: () => {
          if (!removed) {
            removed = true;
            liveListeners -= 1;
          }
          subscription.remove();
        },
      };
    });
});

afterEach(() => {
  jest.restoreAllMocks();
});

async function seedPattern(title: string) {
  const database = await createAppDatabase();
  const created = database.repositories.patterns.createPattern({
    title,
    steps: ['Chain 20'],
  });

  return { database, patternId: created.pattern.id };
}

async function seedGuide() {
  const database = await createAppDatabase();
  const created = database.repositories.guides.saveImportedGuide({
    guide: {
      videoId: 'dQw4w9WgXcQ',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'Amigurumi Basics',
      creator: 'Yarn Co',
    },
    // A step so "Edit guide" is the header's control alone and "Save as
    // pattern" is enabled.
    steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
  });

  return { database, guideId: created.guide.id };
}

describe('Android system back on a child screen lands where its back control does', () => {
  // "Consumes the press" is pinned on every surface, not one: each case below
  // asserts the listener results, so a screen whose listener answered `false`
  // (letting expo-router's container also dispatch `GO_BACK`) is red by name.
  it('pattern viewer → the pattern library', async () => {
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}`);
    });
    await screen.findByRole('header', { name: 'Sky Scarf' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(screen.getByRole('button', { name: 'New pattern' })).toBeOnTheScreen();
    expect(exitApp).not.toHaveBeenCalled();
    // The screen's listener consumed the press, so expo-router's container
    // listener never also dispatched its `GO_BACK` (to Stitches). The final
    // pathname cannot show this — in this harness the screen's queued navigate
    // lands after the container's synchronous `GO_BACK` either way — so the
    // listener results are what pin it.
    expect(listenerResults).toStrictEqual([true]);
  });

  it('pattern viewer opened by deep link → the pattern library (runs before the router container)', async () => {
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${patternId}`,
    });
    await result;
    await screen.findByRole('header', { name: 'Sky Scarf' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(exitApp).not.toHaveBeenCalled();
    // Only the screen's listener ran: it is newer than the container's.
    expect(listenerResults).toStrictEqual([true]);
  });

  it('pattern viewer reached by the post-create replace → the library', async () => {
    // Every arrival lands the same: the destination is the route's parent, not
    // whatever the create's `router.replace` left in the tab history.
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'New pattern' }),
    );
    await fireEvent.changeText(
      await screen.findByLabelText('Pattern title'),
      'Meadow Wrap',
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Create pattern' }),
    );
    await screen.findByRole('header', { name: 'Meadow Wrap' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(await screen.findByLabelText('Meadow Wrap')).toBeOnTheScreen();
    expect(exitApp).not.toHaveBeenCalled();
    expect(listenerResults).toStrictEqual([true]);
  });

  it('pattern editor → the pattern viewer, then → the library', async () => {
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${patternId}`,
    });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}/edit`);
    });
    await screen.findByRole('button', { name: 'Back to pattern' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}`);
    });
    expect(
      await screen.findByRole('header', { name: 'Sky Scarf' }),
    ).toBeOnTheScreen();

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(listenerResults).toStrictEqual([true, true]);
  });

  it('new pattern → the pattern library, creating nothing', async () => {
    const { database } = await seedPattern('Sky Scarf');
    const before = database.repositories.patterns.listPatterns().length;
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'New pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });
    await screen.findByRole('header', { name: 'New pattern' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(database.repositories.patterns.listPatterns()).toHaveLength(before);
    expect(listenerResults).toStrictEqual([true]);
  });

  it('paste a pattern → the New pattern form, writing nothing (issue #93)', async () => {
    const { database } = await seedPattern('Sky Scarf');
    const before = database.repositories.patterns.listPatterns().length;
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Paste a pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/paste');
    });
    await fireEvent.changeText(
      await screen.findByLabelText('Pasted pattern text'),
      'Little Ring\nCh 4.',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await screen.findByRole('button', { name: 'Save pattern' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });
    expect(
      await screen.findByRole('header', { name: 'New pattern' }),
    ).toBeOnTheScreen();
    expect(exitApp).not.toHaveBeenCalled();
    // The paste screen's own listener consumed the press (not the router's
    // container, which would answer with Stitches).
    expect(listenerResults).toStrictEqual([true]);
    expect(database.repositories.patterns.listPatterns()).toHaveLength(before);

    // And from there the New pattern form's own back lands on the library.
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
  });

  it('guide working view → the guide library', async () => {
    const { guideId } = await seedGuide();
    const result = renderRouter(routes, { initialUrl: '/guides' });
    await result;

    await fireEvent.press(
      await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}`);
    });
    await screen.findByRole('header', { name: 'Amigurumi Basics' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    expect(
      screen.getByRole('button', { name: 'Import from YouTube' }),
    ).toBeOnTheScreen();
    expect(listenerResults).toStrictEqual([true]);
  });

  it('guide editor → the guide, then → the library', async () => {
    const { guideId } = await seedGuide();
    const result = renderRouter(routes, { initialUrl: `/guides/${guideId}` });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}/edit`);
    });
    await screen.findByRole('button', { name: 'Back to guide' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}`);
    });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    expect(listenerResults).toStrictEqual([true, true]);
  });

  it('guide editor opened by deep link → the guide', async () => {
    const { guideId } = await seedGuide();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${guideId}/edit`,
    });
    await result;
    await screen.findByRole('header', { name: 'Edit guide' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}`);
    });
    expect(listenerResults).toStrictEqual([true]);
  });

  it('guide import → the guide library', async () => {
    const result = renderRouter(routes, { initialUrl: '/guides' });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Import your first guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides/import');
    });
    await screen.findByLabelText('YouTube link');

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    expect(listenerResults).toStrictEqual([true]);
  });

  it('save guide as pattern → the guide, writing no pattern', async () => {
    const { database, guideId } = await seedGuide();
    const before = database.repositories.patterns.listPatterns().length;
    const result = renderRouter(routes, { initialUrl: `/guides/${guideId}` });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Save as pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}/save-as-pattern`);
    });
    await screen.findByRole('button', { name: 'Cancel' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}`);
    });
    expect(database.repositories.patterns.listPatterns()).toHaveLength(before);
    expect(listenerResults).toStrictEqual([true]);
  });

  it('stitch detail → the stitch list (control: Stitches is also the first route)', async () => {
    const result = renderRouter(routes, { initialUrl: '/dictionary' });
    await result;

    // The list root has only expo-router's container listener.
    expect(liveListeners).toBe(1);

    await fireEvent.press(
      await screen.findByLabelText('Single crochet, sc, Beginner'),
    );
    expect(await screen.findByText('Abbreviation sc')).toBeOnTheScreen();
    // The landing alone cannot show the detail's listener (the container's
    // `GO_BACK` also reaches Stitches), so its registration is pinned directly:
    // arriving adds one listener, and leaving removes it.
    expect(liveListeners).toBe(2);

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(screen.getByLabelText('Search stitches')).toBeOnTheScreen();
    expect(exitApp).not.toHaveBeenCalled();
    expect(listenerResults).toStrictEqual([true]);
    expect(liveListeners).toBe(1);
  });
});

describe('the system-back listener is scoped to focus, not to mount', () => {
  // Every route is a hidden `Tabs` screen that stays mounted once visited, so
  // a mount-scoped listener left behind by an earlier screen would keep
  // answering system back from wherever the maker is now.

  it('a pattern the maker has left does not answer system back on another tab', async () => {
    await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Back to patterns' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });

    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });

    await pressSystemBack();

    // The Guides library has no back control, so the navigator answers:
    // `firstRoute` → Stitches. Not the pattern library.
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
  });

  it('a pattern left by a tab press does not keep the app from exiting at Stitches', async () => {
    await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await screen.findByRole('header', { name: 'Sky Scarf' });
    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });

    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
    expect(result.getPathname()).toBe('/dictionary');
  });

  it('a revisited pattern answers system back again', async () => {
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await screen.findByRole('header', { name: 'Sky Scarf' });
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}`);
    });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(exitApp).not.toHaveBeenCalled();
  });
});

describe('a screen reused for another record sends system back to that record', () => {
  // The editor route is one hidden `Tabs` screen whose `patternId` param
  // changes. Since #91 the route keys the screen on that param, so B's editor is
  // a fresh instance with its own listener; before that the instance (and its
  // focus-scoped listener's closure) outlived the first pattern. Either way the
  // listener must answer with B's parent, not A's.
  it("pattern editor: after A's editor, B's editor's system back lands on B's viewer", async () => {
    const first = await seedPattern('Sky Scarf');
    const second = first.database.repositories.patterns.createPattern({
      title: 'Meadow Wrap',
      steps: ['Chain 12'],
    }).pattern.id;
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${first.patternId}/edit`);
    });
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${first.patternId}`);
    });
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });

    await fireEvent.press(await screen.findByLabelText('Meadow Wrap'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${second}`);
    });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${second}/edit`);
    });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${second}`);
    });
    expect(
      await screen.findByRole('header', { name: 'Meadow Wrap' }),
    ).toBeOnTheScreen();
  });
});

describe('an open confirmation dialog takes system back first', () => {
  it('pattern editor: the first press keeps the pattern, the second goes to the viewer', async () => {
    const { database, patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${patternId}/edit`,
    });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete pattern' }),
    );
    expect(
      screen.getByRole('button', { name: 'Yes, delete pattern' }),
    ).toBeOnTheScreen();

    await pressSystemBack();

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Yes, delete pattern' }),
      ).not.toBeOnTheScreen();
    });
    expect(result.getPathname()).toBe(`/patterns/${patternId}/edit`);
    expect(
      database.repositories.patterns.getPatternWithSteps(patternId),
    ).toBeDefined();

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}`);
    });
  });

  it('guide editor: the first press keeps the guide, the second goes to the guide', async () => {
    const { database, guideId } = await seedGuide();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${guideId}/edit`,
    });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete guide' }),
    );
    expect(
      screen.getByRole('button', { name: 'Yes, delete guide' }),
    ).toBeOnTheScreen();

    await pressSystemBack();

    await waitFor(() => {
      expect(
        screen.queryByRole('button', { name: 'Yes, delete guide' }),
      ).not.toBeOnTheScreen();
    });
    expect(result.getPathname()).toBe(`/guides/${guideId}/edit`);
    expect(
      database.repositories.guides.getGuideWithSteps(guideId),
    ).toBeDefined();

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}`);
    });
  });
});

describe('a confirmation dialog takes system back first on the working views too', () => {
  it('pattern viewer: Reset on a counter, then the first press keeps the count, the second goes to the library', async () => {
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${patternId}`,
    });
    await result;
    await screen.findByRole('header', { name: 'Sky Scarf' });

    await fireEvent.press(await screen.findByLabelText('Increase Rows'));
    expect(await screen.findByLabelText('Rows: 1')).toBeOnTheScreen();
    await fireEvent.press(screen.getByLabelText('Reset Rows'));
    expect(screen.getByText('Reset this counter?')).toBeOnTheScreen();

    await pressSystemBack();

    await waitFor(() => {
      expect(screen.queryByText('Reset this counter?')).not.toBeOnTheScreen();
    });
    expect(result.getPathname()).toBe(`/patterns/${patternId}`);
    expect(screen.getByLabelText('Rows: 1')).toBeOnTheScreen();

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    // The dialog's listener consumed the first press, the viewer's the second.
    expect(listenerResults).toStrictEqual([true, true]);
  });
});

/**
 * The dialog is an in-screen overlay, so the tab bar stays reachable while it is
 * open, and every route is a hidden `Tabs` screen that stays mounted. A dialog
 * that outlived its screen's focus used to (a) reappear on the next visit,
 * where the screen's re-registered system-back listener outranked it, (b) carry
 * over onto another record's editor, and (c) swallow a system back on a library
 * root from the hidden screen. `CraftConfirmDialog` now cancels itself when its
 * screen blurs (architecture §10), for every owner; the guard in
 * `backControlConvention.test.ts` holds each owner to a case here.
 */
describe('a confirmation dialog is cancelled when its screen loses focus', () => {
  it('pattern editor: a dialog left by a tab press is gone on re-entry, and system back follows the control', async () => {
    const { database, patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete pattern' }),
    );
    expect(
      screen.getByRole('button', { name: 'Yes, delete pattern' }),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}/edit`);
    });
    expect(
      screen.queryByRole('button', { name: 'Yes, delete pattern' }),
    ).not.toBeOnTheScreen();
    await screen.findByRole('button', { name: 'Back to pattern' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}`);
    });
    expect(listenerResults).toStrictEqual([true]);
    expect(
      screen.queryByRole('button', { name: 'Yes, delete pattern' }),
    ).not.toBeOnTheScreen();
    expect(
      database.repositories.patterns.getPatternWithSteps(patternId),
    ).toBeDefined();
  });

  it('guide editor: a dialog left by a tab press is gone on re-entry, and system back follows the control', async () => {
    const { database, guideId } = await seedGuide();
    const result = renderRouter(routes, { initialUrl: `/guides/${guideId}` });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit guide' }),
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete guide' }),
    );
    expect(
      screen.getByRole('button', { name: 'Yes, delete guide' }),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await fireEvent.press(
      await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}/edit`);
    });
    expect(
      screen.queryByRole('button', { name: 'Yes, delete guide' }),
    ).not.toBeOnTheScreen();
    await screen.findByRole('button', { name: 'Back to guide' });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}`);
    });
    expect(listenerResults).toStrictEqual([true]);
    expect(
      screen.queryByRole('button', { name: 'Yes, delete guide' }),
    ).not.toBeOnTheScreen();
    expect(
      database.repositories.guides.getGuideWithSteps(guideId),
    ).toBeDefined();
  });

  it("pattern editor: a dialog left open on A's editor does not appear on B's editor", async () => {
    const first = await seedPattern('Sky Scarf');
    const patterns = first.database.repositories.patterns;
    const second = patterns.createPattern({
      title: 'Meadow Wrap',
      steps: ['Chain 12'],
    }).pattern.id;
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete pattern' }),
    );
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });

    await fireEvent.press(await screen.findByLabelText('Meadow Wrap'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${second}/edit`);
    });
    expect(
      screen.queryByRole('button', { name: 'Yes, delete pattern' }),
    ).not.toBeOnTheScreen();
    await screen.findByRole('button', { name: 'Back to pattern' });
    expect(patterns.getPatternWithSteps(first.patternId)).toBeDefined();
    expect(patterns.getPatternWithSteps(second)).toBeDefined();
  });

  it('pattern editor: a dialog left open on a hidden editor does not swallow system back on a library root', async () => {
    await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete pattern' }),
    );
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    // Only expo-router's container answered, and only it is left listening.
    expect(listenerResults).toStrictEqual([true]);
    expect(liveListeners).toBe(1);
  });

  it('pattern viewer counter: a Reset dialog left by a tab press is gone on return', async () => {
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await fireEvent.press(await screen.findByLabelText('Increase Rows'));
    await fireEvent.press(await screen.findByLabelText('Reset Rows'));
    expect(screen.getByText('Reset this counter?')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}`);
    });
    await screen.findByRole('header', { name: 'Sky Scarf' });

    expect(screen.queryByText('Reset this counter?')).not.toBeOnTheScreen();
    // Cancelled, not confirmed: the count is untouched.
    expect(screen.getByLabelText('Rows: 1')).toBeOnTheScreen();
  });

  it('guide working view counter: a Reset dialog left by a tab press is gone on return', async () => {
    const { guideId } = await seedGuide();
    const result = renderRouter(routes, { initialUrl: '/guides' });
    await result;

    await fireEvent.press(
      await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
    );
    await fireEvent.press(await screen.findByLabelText('Increase Rows'));
    await fireEvent.press(await screen.findByLabelText('Reset Rows'));
    expect(screen.getByText('Reset this counter?')).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await fireEvent.press(
      await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}`);
    });
    await screen.findByRole('header', { name: 'Amigurumi Basics' });

    expect(screen.queryByText('Reset this counter?')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Rows: 1')).toBeOnTheScreen();
  });
});

describe('a library root has no back control, so the navigator still answers', () => {
  it('Patterns reached by its tab: system back goes to Stitches, then exits', async () => {
    const result = renderRouter(routes, { initialUrl: '/dictionary' });
    await result;

    await fireEvent.press(await screen.findByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();

    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
  });

  it('Patterns reached by system back from a pattern: the next press goes to Stitches', async () => {
    await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await screen.findByRole('header', { name: 'Sky Scarf' });
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();
  });

  it('right after a delete lands on Patterns, system back goes to Stitches, then exits (issue #95)', async () => {
    // Owner decision on #95: after a delete, system back on the library is the
    // same as any other visit. The delete lands with `router.navigate`, because
    // `REPLACE` onto a library root collapses the `'firstRoute'` tab history
    // and the next press would exit (architecture §10). Entered through the
    // viewer, so both hidden routes (viewer and editor) stay mounted on the
    // deleted id while back is pressed: neither may be reached again.
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, { initialUrl: '/dictionary' });
    await result;

    await fireEvent.press(await screen.findByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await screen.findByRole('header', { name: 'Sky Scarf' });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${patternId}/edit`);
    });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete pattern' }),
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Yes, delete pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await waitFor(() => {
      expect(screen.queryByLabelText('Sky Scarf')).not.toBeOnTheScreen();
    });
    listenerResults = [];

    // Press 1: Stitches, answered by expo-router's container alone.
    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();
    expect(listenerResults).toStrictEqual([true]);
    expect(
      screen.queryByRole('header', { name: 'Sky Scarf' }),
    ).not.toBeOnTheScreen();
    expect(
      screen.queryByText('This pattern is no longer here'),
    ).not.toBeOnTheScreen();

    // A later visit does not re-enter the deleted pattern either.
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();

    // Press 3, on Stitches: the app exits.
    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
    expect(result.getPathname()).toBe('/dictionary');
  });

  it('right after a delete lands on Guides, system back goes to Stitches, then exits (issue #95)', async () => {
    // Same decision, other surface: `useGuideEditor`'s delete landing.
    const { guideId } = await seedGuide();
    const result = renderRouter(routes, { initialUrl: '/dictionary' });
    await result;

    await fireEvent.press(await screen.findByRole('tab', { name: 'Guides' }));
    // The row's label is longer than the title ("…. By Yarn Co").
    await fireEvent.press(await screen.findByLabelText(/Amigurumi Basics/));
    await screen.findByRole('header', { name: 'Amigurumi Basics' });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${guideId}/edit`);
    });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete guide' }),
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Yes, delete guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await waitFor(() => {
      expect(
        screen.queryByLabelText(/Amigurumi Basics/),
      ).not.toBeOnTheScreen();
    });
    listenerResults = [];

    // Press 1: Stitches, answered by expo-router's container alone.
    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();
    expect(listenerResults).toStrictEqual([true]);
    expect(
      screen.queryByRole('header', { name: 'Amigurumi Basics' }),
    ).not.toBeOnTheScreen();
    expect(
      screen.queryByText('This guide is no longer here'),
    ).not.toBeOnTheScreen();

    // A later visit does not re-enter the deleted guide either.
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();

    // Press 3, on Stitches: the app exits.
    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
    expect(result.getPathname()).toBe('/dictionary');
  });

  it('a delete reached by deep link to the editor: system back goes to Stitches, then exits (issue #95)', async () => {
    // The other entry: the library was never visited and the viewer never
    // mounted, so only the editor's route holds the deleted id.
    const { patternId } = await seedPattern('Sky Scarf');
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${patternId}/edit`,
    });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete pattern' }),
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Yes, delete pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    listenerResults = [];

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();
    expect(listenerResults).toStrictEqual([true]);

    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
  });

  it('a second delete right after the first: system back still goes to Stitches, then exits (issue #95)', async () => {
    // Two landings in a row on the same library: the second starts from the
    // history the first left, and neither deleted pattern is reachable.
    const { database } = await seedPattern('Sky Scarf');
    database.repositories.patterns.createPattern({
      title: 'Meadow Wrap',
      steps: ['Chain 30'],
    });
    const result = renderRouter(routes, { initialUrl: '/dictionary' });
    await result;
    await fireEvent.press(await screen.findByRole('tab', { name: 'Patterns' }));

    for (const title of ['Sky Scarf', 'Meadow Wrap']) {
      await fireEvent.press(await screen.findByLabelText(title));
      await screen.findByRole('header', { name: title });
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Edit pattern' }),
      );
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Delete pattern' }),
      );
      await fireEvent.press(
        screen.getByRole('button', { name: 'Yes, delete pattern' }),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe('/patterns');
      });
      await waitFor(() => {
        expect(screen.queryByLabelText(title)).not.toBeOnTheScreen();
      });
    }
    listenerResults = [];

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(exitApp).not.toHaveBeenCalled();
    expect(listenerResults).toStrictEqual([true]);
    expect(
      screen.queryByRole('header', { name: 'Meadow Wrap' }),
    ).not.toBeOnTheScreen();

    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
  });
});

/**
 * Issue #91: a navigation that changes only the route's id — no blur, so the
 * dialog's cancel-on-blur never fires; an incoming `mellowmaker://` deep link
 * is the path — remounts the screen on the new record, because each dynamic
 * route keys its screen on its param (architecture §10). An open dialog on A is
 * therefore gone on B, and its confirm can never act on B. A `CraftConfirmDialog`
 * sets `accessibilityViewIsModal`, so B's content being queryable *without*
 * `includeHiddenElements` is itself the proof that no dialog is open.
 */
describe('a confirmation dialog does not survive a params-only navigation to another record (issue #91)', () => {
  async function navigateParamsOnly(
    result: ReturnType<typeof renderRouter>,
    href: string,
  ): Promise<void> {
    await act(async () => {
      router.navigate(href as never);
    });
    await waitFor(() => {
      expect(result.getPathname()).toBe(href);
    });
    // Let B's reads land before asserting on what B shows. They cascade — a
    // working view's counter mounts only once the view is ready — so advance
    // one level per `act`, letting React commit each before the next.
    for (let level = 0; level < 4; level += 1) {
      await act(async () => {
        jest.advanceTimersByTime(100);
      });
    }
  }

  async function seedTwoPatterns() {
    const first = await seedPattern('Sky Scarf');
    const second = first.database.repositories.patterns.createPattern({
      title: 'Meadow Wrap',
      steps: ['Chain 12'],
    }).pattern.id;

    return { database: first.database, first: first.patternId, second };
  }

  async function seedTwoGuides() {
    const first = await seedGuide();
    const second = first.database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'M7lc1UVf-VE',
        sourceUrl: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
        title: 'Granny Square Basics',
      },
      steps: [{ instruction: 'Chain 4', origin: 'user' }],
    }).guide.id;

    return { database: first.database, first: first.guideId, second };
  }

  it('pattern editor: a dialog open on A is gone after a params-only navigation to B', async () => {
    const { database, first, second } = await seedTwoPatterns();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${first}/edit`,
    });
    await result;
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete pattern' }),
    );
    expect(screen.getByText('Delete this pattern?')).toBeOnTheScreen();

    await navigateParamsOnly(result, `/patterns/${second}/edit`);

    expect(screen.queryByText('Delete this pattern?')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue(
      'Meadow Wrap',
    );
    expect(database.repositories.patterns.getPatternWithSteps(first)).toBeDefined();
    expect(database.repositories.patterns.getPatternWithSteps(second)).toBeDefined();
  });

  it('guide editor: a dialog open on A is gone after a params-only navigation to B', async () => {
    const { database, first, second } = await seedTwoGuides();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${first}/edit`,
    });
    await result;
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete guide' }),
    );
    expect(screen.getByText('Delete this guide?')).toBeOnTheScreen();

    await navigateParamsOnly(result, `/guides/${second}/edit`);

    expect(screen.queryByText('Delete this guide?')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue(
      'Granny Square Basics',
    );
    expect(database.repositories.guides.getGuideWithSteps(first)).toBeDefined();
    expect(database.repositories.guides.getGuideWithSteps(second)).toBeDefined();
  });

  it('pattern viewer counter: a Reset dialog open on A is gone after a params-only navigation to B', async () => {
    const { database, first, second } = await seedTwoPatterns();
    const counters = database.repositories.counters;
    const secondCounter = counters.getOrCreatePrimaryCounter({
      kind: 'pattern',
      id: second,
    });
    counters.adjustCounter(secondCounter.id, 7);
    const result = renderRouter(routes, { initialUrl: `/patterns/${first}` });
    await result;
    await fireEvent.press(await screen.findByLabelText('Increase Rows'));
    await fireEvent.press(await screen.findByLabelText('Reset Rows'));
    expect(screen.getByText('Reset this counter?')).toBeOnTheScreen();

    await navigateParamsOnly(result, `/patterns/${second}`);

    expect(screen.queryByText('Reset this counter?')).not.toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'Meadow Wrap' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Rows: 7')).toBeOnTheScreen();
    expect(counters.getOrCreatePrimaryCounter({ kind: 'pattern', id: second }).value).toBe(7);
  });

  it('guide working view counter: a Reset dialog open on A is gone after a params-only navigation to B', async () => {
    const { database, first, second } = await seedTwoGuides();
    const counters = database.repositories.counters;
    const secondCounter = counters.getOrCreatePrimaryCounter({
      kind: 'guide',
      id: second,
    });
    counters.adjustCounter(secondCounter.id, 7);
    const result = renderRouter(routes, { initialUrl: `/guides/${first}` });
    await result;
    await fireEvent.press(await screen.findByLabelText('Increase Rows'));
    await fireEvent.press(await screen.findByLabelText('Reset Rows'));
    expect(screen.getByText('Reset this counter?')).toBeOnTheScreen();

    await navigateParamsOnly(result, `/guides/${second}`);

    expect(screen.queryByText('Reset this counter?')).not.toBeOnTheScreen();
    expect(
      screen.getByRole('header', { name: 'Granny Square Basics' }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Rows: 7')).toBeOnTheScreen();
    expect(counters.getOrCreatePrimaryCounter({ kind: 'guide', id: second }).value).toBe(7);
  });

  it("pattern editor: after a params-only remount on B, one listener answers and system back lands on B's viewer", async () => {
    const { first, second } = await seedTwoPatterns();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${first}/edit`,
    });
    await result;
    await screen.findByRole('button', { name: 'Back to pattern' });
    expect(liveListeners).toBe(2);

    await navigateParamsOnly(result, `/patterns/${second}/edit`);
    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue(
      'Meadow Wrap',
    );

    // expo-router's container and exactly one screen listener: the unmounted
    // A instance's focus cleanup removed its own.
    expect(liveListeners).toBe(2);

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${second}`);
    });
    expect(listenerResults).toStrictEqual([true]);
    expect(
      await screen.findByRole('header', { name: 'Meadow Wrap' }),
    ).toBeOnTheScreen();
  });

  it('backup: a restore dialog left by a tab press is gone on re-entry, and nothing was restored', async () => {
    const result = renderRouter(routes, { initialUrl: '/backup' });
    await result;
    await stageOwnBackup();
    // Made after the staged backup: a restore would remove it.
    const database = await createAppDatabase();
    const later = database.repositories.patterns.createPattern({
      title: 'Made after the backup',
      steps: [],
    });

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Back up or restore' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/backup');
    });

    expect(
      screen.queryByText('Replace everything on this phone?'),
    ).not.toBeOnTheScreen();
    expect(
      database.repositories.patterns.getPatternWithSteps(later.pattern.id),
    ).toBeDefined();

    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(listenerResults).toStrictEqual([true]);
  });

  it('backup: with the restore dialog open, the first system back cancels it and the second goes to Patterns', async () => {
    const result = renderRouter(routes, { initialUrl: '/backup' });
    await result;
    await stageOwnBackup();

    await pressSystemBack();
    expect(
      screen.queryByText('Replace everything on this phone?'),
    ).not.toBeOnTheScreen();
    expect(result.getPathname()).toBe('/backup');

    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
  });

  it('backup: system back lands on Patterns after a restore remount too', async () => {
    const result = renderRouter(routes, { initialUrl: '/backup' });
    await result;
    await stageOwnBackup();
    await fireEvent.press(screen.getByRole('button', { name: 'Restore' }));
    await screen.findByText('Restored 6 patterns and 0 guides.');

    listenerResults = [];
    await pressSystemBack();
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(listenerResults).toStrictEqual([true]);
  });
});
