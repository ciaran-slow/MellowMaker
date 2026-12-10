import { Platform } from 'react-native';

import { MAX_BACKUP_BYTES } from '@/data/backup/backupFormat';
import type {
  BackupFiles,
  PickBackupResult,
  SaveBackupResult,
} from '@/data/contracts/backupFiles';

/**
 * The backup file adapter (issue #123): the system **folder** picker to save,
 * the system **file** picker to restore, both from `expo-file-system` 57.0.2,
 * which the 1.0.0 builds already contain (`tests/nativeModuleSurface.test.ts`).
 * Neither picker needs a permission.
 *
 * - Android: the folder picker is `ACTION_OPEN_DOCUMENT_TREE`; the file is
 *   created through the Storage Access Framework, which gives a new name
 *   (`… (1).json`) rather than replace a file that already has it. The file
 *   picker is `ACTION_OPEN_DOCUMENT`.
 * - iOS: the folder picker is a `UIDocumentPickerViewController` for folders,
 *   used through a security-scoped URL; creating a file whose name exists
 *   throws, and the save retries once with ` (2)`. The file picker copies the
 *   pick into the app's cache before it is read.
 *
 * Read from the module's source, not observed on a phone: the deferred-smoke
 * entry `docs/runbooks/deferred-smokes/123-issue-123.md` is the observation.
 *
 * `expo-file-system` is loaded **inside** each function, never at module
 * scope. A JavaScript update that somehow reached a build without the native
 * module then reports `unavailable` instead of failing at launch.
 */

type FileSystemModule = typeof import('expo-file-system');

async function loadFileSystem(): Promise<FileSystemModule | undefined> {
  try {
    return await import('expo-file-system');
  } catch {
    return undefined;
  }
}

/** UTF-8 byte length, without relying on `TextEncoder`. */
export function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** `name.json` → `name (2).json`. */
export function secondName(fileName: string): string {
  return fileName.replace(/\.json$/, ' (2).json');
}

/** What the file pickers may offer. A `.json` that went through Drive or mail may lose its type on Android. */
export const PICKABLE_TYPES: Readonly<Record<'android' | 'ios', readonly string[]>> = {
  android: ['application/json', 'text/plain', 'application/octet-stream'],
  ios: ['application/json', 'text/plain'],
};

export function createExpoBackupFiles(
  load: () => Promise<FileSystemModule | undefined> = loadFileSystem,
): BackupFiles {
  async function saveBackup(
    fileName: string,
    text: string,
  ): Promise<SaveBackupResult> {
    const fileSystem = await load();
    if (fileSystem === undefined) {
      return { ok: false, reason: 'unavailable' };
    }

    let folder: InstanceType<FileSystemModule['Directory']>;
    try {
      folder = await fileSystem.Directory.pickDirectoryAsync();
    } catch {
      return { ok: false, reason: 'cancelled' };
    }

    let file: InstanceType<FileSystemModule['File']>;
    try {
      file = folder.createFile(fileName, 'application/json');
    } catch {
      try {
        file = folder.createFile(secondName(fileName), 'application/json');
      } catch {
        return { ok: false, reason: 'write-failed' };
      }
    }

    try {
      file.write(text);
      if (file.size !== utf8ByteLength(text)) {
        throw new Error('The saved backup has the wrong size.');
      }
    } catch {
      try {
        // Leave no partial backup behind in the maker's folder.
        file.delete();
      } catch {
        // Ignored: the write failure is what the maker is told.
      }
      return { ok: false, reason: 'write-failed' };
    }

    return { ok: true, folderName: folder.name, fileName: file.name };
  }

  async function pickBackupText(): Promise<PickBackupResult> {
    const fileSystem = await load();
    if (fileSystem === undefined) {
      return { ok: false, reason: 'unavailable' };
    }

    let file: InstanceType<FileSystemModule['File']>;
    try {
      const picked = await fileSystem.File.pickFileAsync({
        mimeTypes: [...PICKABLE_TYPES[Platform.OS === 'ios' ? 'ios' : 'android']],
      });
      if (picked.canceled || picked.result === null) {
        return { ok: false, reason: 'cancelled' };
      }
      file = picked.result;
    } catch {
      // The module reports its own failures as a cancel; anything it throws
      // is treated the same, so nothing was read.
      return { ok: false, reason: 'cancelled' };
    }

    try {
      if (file.size > MAX_BACKUP_BYTES) {
        return { ok: false, reason: 'too-large' };
      }
      return { ok: true, text: await file.text() };
    } catch {
      return { ok: false, reason: 'unreadable' };
    }
  }

  return { saveBackup, pickBackupText };
}
