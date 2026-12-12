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
 * - A restore commits only from `staged`, through the confirmation; Cancel and
 *   Restore each spend it.
 * - `leave()` (the screen's blur) drops a staged restore, the dialog and the
 *   status line, and any file-picker result that arrives after it. A backup
 *   that has not reached the folder picker yet is not offered one.
 * - The outcome of an action the maker committed to (a save in the folder
 *   picker, a confirmed restore) that finishes after they left is kept and
 *   shown on their next visit, once (owner decision on #123, fix loop 1:
 *   "Show it when I come back"). It lives in this screen's state, so the
 *   remount after a restore drops it with everything else.
 * - An action that ends with nothing to show (a cancel, a result dropped
 *   because the maker left) returns the screen to idle, whatever visit it
 *   started on: a maker who came back while it ran sees the busy view
 *   (`enter`), and it must not outlive the action (fix loop 2, B2).
 */
export function useBackup() {
  const { backup } = useRepositories();
  const files = useContext(BackupFilesContext);
  const session = useLibrarySession();

  const [counts, setCounts] = useState<LibraryCounts>();
  const [status, setStatus] = useState<BackupStatus>({ kind: 'idle' });
  /** Bumped per finished action, so a repeated identical message is spoken again. */
  const [attempt, setAttempt] = useState(0);

  /** The action running now, if any: the same-tick guard and the busy view on return. */
  const running = useRef<'save' | 'restore' | undefined>(undefined);
  const staged = useRef<StagedRestore | undefined>(undefined);
  /** Bumped on blur; an action started before it does not report after it. */
  const visit = useRef(0);
  /** Whether the screen is focused now. */
  const focused = useRef(false);
  /** A committed action's outcome that finished while the maker was away. */
  const unseen = useRef<BackupStatus | undefined>(undefined);

  const finish = useCallback((next: BackupStatus) => {
    setStatus(next);
    setAttempt((previous) => previous + 1);
  }, []);

  /** Shows a committed action's outcome now, or keeps it for the next visit. */
  const deliver = useCallback(
    (next: BackupStatus, started: number) => {
      if (visit.current === started || focused.current) {
        finish(next);
      } else {
        unseen.current = next;
      }
    },
    [finish],
  );

  // After a restore the gate remounted this screen; the notice is shown after
  // the first render, so the screen reader speaks it (useAnnouncement's
  // first-render rule) and Android's live region sees new text.
  const notice = useRef(session.restoreNotice);
  useEffect(() => {
    if (notice.current !== undefined) {
      finish({ kind: 'done', message: restoredMessage(notice.current) });
    }
  }, [finish]);

  /** The screen's focus: re-read the counts and show what finished while away. */
  const enter = useCallback(() => {
    focused.current = true;
    setCounts(backup.libraryCounts());
    const kept = unseen.current;
    unseen.current = undefined;
    if (kept !== undefined) {
      finish(kept);
    } else if (running.current !== undefined) {
      setStatus({ kind: 'working', action: running.current });
    }
  }, [backup, finish]);

  const backUp = useCallback(async () => {
    if (running.current !== undefined) {
      return;
    }
    running.current = 'save';
    staged.current = undefined;
    const started = visit.current;
    setStatus({ kind: 'working', action: 'save' });
    /** Set by every path that shows (or keeps) an outcome; any other end is idle. */
    let reported = false;
    try {
      if (files === undefined) {
        finish({ kind: 'refused', message: backupFailureMessage('unavailable') });
        reported = true;
        return;
      }
      const created = await backup.createBackup();
      if (visit.current !== started) {
        // Left before the folder picker opened: offer none.
        return;
      }
      if (!created.ok) {
        finish({ kind: 'refused', message: backupFailureMessage(created.reason) });
        reported = true;
        return;
      }
      const saved = await files.saveBackup(created.fileName, created.text);
      if (saved.ok) {
        deliver({ kind: 'done', message: savedMessage(saved.folderName, saved.fileName) }, started);
        reported = true;
      } else if (saved.reason !== 'cancelled') {
        deliver({ kind: 'refused', message: backupFailureMessage(saved.reason) }, started);
        reported = true;
      }
    } finally {
      running.current = undefined;
      if (!reported) {
        setStatus({ kind: 'idle' });
      }
    }
  }, [backup, deliver, files, finish]);

  const chooseRestore = useCallback(async () => {
    if (running.current !== undefined) {
      return;
    }
    running.current = 'restore';
    staged.current = undefined;
    const started = visit.current;
    setStatus({ kind: 'working', action: 'restore' });
    /** Set by every path that shows an outcome or the confirmation; any other end is idle. */
    let reported = false;
    try {
      if (files === undefined) {
        finish({ kind: 'refused', message: restoreRefusalMessage('unavailable') });
        reported = true;
        return;
      }
      const picked = await files.pickBackupText();
      if (visit.current !== started) {
        return;
      }
      if (!picked.ok) {
        if (picked.reason !== 'cancelled') {
          finish({ kind: 'refused', message: restoreRefusalMessage(picked.reason) });
          reported = true;
        }
        return;
      }
      const prepared = await backup.prepareRestore(picked.text);
      if (visit.current !== started) {
        return;
      }
      if (!prepared.ok) {
        finish({ kind: 'refused', message: restoreRefusalMessage(prepared.reason) });
        reported = true;
        return;
      }
      staged.current = prepared.staged;
      setStatus({
        kind: 'staged',
        staged: prepared.staged,
        phone: backup.libraryCounts(),
      });
      reported = true;
    } finally {
      running.current = undefined;
      if (!reported) {
        setStatus({ kind: 'idle' });
      }
    }
  }, [backup, files, finish]);

  const confirmRestore = useCallback(() => {
    const ready = staged.current;
    if (running.current !== undefined || ready === undefined) {
      return;
    }
    // Spent before the commit, so a second press in the same tick finds nothing.
    staged.current = undefined;
    running.current = 'restore';
    const started = visit.current;
    setStatus({ kind: 'working', action: 'restore' });
    // The commit is synchronous and can take seconds on a large library, so it
    // starts on the next task, after the busy view is rendered. The press
    // handler itself returns at once.
    setTimeout(() => {
      let reported = false;
      try {
        const committed = backup.commitRestore(ready);
        if (committed.ok) {
          // The gate remounts every screen; this one comes back showing the notice.
          session.libraryReplaced(committed.summary);
        } else {
          deliver({ kind: 'refused', message: restoreRefusalMessage(committed.reason) }, started);
        }
        reported = true;
      } finally {
        running.current = undefined;
        if (!reported) {
          // Only a throw gets here (#141): end the busy view rather than keep it.
          setStatus({ kind: 'idle' });
        }
      }
    }, 0);
  }, [backup, deliver, session]);

  const cancelRestore = useCallback(() => {
    staged.current = undefined;
    setStatus({ kind: 'idle' });
  }, []);

  const { clearRestoreNotice } = session;
  const leave = useCallback(() => {
    focused.current = false;
    visit.current += 1;
    staged.current = undefined;
    setStatus({ kind: 'idle' });
    clearRestoreNotice();
  }, [clearRestoreNotice]);

  return {
    counts,
    status,
    attempt,
    enter,
    backUp,
    chooseRestore,
    confirmRestore,
    cancelRestore,
    leave,
  };
}

export type { BackupSummary };
