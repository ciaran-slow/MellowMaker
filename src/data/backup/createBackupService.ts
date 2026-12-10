import type {
  BackupService,
  BackupSummary,
  CommitRestoreResult,
  CreateBackupResult,
  PrepareRestoreResult,
  RestoreRefusal,
  StagedRestore,
  StagedTable,
} from '../contracts/backupService';
import { initializeDatabase } from '../sqlite/initializeDatabase';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../sqlite/migrations';
import type { RepositoryContext } from '../sqlite/repositoryContext';
import type { SqliteConnection } from '../sqlite/sqliteConnection';
import { createTransactionRunner } from '../sqlite/transaction';
import {
  BACKUP_FORMAT,
  BACKUP_FORMAT_VERSION,
  BACKUP_TABLES,
  type BackupData,
  type BackupRow,
  type BackupTable,
  backupFileName,
  digestInput,
  MAX_BACKUP_BYTES,
  utf8ByteLength,
  ENVELOPE_KEYS,
  existingBackupTables,
  readBackupData,
  rowCounts,
  serializeBackup,
  tableColumns,
} from './backupFormat';
import {
  clearForeignThumbnails,
  firstInvariantFailure,
} from './libraryInvariants';

export interface BackupDependencies {
  /** SHA-256 of the UTF-8 text, lowercase hex. */
  readonly sha256: (text: string) => Promise<string>;
  /** A new, empty, private database. Each call must return a fresh one. */
  readonly openScratchConnection: () => SqliteConnection;
  /** The app version written into a backup, for inspection only. */
  readonly appVersion: string;
}

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
const BACKUP_PREFIX = /^\s*\{\s*"format"\s*:\s*"mellowmaker-backup"/;

/** A refusal raised inside the pipeline; never escapes this module. */
class Refusal {
  constructor(readonly reason: RestoreRefusal) {}
}

function refuse(reason: RestoreRefusal): never {
  throw new Refusal(reason);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function sameKeys(actual: readonly string[], expected: readonly string[]): boolean {
  if (actual.length !== expected.length) {
    return false;
  }
  const wanted = new Set(expected);
  return actual.every((key) => wanted.has(key));
}

/** An id column: `id` or `…_id`, except `video_id`, which has its own rule. */
function isIdColumn(column: string): boolean {
  return column === 'id' || (column.endsWith('_id') && column !== 'video_id');
}

function summarize(
  data: BackupData,
  createdAt: number,
  thumbnailsCleared: number,
): BackupSummary {
  return {
    createdAt,
    patterns: data.pattern?.length ?? 0,
    guides: data.imported_guide?.length ?? 0,
    rows: rowCounts(data),
    thumbnailsCleared,
  };
}

/** Stage 1: parse. */
function parse(text: string): Record<string, unknown> {
  const body = text.startsWith('﻿') ? text.slice(1) : text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    refuse(BACKUP_PREFIX.test(body) ? 'damaged' : 'not-a-backup');
  }
  if (!isPlainObject(parsed)) {
    refuse('not-a-backup');
  }
  return parsed;
}

/** Stage 2: the envelope. Returns the schema version. */
function checkEnvelope(envelope: Record<string, unknown>): number {
  if (envelope.format !== BACKUP_FORMAT) {
    refuse('not-a-backup');
  }
  const { formatVersion, schemaVersion } = envelope;
  if (typeof formatVersion !== 'number' || !Number.isSafeInteger(formatVersion) || formatVersion < 1) {
    refuse('invalid');
  }
  if (formatVersion > BACKUP_FORMAT_VERSION) {
    refuse('newer');
  }
  if (typeof schemaVersion !== 'number' || !Number.isSafeInteger(schemaVersion) || schemaVersion < 1) {
    refuse('invalid');
  }
  if (schemaVersion > LATEST_SCHEMA_VERSION) {
    refuse('newer');
  }
  if (!sameKeys(Object.keys(envelope), ENVELOPE_KEYS)) {
    refuse('invalid');
  }
  const { createdAt, appVersion, counts, data, sha256 } = envelope;
  if (
    typeof createdAt !== 'number' ||
    !Number.isSafeInteger(createdAt) ||
    createdAt < 0 ||
    typeof appVersion !== 'string' ||
    typeof sha256 !== 'string' ||
    !SHA256_HEX.test(sha256) ||
    !isPlainObject(counts) ||
    !isPlainObject(data)
  ) {
    refuse('invalid');
  }
  return schemaVersion;
}

/** Stage 3: the digest and the counts. */
async function checkDigest(
  envelope: Record<string, unknown>,
  sha256: (text: string) => Promise<string>,
): Promise<void> {
  const digest = await sha256(digestInput(envelope));
  if (digest !== envelope.sha256) {
    refuse('damaged');
  }
  const data = envelope.data as Record<string, unknown>;
  const counts = envelope.counts as Record<string, unknown>;
  if (!sameKeys(Object.keys(counts), Object.keys(data))) {
    refuse('damaged');
  }
  for (const [table, rows] of Object.entries(data)) {
    if (!Array.isArray(rows) || counts[table] !== rows.length) {
      refuse('damaged');
    }
  }
}

/** One value checked against its declared column; never coerced. */
function checkValue(
  value: unknown,
  column: { name: string; type: string; notnull: number; pk: number },
): string | number | null {
  if (value === null) {
    if (column.notnull !== 0 || column.pk !== 0) {
      refuse('invalid');
    }
    return null;
  }
  const type = column.type.toUpperCase();
  if (type === 'INTEGER') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
      refuse('invalid');
    }
    return value;
  }
  if (type === 'TEXT') {
    if (typeof value !== 'string') {
      refuse('invalid');
    }
    if (isIdColumn(column.name) && !ID_PATTERN.test(value)) {
      refuse('invalid');
    }
    return value;
  }
  // A column type this module does not know: refuse rather than guess.
  return refuse('invalid');
}

/** Stage 4: closed table and column sets, types, then the scratch insert. */
function loadIntoScratch(
  scratch: SqliteConnection,
  schemaVersion: number,
  data: Record<string, unknown>,
): void {
  initializeDatabase(scratch, {
    migrations: MIGRATIONS.filter((migration) => migration.version <= schemaVersion),
  });
  const tables = existingBackupTables(scratch);
  if (!sameKeys(Object.keys(data), tables)) {
    refuse('invalid');
  }

  const staged: { table: BackupTable; columns: string[]; rows: (string | number | null)[][] }[] = [];
  for (const table of tables) {
    const columns = tableColumns(scratch, table);
    const names = columns.map((column) => column.name);
    const rows: (string | number | null)[][] = [];
    for (const row of data[table] as unknown[]) {
      if (!isPlainObject(row) || !sameKeys(Object.keys(row), names)) {
        refuse('invalid');
      }
      rows.push(columns.map((column) => checkValue(row[column.name], column)));
    }
    staged.push({ table, columns: names, rows });
  }

  const transaction = createTransactionRunner(scratch);
  try {
    transaction(() => {
      insertRows(scratch, staged);
    });
  } catch {
    // UNIQUE, CHECK, FOREIGN KEY and NOT NULL failures: the file's rows do not
    // fit together. The error text may quote file content, so it is dropped.
    refuse('invalid');
  }
}

function insertRows(
  connection: SqliteConnection,
  tables: readonly { table: string; columns: readonly string[]; rows: readonly (readonly (string | number | null)[])[] }[],
): void {
  for (const { table, columns, rows } of tables) {
    // Table and column names come from BACKUP_TABLES and the schema's own
    // `PRAGMA table_info`, never from the file. Every value is bound.
    const sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;
    for (const row of rows) {
      connection.run(sql, row);
    }
  }
}

/** Stages 5 and 6: migrate forward, check, read back in latest shape. */
function migrateAndCheck(scratch: SqliteConnection): {
  data: BackupData;
  thumbnailsCleared: number;
} {
  try {
    initializeDatabase(scratch);
  } catch {
    refuse('invalid');
  }
  if (scratch.all('PRAGMA foreign_key_check').length > 0) {
    refuse('invalid');
  }
  const data = readBackupData(scratch);
  if (firstInvariantFailure(data) !== undefined) {
    refuse('invalid');
  }
  const thumbnailsCleared = clearForeignThumbnails(data);
  return { data, thumbnailsCleared };
}

function stage(data: BackupData, summary: BackupSummary, scratch: SqliteConnection): StagedRestore {
  const tables: StagedTable[] = existingBackupTables(scratch).map((table) => {
    const columns = tableColumns(scratch, table).map((column) => column.name);
    return {
      name: table,
      columns,
      rows: (data[table] ?? []).map((row: BackupRow) =>
        columns.map((column) => row[column] ?? null),
      ),
    };
  });
  return { summary, tables };
}

/**
 * Backup and restore over one live connection (issue #123, architecture §6.2).
 *
 * Every check before the commit runs on a separate in-memory scratch database
 * loaded at the file's schema version and brought forward by the production
 * `MIGRATIONS`, so a refusal at any stage leaves the live database untouched.
 * The commit is one `BEGIN IMMEDIATE` transaction on the live connection.
 */
export function createBackupService(
  context: RepositoryContext,
  dependencies: BackupDependencies,
): BackupService {
  const { connection, transaction, now } = context;
  const { sha256, openScratchConnection, appVersion } = dependencies;

  async function prepareRestore(text: string): Promise<PrepareRestoreResult> {
    let scratch: SqliteConnection | undefined;
    try {
      // The adapter checks the file's size before reading it, but a document
      // provider may report no size (Android reports 0), so the text is
      // measured here too (fix loop 1 of #123).
      if (utf8ByteLength(text) > MAX_BACKUP_BYTES) {
        refuse('too-large');
      }
      const envelope = parse(text);
      const schemaVersion = checkEnvelope(envelope);
      await checkDigest(envelope, sha256);
      scratch = openScratchConnection();
      loadIntoScratch(scratch, schemaVersion, envelope.data as Record<string, unknown>);
      const { data, thumbnailsCleared } = migrateAndCheck(scratch);
      const summary = summarize(data, envelope.createdAt as number, thumbnailsCleared);
      return { ok: true, staged: stage(data, summary, scratch) };
    } catch (error) {
      return {
        ok: false,
        reason: error instanceof Refusal ? error.reason : 'invalid',
      };
    } finally {
      try {
        scratch?.close();
      } catch {
        // Ignored: the scratch database is private and in memory.
      }
    }
  }

  function commitRestore(staged: StagedRestore): CommitRestoreResult {
    try {
      transaction(() => {
        for (const table of [...BACKUP_TABLES].reverse()) {
          connection.run(`DELETE FROM ${table}`);
        }
        const byName = new Map(staged.tables.map((table) => [table.name, table]));
        insertRows(
          connection,
          BACKUP_TABLES.map((table) => {
            const found = byName.get(table);
            if (found === undefined) {
              throw new Error('A staged restore is missing a table.');
            }
            return { table, columns: found.columns, rows: found.rows };
          }),
        );
        if (connection.all('PRAGMA foreign_key_check').length > 0) {
          throw new Error('A restore left foreign-key violations.');
        }
        for (const table of BACKUP_TABLES) {
          const count = connection.first<{ count: number }>(
            `SELECT COUNT(*) AS count FROM ${table}`,
          )?.count;
          if (count !== staged.summary.rows[table]) {
            throw new Error('A restore wrote an unexpected number of rows.');
          }
        }
      });
    } catch {
      return { ok: false, reason: 'write-failed' };
    }
    return { ok: true, summary: staged.summary };
  }

  async function createBackup(): Promise<CreateBackupResult> {
    const createdAt = now();
    const { data, schemaVersion } = transaction(() => ({
      data: readBackupData(connection),
      schemaVersion:
        connection.first<{ user_version: number }>('PRAGMA user_version')
          ?.user_version ?? 0,
    }));
    const unsigned = {
      format: BACKUP_FORMAT as typeof BACKUP_FORMAT,
      formatVersion: BACKUP_FORMAT_VERSION,
      schemaVersion,
      createdAt,
      appVersion,
      counts: rowCounts(data),
      data,
    };
    const text = serializeBackup({
      ...unsigned,
      sha256: await sha256(digestInput(unsigned)),
    });
    // I8: a library this app cannot restore is never handed over as a backup.
    const check = await prepareRestore(text);
    if (!check.ok) {
      return { ok: false, reason: 'self-check-failed' };
    }
    return {
      ok: true,
      fileName: backupFileName(createdAt),
      text,
      summary: summarize(data, createdAt, 0),
    };
  }

  function libraryCounts() {
    const count = (table: 'pattern' | 'imported_guide') =>
      connection.first<{ count: number }>(`SELECT COUNT(*) AS count FROM ${table}`)
        ?.count ?? 0;
    return { patterns: count('pattern'), guides: count('imported_guide') };
  }

  return { libraryCounts, createBackup, prepareRestore, commitRestore };
}
