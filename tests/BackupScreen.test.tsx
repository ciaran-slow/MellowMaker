import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react-native';
import { type ReactNode, useEffect } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Repositories } from '@/data/contracts/appDatabase';
import type { BackupFiles } from '@/data/contracts/backupFiles';
import type {
  BackupService,
  RestoreRefusal,
} from '@/data/contracts/backupService';
import { BackupScreen } from '@/features/backup/presentation/BackupScreen';
import { useBackup } from '@/features/backup/presentation/useBackup';
import { BackupFilesContext } from '@/ui/backup/backupFilesContext';
import { RepositoriesContext } from '@/ui/database/repositoriesContext';
import {
  type LibrarySession,
  LibrarySessionContext,
} from '@/ui/database/sessionContext';

import {
  backupServiceOver,
  backupText,
  dumpDatabase,
  populatedDatabase,
  seededDatabase,
} from './support/backupFixtures';
import type { TestDatabase } from './support/sqliteHarness';

const mockUseEffect = useEffect;

/**
 * Issue #123, plan §6.2 S1–S5: the backup screen in isolation, over a real
 * `node:sqlite` library, a fake file adapter and a fake session. The real
 * router cases are in `tests/backupNavigation.test.tsx`.
 */

// Rendered outside a navigator: focus is the mount, and back is a spy.
jest.mock('expo-router', () => ({
  useRouter: () => ({ navigate: jest.fn(), push: jest.fn(), replace: jest.fn() }),
  useFocusEffect: (effect: () => void | (() => void)) => {
    // Mount-scoped focus.
    mockUseEffect(effect, []);
  },
}));

const safeAreaMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

let database: TestDatabase;
let session: { -readonly [K in keyof LibrarySession]: LibrarySession[K] } & {
  libraryReplaced: jest.Mock;
};

function tree(repositories: Repositories, files: BackupFiles | undefined) {
  return (
    <SafeAreaProvider initialMetrics={safeAreaMetrics}>
      <RepositoriesContext.Provider value={repositories}>
        <LibrarySessionContext.Provider value={session}>
          <BackupFilesContext.Provider value={files}>
            <BackupScreen />
          </BackupFilesContext.Provider>
        </LibrarySessionContext.Provider>
      </RepositoriesContext.Provider>
    </SafeAreaProvider>
  );
}

function withBackup(overrides: Partial<BackupService>): Repositories {
  const real = database.repositories.backup;
  return {
    ...database.repositories,
    backup: {
      libraryCounts: () => real.libraryCounts(),
      createBackup: () => real.createBackup(),
      prepareRestore: (text) => real.prepareRestore(text),
      commitRestore: (staged) => real.commitRestore(staged),
      ...overrides,
    },
  };
}

function files(overrides: Partial<BackupFiles> = {}): BackupFiles & {
  saveBackup: jest.Mock;
  pickBackupText: jest.Mock;
} {
  return {
    saveBackup: jest.fn(async (fileName: string) => ({
      ok: true as const,
      folderName: 'MellowMaker',
      fileName,
    })),
    pickBackupText: jest.fn(async () => ({ ok: false as const, reason: 'cancelled' as const })),
    ...overrides,
  } as never;
}

/** Two activations of the same rendered handler in one act, as a fast double tap delivers them. */
async function doubleTap(first: string, second = first) {
  const a = screen.getByRole('button', { name: first });
  const b = screen.getByRole('button', { name: second });
  await act(async () => {
    a.props.onClick({ nativeEvent: {} });
    b.props.onClick({ nativeEvent: {} });
  });
}

beforeEach(() => {
  database = seededDatabase();
  session = {
    restoreNotice: undefined,
    libraryReplaced: jest.fn(),
    clearRestoreNotice: jest.fn(),
  };
});

afterEach(() => {
  database.close();
});

async function stagedFromPopulated(picker: ReturnType<typeof files>) {
  const source = populatedDatabase();
  const text = await backupText(source.connection);
  picker.pickBackupText.mockResolvedValue({ ok: true, text });
  await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
  await screen.findByText('Replace everything on this phone?');
}

describe('S1: labels, roles and the busy state', () => {
  it('shows the phone’s counts and both actions as buttons', async () => {
    await render(tree(database.repositories, files()));
    expect(await screen.findByText('This phone has 6 patterns and 0 guides.')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Restore from a backup' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Back to patterns' })).toBeOnTheScreen();
  });

  it('while saving: a busy progress bar, and both buttons disabled and inert', async () => {
    let release: (value: unknown) => void = () => undefined;
    const picker = files({
      saveBackup: jest.fn(
        () => new Promise((resolve) => {
          release = resolve;
        }),
      ) as never,
    });
    await render(tree(database.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));

    const busy = await screen.findByRole('progressbar', { name: 'Saving your backup' });
    expect(busy.props.accessibilityState).toMatchObject({ busy: true });
    for (const name of ['Back up now', 'Restore from a backup']) {
      expect(screen.getByRole('button', { name }).props.accessibilityState).toMatchObject({
        disabled: true,
      });
    }
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    expect(picker.pickBackupText).not.toHaveBeenCalled();

    await act(async () => {
      release({ ok: true, folderName: 'MellowMaker', fileName: 'b.json' });
    });
    expect(await screen.findByText('Saved b.json to MellowMaker.')).toBeOnTheScreen();
  });

  it('saves the text createBackup made, under its file name', async () => {
    const picker = files();
    await render(tree(database.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    await screen.findByText(/^Saved MellowMaker backup .+\.json to MellowMaker\.$/);
    const [fileName, text] = picker.saveBackup.mock.calls[0] as [string, string];
    expect(fileName).toMatch(/^MellowMaker backup \d{4}-\d{2}-\d{2} \d{4}\.json$/);
    expect(JSON.parse(text).format).toBe('mellowmaker-backup');
  });

  it('a cancelled folder picker shows nothing', async () => {
    const picker = files({
      saveBackup: jest.fn(async () => ({ ok: false, reason: 'cancelled' })) as never,
    });
    await render(tree(database.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    await act(async () => undefined);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
  });

  it('a cancelled file picker shows nothing and leaves both buttons usable (fix loop 2)', async () => {
    const picker = files();
    await render(tree(database.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    await act(async () => undefined);
    expect(picker.pickBackupText).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(screen.queryByRole('progressbar')).not.toBeOnTheScreen();
    for (const name of ['Back up now', 'Restore from a backup']) {
      expect(screen.getByRole('button', { name }).props.accessibilityState).toMatchObject({
        disabled: false,
      });
    }
  });
});

describe('S2: every refusal has its own message and says nothing changed', () => {
  const PREPARE: readonly [RestoreRefusal, string][] = [
    ['not-a-backup', "This file isn't a MellowMaker backup."],
    ['damaged', "This backup is damaged or has been changed, so it can't be restored."],
    ['newer', 'This backup was made by a newer version of MellowMaker. Update the app, then try again.'],
    ['invalid', "Something in this backup doesn't fit together, so it can't be restored."],
  ];

  it.each(PREPARE)('%s', async (reason, message) => {
    const picker = files({
      pickBackupText: jest.fn(async () => ({ ok: true, text: 'x' })) as never,
    });
    await render(
      tree(withBackup({ prepareRestore: async () => ({ ok: false, reason }) }), picker),
    );
    const before = dumpDatabase(database.connection);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    expect(
      await screen.findByRole('alert', { name: `${message} Nothing on this phone was changed.` }),
    ).toBeOnTheScreen();
    expect(dumpDatabase(database.connection)).toStrictEqual(before);
  });

  it.each([
    ['too-large', 'This file is too big to be a MellowMaker backup.'],
    ['unreadable', "We couldn't read that file."],
    ['unavailable', "Backup isn't available in this version of the app."],
  ] as const)('%s (from the file adapter)', async (reason, message) => {
    const picker = files({
      pickBackupText: jest.fn(async () => ({ ok: false, reason })) as never,
    });
    await render(tree(database.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    expect(
      await screen.findByRole('alert', { name: `${message} Nothing on this phone was changed.` }),
    ).toBeOnTheScreen();
  });

  it('write-failed (the commit)', async () => {
    const picker = files();
    await render(
      tree(withBackup({ commitRestore: () => ({ ok: false, reason: 'write-failed' }) }), picker),
    );
    await stagedFromPopulated(picker);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore' }));
    expect(
      await screen.findByRole('alert', {
        name: "We couldn't restore it. Nothing on this phone was changed.",
      }),
    ).toBeOnTheScreen();
    expect(session.libraryReplaced).not.toHaveBeenCalled();
  });

  it('after a failed commit both actions start again (fix loop 2)', async () => {
    const picker = files();
    await render(
      tree(withBackup({ commitRestore: () => ({ ok: false, reason: 'write-failed' }) }), picker),
    );
    await stagedFromPopulated(picker);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore' }));
    await screen.findByRole('alert', {
      name: "We couldn't restore it. Nothing on this phone was changed.",
    });

    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    expect(await screen.findByText('Replace everything on this phone?')).toBeOnTheScreen();
    expect(picker.pickBackupText).toHaveBeenCalledTimes(2);
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    expect(await screen.findByText(/^Saved /)).toBeOnTheScreen();
    expect(picker.saveBackup).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['write-failed', "We couldn't save the backup there. Try another folder."],
    ['unavailable', "Backup isn't available in this version of the app."],
  ] as const)('a save that is %s', async (reason, message) => {
    const picker = files({
      saveBackup: jest.fn(async () => ({ ok: false, reason })) as never,
    });
    await render(tree(database.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    expect(await screen.findByRole('alert', { name: message })).toBeOnTheScreen();
  });

  it('a backup that fails its own check', async () => {
    const picker = files();
    await render(
      tree(withBackup({ createBackup: async () => ({ ok: false, reason: 'self-check-failed' }) }), picker),
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    expect(
      await screen.findByRole('alert', {
        name: "Something in your library can't be backed up yet. Nothing was changed.",
      }),
    ).toBeOnTheScreen();
    expect(picker.saveBackup).not.toHaveBeenCalled();
  });

  it('no file adapter at all is unavailable, for both actions', async () => {
    await render(tree(database.repositories, undefined));
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    expect(
      await screen.findByRole('alert', { name: "Backup isn't available in this version of the app." }),
    ).toBeOnTheScreen();
  });
});

describe('S3: the confirmation', () => {
  it('states both sides’ counts and the backup date, and Cancel restores nothing', async () => {
    const picker = files();
    await render(tree(database.repositories, picker));
    const before = dumpDatabase(database.connection);
    await stagedFromPopulated(picker);

    const createdAt = new Date(1_765_000_001_000);
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const date = `${createdAt.getDate()} ${months[createdAt.getMonth()]} ${createdAt.getFullYear()}`;
    expect(
      screen.getByText(
        `This phone: 6 patterns and 0 guides. The backup from ${date}: 5 patterns and 1 guide. ` +
          'Restoring replaces everything on this phone with the backup. ' +
          'If you want to keep what is on this phone now, back it up first.',
      ),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByText('Replace everything on this phone?')).not.toBeOnTheScreen();
    expect(dumpDatabase(database.connection)).toStrictEqual(before);
    expect(session.libraryReplaced).not.toHaveBeenCalled();
  });

  it('Restore shows the busy state before the library is replaced (fix loop 1)', async () => {
    const seen: boolean[] = [];
    const commit = jest.fn((staged) => {
      seen.push(
        screen.queryByRole('progressbar', { name: 'Restoring your backup' }) !== null,
      );
      return database.repositories.backup.commitRestore(staged);
    });
    const picker = files();
    await render(tree(withBackup({ commitRestore: commit }), picker));
    await stagedFromPopulated(picker);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore' }));
    await act(async () => undefined);
    expect(seen).toStrictEqual([true]);
    expect(session.libraryReplaced).toHaveBeenCalledTimes(1);
  });

  it('Restore replaces the library and hands the summary to the session', async () => {
    const picker = files();
    await render(tree(database.repositories, picker));
    await stagedFromPopulated(picker);
    await fireEvent.press(screen.getByRole('button', { name: 'Restore' }));

    expect(session.libraryReplaced).toHaveBeenCalledTimes(1);
    expect(session.libraryReplaced.mock.calls[0][0]).toMatchObject({ patterns: 5, guides: 1 });
    expect(database.repositories.backup.libraryCounts()).toStrictEqual({ patterns: 5, guides: 1 });
  });

  it('after the remount, the notice is shown and spoken', async () => {
    session.restoreNotice = {
      createdAt: 1,
      patterns: 12,
      guides: 3,
      rows: {},
      thumbnailsCleared: 1,
    };
    jest.replaceProperty(Platform, 'OS', 'ios');
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    const message =
      "Restored 12 patterns and 3 guides. Some guide pictures weren't restored. Refresh a guide's details to get its picture back.";
    await render(tree(database.repositories, files()));
    expect(await screen.findByText(message)).toBeOnTheScreen();
    expect(announce.mock.calls.filter(([text]) => text === message)).toHaveLength(1);
    announce.mockRestore();
  });
});

describe('S4: same-tick double activation (#131)', () => {
  it('Restore pressed twice before a re-render commits once', async () => {
    const commit = jest.fn((staged) => database.repositories.backup.commitRestore(staged));
    const picker = files();
    await render(tree(withBackup({ commitRestore: commit }), picker));
    await stagedFromPopulated(picker);

    await doubleTap('Restore');
    expect(commit).toHaveBeenCalledTimes(1);
    expect(session.libraryReplaced).toHaveBeenCalledTimes(1);
  });

  it('Restore and Cancel pressed in the same tick commit at most once', async () => {
    const commit = jest.fn((staged) => database.repositories.backup.commitRestore(staged));
    const picker = files();
    await render(tree(withBackup({ commitRestore: commit }), picker));
    await stagedFromPopulated(picker);

    await doubleTap('Restore', 'Cancel');
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['Back up now', 'saveBackup'],
    ['Restore from a backup', 'pickBackupText'],
  ] as const)(
    'a confirmed restore is running before it commits: %s in the same tick starts nothing (fix loop 2)',
    async (other, opened) => {
      const commit = jest.fn((staged) => database.repositories.backup.commitRestore(staged));
      const picker = files();
      await render(tree(withBackup({ commitRestore: commit }), picker));
      await stagedFromPopulated(picker);
      const picksBefore = picker.pickBackupText.mock.calls.length;

      // The screen's buttons sit behind the open dialog; a press that reaches
      // one in the same tick as Restore is what this case delivers.
      const restore = screen.getByRole('button', { name: 'Restore' });
      const behind = screen.getByRole('button', { name: other, hidden: true });
      await act(async () => {
        restore.props.onClick({ nativeEvent: {} });
        behind.props.onClick({ nativeEvent: {} });
      });
      await act(async () => undefined);
      expect(commit).toHaveBeenCalledTimes(1);
      expect(session.libraryReplaced).toHaveBeenCalledTimes(1);
      const calls = opened === 'saveBackup'
        ? picker.saveBackup.mock.calls.length
        : picker.pickBackupText.mock.calls.length - picksBefore;
      expect(calls).toBe(0);
    },
  );

  it('Cancel then Restore in the same tick restores nothing (fix loop 1)', async () => {
    const commit = jest.fn((staged) => database.repositories.backup.commitRestore(staged));
    const picker = files();
    await render(tree(withBackup({ commitRestore: commit }), picker));
    await stagedFromPopulated(picker);
    const before = dumpDatabase(database.connection);

    await doubleTap('Cancel', 'Restore');
    await act(async () => undefined);
    expect(commit).not.toHaveBeenCalled();
    expect(session.libraryReplaced).not.toHaveBeenCalled();
    expect(dumpDatabase(database.connection)).toStrictEqual(before);
  });

  it('Back up now pressed twice before a re-render opens one folder picker', async () => {
    const picker = files();
    await render(tree(database.repositories, picker));
    await doubleTap('Back up now');
    await screen.findByText(/^Saved /);
    expect(picker.saveBackup).toHaveBeenCalledTimes(1);
  });

  it('Restore from a backup pressed twice before a re-render opens one file picker', async () => {
    const picker = files();
    await render(tree(database.repositories, picker));
    await doubleTap('Restore from a backup');
    expect(picker.pickBackupText).toHaveBeenCalledTimes(1);
  });

  it('Back up now and Restore from a backup in the same tick start one action', async () => {
    const picker = files();
    await render(tree(database.repositories, picker));
    await doubleTap('Back up now', 'Restore from a backup');
    await screen.findByText(/^Saved /);
    expect(picker.saveBackup).toHaveBeenCalledTimes(1);
    expect(picker.pickBackupText).not.toHaveBeenCalled();
  });

  it('re-arms: a second Restore after the first has settled can stage again', async () => {
    const picker = files();
    const source = populatedDatabase();
    const text = await backupText(source.connection);
    picker.pickBackupText.mockResolvedValue({ ok: true, text });
    await render(tree(database.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    await screen.findByText('Replace everything on this phone?');
    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Restore from a backup' }));
    expect(await screen.findByText('Replace everything on this phone?')).toBeOnTheScreen();
    expect(picker.pickBackupText).toHaveBeenCalledTimes(2);
  });
});

describe('an action that throws ends its busy view (fix loop 2, B2)', () => {
  // The screen discards the handlers' promises (`void backUp()`), so a throw
  // is an unhandled rejection there; the hook is driven directly to await it.
  function hookOver(repositories: Repositories, picker: BackupFiles) {
    return renderHook(() => useBackup(), {
      wrapper: ({ children }: { children: ReactNode }) => (
        <RepositoriesContext.Provider value={repositories}>
          <LibrarySessionContext.Provider value={session}>
            <BackupFilesContext.Provider value={picker}>{children}</BackupFilesContext.Provider>
          </LibrarySessionContext.Provider>
        </RepositoriesContext.Provider>
      ),
    });
  }

  it.each([
    ['making the backup', 'backUp', { createBackup: () => Promise.reject(new Error('boom')) }, {}],
    ['the folder picker', 'backUp', {}, { saveBackup: jest.fn(() => Promise.reject(new Error('boom'))) }],
    ['the file picker', 'chooseRestore', {}, { pickBackupText: jest.fn(() => Promise.reject(new Error('boom'))) }],
  ] as const)('when %s throws', async (_what, action, service, adapter) => {
    const hook = await hookOver(withBackup(service), files(adapter as never));
    await act(async () => {
      hook.result.current.enter();
    });
    await act(async () => {
      await expect(hook.result.current[action]()).rejects.toThrow('boom');
    });
    expect(hook.result.current.status).toStrictEqual({ kind: 'idle' });
  });

  it('when the commit throws (#141)', async () => {
    const text = await backupText(populatedDatabase().connection);
    const picker = files({
      pickBackupText: jest.fn(async () => ({ ok: true, text })) as never,
    });
    const hook = await hookOver(
      withBackup({
        commitRestore: () => {
          throw new Error('boom');
        },
      }),
      picker,
    );
    await act(async () => {
      hook.result.current.enter();
    });
    await act(async () => {
      await hook.result.current.chooseRestore();
    });
    expect(hook.result.current.status.kind).toBe('staged');

    jest.useFakeTimers();
    try {
      await act(async () => {
        hook.result.current.confirmRestore();
      });
      expect(hook.result.current.status).toStrictEqual({ kind: 'working', action: 'restore' });
      await act(async () => {
        expect(() => jest.runOnlyPendingTimers()).toThrow('boom');
      });
    } finally {
      jest.useRealTimers();
    }
    expect(hook.result.current.status).toStrictEqual({ kind: 'idle' });
    expect(session.libraryReplaced).not.toHaveBeenCalled();
  });
});

describe('the round trip through the screen', () => {
  it('a file this screen saved restores through this screen', async () => {
    const picker = files();
    const source = populatedDatabase();
    await render(tree(source.repositories, picker));
    await fireEvent.press(screen.getByRole('button', { name: 'Back up now' }));
    await screen.findByText(/^Saved /);
    const text = picker.saveBackup.mock.calls[0][1] as string;

    const target = seededDatabase();
    const service = backupServiceOver(target.connection);
    const prepared = await service.prepareRestore(text);
    expect(prepared.ok).toBe(true);
  });
});
