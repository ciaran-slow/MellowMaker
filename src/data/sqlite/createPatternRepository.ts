import {
  DEFAULT_SECTION_TITLE,
  ungroupTarget,
} from '@/domain/patterns/patternSections';

import { resolvePage } from '../contracts/page';
import type {
  CreatePatternInput,
  CreatePatternWithSectionsInput,
  PatternEditsInput,
  PatternOrigin,
  PatternRepository,
  PatternSection,
  PatternStep,
  PatternSummary,
  PatternWithSteps,
  SeedPatternResult,
  UpdatePatternInput,
} from '../contracts/patternRepository';
import {
  POSITION_OFFSET,
  reorderPositions,
  type ReorderStatements,
} from './reorderPositions';
import type { RepositoryContext } from './repositoryContext';
import type { TransactionRunner } from './transaction';
import { withStepInstructionGuard } from './writeErrors';

interface PatternRow {
  readonly id: string;
  readonly title: string;
  readonly notes: string | null;
  readonly created_at: number;
  readonly updated_at: number;
  readonly origin: PatternOrigin;
}

interface PatternSectionRow {
  readonly id: string;
  readonly pattern_id: string;
  readonly position: number;
  readonly title: string;
  readonly created_at: number;
  readonly updated_at: number;
}

interface PatternStepRow {
  readonly id: string;
  readonly pattern_id: string;
  readonly section_id: string;
  readonly position: number;
  readonly instruction: string;
  readonly created_at: number;
  readonly updated_at: number;
}

interface StepParentRow {
  readonly pattern_id: string;
  readonly section_id: string;
}

const SELECT_PATTERN =
  'SELECT id, title, notes, created_at, updated_at, origin FROM pattern WHERE id = ?';
const LIST_PATTERNS =
  'SELECT id, title, notes, created_at, updated_at, origin FROM pattern ORDER BY updated_at DESC, id ASC LIMIT ? OFFSET ?';
const SELECT_SECTIONS =
  'SELECT id, pattern_id, position, title, created_at, updated_at FROM pattern_section WHERE pattern_id = ? ORDER BY position ASC, id ASC';
const SELECT_SECTION =
  'SELECT id, pattern_id, position, title, created_at, updated_at FROM pattern_section WHERE id = ?';
const SELECT_SECTION_COUNT =
  'SELECT COUNT(*) AS total FROM pattern_section WHERE pattern_id = ?';
// Reading order. Driven from the section so both lookups use the tables' own
// `UNIQUE` autoindexes and the ORDER BY needs no temporary B-tree.
const SELECT_STEPS = `SELECT step.id, step.pattern_id, step.section_id, step.position,
    step.instruction, step.created_at, step.updated_at
  FROM pattern_section AS section
  JOIN pattern_step AS step ON step.section_id = section.id
  WHERE section.pattern_id = ?
  ORDER BY section.position ASC, step.position ASC, step.id ASC`;
const SELECT_SECTION_STEP_IDS =
  'SELECT id FROM pattern_step WHERE section_id = ? ORDER BY position ASC, id ASC';
const SELECT_SECTION_STEP_COUNT =
  'SELECT COUNT(*) AS total FROM pattern_step WHERE section_id = ?';
const SELECT_STEP_PARENT =
  'SELECT pattern_id, section_id FROM pattern_step WHERE id = ?';
// `origin` is named rather than left to the column default: which provenance a
// write intends belongs in the SQL, not in a schema fallback.
const INSERT_PATTERN =
  "INSERT INTO pattern (id, title, notes, created_at, updated_at, origin) VALUES (?, ?, ?, ?, ?, 'user')";
const INSERT_SEEDED_PATTERN =
  "INSERT INTO pattern (id, title, notes, created_at, updated_at, origin) VALUES (?, ?, ?, ?, ?, 'bundled')";
// The launch guard reads the ledger, never the pattern rows: a maker who deleted
// every bundled pattern must not look like a maker who has never been seeded.
const SELECT_APPLIED_PATTERN_SEED_VERSION =
  'SELECT MAX(seed_version) AS version FROM pattern_seed_state';
const SELECT_SEEDED_SLUG = 'SELECT slug FROM pattern_seed_state WHERE slug = ?';
const SELECT_RECENCY_ANCHOR = 'SELECT MIN(updated_at) AS anchor FROM pattern';
const INSERT_SEED_LEDGER_ROW =
  'INSERT INTO pattern_seed_state (slug, pattern_id, seed_version, seeded_at) VALUES (?, ?, ?, ?)';
const STAMP_SEED_LEDGER_VERSION =
  'UPDATE pattern_seed_state SET seed_version = ?';
const INSERT_SECTION =
  'INSERT INTO pattern_section (id, pattern_id, position, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)';
const INSERT_STEP =
  'INSERT INTO pattern_step (id, pattern_id, section_id, position, instruction, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)';
// Derives `pattern_id` from the section rather than trusting the caller
// (architecture §6 "Cross-parent references").
const INSERT_STEP_INTO_SECTION =
  'INSERT INTO pattern_step (id, pattern_id, section_id, position, instruction, created_at, updated_at) SELECT ?, pattern_id, id, ?, ?, ?, ? FROM pattern_section WHERE id = ?';
const UPDATE_PATTERN_DETAILS =
  'UPDATE pattern SET title = ?, notes = ?, updated_at = ? WHERE id = ?';
const UPDATE_SECTION_TITLE =
  'UPDATE pattern_section SET title = ?, updated_at = ? WHERE id = ?';
const UPDATE_STEP_INSTRUCTION =
  'UPDATE pattern_step SET instruction = ?, updated_at = ? WHERE id = ?';
// Parks steps in a section above every row the following two-pass reorders will
// offset. `reorderPositions` lifts rows into `[POSITION_OFFSET,
// 2 * POSITION_OFFSET)`, so a step parked at `position + POSITION_OFFSET` can
// collide with one of them depending on the order SQLite scans the rows in
// (measured, issue #82). Parked at `position + 2 * POSITION_OFFSET` it cannot.
const PARK_STEP_IN_SECTION =
  'UPDATE pattern_step SET section_id = ?, position = position + ?, updated_at = ? WHERE id = ?';
const PARK_SECTION_STEPS_IN_SECTION =
  'UPDATE pattern_step SET section_id = ?, position = position + ?, updated_at = ? WHERE section_id = ?';
// Derives the parent from the step so a caller can never bump the wrong pattern.
const TOUCH_PATTERN_OF_STEP =
  'UPDATE pattern SET updated_at = ? WHERE id = (SELECT pattern_id FROM pattern_step WHERE id = ?)';
const TOUCH_PATTERN = 'UPDATE pattern SET updated_at = ? WHERE id = ?';
const DELETE_STEP = 'DELETE FROM pattern_step WHERE id = ?';
const DELETE_SECTION = 'DELETE FROM pattern_section WHERE id = ?';
const DELETE_PATTERN_STEPS = 'DELETE FROM pattern_step WHERE pattern_id = ?';
const DELETE_PATTERN = 'DELETE FROM pattern WHERE id = ?';

const PARKED_POSITION_OFFSET = 2 * POSITION_OFFSET;

/** Steps are ordered within their section: `UNIQUE (section_id, position)`. */
const SECTION_STEP_REORDER: ReorderStatements = {
  offsetPositions:
    'UPDATE pattern_step SET position = position + ? WHERE section_id = ?',
  setPosition:
    'UPDATE pattern_step SET position = ?, updated_at = ? WHERE id = ? AND section_id = ?',
};

/** Sections are ordered within their pattern: `UNIQUE (pattern_id, position)`. */
const SECTION_REORDER: ReorderStatements = {
  offsetPositions:
    'UPDATE pattern_section SET position = position + ? WHERE pattern_id = ?',
  setPosition:
    'UPDATE pattern_section SET position = ?, updated_at = ? WHERE id = ? AND pattern_id = ?',
};

const LAST_SECTION_MESSAGE = 'A pattern keeps at least one section.';

/** True when `requested` lists exactly the members of `current`, once each. */
function isExactMembership(
  current: readonly string[],
  requested: readonly string[],
): boolean {
  const requestedSet = new Set(requested);

  return (
    requestedSet.size === requested.length &&
    current.length === requested.length &&
    current.every((id) => requestedSet.has(id))
  );
}

// Shared by the list and the detail read so their row mapping cannot drift.
function toSummary(row: PatternRow): PatternSummary {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    origin: row.origin,
  };
}

function toSection(row: PatternSectionRow): PatternSection {
  return {
    id: row.id,
    patternId: row.pattern_id,
    position: row.position,
    title: row.title,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toStep(row: PatternStepRow): PatternStep {
  return {
    id: row.id,
    patternId: row.pattern_id,
    sectionId: row.section_id,
    position: row.position,
    instruction: row.instruction,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createPatternRepository({
  connection,
  transaction,
  now,
  newId,
}: RepositoryContext): PatternRepository {
  // Used by exactly the six methods that write an `instruction`
  // (`createPattern`, `createPatternWithSections`, `addStepToSection`,
  // `editStep`, `savePatternEdits`, `insertSeededPatterns`).
  // The guard sits *outside* the transaction runner, so a refusal rolls the
  // whole write back before the typed `DatabaseError('empty-step-instruction')`
  // escapes. The section writes, reorders, moves and deletes keep the plain
  // runner because none of them touches `instruction`.
  const guardedTransaction: TransactionRunner = (work) =>
    withStepInstructionGuard(() => transaction(work));

  function read(id: string): PatternWithSteps | undefined {
    const pattern = connection.first<PatternRow>(SELECT_PATTERN, [id]);
    if (pattern === undefined) {
      return undefined;
    }

    return {
      pattern: toSummary(pattern),
      sections: connection
        .all<PatternSectionRow>(SELECT_SECTIONS, [id])
        .map(toSection),
      steps: connection.all<PatternStepRow>(SELECT_STEPS, [id]).map(toStep),
    };
  }

  function sectionStepIds(sectionId: string): string[] {
    return connection
      .all<{ readonly id: string }>(SELECT_SECTION_STEP_IDS, [sectionId])
      .map((row) => row.id);
  }

  function sectionIdsOf(patternId: string): string[] {
    return connection
      .all<PatternSectionRow>(SELECT_SECTIONS, [patternId])
      .map((row) => row.id);
  }

  function readSection(sectionId: string): PatternSectionRow | undefined {
    return connection.first<PatternSectionRow>(SELECT_SECTION, [sectionId]);
  }

  /** A seeded pattern's one section; every step it is seeded with goes here. */
  function insertDefaultSection(patternId: string, at: number): string {
    const sectionId = newId();
    connection.run(INSERT_SECTION, [
      sectionId,
      patternId,
      0,
      DEFAULT_SECTION_TITLE,
      at,
      at,
    ]);

    return sectionId;
  }

  /**
   * The one write path for a new pattern (issue #93): the pattern, every
   * section and every step in one guarded transaction.
   */
  function createWithSections(
    input: CreatePatternWithSectionsInput,
  ): PatternWithSteps {
    if (input.sections.length === 0) {
      // Refused before the transaction opens, so not one statement runs.
      throw new Error('A pattern is created with at least one section.');
    }

    return guardedTransaction(() => {
      // One instant for every row, so the pattern, its sections and its steps
      // read as one write.
      const writtenAt = now();
      const patternId = newId();

      connection.run(INSERT_PATTERN, [
        patternId,
        input.title,
        input.notes ?? null,
        writtenAt,
        writtenAt,
      ]);

      input.sections.forEach((section, sectionPosition) => {
        const sectionId = newId();
        connection.run(INSERT_SECTION, [
          sectionId,
          patternId,
          sectionPosition,
          section.title,
          writtenAt,
          writtenAt,
        ]);
        section.steps.forEach((instruction, position) => {
          connection.run(INSERT_STEP, [
            newId(),
            patternId,
            sectionId,
            position,
            instruction,
            writtenAt,
            writtenAt,
          ]);
        });
      });

      const created = read(patternId);
      if (created === undefined) {
        throw new Error('A pattern was written but could not be read back.');
      }

      return created;
    });
  }

  return {
    createPattern(input: CreatePatternInput): PatternWithSteps {
      // One write path for a new pattern: a flat create is a create with one
      // `DEFAULT_SECTION_TITLE` section holding every step (issue #93).
      return createWithSections({
        title: input.title,
        ...(input.notes === undefined ? {} : { notes: input.notes }),
        sections: [{ title: DEFAULT_SECTION_TITLE, steps: input.steps }],
      });
    },

    createPatternWithSections(input) {
      return createWithSections(input);
    },

    listPatterns(page) {
      const { limit, offset } = resolvePage(page);

      return connection
        .all<PatternRow>(LIST_PATTERNS, [limit, offset])
        .map(toSummary);
    },

    getPatternWithSteps(id) {
      return read(id);
    },

    updatePattern(input: UpdatePatternInput): PatternSummary {
      const writtenAt = now();
      connection.run(UPDATE_PATTERN_DETAILS, [
        input.title,
        input.notes ?? null,
        writtenAt,
        input.id,
      ]);

      const row = connection.first<PatternRow>(SELECT_PATTERN, [input.id]);
      if (row === undefined) {
        throw new Error('No pattern carries the id passed to updatePattern.');
      }

      return toSummary(row);
    },

    savePatternEdits(input: PatternEditsInput): PatternSummary {
      return guardedTransaction(() => {
        if (connection.first<PatternRow>(SELECT_PATTERN, [input.id]) === undefined) {
          throw new Error('No pattern carries the id passed to savePatternEdits.');
        }

        // One instant for every row this Save touches.
        const writtenAt = now();
        const ownSection = (sectionId: string) => {
          const section = readSection(sectionId);
          if (section === undefined || section.pattern_id !== input.id) {
            throw new Error(
              'savePatternEdits was given a section that is not part of this pattern.',
            );
          }

          return section;
        };

        for (const { sectionId, title } of input.sectionTitles) {
          ownSection(sectionId);
          connection.run(UPDATE_SECTION_TITLE, [title, writtenAt, sectionId]);
        }

        for (const { stepId, instruction } of input.stepInstructions) {
          const parent = connection.first<StepParentRow>(SELECT_STEP_PARENT, [
            stepId,
          ]);
          if (parent === undefined || parent.pattern_id !== input.id) {
            throw new Error(
              'savePatternEdits was given a step that is not part of this pattern.',
            );
          }
          connection.run(UPDATE_STEP_INSTRUCTION, [instruction, writtenAt, stepId]);
        }

        for (const { sectionId, instruction } of input.addSteps) {
          ownSection(sectionId);
          // Contiguous from zero within the section (see deleteStep), so the
          // count is the next free position.
          const position =
            connection.first<{ readonly total: number }>(
              SELECT_SECTION_STEP_COUNT,
              [sectionId],
            )?.total ?? 0;
          connection.run(INSERT_STEP_INTO_SECTION, [
            newId(),
            position,
            instruction,
            writtenAt,
            writtenAt,
            sectionId,
          ]);
        }

        for (const title of input.addSections) {
          const position =
            connection.first<{ readonly total: number }>(SELECT_SECTION_COUNT, [
              input.id,
            ])?.total ?? 0;
          connection.run(INSERT_SECTION, [
            newId(),
            input.id,
            position,
            title,
            writtenAt,
            writtenAt,
          ]);
        }

        // Title and notes last; this statement is also the one touch.
        connection.run(UPDATE_PATTERN_DETAILS, [
          input.title,
          input.notes ?? null,
          writtenAt,
          input.id,
        ]);

        const row = connection.first<PatternRow>(SELECT_PATTERN, [input.id]);
        if (row === undefined) {
          throw new Error('A pattern was saved but could not be read back.');
        }

        return toSummary(row);
      });
    },

    addSection(patternId, title): PatternSection {
      return transaction(() => {
        if (connection.first<PatternRow>(SELECT_PATTERN, [patternId]) === undefined) {
          throw new Error('No pattern carries the id passed to addSection.');
        }

        const writtenAt = now();
        const sectionId = newId();
        // Section positions stay contiguous from zero (see ungroupSection), so
        // the count is the next free position.
        const position =
          connection.first<{ readonly total: number }>(SELECT_SECTION_COUNT, [
            patternId,
          ])?.total ?? 0;

        connection.run(INSERT_SECTION, [
          sectionId,
          patternId,
          position,
          title,
          writtenAt,
          writtenAt,
        ]);
        connection.run(TOUCH_PATTERN, [writtenAt, patternId]);

        return {
          id: sectionId,
          patternId,
          position,
          title,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        };
      });
    },

    renameSection(sectionId, title) {
      transaction(() => {
        const section = readSection(sectionId);
        if (section === undefined) {
          // A stale id is a no-op, not a fault (mirrors editStep).
          return;
        }

        const writtenAt = now();
        connection.run(UPDATE_SECTION_TITLE, [title, writtenAt, sectionId]);
        connection.run(TOUCH_PATTERN, [writtenAt, section.pattern_id]);
      });
    },

    reorderSections(patternId, orderedSectionIds) {
      transaction(() => {
        if (!isExactMembership(sectionIdsOf(patternId), orderedSectionIds)) {
          throw new Error(
            "A reorder must list each of the pattern's current sections exactly once.",
          );
        }

        const reorderedAt = now();
        reorderPositions(
          connection,
          SECTION_REORDER,
          patternId,
          orderedSectionIds,
          reorderedAt,
        );
        connection.run(TOUCH_PATTERN, [reorderedAt, patternId]);
      });
    },

    ungroupSection(sectionId) {
      transaction(() => {
        const section = readSection(sectionId);
        if (section === undefined) {
          return;
        }

        const patternId = section.pattern_id;
        const target = ungroupTarget(
          connection.all<PatternSectionRow>(SELECT_SECTIONS, [patternId]),
          sectionId,
        );
        if (target === undefined) {
          // Without this an *empty* only-section would delete cleanly —
          // `ON DELETE RESTRICT` has no step to refuse on — and leave the
          // pattern with nowhere to put a step.
          throw new Error(LAST_SECTION_MESSAGE);
        }

        const movingIds = sectionStepIds(sectionId);
        const targetIds = sectionStepIds(target.sectionId);
        // Reading order is unchanged: the steps follow the previous section's
        // steps, or precede the next section's.
        const merged =
          target.placement === 'append'
            ? [...targetIds, ...movingIds]
            : [...movingIds, ...targetIds];
        const writtenAt = now();

        connection.run(PARK_SECTION_STEPS_IN_SECTION, [
          target.sectionId,
          PARKED_POSITION_OFFSET,
          writtenAt,
          sectionId,
        ]);
        reorderPositions(
          connection,
          SECTION_STEP_REORDER,
          target.sectionId,
          merged,
          writtenAt,
        );
        // Empty now, so `ON DELETE RESTRICT` lets it go.
        connection.run(DELETE_SECTION, [sectionId]);
        reorderPositions(
          connection,
          SECTION_REORDER,
          patternId,
          sectionIdsOf(patternId),
          writtenAt,
        );
        connection.run(TOUCH_PATTERN, [writtenAt, patternId]);
      });
    },

    addStepToSection(sectionId, instruction): PatternStep {
      return guardedTransaction(() => {
        const section = readSection(sectionId);
        if (section === undefined) {
          throw new Error(
            'No section carries the id passed to addStepToSection.',
          );
        }

        const writtenAt = now();
        const stepId = newId();
        // Positions stay contiguous from zero within the section (see
        // deleteStep), so the count is always MAX(position) + 1 and the append
        // cannot collide with UNIQUE (section_id, position).
        const position =
          connection.first<{ readonly total: number }>(
            SELECT_SECTION_STEP_COUNT,
            [sectionId],
          )?.total ?? 0;

        connection.run(INSERT_STEP_INTO_SECTION, [
          stepId,
          position,
          instruction,
          writtenAt,
          writtenAt,
          sectionId,
        ]);
        connection.run(TOUCH_PATTERN, [writtenAt, section.pattern_id]);

        return {
          id: stepId,
          patternId: section.pattern_id,
          sectionId,
          position,
          instruction,
          createdAt: writtenAt,
          updatedAt: writtenAt,
        };
      });
    },

    editStep(stepId, instruction) {
      guardedTransaction(() => {
        const writtenAt = now();
        connection.run(UPDATE_STEP_INSTRUCTION, [
          instruction,
          writtenAt,
          stepId,
        ]);
        connection.run(TOUCH_PATTERN_OF_STEP, [writtenAt, stepId]);
      });
    },

    deleteStep(stepId) {
      transaction(() => {
        const parent = connection.first<StepParentRow>(SELECT_STEP_PARENT, [
          stepId,
        ]);
        if (parent === undefined) {
          // Nothing to remove; a stale id is a no-op, not a fault.
          return;
        }

        connection.run(DELETE_STEP, [stepId]);

        const removedAt = now();
        // Close the gap the delete left so the section's positions stay
        // contiguous from zero. Other sections are untouched.
        reorderPositions(
          connection,
          SECTION_STEP_REORDER,
          parent.section_id,
          sectionStepIds(parent.section_id),
          removedAt,
        );
        connection.run(TOUCH_PATTERN, [removedAt, parent.pattern_id]);
      });
    },

    reorderSectionSteps(sectionId, orderedStepIds) {
      transaction(() => {
        const section = readSection(sectionId);
        if (
          section === undefined ||
          !isExactMembership(sectionStepIds(sectionId), orderedStepIds)
        ) {
          throw new Error(
            "A reorder must list each of the section's current steps exactly once.",
          );
        }

        const reorderedAt = now();
        reorderPositions(
          connection,
          SECTION_STEP_REORDER,
          sectionId,
          orderedStepIds,
          reorderedAt,
        );
        connection.run(TOUCH_PATTERN, [reorderedAt, section.pattern_id]);
      });
    },

    moveStepToSection(stepId, targetSectionId, targetIndex) {
      transaction(() => {
        const parent = connection.first<StepParentRow>(SELECT_STEP_PARENT, [
          stepId,
        ]);
        const target = readSection(targetSectionId);
        if (parent === undefined || target === undefined) {
          throw new Error(
            'moveStepToSection needs an existing step and an existing section.',
          );
        }
        if (target.pattern_id !== parent.pattern_id) {
          throw new Error(
            'A step can only move to a section of its own pattern.',
          );
        }

        const targetIds = sectionStepIds(targetSectionId).filter(
          (id) => id !== stepId,
        );
        if (
          !Number.isInteger(targetIndex) ||
          targetIndex < 0 ||
          targetIndex > targetIds.length
        ) {
          throw new Error(
            'moveStepToSection was given an index outside the target section.',
          );
        }

        const movedAt = now();
        connection.run(PARK_STEP_IN_SECTION, [
          targetSectionId,
          PARKED_POSITION_OFFSET,
          movedAt,
          stepId,
        ]);
        // Close the gap in the source, then splice the mover into the target.
        if (parent.section_id !== targetSectionId) {
          reorderPositions(
            connection,
            SECTION_STEP_REORDER,
            parent.section_id,
            sectionStepIds(parent.section_id),
            movedAt,
          );
        }
        reorderPositions(
          connection,
          SECTION_STEP_REORDER,
          targetSectionId,
          [
            ...targetIds.slice(0, targetIndex),
            stepId,
            ...targetIds.slice(targetIndex),
          ],
          movedAt,
        );
        connection.run(TOUCH_PATTERN, [movedAt, parent.pattern_id]);
      });
    },

    deletePattern(id) {
      // Steps first, then the pattern, in one transaction. The step delete
      // cascades to per-step progress and nulls the active pointer; the pattern
      // delete cascades to the (now empty) sections, the active position row,
      // and counters. A single `DELETE FROM pattern` would depend on SQLite
      // running the step cascade before the section cascade — which follows
      // table-creation order — and the section key's `ON DELETE RESTRICT`
      // refuses it as soon as any later migration rebuilds `pattern_section`
      // (measured, issue #82). A bundled pattern's ledger row is
      // `ON DELETE SET NULL`, so it survives as the tombstone that stops the
      // seed re-inserting the slug.
      transaction(() => {
        connection.run(DELETE_PATTERN_STEPS, [id]);
        connection.run(DELETE_PATTERN, [id]);
      });
    },

    appliedPatternSeedVersion(): number | undefined {
      // The aggregate reports `null` for an empty ledger, which is the only
      // state meaning no release has ever been applied.
      return (
        connection.first<{ readonly version: number | null }>(
          SELECT_APPLIED_PATTERN_SEED_VERSION,
        )?.version ?? undefined
      );
    },

    insertSeededPatterns(seedVersion, records): SeedPatternResult {
      return guardedTransaction(() => {
        // Read once, before the loop. The library orders by `updated_at DESC`,
        // so anchoring below the oldest pattern already present puts the
        // starters underneath a maker's in-progress work, and deriving each
        // instant from the document index keeps them strictly distinct and
        // strictly descending — a per-insert `now()` would tie them within one
        // millisecond and float them above the maker's own projects.
        const anchor =
          connection.first<{ readonly anchor: number | null }>(
            SELECT_RECENCY_ANCHOR,
          )?.anchor ?? now();
        let inserted = 0;
        let skipped = 0;

        records.forEach((record, index) => {
          const ledgered = connection.first<{ readonly slug: string }>(
            SELECT_SEEDED_SLUG,
            [record.slug],
          );
          if (ledgered !== undefined) {
            // Deliberately does not consult the `pattern` table: an already
            // ledgered slug is skipped whether the maker still has the pattern,
            // has edited it, or has deleted it outright.
            skipped += 1;

            return;
          }

          const at = anchor - 1 - index;
          const patternId = newId();

          connection.run(INSERT_SEEDED_PATTERN, [
            patternId,
            record.title,
            record.notes,
            at,
            at,
          ]);
          // The seed format stays a flat step list (issue #82): the loader,
          // not the document, gives each starter its one default section.
          const sectionId = insertDefaultSection(patternId, at);
          record.steps.forEach((instruction, position) => {
            connection.run(INSERT_STEP, [
              newId(),
              patternId,
              sectionId,
              position,
              instruction,
              at,
              at,
            ]);
          });
          connection.run(INSERT_SEED_LEDGER_ROW, [
            record.slug,
            patternId,
            seedVersion,
            now(),
          ]);
          inserted += 1;
        });

        // Stamp the release version even when it added no new slug, so the
        // launch guard's `MAX` equals the applied version and a bump is not
        // re-attempted on every relaunch.
        connection.run(STAMP_SEED_LEDGER_VERSION, [seedVersion]);

        return { inserted, skipped };
      });
    },
  };
}
