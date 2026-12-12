import { act } from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';

import type { Repositories } from '@/data/contracts/appDatabase';
import type { BackupFiles } from '@/data/contracts/backupFiles';
import { createAppDatabase } from '@/platform/database/createAppDatabase';

import {
  backupText,
  editBackup,
  HOSTILE_TITLE,
  populatedDatabase,
} from './support/backupFixtures';

/**
 * Issue #123, plan §6.2 RT1–RT6 on the real router. The file adapter is the
 * one fake here: every case decides which text the "picked file" holds.
 * The confirmation-dialog blur cases (RT4) and system back (RT6's other half)
 * are in `tests/systemBackNavigation.test.tsx`, beside every other dialog
 * owner's.
 */

let mockPickedText = '';
/** When set, the folder and file pickers wait for the case to answer them. */
let mockPickGate: Promise<void> | undefined;
/** When set, the file picker answers this instead of the picked text. */
let mockPickRefusal: 'unreadable' | 'cancelled' | undefined;
/** When set, the folder picker's save answers this refusal. */
let mockSaveRefusal: 'write-failed' | 'cancelled' | undefined;
/** How many times the folder picker was opened. */
let mockSaveCalls = 0;
/** How many times the file picker was opened. */
let mockPickCalls = 0;
const mockFiles: BackupFiles = {
  saveBackup: async (fileName) => {
    mockSaveCalls += 1;
    await mockPickGate;
    return mockSaveRefusal === undefined
      ? { ok: true, folderName: 'MellowMaker', fileName }
      : { ok: false, reason: mockSaveRefusal };
  },
  pickBackupText: async () => {
    mockPickCalls += 1;
    await mockPickGate;
    return mockPickRefusal === undefined
      ? { ok: true, text: mockPickedText }
      : { ok: false, reason: mockPickRefusal };
  },
};

/** The repositories the app's database gate made last (fix loop 2: a failing commit). */
let mockAppRepositories: Repositories | undefined;
jest.mock('@/data/sqlite/createRepositories', () => {
  const actual = jest.requireActual('@/data/sqlite/createRepositories');
  return {
    ...actual,
    createRepositories: (...args: unknown[]) => {
      const made = actual.createRepositories(...args);
      mockAppRepositories = made;
      return made;
    },
  };
});

/** When set, every SHA-256 (making and checking a backup) waits for it. */
let digestGate: Promise<void> | undefined;
const crypto = jest.requireMock('expo-crypto') as {
  digestStringAsync: (...args: unknown[]) => Promise<string>;
};
const realDigest = crypto.digestStringAsync;
crypto.digestStringAsync = async (...args: unknown[]) => {
  await digestGate;
  return realDigest(...args);
};

afterEach(() => {
  mockPickGate = undefined;
  mockPickRefusal = undefined;
  mockSaveRefusal = undefined;
  mockSaveCalls = 0;
  mockPickCalls = 0;
  digestGate = undefined;
  jest.restoreAllMocks();
});

/** A gate the case opens itself. */
function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

jest.mock('@/platform/backup/expoBackupFiles', () => ({
  createExpoBackupFiles: () => mockFiles,
}));

const routes = 'src/app';

async function navigate(
  result: ReturnType<typeof renderRouter>,
  href: string,
): Promise<void> {
  await act(async () => {
    router.navigate(href as never);
  });
  await waitFor(() => {
    expect(result.getPathname()).toBe(href);
  });
}

/** Opens Back up or restore the way a maker does: Patterns tab, then the button. */
async function openBackup(result: ReturnType<typeof renderRouter>) {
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
}

async function restorePicked(text: string) {
  mockPickedText = text;
  await fireEvent.press(
    await screen.findByRole('button', { name: 'Restore from a backup' }),
  );
  await screen.findByText('Replace everything on this phone?');
  await fireEvent.press(screen.getByRole('button', { name: 'Restore' }));
}

/** The app's own library as a backup, with one edit applied. */
async function appBackup(
  edit: (data: Record<string, Record<string, unknown>[]>) => void,
): Promise<string> {
  const database = await createAppDatabase();
  const created = await database.repositories.backup.createBackup();
  if (!created.ok) throw new Error('backup failed');
  return editBackup(created.text, (envelope) => edit(envelope.data), {
    recompute: true,
  });
}

describe('back up or restore on the real router (issue #123)', () => {
  it('RT1: an editor draft typed before a restore cannot write after it', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPattern({
      title: 'Sky Scarf',
      steps: ['Chain 20'],
    });
    const id = created.pattern.id;
    const text = await appBackup((data) => {
      const row = data.pattern!.find((pattern) => pattern.id === id)!;
      row.title = 'Restored title';
    });

    const result = renderRouter(routes, { initialUrl: `/patterns/${id}/edit` });
    await result;
    await fireEvent.changeText(
      await screen.findByLabelText('Pattern title'),
      'Draft title',
    );

    await openBackup(result);
    await restorePicked(text);
    await screen.findByText('Restored 7 patterns and 0 guides.');
    expect(result.getPathname()).toBe('/backup');

    await navigate(result, `/patterns/${id}/edit`);
    expect(await screen.findByLabelText('Pattern title')).toHaveDisplayValue(
      'Restored title',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));
    expect(database.repositories.patterns.getPatternWithSteps(id)?.pattern.title).toBe(
      'Restored title',
    );
  });

  it('RT2: the library lists the backup’s patterns in its recency order', async () => {
    const text = await backupText(populatedDatabase().connection);
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;
    await screen.findByLabelText(/Practice Swatch/);

    await openBackup(result);
    await restorePicked(text);
    await screen.findByText('Restored 5 patterns and 1 guide.');
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));

    const titles = [
      HOSTILE_TITLE,
      'Not started yet',
      'Tiny Hedgehog',
      'Sunrise Blanket',
      'Simple Scarf',
    ];
    await screen.findByLabelText('Tiny Hedgehog');
    const rows = screen.getAllByLabelText(
      new RegExp(`^(${titles.map((title) => title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(\\.|$)`),
    );
    expect(rows.map((row) => String(row.props.accessibilityLabel).split('. ')[0])).toStrictEqual(titles);
    expect(screen.queryByLabelText(/Practice Swatch/)).not.toBeOnTheScreen();
  });

  it('RT3: a pattern the backup does not hold is gone after the restore', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPattern({
      title: 'Gone Soon',
      steps: ['Chain 20'],
    });
    const text = await backupText(populatedDatabase().connection);
    const result = renderRouter(routes, { initialUrl: `/patterns/${created.pattern.id}` });
    await result;
    await screen.findByRole('header', { name: 'Gone Soon' });

    await openBackup(result);
    await restorePicked(text);
    await screen.findByText('Restored 5 patterns and 1 guide.');

    await navigate(result, `/patterns/${created.pattern.id}`);
    expect(
      await screen.findByRole('header', { name: 'This pattern is no longer here' }),
    ).toBeOnTheScreen();
    expect(screen.queryByText('Chain 20')).not.toBeOnTheScreen();
  });

  it('RT5: the counts are re-read on every focus', async () => {
    const database = await createAppDatabase();
    const result = renderRouter(routes, { initialUrl: '/backup' });
    await result;
    expect(
      await screen.findByText('This phone has 6 patterns and 0 guides.'),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    database.repositories.patterns.createPattern({ title: 'One more', steps: [] });
    await navigate(result, '/backup');
    expect(
      await screen.findByText('This phone has 7 patterns and 0 guides.'),
    ).toBeOnTheScreen();
  });

  it('RT6: the back control lands on Patterns, before and after a restore', async () => {
    const text = await backupText(populatedDatabase().connection);
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await openBackup(result);
    await fireEvent.press(screen.getByRole('button', { name: 'Back to patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Back up or restore' }),
    );
    await restorePicked(text);
    await screen.findByText('Restored 5 patterns and 1 guide.');
    await fireEvent.press(screen.getByRole('button', { name: 'Back to patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
  });

  it('backup: after a restore, the next visit starts idle with no dialog and shows this phone’s new counts', async () => {
    const text = await backupText(populatedDatabase().connection);
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await openBackup(result);
    await restorePicked(text);
    await screen.findByText('Restored 5 patterns and 1 guide.');

    await openBackup(result);
    expect(
      await screen.findByText('This phone has 5 patterns and 1 guide.'),
    ).toBeOnTheScreen();
    expect(screen.queryByText('Replace everything on this phone?')).not.toBeOnTheScreen();
    expect(screen.queryByText('Restored 5 patterns and 1 guide.')).not.toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: 'Restore from a backup' }).props.accessibilityState,
    ).toMatchObject({ disabled: false });
  });

  it('backup: a staged restore and its dialog are dropped by a visit elsewhere, and nothing is restored', async () => {
    const database = await createAppDatabase();
    const text = await backupText(populatedDatabase().connection);
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await openBackup(result);
    mockPickedText = text;
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Restore from a backup' }),
    );
    await screen.findByText('Replace everything on this phone?');

    // Leave for another route, then come back by the button.
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await openBackup(result);

    expect(screen.queryByText('Replace everything on this phone?')).not.toBeOnTheScreen();
    expect(database.repositories.backup.libraryCounts()).toStrictEqual({
      patterns: 6,
      guides: 0,
    });
  });

  it('backup: a file picked after the maker left is not staged, and no dialog waits on return', async () => {
    const database = await createAppDatabase();
    mockPickedText = await backupText(populatedDatabase().connection);
    let answer: () => void = () => undefined;
    mockPickGate = new Promise((resolve) => {
      answer = resolve;
    });
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await openBackup(result);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await act(async () => {
      answer();
    });

    await openBackup(result);
    await act(async () => undefined);
    expect(screen.queryByText('Replace everything on this phone?')).not.toBeOnTheScreen();
    expect(database.repositories.backup.libraryCounts()).toStrictEqual({
      patterns: 6,
      guides: 0,
    });
  });

  it('backup: a picker refusal that arrives after the maker left shows nothing on return', async () => {
    mockPickRefusal = 'unreadable';
    let answer: () => void = () => undefined;
    mockPickGate = new Promise((resolve) => {
      answer = resolve;
    });
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await openBackup(result);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await act(async () => {
      answer();
    });

    await openBackup(result);
    await act(async () => undefined);
    expect(screen.queryByText(/We couldn't read that file/)).not.toBeOnTheScreen();
  });

  /** Starts Back up now, leaves for Guides, then lets the save finish while away. */
  async function saveFinishingAway(result: ReturnType<typeof renderRouter>) {
    let answer: () => void = () => undefined;
    mockPickGate = new Promise((resolve) => {
      answer = resolve;
    });
    await openBackup(result);
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await act(async () => {
      answer();
    });
  }

  it('backup: a save that finishes after the maker left is shown on return, once (owner decision, fix loop 1)', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;
    await saveFinishingAway(result);

    await openBackup(result);
    expect(
      await screen.findByText(/^Saved MellowMaker backup .+\.json to MellowMaker\.$/),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();

    // Seen: the next visit starts without it.
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await openBackup(result);
    await act(async () => undefined);
    expect(screen.queryByText(/^Saved /)).not.toBeOnTheScreen();
  });

  it('backup: a save that fails after the maker left is shown on return too', async () => {
    mockSaveRefusal = 'write-failed';
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;
    await saveFinishingAway(result);

    await openBackup(result);
    expect(
      await screen.findByRole('alert', {
        name: "We couldn't save the backup there. Try another folder.",
      }),
    ).toBeOnTheScreen();
  });

  it('backup: a Saved message from before a restore is not shown after it', async () => {
    const text = await backupText(populatedDatabase().connection);
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;
    await saveFinishingAway(result);
    await openBackup(result);
    await screen.findByText(/^Saved /);

    await restorePicked(text);
    await screen.findByText('Restored 5 patterns and 1 guide.');
    expect(screen.queryByText(/^Saved /)).not.toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await openBackup(result);
    await act(async () => undefined);
    expect(screen.queryByText(/^Saved /)).not.toBeOnTheScreen();
  });

  it('backup: Back up now and leaving in the same tick opens no folder picker', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;
    await openBackup(result);

    const backUp = screen.getByRole('button', { name: 'Back up now' });
    const guides = screen.getByRole('tab', { name: 'Guides' });
    await act(async () => {
      backUp.props.onClick({ nativeEvent: {} });
      guides.props.onClick({ nativeEvent: {} });
    });
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await act(async () => undefined);
    expect(mockSaveCalls).toBe(0);
  });

  it('backup: returning while a save is still running shows the busy view, then the outcome (fix loop 1)', async () => {
    let answer: () => void = () => undefined;
    mockPickGate = new Promise((resolve) => {
      answer = resolve;
    });
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;
    await openBackup(result);
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });

    await openBackup(result);
    expect(
      await screen.findByRole('progressbar', { name: 'Saving your backup' }),
    ).toBeOnTheScreen();
    await act(async () => {
      answer();
    });
    expect(await screen.findByText(/^Saved /)).toBeOnTheScreen();
  });

  /** Leaves for Guides and comes back by the Patterns tab and the button. */
  async function leaveAndReturn(result: ReturnType<typeof renderRouter>) {
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await openBackup(result);
  }

  /** No busy view, both actions usable. */
  async function expectUsable() {
    await act(async () => undefined);
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    for (const name of ['Back up now', 'Restore from a backup']) {
      expect(screen.getByRole('button', { name }).props.accessibilityState).toMatchObject({
        disabled: false,
      });
    }
  }

  describe('an action that ends after the maker left and came back clears its busy view (fix loop 2, B2)', () => {
    it('Restore from a backup: the pick answers a valid backup after the return', async () => {
      const database = await createAppDatabase();
      mockPickedText = await backupText(populatedDatabase().connection);
      const pick = gate();
      mockPickGate = pick.promise;
      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;
      await openBackup(result);
      await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));

      await leaveAndReturn(result);
      expect(
        await screen.findByRole('progressbar', { name: 'Restoring your backup' }),
      ).toBeOnTheScreen();
      await act(async () => {
        pick.open();
      });

      await expectUsable();
      expect(screen.queryByText('Replace everything on this phone?')).not.toBeOnTheScreen();
      // The button works again: a second press opens the picker and stages.
      await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
      expect(await screen.findByText('Replace everything on this phone?')).toBeOnTheScreen();
      expect(mockPickCalls).toBe(2);
      expect(database.repositories.backup.libraryCounts()).toStrictEqual({
        patterns: 6,
        guides: 0,
      });
    });

    it('Restore from a backup: the pick is cancelled after the return', async () => {
      mockPickRefusal = 'cancelled';
      const pick = gate();
      mockPickGate = pick.promise;
      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;
      await openBackup(result);
      await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
      await leaveAndReturn(result);
      await act(async () => {
        pick.open();
      });
      await expectUsable();
    });

    it('Restore from a backup: a picker refusal after the return shows nothing and leaves both usable', async () => {
      mockPickRefusal = 'unreadable';
      const pick = gate();
      mockPickGate = pick.promise;
      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;
      await openBackup(result);
      await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
      await leaveAndReturn(result);
      await act(async () => {
        pick.open();
      });
      await expectUsable();
      expect(screen.queryByText(/We couldn't read that file/)).not.toBeOnTheScreen();
    });

    it('Restore from a backup: the file check finishes after the return', async () => {
      mockPickedText = await backupText(populatedDatabase().connection);
      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;
      await openBackup(result);
      const check = gate();
      digestGate = check.promise;
      await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
      await leaveAndReturn(result);
      expect(
        await screen.findByRole('progressbar', { name: 'Restoring your backup' }),
      ).toBeOnTheScreen();
      await act(async () => {
        check.open();
      });
      await expectUsable();
      expect(screen.queryByText('Replace everything on this phone?')).not.toBeOnTheScreen();
    });

    it('Back up now: the folder picker is cancelled after the return', async () => {
      mockSaveRefusal = 'cancelled';
      const save = gate();
      mockPickGate = save.promise;
      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;
      await openBackup(result);
      await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
      await leaveAndReturn(result);
      expect(
        await screen.findByRole('progressbar', { name: 'Saving your backup' }),
      ).toBeOnTheScreen();
      await act(async () => {
        save.open();
      });
      await expectUsable();
      expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    });

    it('Back up now: the backup is made after the return, and no folder picker opens', async () => {
      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;
      await openBackup(result);
      const make = gate();
      digestGate = make.promise;
      await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
      await leaveAndReturn(result);
      expect(
        await screen.findByRole('progressbar', { name: 'Saving your backup' }),
      ).toBeOnTheScreen();
      await act(async () => {
        make.open();
      });
      await expectUsable();
      expect(mockSaveCalls).toBe(0);
      // And Back up now works again.
      await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
      expect(await screen.findByText(/^Saved /)).toBeOnTheScreen();
      expect(mockSaveCalls).toBe(1);
    });
  });

  it('backup: a restore that fails to commit after the maker left is shown on return (fix loop 2)', async () => {
    const database = await createAppDatabase();
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;
    // The gate's own repositories, before any fixture makes others.
    const app = mockAppRepositories!;
    await openBackup(result);
    mockPickedText = await backupText(populatedDatabase().connection);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    await screen.findByText('Replace everything on this phone?');
    const commit = jest
      .spyOn(app.backup, 'commitRestore')
      .mockReturnValue({ ok: false, reason: 'write-failed' });

    const restore = screen.getByRole('button', { name: 'Restore' });
    const guides = screen.getByRole('tab', { name: 'Guides' });
    await act(async () => {
      restore.props.onClick({ nativeEvent: {} });
      guides.props.onClick({ nativeEvent: {} });
    });
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await waitFor(() => {
      expect(commit).toHaveBeenCalledTimes(1);
    });

    await openBackup(result);
    expect(
      await screen.findByRole('alert', {
        name: "We couldn't restore it. Nothing on this phone was changed.",
      }),
    ).toBeOnTheScreen();
    expect(database.repositories.backup.libraryCounts()).toStrictEqual({
      patterns: 6,
      guides: 0,
    });
  });
});
