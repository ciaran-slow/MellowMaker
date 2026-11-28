import type { SqliteConnection } from '@/data/sqlite/sqliteConnection';

/**
 * A schema-version-1 database holding realistic maker data: two patterns with
 * ordered steps and notes, one completed step, an active-step pointer, an
 * imported guide with two timestamped `origin: 'import'` steps and a note, a
 * guide-owned counter, and a pattern counter at seven.
 *
 * Every expected value below is a literal so migration assertions cannot be
 * satisfied by re-deriving them from the schema under test.
 *
 * Every insert names its columns, so this helper is valid unchanged against
 * versions 1, 2, and 3 — extend it rather than forking it per version
 * (architecture §7 rule 8). From version 4 a step must name its section, so the
 * one step insert reads `PRAGMA table_info(pattern_step)` and, when
 * `section_id` exists, first writes each pattern's one "Steps" section with the
 * literal id below (issue #82).
 */
export const BASELINE = {
  patterns: [
    {
      id: 'pattern-sunrise',
      sectionId: 'section-sunrise',
      title: 'Sunrise Blanket',
      notes: 'Hook 5.0 mm, cotton yarn',
      createdAt: 1_699_000_000_000,
      updatedAt: 1_699_000_100_000,
      steps: [
        { id: 'step-sunrise-0', position: 0, instruction: 'Chain 41' },
        {
          id: 'step-sunrise-1',
          position: 1,
          instruction: 'Single crochet in each chain across',
        },
        {
          id: 'step-sunrise-2',
          position: 2,
          instruction: 'Chain 1, turn, and repeat until 40 rows',
        },
      ],
    },
    {
      id: 'pattern-hedgehog',
      sectionId: 'section-hedgehog',
      title: 'Tiny Hedgehog',
      notes: null,
      createdAt: 1_699_000_500_000,
      updatedAt: 1_699_000_600_000,
      steps: [
        { id: 'step-hedgehog-0', position: 0, instruction: 'Magic ring, 6 sc' },
        { id: 'step-hedgehog-1', position: 1, instruction: 'Increase to 12 sc' },
      ],
    },
  ],
  completedStep: {
    stepId: 'step-sunrise-0',
    patternId: 'pattern-sunrise',
    completedAt: 1_699_000_200_000,
  },
  activeStep: {
    patternId: 'pattern-sunrise',
    activeStepId: 'step-sunrise-1',
    updatedAt: 1_699_000_300_000,
  },
  guide: {
    id: 'guide-granny-square',
    videoId: 'mM8Wx2pQ1nA',
    sourceUrl: 'https://www.youtube.com/watch?v=mM8Wx2pQ1nA',
    title: 'Granny square basics',
    creator: 'Mellow Makes',
    thumbnailUrl: 'https://i.ytimg.com/vi/mM8Wx2pQ1nA/hqdefault.jpg',
    notes: 'Follow along slowly the first time',
    metadataSyncedAt: 1_699_000_700_000,
    createdAt: 1_699_000_700_000,
    updatedAt: 1_699_000_700_000,
    step: {
      id: 'guide-step-magic-ring',
      position: 0,
      instruction: 'Make a magic ring and chain three',
      videoOffsetMs: 42_000,
      transcriptExcerpt: 'start with a magic ring, then chain three',
      note: 'Keep the ring loose so it can be pulled tight later',
    },
    /**
     * A second parsed step, so a migration that rebuilds `guide_step` has to
     * carry order, `origin`, offsets, and transcript text across for more than
     * one row (issue #67).
     */
    secondStep: {
      id: 'guide-step-first-round',
      position: 1,
      instruction: 'Chain three and work eleven double crochets into the ring',
      videoOffsetMs: 96_000,
      transcriptExcerpt: 'now chain three, that counts as your first double',
      note: null,
    },
  },
  guideCounter: {
    id: 'counter-granny-rounds',
    guideId: 'guide-granny-square',
    label: 'Rounds',
    kind: 'row',
    value: 3,
    position: 0,
    createdAt: 1_699_000_850_000,
    updatedAt: 1_699_000_950_000,
  },
  counter: {
    id: 'counter-sunrise-rows',
    patternId: 'pattern-sunrise',
    label: 'Rows',
    kind: 'row',
    value: 7,
    position: 0,
    createdAt: 1_699_000_800_000,
    updatedAt: 1_699_000_900_000,
  },
  /**
   * The seed-ledger shapes a migration must carry across (issue #82): a bundled
   * pattern with a live ledger row, a tombstone ledger row whose pattern the
   * maker deleted (`pattern_id IS NULL`), and a zero-step maker pattern. Inserted
   * by `insertSeedLedgerBaseline`, which needs version 2 or later.
   */
  seedLedger: {
    bundled: {
      id: 'pattern-bundled-scarf',
      sectionId: 'section-bundled-scarf',
      title: 'Simple Scarf',
      notes: 'A bundled starter',
      createdAt: 1_698_000_000_000,
      updatedAt: 1_698_000_000_000,
      steps: [
        { id: 'step-scarf-0', position: 0, instruction: 'Chain 20' },
        { id: 'step-scarf-1', position: 1, instruction: 'Half double crochet across' },
      ],
    },
    liveRow: {
      slug: 'simple-scarf',
      patternId: 'pattern-bundled-scarf',
      seedVersion: 1,
      seededAt: 1_698_000_000_500,
    },
    tombstoneRow: {
      slug: 'granny-square',
      seedVersion: 1,
      seededAt: 1_698_000_000_500,
    },
    empty: {
      id: 'pattern-empty',
      sectionId: 'section-empty',
      title: 'Not started yet',
      createdAt: 1_699_001_000_000,
      updatedAt: 1_699_001_100_000,
    },
  },
} as const;

/** True once `pattern_step` carries a section key (schema version 4). */
function stepsHaveSections(connection: SqliteConnection): boolean {
  return connection
    .all<{ readonly name: string }>('PRAGMA table_info(pattern_step)')
    .some((column) => column.name === 'section_id');
}

interface BaselineStepsOwner {
  readonly id: string;
  readonly sectionId: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly steps: readonly {
    readonly id: string;
    readonly position: number;
    readonly instruction: string;
  }[];
}

/**
 * The one version-aware step insert: before version 4 it names the six
 * original columns; from version 4 it writes the pattern's "Steps" section
 * first and names `section_id` too.
 */
function insertBaselineSteps(
  connection: SqliteConnection,
  owner: BaselineStepsOwner,
): void {
  if (!stepsHaveSections(connection)) {
    for (const step of owner.steps) {
      connection.run(
        'INSERT INTO pattern_step (id, pattern_id, position, instruction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [
          step.id,
          owner.id,
          step.position,
          step.instruction,
          owner.createdAt,
          owner.updatedAt,
        ],
      );
    }

    return;
  }

  connection.run(
    'INSERT INTO pattern_section (id, pattern_id, position, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [owner.sectionId, owner.id, 0, 'Steps', owner.createdAt, owner.updatedAt],
  );
  for (const step of owner.steps) {
    connection.run(
      'INSERT INTO pattern_step (id, pattern_id, section_id, position, instruction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [
        step.id,
        owner.id,
        owner.sectionId,
        step.position,
        step.instruction,
        owner.createdAt,
        owner.updatedAt,
      ],
    );
  }
}

/**
 * Adds `BASELINE.seedLedger` — a bundled pattern with two steps and its live
 * ledger row, a tombstone ledger row, and a zero-step pattern — to a database
 * at version 2 or later.
 */
export function insertSeedLedgerBaseline(connection: SqliteConnection): void {
  const { bundled, empty, liveRow, tombstoneRow } = BASELINE.seedLedger;

  connection.run(
    "INSERT INTO pattern (id, title, notes, created_at, updated_at, origin) VALUES (?, ?, ?, ?, ?, 'bundled')",
    [bundled.id, bundled.title, bundled.notes, bundled.createdAt, bundled.updatedAt],
  );
  insertBaselineSteps(connection, bundled);

  connection.run(
    "INSERT INTO pattern (id, title, notes, created_at, updated_at, origin) VALUES (?, ?, NULL, ?, ?, 'user')",
    [empty.id, empty.title, empty.createdAt, empty.updatedAt],
  );
  insertBaselineSteps(connection, { ...empty, steps: [] });

  connection.run(
    'INSERT INTO pattern_seed_state (slug, pattern_id, seed_version, seeded_at) VALUES (?, ?, ?, ?)',
    [liveRow.slug, liveRow.patternId, liveRow.seedVersion, liveRow.seededAt],
  );
  connection.run(
    'INSERT INTO pattern_seed_state (slug, pattern_id, seed_version, seeded_at) VALUES (?, NULL, ?, ?)',
    [tombstoneRow.slug, tombstoneRow.seedVersion, tombstoneRow.seededAt],
  );
}

export function insertPopulatedBaseline(connection: SqliteConnection): void {
  for (const pattern of BASELINE.patterns) {
    connection.run(
      'INSERT INTO pattern (id, title, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
      [
        pattern.id,
        pattern.title,
        pattern.notes,
        pattern.createdAt,
        pattern.updatedAt,
      ],
    );

    insertBaselineSteps(connection, pattern);
  }

  connection.run(
    'INSERT INTO pattern_step_progress (step_id, pattern_id, completed_at, updated_at) VALUES (?, ?, ?, ?)',
    [
      BASELINE.completedStep.stepId,
      BASELINE.completedStep.patternId,
      BASELINE.completedStep.completedAt,
      BASELINE.completedStep.completedAt,
    ],
  );

  connection.run(
    'INSERT INTO pattern_progress (pattern_id, active_step_id, updated_at) VALUES (?, ?, ?)',
    [
      BASELINE.activeStep.patternId,
      BASELINE.activeStep.activeStepId,
      BASELINE.activeStep.updatedAt,
    ],
  );

  connection.run(
    `INSERT INTO imported_guide (id, video_id, source_url, title, creator, thumbnail_url, notes, metadata_synced_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      BASELINE.guide.id,
      BASELINE.guide.videoId,
      BASELINE.guide.sourceUrl,
      BASELINE.guide.title,
      BASELINE.guide.creator,
      BASELINE.guide.thumbnailUrl,
      BASELINE.guide.notes,
      BASELINE.guide.metadataSyncedAt,
      BASELINE.guide.createdAt,
      BASELINE.guide.updatedAt,
    ],
  );

  connection.run(
    `INSERT INTO guide_step (id, guide_id, position, instruction, video_offset_ms, transcript_excerpt, note, completed_at, origin, user_modified_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      BASELINE.guide.step.id,
      BASELINE.guide.id,
      BASELINE.guide.step.position,
      BASELINE.guide.step.instruction,
      BASELINE.guide.step.videoOffsetMs,
      BASELINE.guide.step.transcriptExcerpt,
      BASELINE.guide.step.note,
      null,
      'import',
      null,
      BASELINE.guide.createdAt,
      BASELINE.guide.updatedAt,
    ],
  );

  connection.run(
    `INSERT INTO guide_step (id, guide_id, position, instruction, video_offset_ms, transcript_excerpt, note, completed_at, origin, user_modified_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      BASELINE.guide.secondStep.id,
      BASELINE.guide.id,
      BASELINE.guide.secondStep.position,
      BASELINE.guide.secondStep.instruction,
      BASELINE.guide.secondStep.videoOffsetMs,
      BASELINE.guide.secondStep.transcriptExcerpt,
      BASELINE.guide.secondStep.note,
      null,
      'import',
      null,
      BASELINE.guide.createdAt,
      BASELINE.guide.updatedAt,
    ],
  );

  connection.run(
    `INSERT INTO counter (id, owner_kind, pattern_id, guide_id, label, kind, value, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      BASELINE.guideCounter.id,
      'guide',
      null,
      BASELINE.guideCounter.guideId,
      BASELINE.guideCounter.label,
      BASELINE.guideCounter.kind,
      BASELINE.guideCounter.value,
      BASELINE.guideCounter.position,
      BASELINE.guideCounter.createdAt,
      BASELINE.guideCounter.updatedAt,
    ],
  );

  connection.run(
    `INSERT INTO counter (id, owner_kind, pattern_id, guide_id, label, kind, value, position, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      BASELINE.counter.id,
      'pattern',
      BASELINE.counter.patternId,
      null,
      BASELINE.counter.label,
      BASELINE.counter.kind,
      BASELINE.counter.value,
      BASELINE.counter.position,
      BASELINE.counter.createdAt,
      BASELINE.counter.updatedAt,
    ],
  );
}
