/** @jest-environment node */

import { BACKUP_TABLES, EXCLUDED_TABLES } from '@/data/backup/backupFormat';
import type { SqliteConnection } from '@/data/sqlite/sqliteConnection';

import { createTestDatabase } from './support/sqliteHarness';

/**
 * Issue #123, plan §6.1 G2. A walk over the built latest schema: every table
 * in `sqlite_master` is in exactly one of `BACKUP_TABLES` (in every backup)
 * or `EXCLUDED_TABLES` (left out, with a reason). A migration that adds a
 * table turns this red until someone decides which side it is on — #97's
 * `pattern_photo` will be the first.
 *
 * Coverage, as a closed list: rows of `sqlite_master` with `type = 'table'`,
 * except SQLite's own `sqlite_%` tables. Views, indexes and triggers are not
 * claimed.
 */

function unclassifiedTables(connection: SqliteConnection): string[] {
  const backedUp = new Set<string>(BACKUP_TABLES);
  return connection
    .all<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    )
    .map((row) => row.name)
    .filter((name) => backedUp.has(name) === (name in EXCLUDED_TABLES));
}

describe('G2: every table is backed up or excluded, never both, never neither', () => {
  it('holds for the latest schema', () => {
    expect(unclassifiedTables(createTestDatabase().connection)).toStrictEqual([]);
  });

  it('every listed table exists, so neither list carries a stale name', () => {
    const { connection } = createTestDatabase();
    const present = new Set(
      connection
        .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")
        .map((row) => row.name),
    );
    expect(
      [...BACKUP_TABLES, ...Object.keys(EXCLUDED_TABLES)].filter(
        (name) => !present.has(name),
      ),
    ).toStrictEqual([]);
  });

  it('non-tautology: a planted pattern_photo table is reported', () => {
    const { connection } = createTestDatabase();
    connection.execute(
      'CREATE TABLE pattern_photo (id TEXT PRIMARY KEY, pattern_id TEXT NOT NULL)',
    );
    expect(unclassifiedTables(connection)).toStrictEqual(['pattern_photo']);
  });

  it('every exclusion has a reason', () => {
    for (const reason of Object.values(EXCLUDED_TABLES)) {
      expect(reason.trim().length).toBeGreaterThan(10);
    }
  });
});
