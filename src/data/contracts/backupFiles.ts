/**
 * Getting a backup file out of the app and back in (issue #123). The platform
 * adapter (`src/platform/backup/expoBackupFiles.ts`) implements it with the
 * system folder and file pickers; presentation receives it through
 * `BackupFilesContext` and never sees a path or a native module.
 */

export type SaveBackupResult =
  | {
      readonly ok: true;
      /** The folder the maker picked, as the system names it. */
      readonly folderName: string;
      /** The name the file was saved under. */
      readonly fileName: string;
    }
  | {
      readonly ok: false;
      /** `unavailable`: this build of the app cannot open the pickers. */
      readonly reason: 'cancelled' | 'write-failed' | 'unavailable';
    };

export type PickBackupResult =
  | { readonly ok: true; readonly text: string }
  | {
      readonly ok: false;
      readonly reason: 'cancelled' | 'too-large' | 'unreadable' | 'unavailable';
    };

export interface BackupFiles {
  /** Asks the maker for a folder and writes a new file there. Never overwrites. */
  saveBackup(fileName: string, text: string): Promise<SaveBackupResult>;
  /** Asks the maker for a file and reads it as text. */
  pickBackupText(): Promise<PickBackupResult>;
}
