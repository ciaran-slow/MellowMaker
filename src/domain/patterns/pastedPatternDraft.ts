/**
 * The reviewable form of a pasted pattern (issue #93; architecture §9.4): the
 * parser's draft with a local key on every section and step, and the pure edits
 * the review screen makes to it. Every helper returns a new draft and never
 * mutates its input. Nothing here is persisted; `toCreateInput` is the one
 * place a reviewed draft becomes the input of a write.
 *
 * Imports only from `src/domain` (lint enforces the boundary). Keys come from a
 * counter rather than `expo-crypto` for that reason: they only have to be unique
 * within one draft, and a draft is replaced wholesale on every review.
 */

import {
  normalizePatternNotes,
  validatePatternTitle,
  validateSectionTitle,
  validateStepInstruction,
} from '@/domain/patterns/patternDraft';
import type { PastedPatternDraft } from '@/domain/patterns/pastedPattern';
import {
  DEFAULT_SECTION_TITLE,
  planStepMove,
  type SectionGroup,
} from '@/domain/patterns/patternSections';

export interface ReviewStep {
  readonly key: string;
  readonly text: string;
}

export interface ReviewSection {
  readonly key: string;
  /** `undefined` for an unnamed run of steps, saved as `DEFAULT_SECTION_TITLE`. */
  readonly name: string | undefined;
  readonly steps: readonly ReviewStep[];
}

export interface ReviewDraft {
  readonly title: string;
  readonly notes: string;
  readonly sections: readonly ReviewSection[];
}

/**
 * Structurally the repository's `CreatePatternWithSectionsInput`; declared here
 * because the domain imports nothing from `src/data`.
 */
export interface PastedPatternCreateInput {
  readonly title: string;
  readonly notes?: string;
  readonly sections: readonly {
    readonly title: string;
    readonly steps: readonly string[];
  }[];
}

export type CreateInputField = 'title' | 'steps' | { readonly section: string };

export type ToCreateInputResult =
  | { readonly ok: true; readonly input: PastedPatternCreateInput }
  | {
      readonly ok: false;
      readonly field: CreateInputField;
      readonly message: string;
    };

const KEEP_ONE_STEP_MESSAGE = 'Keep at least one step to save this pattern.';

/** Gives every section and step of a parsed draft a key unique within it. */
export function toReviewDraft(draft: PastedPatternDraft): ReviewDraft {
  let next = 0;
  const key = (prefix: string) => {
    next += 1;

    return `${prefix}-${next}`;
  };

  return {
    title: draft.title ?? '',
    notes: draft.notes ?? '',
    sections: draft.sections.map((section) => ({
      key: key('section'),
      name: section.name,
      steps: section.steps.map((text) => ({ key: key('step'), text })),
    })),
  };
}

function mapSteps(
  draft: ReviewDraft,
  update: (steps: readonly ReviewStep[]) => readonly ReviewStep[],
): ReviewDraft {
  return {
    ...draft,
    sections: draft.sections.map((section) => {
      const steps = update(section.steps);

      return steps === section.steps ? section : { ...section, steps };
    }),
  };
}

export function editDraftStep(
  draft: ReviewDraft,
  stepKey: string,
  text: string,
): ReviewDraft {
  return mapSteps(draft, (steps) =>
    steps.some((step) => step.key === stepKey)
      ? steps.map((step) => (step.key === stepKey ? { ...step, text } : step))
      : steps,
  );
}

/** Removes one step. A section left empty stays in the review and is dropped on save. */
export function removeDraftStep(draft: ReviewDraft, stepKey: string): ReviewDraft {
  return mapSteps(draft, (steps) =>
    steps.some((step) => step.key === stepKey)
      ? steps.filter((step) => step.key !== stepKey)
      : steps,
  );
}

export function renameDraftSection(
  draft: ReviewDraft,
  sectionKey: string,
  name: string,
): ReviewDraft {
  return {
    ...draft,
    sections: draft.sections.map((section) =>
      section.key === sectionKey ? { ...section, name } : section,
    ),
  };
}

function groupsOf(draft: ReviewDraft): SectionGroup[] {
  return draft.sections.map((section) => ({
    section: { id: section.key },
    steps: section.steps.map((step) => ({ id: step.key, sectionId: section.key })),
  }));
}

/** Whether `moveDraftStep` would move this step: false only at the pattern's two ends. */
export function canMoveDraftStep(
  draft: ReviewDraft,
  stepKey: string,
  direction: 'up' | 'down',
): boolean {
  return planStepMove(groupsOf(draft), stepKey, direction) !== undefined;
}

/**
 * Moves one step exactly as the pattern editor does, through #82's
 * `planStepMove`: inside a section it swaps with its neighbour; at a boundary
 * it crosses — up lands at the END of the previous section, down at the START
 * of the next, empty neighbours included. The draft is returned unchanged when
 * there is no move (the pattern's first step up, its last step down).
 */
export function moveDraftStep(
  draft: ReviewDraft,
  stepKey: string,
  direction: 'up' | 'down',
): ReviewDraft {
  const move = planStepMove(groupsOf(draft), stepKey, direction);
  if (move === undefined) {
    return draft;
  }

  const byKey = new Map(
    draft.sections.flatMap((section) => section.steps.map((step) => [step.key, step])),
  );

  if (move.kind === 'reorder') {
    return {
      ...draft,
      sections: draft.sections.map((section) =>
        section.key === move.sectionId
          ? {
              ...section,
              steps: move.orderedStepIds.flatMap((id) => {
                const step = byKey.get(id);

                return step === undefined ? [] : [step];
              }),
            }
          : section,
      ),
    };
  }

  const moving = byKey.get(move.stepId);
  if (moving === undefined) {
    return draft;
  }

  return {
    ...draft,
    sections: draft.sections.map((section) => {
      if (section.key === move.targetSectionId) {
        const steps = [...section.steps];
        steps.splice(move.targetIndex, 0, moving);

        return { ...section, steps };
      }
      if (section.steps.some((step) => step.key === move.stepId)) {
        return {
          ...section,
          steps: section.steps.filter((step) => step.key !== move.stepId),
        };
      }

      return section;
    }),
  };
}

/**
 * The reviewed draft as the input of the one transactional write, or the first
 * field that stops it. Title through `validatePatternTitle`; notes through
 * `normalizePatternNotes`; every section with no steps left is **dropped**; an
 * unnamed section becomes `DEFAULT_SECTION_TITLE`; a named one is validated with
 * `validateSectionTitle` — load-bearing, because the schema accepts an empty
 * `pattern_section.title` (plan §3.3 probe rows D and E).
 */
export function toCreateInput(draft: ReviewDraft): ToCreateInputResult {
  const title = validatePatternTitle(draft.title);
  if (!title.ok) {
    return { ok: false, field: 'title', message: title.message };
  }

  const kept = draft.sections.filter((section) => section.steps.length > 0);
  if (kept.length === 0) {
    return { ok: false, field: 'steps', message: KEEP_ONE_STEP_MESSAGE };
  }

  const sections: { title: string; steps: string[] }[] = [];
  for (const section of kept) {
    let sectionTitle = DEFAULT_SECTION_TITLE;
    if (section.name !== undefined) {
      const named = validateSectionTitle(section.name);
      if (!named.ok) {
        return { ok: false, field: { section: section.key }, message: named.message };
      }
      sectionTitle = named.value;
    }

    const steps: string[] = [];
    for (const step of section.steps) {
      const instruction = validateStepInstruction(step.text);
      if (!instruction.ok) {
        return { ok: false, field: 'steps', message: instruction.message };
      }
      steps.push(instruction.value);
    }

    sections.push({ title: sectionTitle, steps });
  }

  const notes = normalizePatternNotes(draft.notes);

  return {
    ok: true,
    input:
      notes === undefined
        ? { title: title.value, sections }
        : { title: title.value, notes, sections },
  };
}
