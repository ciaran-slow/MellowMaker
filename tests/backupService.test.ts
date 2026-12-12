/** @jest-environment node */

import { createBackupService } from '@/data/backup/createBackupService';
import { MAX_BACKUP_BYTES } from '@/data/backup/backupFormat';
import { applyBundledPatternSeed } from '@/data/seed/patternSeed';
import { LATEST_SCHEMA_VERSION } from '@/data/sqlite/migrations';
import type { SqliteConnection } from '@/data/sqlite/sqliteConnection';
import { createTransactionRunner } from '@/data/sqlite/transaction';

import {
  backupServiceOver,
  backupText,
  dataOf,
  dumpDatabase,
  editBackup,
  HOSTILE_TITLE,
  libraryDump,
  olderDatabase,
  populatedDatabase,
  seededDatabase,
} from './support/backupFixtures';
import { BASELINE } from './support/populatedBaseline';
import {
  createNodeSqliteConnection,
  testBackupDependencies,
} from './support/sqliteHarness';

/**
 * Issue #123: backup and restore over `node:sqlite` (plan §6.1). Every
 * "unchanged" below compares the independent dumper's output
 * (`tests/support/backupFixtures.ts`), which walks `sqlite_master`, never the
 * module's table list.
 */

/** Query rows as plain objects (`node:sqlite` returns null-prototype rows). */
function rows<Row = Record<string, unknown>>(
  connection: SqliteConnection,
  sql: string,
  params: readonly (string | number | null)[] = [],
): Row[] {
  return connection.all<Row>(sql, params).map((row) => ({ ...row }));
}

async function restore(target: { connection: SqliteConnection }, text: string) {
  const service = backupServiceOver(target.connection);
  const prepared = await service.prepareRestore(text);
  if (!prepared.ok) {
    return prepared;
  }
  return service.commitRestore(prepared.staged);
}

describe('R1: round trip (I7)', () => {
  it('export → restore into a fresh seeded database → export gives byte-identical data, and the independent dumps agree', async () => {
    const source = populatedDatabase();
    const first = await backupText(source.connection);
    const target = seededDatabase();

    const result = await restore(target, first);
    expect(result.ok).toBe(true);

    const second = await backupText(target.connection);
    expect(dataOf(second)).toBe(dataOf(first));
    expect(JSON.parse(second).sha256).toBe(JSON.parse(first).sha256);
    expect(libraryDump(target.connection)).toStrictEqual(
      libraryDump(source.connection),
    );
    expect(
      target.connection.first<{ title: string }>(
        "SELECT title FROM pattern WHERE id = 'pattern-edge'",
      )?.title,
    ).toBe(HOSTILE_TITLE);
  });

  it('keeps notes NULL and notes "" distinct', async () => {
    const source = populatedDatabase();
    const target = seededDatabase();
    await restore(target, await backupText(source.connection));

    expect(
      rows(target.connection, 
        "SELECT id, notes FROM pattern WHERE id IN ('pattern-edge', 'pattern-hedgehog') ORDER BY id",
      ),
    ).toStrictEqual([
      { id: 'pattern-edge', notes: '' },
      { id: 'pattern-hedgehog', notes: null },
    ]);
  });

  it('writes the documented envelope, pretty-printed, with format first', async () => {
    const source = populatedDatabase();
    const result = await backupServiceOver(source.connection).createBackup();
    if (!result.ok) throw new Error('backup failed');

    expect(result.text.startsWith('{\n  "format": "mellowmaker-backup",')).toBe(true);
    const envelope = JSON.parse(result.text);
    expect(Object.keys(envelope)).toStrictEqual([
      'format',
      'formatVersion',
      'schemaVersion',
      'createdAt',
      'appVersion',
      'counts',
      'data',
      'sha256',
    ]);
    expect(envelope.formatVersion).toBe(1);
    expect(envelope.schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    expect(envelope.appVersion).toBe('1.0.0');
    expect(Object.keys(envelope.data)).toStrictEqual([
      'pattern',
      'pattern_section',
      'pattern_step',
      'pattern_progress',
      'pattern_step_progress',
      'pattern_seed_state',
      'imported_guide',
      'guide_step',
      'counter',
    ]);
    expect(result.fileName).toMatch(
      /^MellowMaker backup \d{4}-\d{2}-\d{2} \d{4}\.json$/,
    );
    expect(result.summary).toMatchObject({ patterns: 5, guides: 1 });
  });

  it('accepts a leading byte-order mark (n1)', async () => {
    const source = populatedDatabase();
    const target = seededDatabase();
    const result = await restore(target, `﻿${await backupText(source.connection)}`);
    expect(result.ok).toBe(true);
    expect(libraryDump(target.connection)).toStrictEqual(libraryDump(source.connection));
  });

  it('createBackup never writes the database', async () => {
    const source = populatedDatabase();
    const before = dumpDatabase(source.connection);
    await backupServiceOver(source.connection).createBackup();
    expect(dumpDatabase(source.connection)).toStrictEqual(before);
  });
});

describe('R2: an older-schema backup restores into the current schema (I6)', () => {
  it.each([1, 2, 3])('schema %i', async (version) => {
    const older = olderDatabase(version);
    const text = await backupText(older);
    expect(JSON.parse(text).schemaVersion).toBe(version);
    expect(Object.keys(JSON.parse(text).data)).not.toContain('pattern_section');

    const target = seededDatabase();
    const result = await restore(target, text);
    expect(result.ok).toBe(true);
    const { connection } = target;

    // One 'Steps' section per pattern at position 0.
    const patternIds = rows<{ id: string }>(connection, 'SELECT id FROM pattern ORDER BY id')
      .map((row) => row.id);
    expect(
      rows(connection, 
        'SELECT pattern_id, position, title FROM pattern_section ORDER BY pattern_id',
      ),
    ).toStrictEqual(
      patternIds.map((id) => ({ pattern_id: id, position: 0, title: 'Steps' })),
    );

    expect(
      rows(connection, 
        "SELECT id, position, instruction FROM pattern_step WHERE pattern_id = 'pattern-sunrise' ORDER BY position",
      ),
    ).toStrictEqual([
      { id: 'step-sunrise-0', position: 0, instruction: 'Chain 41' },
      { id: 'step-sunrise-1', position: 1, instruction: 'Single crochet in each chain across' },
      { id: 'step-sunrise-2', position: 2, instruction: 'Chain 1, turn, and repeat until 40 rows' },
    ]);
    expect(rows(connection, 'SELECT * FROM pattern_step_progress')).toStrictEqual([
      {
        step_id: 'step-sunrise-0',
        pattern_id: 'pattern-sunrise',
        completed_at: 1_699_000_200_000,
        updated_at: 1_699_000_200_000,
      },
    ]);
    expect(rows(connection, 'SELECT * FROM pattern_progress')).toStrictEqual([
      {
        pattern_id: 'pattern-sunrise',
        active_step_id: 'step-sunrise-1',
        updated_at: 1_699_000_300_000,
      },
    ]);
    expect(
      rows(connection, 'SELECT * FROM guide_step ORDER BY position'),
    ).toStrictEqual([
      {
        id: 'guide-step-magic-ring',
        guide_id: 'guide-granny-square',
        position: 0,
        instruction: 'Make a magic ring and chain three',
        video_offset_ms: 42_000,
        transcript_excerpt: 'start with a magic ring, then chain three',
        note: 'Keep the ring loose so it can be pulled tight later',
        completed_at: null,
        origin: 'import',
        user_modified_at: null,
        created_at: 1_699_000_700_000,
        updated_at: 1_699_000_700_000,
      },
      {
        id: 'guide-step-first-round',
        guide_id: 'guide-granny-square',
        position: 1,
        instruction: 'Chain three and work eleven double crochets into the ring',
        video_offset_ms: 96_000,
        transcript_excerpt: 'now chain three, that counts as your first double',
        note: null,
        completed_at: null,
        origin: 'import',
        user_modified_at: null,
        created_at: 1_699_000_700_000,
        updated_at: 1_699_000_700_000,
      },
    ]);
    expect(
      rows(connection, 'SELECT id, owner_kind, pattern_id, guide_id, label, kind, value, position FROM counter ORDER BY id'),
    ).toStrictEqual([
      { id: 'counter-granny-rounds', owner_kind: 'guide', pattern_id: null, guide_id: 'guide-granny-square', label: 'Rounds', kind: 'row', value: 3, position: 0 },
      { id: 'counter-sunrise-rows', owner_kind: 'pattern', pattern_id: 'pattern-sunrise', guide_id: null, label: 'Rows', kind: 'row', value: 7, position: 0 },
    ]);
    if (version === 1) {
      expect(
        rows(connection, 'SELECT DISTINCT origin FROM pattern'),
      ).toStrictEqual([{ origin: 'user' }]);
    }
  });

  it('schema 1 has no seed ledger, so the next launch adds the six starters (documented consequence)', async () => {
    const target = seededDatabase();
    await restore(target, await backupText(olderDatabase(1)));
    expect(rows(target.connection, 'SELECT * FROM pattern_seed_state')).toStrictEqual([]);

    const outcome = applyBundledPatternSeed(target.repositories.patterns);
    expect(outcome).toMatchObject({ status: 'applied' });
    expect(
      target.connection.first<{ count: number }>(
        "SELECT COUNT(*) AS count FROM pattern WHERE origin = 'bundled'",
      )?.count,
    ).toBe(6);
  });
});

describe('R3: a newer backup is refused before anything is read (I6)', () => {
  it.each([
    ['schemaVersion', LATEST_SCHEMA_VERSION + 1],
    ['formatVersion', 2],
  ])('%s %i is newer; the database is unchanged and no scratch database opens', async (key, value) => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope[key] = value;
      },
      { recompute: true },
    );
    const target = seededDatabase();
    const before = dumpDatabase(target.connection);
    const opener = jest.fn(testBackupDependencies.openScratchConnection);
    const service = createBackupService(
      {
        connection: target.connection,
        transaction: createTransactionRunner(target.connection),
        now: () => 0,
        newId: () => 'x',
      },
      { ...testBackupDependencies, openScratchConnection: opener },
    );

    expect(await service.prepareRestore(text)).toStrictEqual({ ok: false, reason: 'newer' });
    expect(opener).not.toHaveBeenCalled();
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });
});

/** A connection that throws on the k-th INSERT, after the DELETEs. */
function failingOnInsert(connection: SqliteConnection, k: number) {
  let inserts = 0;
  return {
    ...connection,
    run(sql: string, params?: readonly (string | number | null | Uint8Array)[]) {
      if (sql.startsWith('INSERT')) {
        inserts += 1;
        if (inserts === k) {
          throw new Error('planted failure');
        }
      }
      connection.run(sql, params);
    },
  } satisfies SqliteConnection;
}

describe('R4: a failure inside the live replace changes nothing (I1)', () => {
  it.each(['first', 'middle', 'last'] as const)(
    'throwing on the %s INSERT returns write-failed and leaves every table, stitches included, byte-identical',
    async (which) => {
      const source = populatedDatabase();
      const text = await backupText(source.connection);
      const target = seededDatabase();
      const prepared = await backupServiceOver(target.connection).prepareRestore(text);
      if (!prepared.ok) throw new Error('prepare failed');
      const total = Object.values(prepared.staged.summary.rows).reduce((a, b) => a + b, 0);
      const k = which === 'first' ? 1 : which === 'middle' ? Math.ceil(total / 2) : total;
      const before = dumpDatabase(target.connection);

      const failing = failingOnInsert(target.connection, k);
      const service = createBackupService(
        {
          connection: failing,
          transaction: createTransactionRunner(failing),
          now: () => 0,
          newId: () => 'x',
        },
        testBackupDependencies,
      );

      expect(service.commitRestore(prepared.staged)).toStrictEqual({
        ok: false,
        reason: 'write-failed',
      });
      expect(dumpDatabase(target.connection)).toStrictEqual(before);
    },
  );
});

describe('R5: the starter seed after a restore', () => {
  it('skips on the next launch, and a starter deleted before the backup stays deleted', async () => {
    const source = seededDatabase();
    const deleted = source.connection.first<{ id: string }>(
      "SELECT pattern_id AS id FROM pattern_seed_state WHERE slug = 'granny-square'",
    )!.id;
    source.repositories.patterns.deletePattern(deleted);
    const target = seededDatabase();

    const result = await restore(target, await backupText(source.connection));
    expect(result.ok).toBe(true);
    expect(applyBundledPatternSeed(target.repositories.patterns)).toStrictEqual({
      status: 'skipped',
      appliedSeedVersion: 1,
    });
    expect(
      rows(target.connection, "SELECT id FROM pattern WHERE id = ?", [deleted]),
    ).toStrictEqual([]);
    expect(
      target.connection.first<{ count: number }>('SELECT COUNT(*) AS count FROM pattern')?.count,
    ).toBe(5);
  });
});

describe('R6: the stitch dictionary is never touched', () => {
  it('a restore leaves stitch and stitch_instruction identical', async () => {
    const source = populatedDatabase();
    const target = seededDatabase();
    target.connection.run(
      "UPDATE stitch SET user_modified_at = 1 WHERE id = (SELECT id FROM stitch ORDER BY id LIMIT 1)",
    );
    const before = dumpDatabase(target.connection);
    await restore(target, await backupText(source.connection));
    const after = dumpDatabase(target.connection);
    expect(after.stitch).toBe(before.stitch);
    expect(after.stitch_instruction).toBe(before.stitch_instruction);
  });

  it('a file with a stitch table is invalid', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope.data.stitch = [];
      },
      { recompute: true },
    );
    const target = seededDatabase();
    const before = dumpDatabase(target.connection);
    expect(await restore(target, text)).toStrictEqual({ ok: false, reason: 'invalid' });
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });
});

describe('R7: closure — export runs the restore checks (I8)', () => {
  it('a library made unrestorable by a direct write is reported self-check-failed, with no text', async () => {
    const source = populatedDatabase();
    source.connection.run(
      "UPDATE pattern_step SET position = 5 WHERE id = 'step-hedgehog-1'",
    );
    const result = await backupServiceOver(source.connection).createBackup();
    expect(result).toStrictEqual({ ok: false, reason: 'self-check-failed' });
    expect('text' in result).toBe(false);
  });
});

describe('R9: two restores in one session', () => {
  it('the second scratch database starts empty', async () => {
    const source = populatedDatabase();
    const text = await backupText(source.connection);
    const target = seededDatabase();
    const service = backupServiceOver(target.connection);

    const first = await service.prepareRestore(text);
    const second = await service.prepareRestore(text);
    expect(first.ok).toBe(true);
    // A reused scratch database would hold the first load's rows, and the
    // second load would fail on duplicate primary keys.
    expect(second.ok).toBe(true);
  });
});

describe('the outcomes of the first stages', () => {
  it.each([
    ['empty text', ''],
    ['a photo-like binary', '\u0089PNG\r\n\u001a\n'],
    ['other JSON', '{"hello":"world"}'],
    ['a JSON array', '[1,2,3]'],
  ])('%s is not a backup', async (_label, text) => {
    const target = seededDatabase();
    const before = dumpDatabase(target.connection);
    expect(await restore(target, text)).toStrictEqual({ ok: false, reason: 'not-a-backup' });
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });

  it('counts that disagree with the rows are damaged', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope.counts.pattern = 99;
      },
      { recompute: false },
    );
    expect(await restore(seededDatabase(), text)).toStrictEqual({ ok: false, reason: 'damaged' });
  });

  it('an unknown envelope key is invalid', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope.extra = true;
      },
      { recompute: true },
    );
    expect(await restore(seededDatabase(), text)).toStrictEqual({ ok: false, reason: 'invalid' });
  });
});

/** Rows of one table in a parsed envelope. */
type Rows = Record<string, unknown>[];

/**
 * F1–F16 (plan §6.1): each negative fixture is valid in every other respect
 * and, where it targets a rule after the digest, has its digest recomputed so
 * it reaches that rule.
 */
const NEGATIVE: readonly [
  id: string,
  edit: (data: Record<string, Rows>, envelope: Record<string, unknown>) => void,
  recompute: boolean,
  reason: string,
][] = [
  ['F2 one instruction changed, digest kept', (data) => {
    data.pattern_step![0]!.instruction = 'Edited';
  }, false, 'damaged'],
  ['F3a counter value "7"', (data) => {
    data.counter![0]!.value = '7';
  }, true, 'invalid'],
  ['F3b counter value 7.5', (data) => {
    data.counter![0]!.value = 7.5;
  }, true, 'invalid'],
  ['F4a unknown column "colour"', (data) => {
    data.pattern![0]!.colour = 'red';
  }, true, 'invalid'],
  ['F4b extra row key "__proto__"', (data) => {
    Object.defineProperty(data.pattern![0]!, '__proto__', {
      value: { polluted: true },
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }, true, 'invalid'],
  ['F4c a missing column', (data) => {
    delete data.pattern![0]!.notes;
  }, true, 'invalid'],
  ['F5a missing guide_step table', (data) => {
    delete data.guide_step;
  }, true, 'invalid'],
  ['F6 duplicate pattern id', (data) => {
    data.pattern!.push({ ...data.pattern![0]! });
  }, true, 'invalid'],
  ['F7 step progress naming another existing pattern', (data) => {
    data.pattern_step_progress![0]!.pattern_id = 'pattern-hedgehog';
  }, true, 'invalid'],
  ['F8 active step of another pattern', (data) => {
    data.pattern_progress![0]!.active_step_id = 'step-hedgehog-0';
  }, true, 'invalid'],
  ['F9 a section with steps at positions 0 and 2', (data) => {
    const step = data.pattern_step!.find((row) => row.id === 'step-hedgehog-1')!;
    step.position = 2;
  }, true, 'invalid'],
  ['F10 a pattern with no section', (data) => {
    data.pattern_section = data.pattern_section!.filter((row) => row.pattern_id !== 'pattern-empty');
  }, true, 'invalid'],
  ['F11 two counters for one pattern', (data) => {
    data.counter!.push({ ...data.counter!.find((row) => row.owner_kind === 'pattern')!, id: 'counter-second', position: 1 });
  }, true, 'invalid'],
  ['F12 source_url javascript:', (data) => {
    data.imported_guide![0]!.source_url = 'javascript:alert(1)';
  }, true, 'invalid'],
  ['F13 video id with the wrong characters', (data) => {
    const guide = data.imported_guide![0]!;
    guide.video_id = 'abc"><scrip';
    guide.source_url = `https://www.youtube.com/watch?v=${guide.video_id as string}`;
  }, true, 'invalid'],
  ['F15 whitespace-only instruction', (data) => {
    data.pattern_step![0]!.instruction = ' \t ';
  }, true, 'invalid'],
  ['F16a schemaVersion 0', (_data, envelope) => {
    envelope.schemaVersion = 0;
  }, true, 'invalid'],
  ['F16b schemaVersion -1', (_data, envelope) => {
    envelope.schemaVersion = -1;
  }, true, 'invalid'],
  ['F16c schemaVersion "4"', (_data, envelope) => {
    envelope.schemaVersion = '4';
  }, true, 'invalid'],
  ['F16d schemaVersion 4.5', (_data, envelope) => {
    envelope.schemaVersion = 4.5;
  }, true, 'invalid'],
  ['an id with a quote in it', (data) => {
    data.counter![0]!.id = "x'; --";
  }, true, 'invalid'],
  ['a negative instant', (data) => {
    data.pattern![0]!.created_at = -1;
  }, true, 'invalid'],
  ['a nested object where a value goes', (data) => {
    data.pattern![0]!.title = { nested: true };
  }, true, 'invalid'],
];

describe('negative fixtures change nothing', () => {
  it.each(NEGATIVE)('%s', async (_id, edit, recompute, reason) => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        edit(envelope.data as unknown as Record<string, Rows>, envelope);
      },
      { recompute },
    );
    const target = seededDatabase();
    const before = dumpDatabase(target.connection);

    expect(await restore(target, text)).toStrictEqual({ ok: false, reason });
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });

  it('F7 control: SQLite alone accepts a step progress row naming another existing pattern, so the invariant is what refuses it', () => {
    const database = populatedDatabase();
    expect(() =>
      database.connection.run(
        "UPDATE pattern_step_progress SET pattern_id = 'pattern-hedgehog' WHERE step_id = 'step-sunrise-0'",
      ),
    ).not.toThrow();
  });

  it('F1 a valid export cut at any of 40 points is damaged, never not-a-backup, and changes nothing', async () => {
    const source = populatedDatabase();
    const text = await backupText(source.connection);
    const target = seededDatabase();
    const before = dumpDatabase(target.connection);
    for (let index = 1; index <= 40; index += 1) {
      const cut = Math.floor((text.length * index) / 41);
      expect(await restore(target, text.slice(0, cut))).toStrictEqual({
        ok: false,
        reason: 'damaged',
      });
    }
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });

  it('F14 a picture address on another host is restored as NULL and counted (n2)', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope.data.imported_guide![0]!.thumbnail_url = 'https://tracker.example/p.png';
      },
      { recompute: true },
    );
    const target = seededDatabase();
    const service = backupServiceOver(target.connection);
    const prepared = await service.prepareRestore(text);
    if (!prepared.ok) throw new Error(prepared.reason);
    expect(prepared.staged.summary.thumbnailsCleared).toBe(1);
    expect(service.commitRestore(prepared.staged).ok).toBe(true);
    expect(
      rows(target.connection, 'SELECT thumbnail_url FROM imported_guide'),
    ).toStrictEqual([{ thumbnail_url: null }]);
  });

  it('F14 control: a YouTube picture address is kept', async () => {
    const source = populatedDatabase();
    const target = seededDatabase();
    await restore(target, await backupText(source.connection));
    expect(
      rows(target.connection, 'SELECT thumbnail_url FROM imported_guide'),
    ).toStrictEqual([{ thumbnail_url: BASELINE.guide.thumbnailUrl }]);
  });
});

describe('R8: bounds (I9)', () => {
  it('a file of exactly 16 MiB restores in under 10 s', async () => {
    const source = createNodeSqliteConnection();
    const { initializeDatabase } = jest.requireActual<typeof import('@/data/sqlite/initializeDatabase')>('@/data/sqlite/initializeDatabase');
    initializeDatabase(source);
    // 200 patterns × 3 sections × 30 steps, half completed, each with a counter.
    for (let p = 0; p < 200; p += 1) {
      source.run(
        'INSERT INTO pattern (id, title, notes, created_at, updated_at) VALUES (?, ?, ?, 1, 2)',
        [`p${p}`, `Pattern ${p}`, 'n'.repeat(200)],
      );
      source.run(
        "INSERT INTO counter (id, owner_kind, pattern_id, label, kind, value, position, created_at, updated_at) VALUES (?, 'pattern', ?, 'Rows', 'row', 3, 0, 1, 2)",
        [`c${p}`, `p${p}`],
      );
      for (let s = 0; s < 3; s += 1) {
        source.run(
          'INSERT INTO pattern_section (id, pattern_id, position, title, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 2)',
          [`p${p}s${s}`, `p${p}`, s, `Section ${s}`],
        );
        for (let t = 0; t < 30; t += 1) {
          const id = `p${p}s${s}t${t}`;
          source.run(
            'INSERT INTO pattern_step (id, pattern_id, section_id, position, instruction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, 2)',
            [id, `p${p}`, `p${p}s${s}`, t, `Work ${t} stitches into the ring and keep going round ${'x'.repeat(120)}`],
          );
          if (t % 2 === 0) {
            source.run(
              'INSERT INTO pattern_step_progress (step_id, pattern_id, completed_at, updated_at) VALUES (?, ?, 5, 5)',
              [id, `p${p}`],
            );
          }
        }
      }
    }
    let text = await backupText(source);
    const bytes = Buffer.byteLength(text, 'utf8');
    expect(bytes).toBeLessThan(MAX_BACKUP_BYTES);
    // Pad one pattern's notes so the file is exactly at the cap.
    text = await editBackup(
      text,
      (envelope) => {
        envelope.data.pattern![0]!.notes = `${'n'.repeat(200)}${'n'.repeat(MAX_BACKUP_BYTES - bytes)}`;
      },
      { recompute: true },
    );
    text = `${text}\n`;
    expect(Buffer.byteLength(text, 'utf8')).toBe(MAX_BACKUP_BYTES);

    const target = seededDatabase();
    const started = performance.now();
    const result = await restore(target, text);
    const elapsed = performance.now() - started;
    expect(result.ok).toBe(true);
    expect(elapsed).toBeLessThan(10_000);
  }, 60_000);
});

/**
 * Fix loop 1 (verify https://github.com/ciaran-slow/MellowMaker/pull/136#pullrequestreview-6289804131):
 * B5 item 1 (the digest left `createdAt` and `appVersion` open), B5 item 2 (no
 * size check inside `prepareRestore`), and the coverage gaps it listed.
 */
describe('fix loop 1: the digest covers the whole envelope', () => {
  it.each([
    ['createdAt', 0],
    ['appVersion', '9.9.9'],
    ['schemaVersion', 3],
    ['formatVersion', 0],
  ] as const)('%s edited with the digest kept is damaged, and changes nothing', async (key, value) => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope[key] = value;
      },
      { recompute: false },
    );
    const target = seededDatabase();
    const before = dumpDatabase(target.connection);
    const result = await restore(target, text);
    expect(result).toStrictEqual({
      ok: false,
      reason: key === 'formatVersion' ? 'invalid' : 'damaged',
    });
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });

  it('the same edit with the digest recomputed restores, and the date shown is the edited one (the digest is not a signature)', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope.createdAt = 0;
      },
      { recompute: true },
    );
    const prepared = await backupServiceOver(seededDatabase().connection).prepareRestore(text);
    if (!prepared.ok) throw new Error(prepared.reason);
    expect(prepared.staged.summary.createdAt).toBe(0);
  });
});

describe('fix loop 1: prepareRestore checks the size itself', () => {
  it('text one byte over 16 MiB is too-large before any scratch database is opened', async () => {
    let opened = 0;
    const target = seededDatabase();
    const service = createBackupService(
      {
        connection: target.connection,
        transaction: createTransactionRunner(target.connection),
        now: () => 1,
        newId: () => 'unused',
      },
      {
        ...testBackupDependencies,
        openScratchConnection: () => {
          opened += 1;
          return testBackupDependencies.openScratchConnection();
        },
      },
    );
    // Two-byte characters: 16 MiB of bytes is half as many characters.
    const text = `${'é'.repeat(MAX_BACKUP_BYTES / 2)}x`;
    expect(await service.prepareRestore(text)).toStrictEqual({ ok: false, reason: 'too-large' });
    expect(opened).toBe(0);
  });
});

describe('fix loop 1: coverage gaps', () => {
  it('n2: a look-alike host that starts with the YouTube host name is cleared', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope.data.imported_guide![0]!.thumbnail_url = 'https://i.ytimg.com.evil.example/p.png';
      },
      { recompute: true },
    );
    const target = seededDatabase();
    const service = backupServiceOver(target.connection);
    const prepared = await service.prepareRestore(text);
    if (!prepared.ok) throw new Error(prepared.reason);
    expect(prepared.staged.summary.thumbnailsCleared).toBe(1);
  });

  async function stagedFromPopulated(target: { connection: SqliteConnection }) {
    const service = backupServiceOver(target.connection);
    const prepared = await service.prepareRestore(
      await backupText(populatedDatabase().connection),
    );
    if (!prepared.ok) throw new Error(prepared.reason);
    return { service, staged: prepared.staged };
  }

  it('the commit refuses rows that break a foreign key even where the connection does not enforce them, and changes nothing', async () => {
    const target = seededDatabase();
    const { service, staged } = await stagedFromPopulated(target);
    const counters = staged.tables.find((table) => table.name === 'counter')!;
    const column = counters.columns.indexOf('pattern_id');
    const dangling = {
      ...staged,
      tables: staged.tables.map((table) =>
        table === counters
          ? {
              ...table,
              rows: table.rows.map((row) =>
                row[column] === null ? row : row.map((value, at) => (at === column ? 'no-such-pattern' : value)),
              ),
            }
          : table,
      ),
    };
    target.connection.execute('PRAGMA foreign_keys = OFF');
    const before = dumpDatabase(target.connection);
    expect(service.commitRestore(dangling)).toStrictEqual({ ok: false, reason: 'write-failed' });
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });

  it('the commit refuses when a table holds a different number of rows than the summary says, and changes nothing', async () => {
    const target = seededDatabase();
    const { service, staged } = await stagedFromPopulated(target);
    const miscounted = {
      ...staged,
      summary: {
        ...staged.summary,
        rows: { ...staged.summary.rows, pattern: (staged.summary.rows.pattern ?? 0) + 1 },
      },
    };
    const before = dumpDatabase(target.connection);
    expect(service.commitRestore(miscounted)).toStrictEqual({ ok: false, reason: 'write-failed' });
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });

  it('every scratch database opened is closed, on success and on a refusal at the load, the invariants and the migration', async () => {
    const source = populatedDatabase();
    const good = await backupText(source.connection);
    const atLoad = await editBackup(good, (envelope) => {
      envelope.data.counter![0]!.value = '7';
    }, { recompute: true });
    const atInvariants = await editBackup(good, (envelope) => {
      envelope.data.pattern_step![1]!.position = 9;
    }, { recompute: true });
    const atMigration = await editBackup(good, (envelope) => {
      envelope.data.pattern_step![0]!.instruction = '';
    }, { recompute: true });

    for (const [text, ok] of [[good, true], [atLoad, false], [atInvariants, false], [atMigration, false]] as const) {
      let opened = 0;
      let closed = 0;
      const target = seededDatabase();
      const service = createBackupService(
        {
          connection: target.connection,
          transaction: createTransactionRunner(target.connection),
          now: () => 1,
          newId: () => 'unused',
        },
        {
          ...testBackupDependencies,
          openScratchConnection: () => {
            opened += 1;
            const scratch = testBackupDependencies.openScratchConnection();
            return {
              ...scratch,
              execute: scratch.execute.bind(scratch),
              run: scratch.run.bind(scratch),
              all: scratch.all.bind(scratch),
              first: scratch.first.bind(scratch),
              close: () => {
                closed += 1;
                scratch.close();
              },
            } as SqliteConnection;
          },
        },
      );
      expect((await service.prepareRestore(text)).ok).toBe(ok);
      expect([opened, closed]).toStrictEqual([1, 1]);
    }
  });

  it('a counts member for a table the data does not hold is damaged', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        envelope.counts.pattern_photo = 0;
      },
      { recompute: false },
    );
    // Recompute the digest only, so the counts edit reaches the key-set check.
    const envelope = JSON.parse(text) as Record<string, unknown>;
    const { digestInput } = jest.requireActual<typeof import('@/data/backup/backupFormat')>('@/data/backup/backupFormat');
    envelope.sha256 = await testBackupDependencies.sha256(digestInput(envelope));
    expect(
      await restore(seededDatabase(), JSON.stringify(envelope, null, 2)),
    ).toStrictEqual({ ok: false, reason: 'damaged' });
  });

  it('the export lists every table’s rows by primary key, whatever order they were written in', async () => {
    const database = seededDatabase();
    for (const id of ['zz-last', 'aa-first', 'mm-middle']) {
      database.connection.run(
        'INSERT INTO pattern (id, title, notes, created_at, updated_at) VALUES (?, ?, NULL, 1, 2)',
        [id, id],
      );
      database.connection.run(
        "INSERT INTO pattern_section (id, pattern_id, position, title, created_at, updated_at) VALUES (?, ?, 0, 'Steps', 1, 2)",
        [`${id}-section`, id],
      );
    }
    const text = await backupText(database.connection);
    const ids = (JSON.parse(text) as { data: { pattern: { id: string }[] } }).data.pattern.map(
      (row) => row.id,
    );
    expect(ids).toStrictEqual([...ids].sort());
    expect(ids.indexOf('aa-first')).toBeLessThan(ids.indexOf('zz-last'));
  });
});

/**
 * Fix loop 2 (re-verify of 60db5dd, non-blocking findings 1 and 2): the two
 * document sentences this loop adds, pinned.
 */
describe('fix loop 2: what the digest does not see, and the export size limit', () => {
  it('a file re-indented, compacted, with CRLF line endings or its top-level members reordered restores the same library', async () => {
    const source = populatedDatabase();
    const text = await backupText(source.connection);
    const envelope = JSON.parse(text) as Record<string, unknown>;
    const reordered = Object.fromEntries(Object.entries(envelope).reverse());
    const variants = [
      JSON.stringify(envelope),
      JSON.stringify(envelope, null, 4),
      text.replace(/\n/g, '\r\n'),
      JSON.stringify(reordered, null, 2),
    ];

    const reference = seededDatabase();
    expect((await restore(reference, text)).ok).toBe(true);
    const expected = libraryDump(reference.connection);
    for (const variant of variants) {
      expect(variant).not.toBe(text);
      const target = seededDatabase();
      expect((await restore(target, variant)).ok).toBe(true);
      expect(libraryDump(target.connection)).toStrictEqual(expected);
    }
  });

  it('a row with its members reordered is damaged: the digest covers the parsed content in its order, not the bytes', async () => {
    const source = populatedDatabase();
    const text = await editBackup(
      await backupText(source.connection),
      (envelope) => {
        const patterns = envelope.data.pattern!;
        patterns[0] = Object.fromEntries(Object.entries(patterns[0]!).reverse());
      },
      { recompute: false },
    );
    const target = seededDatabase();
    const before = dumpDatabase(target.connection);
    expect(await restore(target, text)).toStrictEqual({ ok: false, reason: 'damaged' });
    expect(dumpDatabase(target.connection)).toStrictEqual(before);
  });

  it('a library whose backup would be over 16 MiB is self-check-failed, so no file is saved', async () => {
    const source = populatedDatabase();
    source.connection.run(
      'UPDATE pattern SET notes = ? WHERE id = (SELECT MIN(id) FROM pattern)',
      ['n'.repeat(MAX_BACKUP_BYTES)],
    );
    const result = await backupServiceOver(source.connection).createBackup();
    expect(result).toStrictEqual({ ok: false, reason: 'self-check-failed' });
  });
});
