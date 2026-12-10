import type { Page } from './page';

/**
 * Where a pattern row came from. Provenance only: a bundled pattern is fully
 * maker-owned from the instant it lands, so — unlike `stitch.ownership`, which
 * confers seed write authority — this grants the seed nothing and there is no
 * `userModifiedAt` companion. It is carried on the summary so a later deliberate
 * decision to mark bundled rows in the UI needs no migration.
 */
export type PatternOrigin = 'bundled' | 'user';

export interface PatternSummary {
  readonly id: string;
  readonly title: string;
  readonly notes: string | undefined;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly origin: PatternOrigin;
}

/**
 * A named, ordered part of a pattern — "Head", "Body", "Assembly" (issue #82).
 * Every pattern has at least one; every step belongs to exactly one.
 */
export interface PatternSection {
  readonly id: string;
  readonly patternId: string;
  /** 0-based, contiguous within the pattern. */
  readonly position: number;
  readonly title: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface PatternStep {
  readonly id: string;
  readonly patternId: string;
  readonly sectionId: string;
  /** 0-based, contiguous **within its section** (not within the pattern). */
  readonly position: number;
  readonly instruction: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface PatternWithSteps {
  readonly pattern: PatternSummary;
  /** In section order. */
  readonly sections: readonly PatternSection[];
  /**
   * In **reading order** — section position, then step position, then id — so
   * a consumer that walks the array (the viewer, progress resolution) reads
   * the pattern front to back whatever its sections are.
   */
  readonly steps: readonly PatternStep[];
}

export interface CreatePatternInput {
  readonly title: string;
  readonly notes?: string;
  /** Step instructions in the order the maker entered them. */
  readonly steps: readonly string[];
}

/** One section of a pattern created whole (issue #93). */
export interface CreatePatternSectionInput {
  readonly title: string;
  /** Step instructions in reading order; the index becomes `position`. */
  readonly steps: readonly string[];
}

export interface CreatePatternWithSectionsInput {
  readonly title: string;
  readonly notes?: string;
  /** In reading order; at least one. Index → section position. */
  readonly sections: readonly CreatePatternSectionInput[];
}

export interface SeedPatternInput {
  /** Frozen kebab-case seed identity; the key the durable ledger records. */
  readonly slug: string;
  readonly title: string;
  readonly notes: string;
  /** Step instructions in maker-visible order; the index becomes `position`. */
  readonly steps: readonly string[];
}

export interface SeedPatternResult {
  readonly inserted: number;
  /** Slugs the ledger already records — including ones the maker has deleted. */
  readonly skipped: number;
}

export interface UpdatePatternInput {
  readonly id: string;
  readonly title: string;
  /** Omitted or empty clears the notes to SQL `NULL`. */
  readonly notes?: string;
}

/**
 * Everything the pattern editor's Save details writes at once (issue #98): the
 * title and notes, plus every open step edit and section rename and every
 * "Add step" / "New section" field holding text. Each list is in reading order.
 */
export interface PatternEditsInput extends UpdatePatternInput {
  readonly sectionTitles: readonly {
    readonly sectionId: string;
    readonly title: string;
  }[];
  readonly stepInstructions: readonly {
    readonly stepId: string;
    readonly instruction: string;
  }[];
  /** Each becomes the new last step of its section, in list order. */
  readonly addSteps: readonly {
    readonly sectionId: string;
    readonly instruction: string;
  }[];
  /** Each becomes a new, empty last section, in list order. */
  readonly addSections: readonly string[];
}

export interface PatternRepository {
  /**
   * Writes the pattern, one section titled `DEFAULT_SECTION_TITLE` at position
   * 0, and every step into that section, in one transaction. The row is always
   * `origin: 'user'`, which makes "a maker can never create a bundled pattern"
   * structural rather than checked.
   */
  createPattern(input: CreatePatternInput): PatternWithSteps;
  /**
   * Writes the pattern, every section (index → position) and every step
   * (index → position within its section) in ONE transaction, so a failure part
   * way leaves nothing behind (issue #93). Always `origin: 'user'`. Throws before
   * writing anything when `sections` is empty — a pattern keeps at least one
   * section. Callers trim and validate titles; like `addSection`, the repository
   * does not, and the schema accepts an empty section title.
   */
  createPatternWithSections(
    input: CreatePatternWithSectionsInput,
  ): PatternWithSteps;
  /** Most recently updated first; the library's recorded organization method. */
  listPatterns(page?: Page): PatternSummary[];
  getPatternWithSteps(id: string): PatternWithSteps | undefined;
  /**
   * Rewrites title and notes and touches `updated_at` so the pattern floats to
   * the front of recency. Throws if no pattern carries the id.
   */
  updatePattern(input: UpdatePatternInput): PatternSummary;
  /**
   * The editor's Save details (issue #98), in ONE transaction and in this
   * order: section titles, step instructions, added steps (each the new last
   * step of its section), added sections (each a new empty last section), then
   * title and notes, which also touches the pattern. Any failure rolls every
   * part back. Unlike `renameSection` and `editStep`, a section or step id that
   * no longer exists or belongs to another pattern **throws** rather than being
   * a no-op, because here a stale id would drop typed text silently. With every
   * list empty it writes exactly what `updatePattern` writes.
   */
  savePatternEdits(input: PatternEditsInput): PatternSummary;
  /**
   * Appends an empty section after the last, at `position = section count`, and
   * touches the pattern. Throws if no pattern carries the id.
   */
  addSection(patternId: string, title: string): PatternSection;
  /**
   * Rewrites one section's title and touches its pattern. A stale id is a
   * no-op, mirroring `editStep`.
   */
  renameSection(sectionId: string, title: string): void;
  /**
   * Rewrites section positions to match `orderedSectionIds`, which must list
   * exactly the pattern's current sections.
   */
  reorderSections(patternId: string, orderedSectionIds: readonly string[]): void;
  /**
   * Removes a section **without losing a step**: its steps join the previous
   * section (after that section's steps) or, for the first section, the next
   * one (before that section's steps), so reading order is unchanged; then the
   * section is deleted and section positions re-compacted, in one transaction.
   * Throws when the section is its pattern's only one — a pattern always keeps
   * at least one section. A stale id is a no-op.
   */
  ungroupSection(sectionId: string): void;
  /**
   * Appends one step to a section, at `position = that section's step count`.
   * The parent pattern is derived from the section in SQL. Throws when no
   * section carries the id, so typed text is never silently dropped.
   */
  addStepToSection(sectionId: string, instruction: string): PatternStep;
  /** Rewrites one step's instruction and touches its parent pattern. */
  editStep(stepId: string, instruction: string): void;
  /**
   * Deletes one step and re-compacts the remaining positions **of its section**
   * to `0..n-1` so the contiguous-from-zero invariant the append relies on is
   * preserved.
   */
  deleteStep(stepId: string): void;
  /**
   * Rewrites step positions inside one section to match `orderedStepIds`, which
   * must list exactly that section's current steps.
   */
  reorderSectionSteps(sectionId: string, orderedStepIds: readonly string[]): void;
  /**
   * Moves one step into `targetSectionId` at `targetIndex` (0-based among the
   * target's steps, the moving step excluded) and re-compacts both sections.
   * Refuses a target in another pattern, an unknown step or section, or an
   * index outside `0..targetCount`.
   */
  moveStepToSection(
    stepId: string,
    targetSectionId: string,
    targetIndex: number,
  ): void;
  /**
   * Removes the pattern with its sections, steps, per-step progress, the
   * active position, and counters, in one transaction — steps first, so the
   * section key's `ON DELETE RESTRICT` can never fire whatever order SQLite
   * enumerates the cascades in.
   * A bundled pattern's `pattern_seed_state` row is deliberately *not* removed:
   * its `pattern_id` is nulled and the row stays as the tombstone that stops the
   * next launch re-inserting the slug.
   */
  deletePattern(id: string): void;
  /**
   * Highest seed version the pattern ledger records, or `undefined` when no
   * release has been applied. Read from `pattern_seed_state`, never from the
   * pattern rows, so deleting every bundled pattern cannot make the database
   * look unseeded.
   */
  appliedPatternSeedVersion(): number | undefined;
  /**
   * Applies a release in one transaction; each inserted pattern gets one
   * `DEFAULT_SECTION_TITLE` section holding its steps. Insert-only: a slug the ledger already
   * records is skipped whether or not its pattern still exists, so a deleted
   * bundled pattern is never resurrected and a maker's edits are never
   * rewritten. There is deliberately no seed update path and no seed delete
   * path anywhere in this contract.
   */
  insertSeededPatterns(
    seedVersion: number,
    records: readonly SeedPatternInput[],
  ): SeedPatternResult;
}
