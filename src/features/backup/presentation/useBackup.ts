import { useCallback, useContext, useEffect, useRef, useState } from 'react';

import type {
  BackupSummary,
  LibraryCounts,
  StagedRestore,
} from '@/data/contracts/backupService';
import {
  backupFailureMessage,
  restoredMessage,
  restoreRefusalMessage,
  savedMessage,
} from '@/features/backup/presentation/backupLabels';
import { BackupFilesContext } from '@/ui/backup/backupFilesContext';
import { useLibrarySession } from '@/ui/database/sessionContext';
import { useRepositories } from '@/ui/database/useRepositories';

export type BackupStatus =
  | { readonly kind: 'idle' }
  | { readonly kind: 'working'; readonly action: 'save' | 'restore' }
  | {
      readonly kind: 'staged';
      readonly staged: StagedRestore;
      readonly phone: LibraryCounts;
    }
  | { readonly kind: 'done'; readonly message: string }
  | { readonly kind: 'refused'; readonly message: string };

/**
 * The backup screen's state (issue #123, plan §3.6).
 *
 * - Every action is ignored while another runs. The guard is a ref set in the
 *   same tick as the press, so two presses before React re-renders still start
 *   one picker or one commit (#131's same-tick rule).
 * - A restore commits only from `staged`, through the confirmation.
 * - `leave()` (the screen's blur) drops a staged restore, the dialog and the
 *   status line, and any picker result that arrives after it.
 */
export function useBackup() {
  const { backup } = useRepositories();
  const files = useContext(BackupFilesContext);
  const session = useLibrarySession();

  const [counts, setCounts] = useState<LibraryCounts>();
  const [status, setStatus] = useState<BackupStatus>({ kind: 'idle' });
  /** Bumped per finished action, so a repeated identical message is spoken again. */
  const [attempt, setAttempt] = useState(0);

  const busy = useRef(false);
  const staged = useRef<StagedRestore | undefined>(undefined);
  /** Bumped on blur; an action started before it does not report after it. */
  const visit = useRef(0);

  const finish = useCallback((next: BackupStatus) => {
    setStatus(next);
    setAttempt((previous) => previous + 1);
  }, []);

  // After a restore the gate remounted this screen; the notice is shown after
  // the first render, so the screen reader speaks it (useAnnouncement's
  // first-render rule) and Android's live region sees new text.
  const notice = useRef(session.restoreNotice);
  useEffect(() => {
    if (notice.current !== undefined) {
      finish({ kind: 'done', message: restoredMessage(notice.current) });
    }
  }, [finish]);

  const refresh = useCallback(() => {
    setCounts(backup.libraryCounts());
  }, [backup]);

  const backUp = useCallback(async () => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    staged.current = undefined;
    const started = visit.current;
    setStatus({ kind: 'working', action: 'save' });
    try {
      if (files === undefined) {
        finish({ kind: 'refused', message: backupFailureMessage('unavailable') });
        return;
      }
      const created = await backup.createBackup();
      if (!created.ok) {
        finish({ kind: 'refused', message: backupFailureMessage(created.reason) });
        return;
      }
      const saved = await files.saveBackup(created.fileName, created.text);
      if (visit.current !== started) {
        return;
      }
      if (saved.ok) {
        finish({ kind: 'done', message: savedMessage(saved.folderName, saved.fileName) });
      } else if (saved.reason === 'cancelled') {
        setStatus({ kind: 'idle' });
      } else {
        finish({ kind: 'refused', message: backupFailureMessage(saved.reason) });
      }
    } finally {
      busy.current = false;
    }
  }, [backup, files, finish]);

  const chooseRestore = useCallback(async () => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    staged.current = undefined;
    const started = visit.current;
    setStatus({ kind: 'working', action: 'restore' });
    try {
      if (files === undefined) {
        finish({ kind: 'refused', message: restoreRefusalMessage('unavailable') });
        return;
      }
      const picked = await files.pickBackupText();
      if (visit.current !== started) {
        return;
      }
      if (!picked.ok) {
        if (picked.reason === 'cancelled') {
          setStatus({ kind: 'idle' });
        } else {
          finish({ kind: 'refused', message: restoreRefusalMessage(picked.reason) });
        }
        return;
      }
      const prepared = await backup.prepareRestore(picked.text);
      if (visit.current !== started) {
        return;
      }
      if (!prepared.ok) {
        finish({ kind: 'refused', message: restoreRefusalMessage(prepared.reason) });
        return;
      }
      staged.current = prepared.staged;
      setStatus({
        kind: 'staged',
        staged: prepared.staged,
        phone: backup.libraryCounts(),
      });
    } finally {
      busy.current = false;
    }
  }, [backup, files, finish]);

  const confirmRestore = useCallback(() => {
    const ready = staged.current;
    if (busy.current || ready === undefined) {
      return;
    }
    // Spent before the commit, so a second press in the same tick finds nothing.
    staged.current = undefined;
    busy.current = true;
    try {
      const committed = backup.commitRestore(ready);
      if (committed.ok) {
        // The gate remounts every screen; this one comes back showing the notice.
        session.libraryReplaced(committed.summary);
      } else {
        finish({ kind: 'refused', message: restoreRefusalMessage(committed.reason) });
      }
    } finally {
      busy.current = false;
    }
  }, [backup, finish, session]);

  const cancelRestore = useCallback(() => {
    staged.current = undefined;
    setStatus({ kind: 'idle' });
  }, []);

  const { clearRestoreNotice } = session;
  const leave = useCallback(() => {
    visit.current += 1;
    staged.current = undefined;
    setStatus({ kind: 'idle' });
    clearRestoreNotice();
  }, [clearRestoreNotice]);

  return {
    counts,
    status,
    attempt,
    refresh,
    backUp,
    chooseRestore,
    confirmRestore,
    cancelRestore,
    leave,
  };
}

export type { BackupSummary };
