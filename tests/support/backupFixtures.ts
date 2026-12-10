import { createBackupService } from '@/data/backup/createBackupService';
import { digestInput } from '@/data/backup/backupFormat';
import type { BackupService } from '@/data/contracts/backupService';
import { applyBundledPatternSeed } from '@/data/seed/patternSeed';
import { applyBundledStitchSeed } from '@/data/seed/stitchSeed';
import { initializeDatabase } from '@/data/sqlite/initializeDatabase';
import { MIGRATIONS } from '@/data/sqlite/migrations';
import type { SqliteConnection } from '@/data/sqlite/sqliteConnection';
import { createTransactionRunner } from '@/data/sqlite/transaction';

import {
  insertPopulatedBaseline,
  insertSeedLedgerBaseline,
} from './populatedBaseline';
import {
  createNodeSqliteConnection,
  createTestDatabase,
  nodeSha256,
  testBackupDependencies,
  type TestDatabase,
} from './sqliteHarness';

/**
 * Shared fixtures for the backup suites (issue #123).
 *
 * The **independent dumper** is the oracle every suite compares with. It
 * walks `sqlite_master` (not the backup module's table list) and reads
 * `SELECT * … ORDER BY` every column, so it sees every table, including the
 * ones a backup leaves out, and cannot agree with the module by construction.
 */
export function dumpDatabase(connection: SqliteConnection): Record<string, string> {
  const tables = connection
    .all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .map((row) => row.name);
  const dump: Record<string, string> = {};
  for (const table of tables) {
    const width = connection.all(`PRAGMA table_xinfo(${table})`).length;
    const order = Array.from({ length: width }, (_, index) => index + 1).join(', ');
    dump[table] = JSON.stringify(
      connection.all(`SELECT * FROM ${table} ORDER BY ${order}`),
    );
  }
  dump.user_version = JSON.stringify(connection.first('PRAGMA user_version'));
  return dump;
}

/** The dump without the tables a backup leaves out, and without the version. */
export function libraryDump(connection: SqliteConnection): Record<string, string> {
  const { stitch: _s, stitch_instruction: _si, user_version: _v, ...rest } =
    dumpDatabase(connection);
  return rest;
}

/** A migrated, seeded database: what a newly installed phone holds. */
export function seededDatabase(): TestDatabase {
  const database = createTestDatabase();
  applyBundledStitchSeed(database.repositories.stitches);
  applyBundledPatternSeed(database.repositories.patterns);
  return database;
}

export const HOSTILE_TITLE = "'); DROP TABLE pattern;--";

/**
 * A populated latest-schema library with the edge values plan §6.1 R1 names:
 * emoji, NBSP, a newline, a zero-step pattern, `notes NULL` beside `notes ''`,
 * a tombstone ledger row, a completed guide step, a second section, and a SQL
 * metacharacter title.
 */
export function populatedDatabase(): TestDatabase {
  const database = createTestDatabase();
  const { connection } = database;
  insertPopulatedBaseline(connection);
  insertSeedLedgerBaseline(connection);
  applyBundledStitchSeed(database.repositories.stitches);
  connection.run(
    "INSERT INTO pattern (id, title, notes, created_at, updated_at, origin) VALUES ('pattern-edge', ?, '', 1699002000000, 1699002100000, 'user')",
    [HOSTILE_TITLE],
  );
  connection.run(
    "INSERT INTO pattern_section (id, pattern_id, position, title, created_at, updated_at) VALUES ('section-edge-0', 'pattern-edge', 0, 'Body 🧶', 1699002000000, 1699002000000)",
  );
  connection.run(
    "INSERT INTO pattern_section (id, pattern_id, position, title, created_at, updated_at) VALUES ('section-edge-1', 'pattern-edge', 1, 'Edging', 1699002000000, 1699002000000)",
  );
  connection.run(
    "INSERT INTO pattern_step (id, pattern_id, section_id, position, instruction, created_at, updated_at) VALUES ('step-edge-0', 'pattern-edge', 'section-edge-1', 0, ?, 1699002000000, 1699002000000)",
    ['Sc around,\nthen fasten off 🎀'],
  );
  connection.run(
    "UPDATE guide_step SET completed_at = 1699000990000 WHERE id = 'guide-step-magic-ring'",
  );
  return database;
}

/** A backup service over any connection, at any schema version. */
export function backupServiceOver(connection: SqliteConnection): BackupService {
  let instant = 1_765_000_000_000;
  return createBackupService(
    {
      connection,
      transaction: createTransactionRunner(connection),
      now: () => {
        instant += 1_000;
        return instant;
      },
      newId: () => 'unused',
    },
    testBackupDependencies,
  );
}

/** A database at an older schema version, with the baselines that version allows. */
export function olderDatabase(version: number): SqliteConnection {
  const connection = createNodeSqliteConnection();
  initializeDatabase(connection, {
    migrations: MIGRATIONS.filter((migration) => migration.version <= version),
  });
  insertPopulatedBaseline(connection);
  if (version >= 2) {
    insertSeedLedgerBaseline(connection);
  }
  return connection;
}

export async function backupText(connection: SqliteConnection): Promise<string> {
  const result = await backupServiceOver(connection).createBackup();
  if (!result.ok) {
    throw new Error(`fixture backup failed: ${result.reason}`);
  }
  return result.text;
}

type Envelope = {
  data: Record<string, Record<string, unknown>[]>;
  counts: Record<string, number>;
  sha256: string;
  [key: string]: unknown;
};

/**
 * Edits a backup's parsed envelope. With `recompute`, the counts and the
 * digest are recomputed afterwards, so the edit reaches the rules after the
 * digest stage instead of being refused as damaged.
 */
export async function editBackup(
  text: string,
  edit: (envelope: Envelope) => void,
  { recompute }: { recompute: boolean },
): Promise<string> {
  const envelope = JSON.parse(text) as Envelope;
  edit(envelope);
  if (recompute) {
    if (typeof envelope.data === 'object' && envelope.data !== null) {
      envelope.counts = Object.fromEntries(
        Object.entries(envelope.data).map(([table, rows]) => [
          table,
          Array.isArray(rows) ? rows.length : 0,
        ]),
      );
    }
    envelope.sha256 = await nodeSha256(digestInput(envelope));
  }
  return JSON.stringify(envelope, null, 2);
}

/** The `data` member of a backup, compact: what the digest covers. */
export function dataOf(text: string): string {
  return JSON.stringify((JSON.parse(text.replace(/^﻿/, '')) as Envelope).data);
}
