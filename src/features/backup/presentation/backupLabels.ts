import type {
  BackupSummary,
  LibraryCounts,
  RestoreRefusal,
} from '@/data/contracts/backupService';

/**
 * Every maker-facing sentence of the backup screen (issue #123, plan §5). No
 * message quotes anything from a file or from the library's text (NFR-12).
 */

export const NOTHING_CHANGED = 'Nothing on this phone was changed.';

export type RestoreFailure = RestoreRefusal | 'write-failed' | 'unavailable';

const RESTORE_MESSAGES: Readonly<Record<RestoreFailure, string>> = {
  'not-a-backup': "This file isn't a MellowMaker backup.",
  damaged:
    "This backup is damaged or has been changed, so it can't be restored.",
  newer:
    'This backup was made by a newer version of MellowMaker. Update the app, then try again.',
  'too-large': 'This file is too big to be a MellowMaker backup.',
  invalid:
    "Something in this backup doesn't fit together, so it can't be restored.",
  unreadable: "We couldn't read that file.",
  'write-failed': "We couldn't restore it.",
  unavailable: "Backup isn't available in this version of the app.",
};

/** The one line a refused restore shows, ending with what did not change. */
export function restoreRefusalMessage(reason: RestoreFailure): string {
  return `${RESTORE_MESSAGES[reason]} ${NOTHING_CHANGED}`;
}

export type BackupFailure = 'write-failed' | 'self-check-failed' | 'unavailable';

export function backupFailureMessage(reason: BackupFailure): string {
  switch (reason) {
    case 'write-failed':
      return "We couldn't save the backup there. Try another folder.";
    case 'self-check-failed':
      return "Something in your library can't be backed up yet. Nothing was changed.";
    case 'unavailable':
      return RESTORE_MESSAGES.unavailable;
  }
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function countsPhrase({ guides, patterns }: LibraryCounts): string {
  return `${plural(patterns, 'pattern', 'patterns')} and ${plural(guides, 'guide', 'guides')}`;
}

export function phoneCountsLabel(counts: LibraryCounts): string {
  return `This phone has ${countsPhrase(counts)}.`;
}

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** `8 Dec 2026`, in the phone's local time, without relying on `Intl`. */
export function backupDateLabel(createdAt: number): string {
  const date = new Date(createdAt);
  return `${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export const CONFIRM_TITLE = 'Replace everything on this phone?';

export function confirmBody(phone: LibraryCounts, backup: BackupSummary): string {
  return (
    `This phone: ${countsPhrase(phone)}. ` +
    `The backup from ${backupDateLabel(backup.createdAt)}: ${countsPhrase(backup)}. ` +
    'Restoring replaces everything on this phone with the backup. ' +
    'If you want to keep what is on this phone now, back it up first.'
  );
}

export function savedMessage(folderName: string, fileName: string): string {
  return `Saved ${fileName} to ${folderName}.`;
}

export function restoredMessage(summary: BackupSummary): string {
  const restored = `Restored ${countsPhrase(summary)}.`;
  return summary.thumbnailsCleared > 0
    ? `${restored} Some guide pictures weren't restored. Refresh a guide's details to get its picture back.`
    : restored;
}
