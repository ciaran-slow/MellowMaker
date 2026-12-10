import { Platform } from 'react-native';

import { MAX_BACKUP_BYTES } from '@/data/backup/backupFormat';
import {
  createExpoBackupFiles,
  PICKABLE_TYPES,
  secondName,
  utf8ByteLength,
} from '@/platform/backup/expoBackupFiles';

/**
 * Issue #123, plan §3.5 and R8: the backup file adapter over a fake
 * `expo-file-system`. What the pickers and Storage Access Framework really do
 * is the deferred device check; this pins what the adapter does with their
 * answers.
 */

type FakeFile = {
  name: string;
  size: number;
  write: jest.Mock;
  delete: jest.Mock;
  text: jest.Mock;
};

function fakeFile(name: string, overrides: Partial<FakeFile> = {}): FakeFile {
  const file: FakeFile = {
    name,
    size: 0,
    write: jest.fn((text: string) => {
      file.size = utf8ByteLength(text);
    }),
    delete: jest.fn(),
    text: jest.fn(async () => '{}'),
    ...overrides,
  };
  return file;
}

function fakeModule({
  folder,
  pick,
}: {
  folder?: () => Promise<unknown>;
  pick?: () => Promise<unknown>;
}) {
  return {
    Directory: { pickDirectoryAsync: jest.fn(folder ?? (async () => ({}))) },
    File: { pickFileAsync: jest.fn(pick ?? (async () => ({ canceled: true, result: null }))) },
  };
}

function adapter(module: unknown) {
  return createExpoBackupFiles(async () => module as never);
}

describe('saveBackup', () => {
  it('writes a new file in the picked folder and names both', async () => {
    const file = fakeFile('MellowMaker backup 2026-12-11 0930.json');
    const folder = { name: 'MellowMaker', createFile: jest.fn(() => file) };
    const files = adapter(fakeModule({ folder: async () => folder }));

    await expect(
      files.saveBackup('MellowMaker backup 2026-12-11 0930.json', '{"é":1}'),
    ).resolves.toStrictEqual({
      ok: true,
      folderName: 'MellowMaker',
      fileName: 'MellowMaker backup 2026-12-11 0930.json',
    });
    expect(folder.createFile).toHaveBeenCalledWith(
      'MellowMaker backup 2026-12-11 0930.json',
      'application/json',
    );
    expect(file.write).toHaveBeenCalledWith('{"é":1}');
  });

  it('a cancelled folder picker is cancelled and writes nothing', async () => {
    const files = adapter(
      fakeModule({
        folder: async () => {
          throw new Error('cancelled');
        },
      }),
    );
    await expect(files.saveBackup('a.json', 'x')).resolves.toStrictEqual({
      ok: false,
      reason: 'cancelled',
    });
  });

  it('a name that exists is retried once with " (2)", never overwritten', async () => {
    const second = fakeFile('a (2).json');
    const folder = {
      name: 'Files',
      createFile: jest
        .fn()
        .mockImplementationOnce(() => {
          throw new Error('exists');
        })
        .mockImplementationOnce(() => second),
    };
    const files = adapter(fakeModule({ folder: async () => folder }));

    await expect(files.saveBackup('a.json', 'x')).resolves.toMatchObject({
      ok: true,
      fileName: 'a (2).json',
    });
    expect(folder.createFile.mock.calls).toStrictEqual([
      ['a.json', 'application/json'],
      ['a (2).json', 'application/json'],
    ]);
  });

  it('two collisions are write-failed', async () => {
    const folder = {
      name: 'Files',
      createFile: jest.fn(() => {
        throw new Error('exists');
      }),
    };
    await expect(
      adapter(fakeModule({ folder: async () => folder })).saveBackup('a.json', 'x'),
    ).resolves.toStrictEqual({ ok: false, reason: 'write-failed' });
  });

  it('a file whose size does not match what was written is deleted and reported write-failed', async () => {
    const file = fakeFile('a.json', { write: jest.fn() });
    const folder = { name: 'Files', createFile: jest.fn(() => file) };
    await expect(
      adapter(fakeModule({ folder: async () => folder })).saveBackup('a.json', 'abc'),
    ).resolves.toStrictEqual({ ok: false, reason: 'write-failed' });
    expect(file.delete).toHaveBeenCalledTimes(1);
  });

  it('a throwing write is deleted and reported write-failed', async () => {
    const file = fakeFile('a.json', {
      write: jest.fn(() => {
        throw new Error('disk full');
      }),
    });
    const folder = { name: 'Files', createFile: jest.fn(() => file) };
    await expect(
      adapter(fakeModule({ folder: async () => folder })).saveBackup('a.json', 'abc'),
    ).resolves.toStrictEqual({ ok: false, reason: 'write-failed' });
    expect(file.delete).toHaveBeenCalledTimes(1);
  });
});

describe('pickBackupText', () => {
  it('a cancelled picker is cancelled', async () => {
    await expect(adapter(fakeModule({})).pickBackupText()).resolves.toStrictEqual({
      ok: false,
      reason: 'cancelled',
    });
  });

  it('a picker that throws is cancelled, as the module reports its own failures, and nothing is read (fix loop 1)', async () => {
    const files = adapter(
      fakeModule({
        pick: async () => {
          throw new Error('picker failed');
        },
      }),
    );
    await expect(files.pickBackupText()).resolves.toStrictEqual({
      ok: false,
      reason: 'cancelled',
    });
  });

  it('a file whose provider reports no size (0) is read, and prepareRestore is what caps it (fix loop 1)', async () => {
    const file = fakeFile('unsized.json', { size: 0, text: jest.fn(async () => 'x') });
    const files = adapter(fakeModule({ pick: async () => ({ canceled: false, result: file }) }));
    await expect(files.pickBackupText()).resolves.toStrictEqual({ ok: true, text: 'x' });
  });

  it('R8: a file one byte over the cap is too-large and is never read', async () => {
    const file = fakeFile('big.json', { size: MAX_BACKUP_BYTES + 1 });
    const files = adapter(fakeModule({ pick: async () => ({ canceled: false, result: file }) }));
    await expect(files.pickBackupText()).resolves.toStrictEqual({
      ok: false,
      reason: 'too-large',
    });
    expect(file.text).not.toHaveBeenCalled();
  });

  it('a file exactly at the cap is read', async () => {
    const file = fakeFile('cap.json', { size: MAX_BACKUP_BYTES });
    const files = adapter(fakeModule({ pick: async () => ({ canceled: false, result: file }) }));
    await expect(files.pickBackupText()).resolves.toStrictEqual({ ok: true, text: '{}' });
  });

  it('a file that cannot be read is unreadable', async () => {
    const file = fakeFile('x.json', {
      text: jest.fn(async () => {
        throw new Error('gone');
      }),
    });
    const files = adapter(fakeModule({ pick: async () => ({ canceled: false, result: file }) }));
    await expect(files.pickBackupText()).resolves.toStrictEqual({
      ok: false,
      reason: 'unreadable',
    });
  });

  it('offers the platform’s JSON and text types', async () => {
    const module = fakeModule({});
    await adapter(module).pickBackupText();
    expect(module.File.pickFileAsync).toHaveBeenCalledWith({
      mimeTypes: [...PICKABLE_TYPES[Platform.OS === 'ios' ? 'ios' : 'android']],
    });
    expect(PICKABLE_TYPES.android).toContain('application/octet-stream');
  });
});

describe('S5: the native module is loaded lazily', () => {
  it('a build without it reports unavailable for both actions', async () => {
    const files = createExpoBackupFiles(async () => undefined);
    await expect(files.saveBackup('a.json', 'x')).resolves.toStrictEqual({
      ok: false,
      reason: 'unavailable',
    });
    await expect(files.pickBackupText()).resolves.toStrictEqual({
      ok: false,
      reason: 'unavailable',
    });
  });

  it('the default loader turns a module that fails to load into unavailable, not a throw', async () => {
    jest.resetModules();
    jest.doMock('expo-file-system', () => {
      throw new Error('Cannot find native module FileSystem');
    });
    const { createExpoBackupFiles: create } = jest.requireActual<
      typeof import('@/platform/backup/expoBackupFiles')
    >('@/platform/backup/expoBackupFiles');
    await expect(create().pickBackupText()).resolves.toStrictEqual({
      ok: false,
      reason: 'unavailable',
    });
    jest.dontMock('expo-file-system');
  });

  it('importing the adapter does not load expo-file-system', () => {
    jest.resetModules();
    const factory = jest.fn(() => ({}));
    jest.doMock('expo-file-system', factory);
    jest.requireActual('@/platform/backup/expoBackupFiles');
    expect(factory).not.toHaveBeenCalled();
    jest.dontMock('expo-file-system');
  });
});

describe('helpers', () => {
  it('counts UTF-8 bytes', () => {
    expect(utf8ByteLength('a')).toBe(1);
    expect(utf8ByteLength('é')).toBe(2);
    expect(utf8ByteLength(' ')).toBe(2);
    expect(utf8ByteLength('€')).toBe(3);
    expect(utf8ByteLength('🧶')).toBe(4);
    expect(utf8ByteLength('🧶é')).toBe(Buffer.byteLength('🧶é', 'utf8'));
  });

  it('names the second try', () => {
    expect(secondName('MellowMaker backup 2026-12-11 0930.json')).toBe(
      'MellowMaker backup 2026-12-11 0930 (2).json',
    );
  });
});
