import type { SqliteConnection } from '../sqlite/sqliteConnection';

/**
 * The backup file format, version 1 (issue #123, architecture §6.2).
 *
 * ```json
 * {
 *   "format": "mellowmaker-backup",
 *   "formatVersion": 1,
 *   "schemaVersion": 4,
 *   "createdAt": 1765163655000,
 *   "appVersion": "1.0.0",
 *   "counts": { "pattern": 12, "...": 0 },
 *   "data": { "pattern": [ { "id": "…", "title": "…", … } ], "...": [] },
 *   "sha256": "<64 lowercase hex>"
 * }
 * ```
 *
 * - `format` is the first key, so a file cut short still starts with
 *   `{"format":"mellowmaker-backup"` (after whitespace): that is how "damaged"
 *   is told apart from "not a backup".
 * - `data` holds exactly the {@link BACKUP_TABLES} that exist at
 *   `schemaVersion`, in that order. Rows are objects keyed by column name in
 *   `PRAGMA table_info` order, ordered by primary key, so an export is
 *   deterministic.
 * - `sha256` is the SHA-256 of `JSON.stringify(data)` of the parsed value,
 *   lowercase hex. It is an integrity check, not security: anyone can
 *   recompute it. The structural checks in `prepareRestore` are the defence.
 * - `counts` must equal the row counts in `data`.
 * - The file is pretty-printed with two spaces and is not encrypted (owner
 *   decision Q3 on #123).
 */
export const BACKUP_FORMAT = 'mellowmaker-backup';
export const BACKUP_FORMAT_VERSION = 1;

/** A file larger than this is refused without being read. */
export const MAX_BACKUP_BYTES = 16 * 1024 * 1024;

/**
 * Every table a backup carries, parent first. Deleting runs in the reverse
 * order. `tests/backupTables.test.ts` walks the built schema: every table is in
 * exactly one of this list or {@link EXCLUDED_TABLES}.
 */
export const BACKUP_TABLES = [
  'pattern',
  'pattern_section',
  'pattern_step',
  'pattern_progress',
  'pattern_step_progress',
  'pattern_seed_state',
  'imported_guide',
  'guide_step',
  'counter',
] as const;

export type BackupTable = (typeof BACKUP_TABLES)[number];

/** Tables a backup leaves out, each with its reason. */
export const EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  stitch:
    'Bundled dictionary content, reseeded by the app; no write path creates a maker-owned stitch.',
  stitch_instruction:
    'Bundled dictionary content, the children of `stitch`.',
};

/** The column each table's rows are ordered by in a backup. */
export const PRIMARY_KEY: Readonly<Record<BackupTable, string>> = {
  pattern: 'id',
  pattern_section: 'id',
  pattern_step: 'id',
  pattern_progress: 'pattern_id',
  pattern_step_progress: 'step_id',
  pattern_seed_state: 'slug',
  imported_guide: 'id',
  guide_step: 'id',
  counter: 'id',
};

/** Envelope keys, in file order. */
export const ENVELOPE_KEYS = [
  'format',
  'formatVersion',
  'schemaVersion',
  'createdAt',
  'appVersion',
  'counts',
  'data',
  'sha256',
] as const;

export type BackupValue = string | number | null;
export type BackupRow = Record<string, BackupValue>;
export type BackupData = Partial<Record<BackupTable, BackupRow[]>>;

export interface BackupEnvelope {
  readonly format: typeof BACKUP_FORMAT;
  readonly formatVersion: number;
  readonly schemaVersion: number;
  readonly createdAt: number;
  readonly appVersion: string;
  readonly counts: Record<string, number>;
  readonly data: BackupData;
  readonly sha256: string;
}

export interface ColumnInfo {
  readonly name: string;
  readonly type: string;
  readonly notnull: number;
  readonly pk: number;
}

/** The schema's own column list for one allow-listed table. */
export function tableColumns(
  connection: SqliteConnection,
  table: BackupTable,
): ColumnInfo[] {
  // `table` is one of BACKUP_TABLES, never text from a file.
  return connection.all<ColumnInfo>(`PRAGMA table_info(${table})`);
}

/** Which of {@link BACKUP_TABLES} exist on this connection, in backup order. */
export function existingBackupTables(
  connection: SqliteConnection,
): BackupTable[] {
  const present = new Set(
    connection
      .all<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
      .map((row) => row.name),
  );
  return BACKUP_TABLES.filter((table) => present.has(table));
}

/**
 * Reads every backed-up table that exists on this connection into backup rows:
 * column-name keys in `PRAGMA table_info` order, rows by primary key. The one
 * reader both export and restore use.
 */
export function readBackupData(connection: SqliteConnection): BackupData {
  const data: BackupData = {};
  for (const table of existingBackupTables(connection)) {
    const columns = tableColumns(connection, table).map((column) => column.name);
    const rows = connection.all<BackupRow>(
      `SELECT ${columns.join(', ')} FROM ${table} ORDER BY ${PRIMARY_KEY[table]}`,
    );
    data[table] = rows.map((row) => {
      const ordered: BackupRow = {};
      for (const column of columns) {
        ordered[column] = row[column] ?? null;
      }
      return ordered;
    });
  }
  return data;
}

export function rowCounts(data: BackupData): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const table of BACKUP_TABLES) {
    const rows = data[table];
    if (rows !== undefined) {
      counts[table] = rows.length;
    }
  }
  return counts;
}

/**
 * The digest input: the compact JSON of every envelope member except `sha256`,
 * in `ENVELOPE_KEYS` order, as an array so the members' key order in the file
 * does not matter. Fix loop 1 of #123: it covered `data` alone, so an edited
 * `createdAt` (the date the confirmation shows) or `appVersion` was accepted.
 * It is a check against damage and hand edits, not a signature: anyone can
 * recompute it.
 */
export function digestInput(envelope: Readonly<Record<string, unknown>>): string {
  return JSON.stringify(
    ENVELOPE_KEYS.filter((key) => key !== 'sha256').map((key) => envelope[key]),
  );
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

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** `MellowMaker backup YYYY-MM-DD HHmm.json`, in the phone's local time. */
export function backupFileName(createdAt: number): string {
  const date = new Date(createdAt);
  return `MellowMaker backup ${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}.json`;
}

/** The file text: the envelope, pretty-printed with two spaces. */
export function serializeBackup(envelope: BackupEnvelope): string {
  const ordered: Record<string, unknown> = {};
  for (const key of ENVELOPE_KEYS) {
    ordered[key] = envelope[key];
  }
  return `${JSON.stringify(ordered, null, 2)}\n`;
}
