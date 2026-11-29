import { act } from '@testing-library/react-native';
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

beforeEach(() => {
  exitApp = jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
  listenerResults = [];
  const addEventListener = BackHandler.addEventListener.bind(BackHandler);
  jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((eventName, handler) =>
      addEventListener(eventName, (event) => {
        const consumed = handler(event);
        listenerResults.push(consumed);

        return consumed;
      }),
    );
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
  });

  it('stitch detail → the stitch list (control: Stitches is also the first route)', async () => {
    const result = renderRouter(routes, { initialUrl: '/dictionary' });
    await result;

    await fireEvent.press(
      await screen.findByLabelText('Single crochet, sc, Beginner'),
    );
    expect(await screen.findByText('Abbreviation sc')).toBeOnTheScreen();

    await pressSystemBack();

    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    expect(screen.getByLabelText('Search stitches')).toBeOnTheScreen();
    expect(exitApp).not.toHaveBeenCalled();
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

  it('records the open case: right after a delete lands on Patterns, system back exits', async () => {
    // Pre-existing and NOT changed by issue #73: the delete's post-commit
    // `router.replace('/patterns')` collapses the `firstRoute` tab history to
    // one entry, so the navigator has nothing to go back to. Pinned so a fix
    // (or a regression elsewhere) is a visible change, not a silent one.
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

    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
    expect(result.getPathname()).toBe('/patterns');
  });

  it('records the open case for guides: right after a delete lands on Guides, system back exits', async () => {
    // Same cause, other surface: `useGuideEditor`'s `router.replace('/guides')`.
    const { guideId } = await seedGuide();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${guideId}/edit`,
    });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Delete guide' }),
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Yes, delete guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });

    await pressSystemBack();

    expect(exitApp).toHaveBeenCalledTimes(1);
    expect(result.getPathname()).toBe('/guides');
  });
});
