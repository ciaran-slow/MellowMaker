import { createContext, useContext } from 'react';

import type { BackupSummary } from '@/data/contracts/backupService';

/**
 * What a ready `DatabaseGate` offers besides the repositories (issue #123).
 *
 * After a restore has replaced the library, every mounted screen may hold
 * state read before it: an editor's unsaved draft for a pattern id the backup
 * also contains, a staged review, a cached list. `libraryReplaced` makes the
 * gate remount everything below it (a new `key`), so a mounted screen's
 * state read before the restore is dropped (RT1, RT3). Work already in flight
 * is not cancelled: a guide metadata refresh started before the restore still
 * writes its answer if it arrives after (verify of PR #136, non-blocking 2;
 * tracked as its own issue). The URL is kept; no navigation happens.
 *
 * `restoreNotice` carries the restore's summary across that remount, once, so
 * the backup screen can say what was restored. It is cleared by
 * `clearRestoreNotice`.
 */
export interface LibrarySession {
  readonly restoreNotice: BackupSummary | undefined;
  libraryReplaced(summary: BackupSummary): void;
  clearRestoreNotice(): void;
}

export const LibrarySessionContext = createContext<LibrarySession | undefined>(
  undefined,
);

export function useLibrarySession(): LibrarySession {
  const session = useContext(LibrarySessionContext);
  if (session === undefined) {
    throw new Error(
      'useLibrarySession must be called inside a ready DatabaseGate.',
    );
  }
  return session;
}
