/** @jest-environment node */

import { MIGRATIONS, type Migration } from '@/data/sqlite/migrations';
import type { SqliteConnection } from '@/data/sqlite/sqliteConnection';

import { createTestDatabase } from './support/sqliteHarness';

/**
 * Walk guards for two conventions architecture §7 states in prose (rules 9 and
 * 11). Each was caught by a plan-stage probe rather than by a test: #67's and
 * #82's FK-on rebuilds destroyed progress while reporting success, and #82's
 * framing missed that its rebuild dropped the only index on
 * `pattern_step.pattern_id`. These make the next migration that forgets either
 * one fail here, whatever its own fixture covers.
 */

/** Versions whose statements `DROP TABLE` without declaring `foreignKeys: 'off'`. */
function dropsWithForeignKeysOn(migrations: readonly Migration[]): number[] {
  return migrations
    .filter(
      (migration) =>
        migration.statements.some((statement) =>
          /\bDROP\s+TABLE\b/i.test(statement),
        ) && migration.foreignKeys !== 'off',
    )
    .map((migration) => migration.version);
}

interface ForeignKeyRow {
  readonly id: number;
  readonly seq: number;
  readonly from: string;
}

/**
 * `table.column` for every foreign key whose first child column leads no index
 * and no primary key, so each parent delete or `ON DELETE` action scans the
 * child table.
 */
function unindexedChildKeys(connection: SqliteConnection): string[] {
  const tables = connection.all<{ readonly name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
  );
  const unindexed: string[] = [];

  for (const { name } of tables) {
    const leading = new Set<string>();
    for (const index of connection.all<{ readonly name: string }>(
      `PRAGMA index_list("${name}")`,
    )) {
      const first = connection
        .all<{ readonly seqno: number; readonly name: string }>(
          `PRAGMA index_info("${index.name}")`,
        )
        .find((column) => column.seqno === 0);
      if (first !== undefined) {
        leading.add(first.name);
      }
    }
    const primary = connection
      .all<{ readonly name: string; readonly pk: number }>(
        `PRAGMA table_info("${name}")`,
      )
      .find((column) => column.pk === 1);
    if (primary !== undefined) {
      leading.add(primary.name);
    }

    for (const key of connection.all<ForeignKeyRow>(
      `PRAGMA foreign_key_list("${name}")`,
    )) {
      if (key.seq === 0 && !leading.has(key.from)) {
        unindexed.push(`${name}.${key.from}`);
      }
    }
  }

  return unindexed.sort();
}

/**
 * Known and accepted: both are `ON DELETE SET NULL` keys on tables holding at
 * most one row per pattern (the active-step pointer) or per bundled starter
 * (the seed ledger), so the scan is bounded by the pattern count. A new entry
 * here is a decision, not a fix for a red test.
 */
const ACCEPTED_UNINDEXED_CHILD_KEYS = [
  'pattern_progress.active_step_id',
  'pattern_seed_state.pattern_id',
];

describe('migration conventions (architecture §7 rules 9 and 11)', () => {
  it('every migration that drops a table declares foreignKeys: off', () => {
    expect(dropsWithForeignKeysOn(MIGRATIONS)).toStrictEqual([]);
  });

  it('non-tautology: a rebuild without the flag is reported', () => {
    expect(
      dropsWithForeignKeysOn([
        { version: 98, statements: ['DROP TABLE t'], foreignKeys: 'off' },
        { version: 98.5, statements: ['ALTER TABLE t ADD COLUMN c TEXT'] },
        {
          version: 99,
          statements: ['CREATE TABLE t_new (id TEXT)', 'DROP TABLE t', 'ALTER TABLE t_new RENAME TO t'],
        },
      ]),
    ).toStrictEqual([99]);
  });

  it('every foreign-key child column in the latest schema leads an index, except the accepted ones', () => {
    const database = createTestDatabase();
    try {
      expect(unindexedChildKeys(database.connection)).toStrictEqual(
        ACCEPTED_UNINDEXED_CHILD_KEYS,
      );
    } finally {
      database.close();
    }
  });

  it('non-tautology: a rebuild that loses pattern_step_pattern_idx is reported', () => {
    const database = createTestDatabase();
    try {
      database.connection.execute('DROP INDEX pattern_step_pattern_idx');
      expect(unindexedChildKeys(database.connection)).toContain(
        'pattern_step.pattern_id',
      );
    } finally {
      database.close();
    }
  });
});
