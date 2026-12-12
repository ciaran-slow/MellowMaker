/** @jest-environment node */

import { LATEST_SCHEMA_VERSION } from '@/data/sqlite/migrations';
import type { SqliteConnection } from '@/data/sqlite/sqliteConnection';

import {
  backupServiceOver,
  backupText,
  dumpDatabase,
  editBackup,
  libraryDump,
  olderDatabase,
  seededDatabase,
} from './support/backupFixtures';
import { createTestDatabase } from './support/sqliteHarness';

/**
 * Issue #123, plan §6.1 PT1–PT4. A seeded generator; each property runs at
 * least 200 cases and names the failing seed. **Every oracle reads only the
 * input and the output**: the independent dumper's view of the databases and
 * the outcome kind. None reads the module's table list or internal reasons.
 *
 * Negated cues the library generator draws (each a branch below): a pattern
 * whose sections are all empty, a guide with no counter, a pattern with
 * progress but no active pointer, a ledger row with `pattern_id NULL`, a
 * completed step that is not the active one, a file with and without a BOM,
 * and `notes` both `NULL` and `""`.
 */

const CASES = 200;
const OUTCOMES = [
  'restored',
  'too-large',
  'unreadable',
  'not-a-backup',
  'damaged',
  'newer',
  'invalid',
  'write-failed',
];

function generator(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (max: number) => Math.floor(next() * max);
  const pick = <T,>(list: readonly T[]): T => list[int(list.length)]!;
  return { next, int, pick, chance: (p: number) => next() < p };
}

type Generator = ReturnType<typeof generator>;

/** Text drawn from SQL and JSON metacharacters and awkward Unicode (PT3). */
const FRAGMENTS = [
  "'",
  '"',
  ';',
  '--',
  '/*',
  '%',
  '_',
  '\\',
  '\\u0000',
  '\u0000',
  '\ud800',
  '\udfff',
  '\n',
  '\t',
  ' ',
  '﻿',
  '🧶',
  'é',
  '​',
  'Chain',
  ' sc ',
  '{"format":"mellowmaker-backup"}',
  'DROP TABLE pattern',
];

function text(g: Generator, minimum = 1): string {
  let value = 'a';
  const length = minimum + g.int(6);
  for (let index = 0; index < length; index += 1) {
    value += g.pick(FRAGMENTS);
  }
  return value;
}

const VIDEO_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';

/** Inserts a valid generated library into a fresh latest-schema database. */
function generateLibrary(g: Generator, { foreignThumbnails = false } = {}) {
  const database = createTestDatabase();
  const { connection } = database;
  const instant = () => 1_700_000_000_000 + g.int(1_000_000);
  const patterns = g.int(4);
  for (let p = 0; p < patterns; p += 1) {
    const id = `p${p}`;
    const notes = g.pick([null, '', text(g)]);
    connection.run(
      'INSERT INTO pattern (id, title, notes, created_at, updated_at, origin) VALUES (?, ?, ?, ?, ?, ?)',
      [id, text(g), notes, instant(), instant(), g.pick(['user', 'bundled'])],
    );
    const sections = 1 + g.int(3);
    const allEmpty = g.chance(0.2);
    const steps: string[] = [];
    for (let s = 0; s < sections; s += 1) {
      connection.run(
        'INSERT INTO pattern_section (id, pattern_id, position, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [`${id}s${s}`, id, s, text(g), instant(), instant()],
      );
      const count = allEmpty ? 0 : g.int(4);
      for (let t = 0; t < count; t += 1) {
        const stepId = `${id}s${s}t${t}`;
        steps.push(stepId);
        connection.run(
          'INSERT INTO pattern_step (id, pattern_id, section_id, position, instruction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [stepId, id, `${id}s${s}`, t, text(g), instant(), instant()],
        );
      }
    }
    for (const stepId of steps) {
      if (g.chance(0.4)) {
        connection.run(
          'INSERT INTO pattern_step_progress (step_id, pattern_id, completed_at, updated_at) VALUES (?, ?, ?, ?)',
          [stepId, id, g.pick([null, instant()]), instant()],
        );
      }
    }
    if (g.chance(0.5)) {
      // Progress with or without an active pointer; the pointer need not be a
      // completed step.
      const active = steps.length > 0 && g.chance(0.6) ? g.pick(steps) : null;
      connection.run(
        'INSERT INTO pattern_progress (pattern_id, active_step_id, updated_at) VALUES (?, ?, ?)',
        [id, active, instant()],
      );
    }
    if (g.chance(0.5)) {
      connection.run(
        "INSERT INTO counter (id, owner_kind, pattern_id, guide_id, label, kind, value, position, created_at, updated_at) VALUES (?, 'pattern', ?, NULL, ?, ?, ?, 0, ?, ?)",
        [`c${id}`, id, text(g), g.pick(['row', 'stitch', 'custom']), g.int(500), instant(), instant()],
      );
    }
    if (g.chance(0.4)) {
      connection.run(
        'INSERT INTO pattern_seed_state (slug, pattern_id, seed_version, seeded_at) VALUES (?, ?, 1, ?)',
        [`slug-${p}`, g.chance(0.5) ? id : null, instant()],
      );
    }
  }
  const guides = g.int(3);
  for (let q = 0; q < guides; q += 1) {
    const id = `g${q}`;
    let videoId = '';
    for (let index = 0; index < 11; index += 1) videoId += g.pick([...VIDEO_CHARS]);
    videoId = `${q}${videoId.slice(1)}`;
    const thumbnail = foreignThumbnails
      ? `https://elsewhere.example/${q}.png`
      : g.pick([null, `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`]);
    connection.run(
      'INSERT INTO imported_guide (id, video_id, source_url, title, creator, thumbnail_url, notes, metadata_synced_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, videoId, `https://www.youtube.com/watch?v=${videoId}`, text(g), g.pick([null, text(g)]), thumbnail, g.pick([null, '', text(g)]), g.pick([null, instant()]), instant(), instant()],
    );
    const count = g.int(4);
    for (let t = 0; t < count; t += 1) {
      connection.run(
        'INSERT INTO guide_step (id, guide_id, position, instruction, video_offset_ms, transcript_excerpt, note, completed_at, origin, user_modified_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [`${id}t${t}`, id, t, text(g), g.pick([null, g.int(600_000)]), g.pick([null, text(g)]), g.pick([null, text(g)]), g.pick([null, instant()]), g.pick(['import', 'user']), g.pick([null, instant()]), instant(), instant()],
      );
    }
    if (g.chance(0.5)) {
      connection.run(
        "INSERT INTO counter (id, owner_kind, pattern_id, guide_id, label, kind, value, position, created_at, updated_at) VALUES (?, 'guide', NULL, ?, ?, 'row', ?, 0, ?, ?)",
        [`c${id}`, id, text(g), g.int(50), instant(), instant()],
      );
    }
  }
  return database;
}

async function restoreInto(connection: SqliteConnection, text: string) {
  const service = backupServiceOver(connection);
  const prepared = await service.prepareRestore(text);
  if (!prepared.ok) return prepared.reason;
  const committed = service.commitRestore(prepared.staged);
  return committed.ok ? 'restored' : committed.reason;
}

type Corruption = (g: Generator, text: string) => Promise<string> | string;

function mutateRow(
  g: Generator,
  text: string,
  change: (row: Record<string, unknown>, table: string) => void,
  recompute: boolean,
) {
  return editBackup(
    text,
    (envelope) => {
      const tables = Object.keys(envelope.data).filter(
        (table) => envelope.data[table]!.length > 0,
      );
      if (tables.length === 0) return;
      const table = g.pick(tables);
      const row = g.pick(envelope.data[table]!);
      change(row, table);
    },
    { recompute },
  );
}

const CORRUPTIONS: readonly [string, (recompute: boolean) => Corruption][] = [
  ['truncate', () => (g, t) => t.slice(0, g.int(t.length))],
  ['flip a byte', () => (g, t) => {
    const at = g.int(t.length);
    return `${t.slice(0, at)}${String.fromCharCode(t.charCodeAt(at) ^ (1 + g.int(127)))}${t.slice(at + 1)}`;
  }],
  ['delete a key', (r) => (g, t) => mutateRow(g, t, (row) => {
    delete row[g.pick(Object.keys(row))];
  }, r)],
  ['add a key', (r) => (g, t) => mutateRow(g, t, (row) => {
    row[g.pick(['extra', 'colour', 'constructor'])] = 1;
  }, r)],
  ['insert __proto__', (r) => (g, t) => mutateRow(g, t, (row) => {
    Object.defineProperty(row, '__proto__', { value: { polluted: 1 }, enumerable: true, configurable: true, writable: true });
  }, r)],
  ['change a type', (r) => (g, t) => mutateRow(g, t, (row) => {
    const key = g.pick(Object.keys(row));
    row[key] = typeof row[key] === 'number' ? String(row[key]) : 7.5;
  }, r)],
  ['nest an object', (r) => (g, t) => mutateRow(g, t, (row) => {
    row[g.pick(Object.keys(row))] = { nested: [1] };
  }, r)],
  ['shift a position', (r) => (g, t) => mutateRow(g, t, (row) => {
    if ('position' in row) row.position = (row.position as number) + 1 + g.int(3);
  }, r)],
  ['duplicate a row', (r) => (g, t) => editBackup(t, (envelope) => {
    const tables = Object.keys(envelope.data).filter((table) => envelope.data[table]!.length > 0);
    if (tables.length === 0) return;
    const rows = envelope.data[g.pick(tables)]!;
    rows.push({ ...g.pick(rows) });
  }, { recompute: r })],
  ['swap two ids', (r) => (g, t) => editBackup(t, (envelope) => {
    const rows = [...(envelope.data.pattern ?? [])];
    if (rows.length < 2) return;
    const a = rows[0]!;
    const b = rows[1]!;
    [a.id, b.id] = [b.id, a.id];
  }, { recompute: r })],
  ['a foreign reference', (r) => (g, t) => mutateRow(g, t, (row) => {
    const key = Object.keys(row).find((column) => column.endsWith('_id') && column !== 'video_id');
    if (key !== undefined) row[key] = `missing-${g.int(9)}`;
  }, r)],
];

describe('PT1 (I1/I2): a corrupted file returns a closed outcome and, unless restored, changes nothing', () => {
  it(`holds for ${CASES} generated libraries × corruptions`, async () => {
    for (let seed = 1; seed <= CASES; seed += 1) {
      const g = generator(seed);
      const source = generateLibrary(g);
      const valid = await backupText(source.connection);
      const [name, make] = CORRUPTIONS[seed % CORRUPTIONS.length]!;
      const recompute = seed % 2 === 0;
      const corrupted = await make(recompute)(g, valid);
      const target = seededDatabase();
      const before = dumpDatabase(target.connection);

      let outcome: string;
      try {
        outcome = await restoreInto(target.connection, corrupted);
      } catch (error) {
        throw new Error(`seed ${seed} (${name}, recompute ${recompute}) threw: ${String(error)}`);
      }
      if (!OUTCOMES.includes(outcome)) {
        throw new Error(`seed ${seed} (${name}): unknown outcome ${outcome}`);
      }
      if (outcome !== 'restored') {
        const after = dumpDatabase(target.connection);
        if (JSON.stringify(after) !== JSON.stringify(before)) {
          throw new Error(`seed ${seed} (${name}, recompute ${recompute}): ${outcome} but the database changed`);
        }
      }
    }
  }, 120_000);
});

describe('PT2 (I5/I7) and PT3 (I3): a valid library restores losslessly', () => {
  it(`holds for ${CASES} generated libraries, with and without a BOM`, async () => {
    for (let seed = 1; seed <= CASES; seed += 1) {
      const g = generator(10_000 + seed);
      const source = generateLibrary(g);
      const text = await backupText(source.connection);
      const target = seededDatabase();
      const schemaBefore = JSON.stringify(
        target.connection.all('SELECT type, name, sql FROM sqlite_master ORDER BY name'),
      );
      const outcome = await restoreInto(target.connection, seed % 2 === 0 ? `﻿${text}` : text);
      if (outcome !== 'restored') {
        throw new Error(`seed ${10_000 + seed}: ${outcome}`);
      }
      expect(libraryDump(target.connection)).toStrictEqual(libraryDump(source.connection));
      expect(
        JSON.stringify(target.connection.all('SELECT type, name, sql FROM sqlite_master ORDER BY name')),
      ).toBe(schemaBefore);
    }
  }, 120_000);

  it('the labelled arm: a picture address on another host is the only difference, and it becomes NULL (n2)', async () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const g = generator(20_000 + seed);
      const source = generateLibrary(g, { foreignThumbnails: true });
      const target = seededDatabase();
      expect(await restoreInto(target.connection, await backupText(source.connection))).toBe('restored');
      source.connection.run('UPDATE imported_guide SET thumbnail_url = NULL');
      expect(libraryDump(target.connection)).toStrictEqual(libraryDump(source.connection));
    }
  });
});

describe('PT4 (I6): schema versions', () => {
  it('above the latest is always newer; in range a valid file always restores', async () => {
    const g = generator(30_000);
    for (let index = 0; index < CASES; index += 1) {
      const version = 1 + g.int(LATEST_SCHEMA_VERSION);
      const valid = await backupText(olderDatabase(version));
      const target = seededDatabase();
      expect(await restoreInto(target.connection, valid)).toBe('restored');

      const newer = await editBackup(
        valid,
        (envelope) => {
          envelope.schemaVersion = LATEST_SCHEMA_VERSION + 1 + g.int(1000);
        },
        { recompute: g.chance(0.5) },
      );
      const again = seededDatabase();
      const before = dumpDatabase(again.connection);
      expect(await restoreInto(again.connection, newer)).toBe('newer');
      expect(dumpDatabase(again.connection)).toStrictEqual(before);
    }
  }, 120_000);
});
