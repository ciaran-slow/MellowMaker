/** @jest-environment node */

import type { SqliteConnection } from '@/data/sqlite/sqliteConnection';
import { createTransactionRunner } from '@/data/sqlite/transaction';

import { createNodeSqliteConnection } from './support/sqliteHarness';

/**
 * Issue #141: what the transaction runner does when its end statement —
 * `COMMIT` for the outermost call, `RELEASE <savepoint>` for a nested one —
 * throws.
 *
 * The recording connection logs every `execute` (the runner's own statements go
 * through `execute`; the rows the cases write go through `run`, which is not
 * logged) and throws a pre-made error on a chosen statement **before** it
 * reaches SQLite. That is the shape a `SQLITE_BUSY` `COMMIT` has: SQLite keeps
 * the transaction open. T5 needs no injection at all: a deferred foreign-key
 * violation makes SQLite's own `COMMIT` fail and leave the transaction open.
 */
interface RecordingConnection {
  readonly connection: SqliteConnection;
  readonly inner: SqliteConnection;
  readonly log: string[];
  /** Statement text → the error `execute` throws for it, every time, until deleted. */
  readonly failOn: Map<string, Error>;
}

function recordingConnection(): RecordingConnection {
  const inner = createNodeSqliteConnection();
  const log: string[] = [];
  const failOn = new Map<string, Error>();

  return {
    inner,
    log,
    failOn,
    connection: {
      ...inner,
      execute(sql) {
        log.push(sql);
        const injected = failOn.get(sql);
        if (injected !== undefined) {
          throw injected;
        }

        inner.execute(sql);
      },
    },
  };
}

function captureFailure(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }

  throw new Error('Expected the runner call to fail.');
}

const SAVEPOINT = 'mellowmaker_savepoint_1';
const NESTED_UNDO = `ROLLBACK TO ${SAVEPOINT}; RELEASE ${SAVEPOINT}`;

describe('transaction runner (issue #141)', () => {
  let recording: RecordingConnection;

  beforeEach(() => {
    recording = recordingConnection();
    recording.inner.execute('CREATE TABLE item (name TEXT NOT NULL)');
  });

  afterEach(() => {
    recording.inner.close();
  });

  function insert(name: string): void {
    recording.connection.run('INSERT INTO item (name) VALUES (?)', [name]);
  }

  function names(): string[] {
    return recording.inner
      .all<{ readonly name: string }>('SELECT name FROM item ORDER BY rowid')
      .map((row) => row.name);
  }

  it('T1: a throwing COMMIT is rolled back, rethrown as the same error, and the next call starts afresh', () => {
    const transaction = createTransactionRunner(recording.connection);
    const commitFailure = new Error('injected failure on COMMIT');
    recording.failOn.set('COMMIT', commitFailure);

    const failure = captureFailure(() => {
      transaction(() => insert('a'));
    });

    expect(failure).toBe(commitFailure);
    expect(names()).toStrictEqual([]);
    expect(recording.log).toStrictEqual([
      'BEGIN IMMEDIATE',
      'COMMIT',
      'ROLLBACK',
    ]);

    recording.failOn.clear();
    transaction(() => insert('b'));

    expect(recording.log.slice(3)).toStrictEqual(['BEGIN IMMEDIATE', 'COMMIT']);
    expect(names()).toStrictEqual(['b']);
  });

  it('T2: a throwing nested RELEASE undoes only its own savepoint', () => {
    const transaction = createTransactionRunner(recording.connection);
    const releaseFailure = new Error(`injected failure on RELEASE ${SAVEPOINT}`);
    recording.failOn.set(`RELEASE ${SAVEPOINT}`, releaseFailure);
    let innerFailure: unknown;

    transaction(() => {
      insert('outer');
      innerFailure = captureFailure(() => {
        transaction(() => insert('inner'));
      });
    });

    expect(innerFailure).toBe(releaseFailure);
    expect(names()).toStrictEqual(['outer']);
    expect(recording.log).toStrictEqual([
      'BEGIN IMMEDIATE',
      `SAVEPOINT ${SAVEPOINT}`,
      `RELEASE ${SAVEPOINT}`,
      NESTED_UNDO,
      'COMMIT',
    ]);
  });

  it('T2b: a throwing nested RELEASE the outer call does not catch rolls everything back', () => {
    const transaction = createTransactionRunner(recording.connection);
    const releaseFailure = new Error(`injected failure on RELEASE ${SAVEPOINT}`);
    recording.failOn.set(`RELEASE ${SAVEPOINT}`, releaseFailure);

    const failure = captureFailure(() => {
      transaction(() => {
        insert('outer');
        transaction(() => insert('inner'));
      });
    });

    expect(failure).toBe(releaseFailure);
    expect(names()).toStrictEqual([]);

    recording.failOn.clear();
    const before = recording.log.length;
    transaction(() => insert('after'));

    expect(recording.log.slice(before)).toStrictEqual([
      'BEGIN IMMEDIATE',
      'COMMIT',
    ]);
    expect(names()).toStrictEqual(['after']);
  });

  it('T3: a throwing ROLLBACK never replaces the COMMIT error', () => {
    const transaction = createTransactionRunner(recording.connection);
    const commitFailure = new Error('injected failure on COMMIT');
    const rollbackFailure = new Error('injected failure on ROLLBACK');
    recording.failOn.set('COMMIT', commitFailure);
    recording.failOn.set('ROLLBACK', rollbackFailure);

    const failure = captureFailure(() => {
      transaction(() => insert('a'));
    });

    expect(failure).toBe(commitFailure);
    expect(recording.log).toStrictEqual([
      'BEGIN IMMEDIATE',
      'COMMIT',
      'ROLLBACK',
    ]);
  });

  it('T3: a throwing savepoint undo never replaces the RELEASE error', () => {
    const transaction = createTransactionRunner(recording.connection);
    const releaseFailure = new Error(`injected failure on RELEASE ${SAVEPOINT}`);
    const undoFailure = new Error('injected failure on ROLLBACK TO');
    recording.failOn.set(`RELEASE ${SAVEPOINT}`, releaseFailure);
    recording.failOn.set(NESTED_UNDO, undoFailure);
    let innerFailure: unknown;

    transaction(() => {
      insert('outer');
      innerFailure = captureFailure(() => {
        transaction(() => insert('inner'));
      });
    });

    expect(innerFailure).toBe(releaseFailure);
    expect(recording.log).toContain(NESTED_UNDO);
  });

  it('T4: a successful outermost call sends exactly BEGIN IMMEDIATE and COMMIT', () => {
    const transaction = createTransactionRunner(recording.connection);

    const result = transaction(() => {
      insert('a');

      return 'returned';
    });

    expect(result).toBe('returned');
    expect(recording.log).toStrictEqual(['BEGIN IMMEDIATE', 'COMMIT']);
    expect(names()).toStrictEqual(['a']);
  });

  it('T4: a successful call with one nested call sends exactly the savepoint statements and COMMIT', () => {
    const transaction = createTransactionRunner(recording.connection);

    const result = transaction(() => {
      insert('outer');

      return transaction(() => {
        insert('inner');

        return 42;
      });
    });

    expect(result).toBe(42);
    expect(recording.log).toStrictEqual([
      'BEGIN IMMEDIATE',
      `SAVEPOINT ${SAVEPOINT}`,
      `RELEASE ${SAVEPOINT}`,
      'COMMIT',
    ]);
    expect(names()).toStrictEqual(['outer', 'inner']);
  });

  it('T5: a real deferred foreign-key failure at COMMIT leaves no row and the next call commits', () => {
    const transaction = createTransactionRunner(recording.connection);
    recording.inner.execute('PRAGMA foreign_keys = ON');
    recording.inner.execute('CREATE TABLE parent (id TEXT PRIMARY KEY)');
    recording.inner.execute(
      'CREATE TABLE child (id TEXT PRIMARY KEY, parent_id TEXT NOT NULL REFERENCES parent(id))',
    );

    const failure = captureFailure(() => {
      transaction(() => {
        recording.connection.execute('PRAGMA defer_foreign_keys = ON');
        recording.connection.run(
          'INSERT INTO child (id, parent_id) VALUES (?, ?)',
          ['orphan', 'missing-parent'],
        );
      });
    });

    expect(String((failure as Error).message)).toContain(
      'FOREIGN KEY constraint failed',
    );
    expect(
      recording.inner.first<{ readonly total: number }>(
        'SELECT COUNT(*) AS total FROM child',
      )?.total,
    ).toBe(0);
    expect(recording.log).toStrictEqual([
      'BEGIN IMMEDIATE',
      'PRAGMA defer_foreign_keys = ON',
      'COMMIT',
      'ROLLBACK',
    ]);

    transaction(() => {
      recording.connection.run('INSERT INTO parent (id) VALUES (?)', ['p1']);
    });

    expect(
      recording.inner
        .all<{ readonly id: string }>('SELECT id FROM parent')
        .map((row) => row.id),
    ).toStrictEqual(['p1']);
  });
});
