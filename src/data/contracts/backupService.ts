/**
 * Backup and restore of the maker's library to a file the maker keeps
 * (issue #123, architecture §6.2). Presentation sees only this contract: text
 * in, text out, and a closed set of outcomes. Choosing where the file goes and
 * reading the file the maker picks is the platform adapter's job.
 */

/** Row counts of what a backup holds, or of what this phone holds. */
export interface LibraryCounts {
  readonly patterns: number;
  readonly guides: number;
}

export interface BackupSummary extends LibraryCounts {
  /** When the backup was made, epoch milliseconds. */
  readonly createdAt: number;
  /** Row count per backed-up table, keyed by table name. */
  readonly rows: Readonly<Record<string, number>>;
  /**
   * Guide pictures not restored because their address was not a YouTube
   * picture address (architecture §6.2, normalisation n2).
   */
  readonly thumbnailsCleared: number;
}

/** Why a file was not restored. Each has exactly one maker message. */
export type RestoreRefusal =
  | 'too-large'
  | 'unreadable'
  | 'not-a-backup'
  | 'damaged'
  | 'newer'
  | 'invalid';

/**
 * A checked backup, ready to replace the library. Opaque to presentation: it
 * is passed back to {@link BackupService.commitRestore} unchanged.
 */
export interface StagedRestore {
  readonly summary: BackupSummary;
  readonly tables: readonly StagedTable[];
}

export interface StagedTable {
  readonly name: string;
  readonly columns: readonly string[];
  readonly rows: readonly (readonly (string | number | null)[])[];
}

export type PrepareRestoreResult =
  | { readonly ok: true; readonly staged: StagedRestore }
  | { readonly ok: false; readonly reason: RestoreRefusal };

export type CommitRestoreResult =
  | { readonly ok: true; readonly summary: BackupSummary }
  | { readonly ok: false; readonly reason: 'write-failed' };

export type CreateBackupResult =
  | {
      readonly ok: true;
      readonly fileName: string;
      readonly text: string;
      readonly summary: BackupSummary;
    }
  | { readonly ok: false; readonly reason: 'self-check-failed' };

export interface BackupService {
  /** How many patterns and guides are on this phone now. */
  libraryCounts(): LibraryCounts;
  /**
   * Reads the whole library in one transaction and returns the file text. The
   * text has passed the same checks a restore runs, so a file this returns can
   * be restored. Never writes the database.
   */
  createBackup(): Promise<CreateBackupResult>;
  /**
   * Checks a file's text without touching the library. Never throws.
   */
  prepareRestore(text: string): Promise<PrepareRestoreResult>;
  /**
   * Replaces every backed-up table with the staged rows in one transaction.
   * On any failure the library is left exactly as it was. Never throws.
   */
  commitRestore(staged: StagedRestore): CommitRestoreResult;
}
