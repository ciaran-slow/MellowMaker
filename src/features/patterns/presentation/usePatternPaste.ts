import { useCallback, useRef, useState } from 'react';

import {
  parsePastedPattern,
  type PastedPatternRejection,
} from '@/domain/patterns/pastedPattern';
import {
  editDraftStep,
  moveDraftStep,
  removeDraftStep,
  renameDraftSection,
  toCreateInput,
  toReviewDraft,
  type ReviewDraft,
} from '@/domain/patterns/pastedPatternDraft';
import {
  PATTERN_PASTE_SAVE_FAILED,
  pasteFoundLabel,
} from '@/features/patterns/presentation/patternPasteLabels';
import { useRepositories } from '@/ui/database/useRepositories';

export type PatternPastePhase =
  /** Editing the pasted text; `error` present after a refused review. */
  | { readonly kind: 'input'; readonly error?: PastedPatternRejection }
  /** A parsed draft under review. Reaching this writes nothing. */
  | {
      readonly kind: 'review';
      readonly draft: ReviewDraft;
      /** "Found 3 sections and 14 steps." — fixed at the parse, spoken once. */
      readonly found: string;
      /** The step count `found` names, so the screen can tell when it went stale. */
      readonly foundSteps: number;
      /** The section count `found` names: a move can empty a section without removing a step. */
      readonly foundSections: number;
      /** Why the last Save did not write: a field rule or a failed write. */
      readonly saveError: string | undefined;
      /** The last Save's write threw; the Save control reads "Try again". */
      readonly saveFailed: boolean;
    };

/**
 * The review's open step edits and section renames, already checked, that Save
 * applies on top of the draft (issue #98). Keys are the draft's own.
 */
export interface PatternPasteOpenEdits {
  readonly steps: readonly { readonly key: string; readonly text: string }[];
  readonly sections: readonly { readonly key: string; readonly name: string }[];
}

const NO_OPEN_EDITS: PatternPasteOpenEdits = { steps: [], sections: [] };

export interface PatternPaste {
  /** The pasted text. Lives in this screen's state only; never stored. */
  readonly raw: string;
  readonly phase: PatternPastePhase;
  /** Bumped once per Review tap, so a repeated outcome is spoken again (#66). */
  readonly reviewAttempt: number;
  /** Bumped once per Save tap, whatever the outcome (#66). */
  readonly saveAttempt: number;
  setRaw(raw: string): void;
  /** Parses only — never writes. */
  review(): void;
  /** Back to the pasted text, kept as it was; draft edits are dropped. */
  editText(): void;
  /** Clears the pasted text and the draft, writing nothing. */
  discard(): void;
  setTitle(title: string): void;
  setNotes(notes: string): void;
  editStep(stepKey: string, text: string): void;
  removeStep(stepKey: string): void;
  moveStep(stepKey: string, direction: 'up' | 'down'): void;
  renameSection(sectionKey: string, name: string): void;
  /**
   * The ONLY write: the reviewed draft, with `openEdits` applied to a copy of
   * it, as one pattern in one transaction. Returns the new pattern's id after
   * resetting the screen to an empty paste, or `undefined` when a field rule
   * stopped it or the write failed — the draft is then kept exactly as it was,
   * without the open edits, which stay in their open fields for another try.
   */
  save(openEdits?: PatternPasteOpenEdits): string | undefined;
}

/**
 * Drives the pattern paste screen (issue #93; architecture §9.4): paste →
 * parse → review → save, the same draft-then-commit shape as the guide paste
 * (`useGuideStepPaste`, #50) and the save-as-pattern review (#51).
 *
 * The route is a hidden `Tabs` screen, so it stays mounted. It reads no
 * persisted data, so there is nothing to re-read on focus; its only state is
 * this in-memory paste and draft, with three deliberate lifetimes:
 * - a **save** resets it to an empty paste before the caller navigates away, so
 *   the next visit starts clean;
 * - **Discard** always clears it;
 * - an **abandoned** draft survives leaving and returning within a session (it
 *   is lost on restart, and never persisted).
 */
export function usePatternPaste(): PatternPaste {
  const { patterns } = useRepositories();
  const [raw, setRaw] = useState('');
  const [phase, setPhase] = useState<PatternPastePhase>({ kind: 'input' });
  const [reviewAttempt, setReviewAttempt] = useState(0);
  const [saveAttempt, setSaveAttempt] = useState(0);
  // The write is synchronous, so a "saving" render never happens; this ref is
  // what makes a second tap delivered before the re-render a no-op. It stays set
  // after a successful write until the next review, because a stale handler
  // still sees the old `review` phase.
  const committedRef = useRef(false);

  const review = useCallback(() => {
    setReviewAttempt((n) => n + 1);
    const result = parsePastedPattern(raw);
    if (!result.ok) {
      setPhase({ kind: 'input', error: result.reason });

      return;
    }

    const draft = toReviewDraft(result.draft);
    const foundSteps = draft.sections.reduce((total, section) => total + section.steps.length, 0);
    committedRef.current = false;
    setPhase({
      kind: 'review',
      draft,
      found: pasteFoundLabel(draft.sections.length, foundSteps),
      foundSteps,
      foundSections: draft.sections.length,
      saveError: undefined,
      saveFailed: false,
    });
  }, [raw]);

  const editText = useCallback(() => {
    setPhase({ kind: 'input' });
  }, []);

  const discard = useCallback(() => {
    setRaw('');
    setPhase({ kind: 'input' });
  }, []);

  const updateDraft = useCallback((update: (draft: ReviewDraft) => ReviewDraft) => {
    setPhase((current) =>
      current.kind === 'review'
        ? { ...current, draft: update(current.draft), saveError: undefined, saveFailed: false }
        : current,
    );
  }, []);

  const save = useCallback((openEdits: PatternPasteOpenEdits = NO_OPEN_EDITS): string | undefined => {
    if (phase.kind !== 'review' || committedRef.current) {
      return undefined;
    }

    setSaveAttempt((n) => n + 1);
    // Applied to a copy, never to `phase.draft`: a refused or failed save must
    // leave the draft as it was, so a later Cancel on an open row still undoes
    // its edit (#98).
    const withOpenEdits = openEdits.steps.reduce(
      (draft, step) => editDraftStep(draft, step.key, step.text),
      openEdits.sections.reduce(
        (draft, section) => renameDraftSection(draft, section.key, section.name),
        phase.draft,
      ),
    );
    const mapped = toCreateInput(withOpenEdits);
    if (!mapped.ok) {
      setPhase({ ...phase, saveError: mapped.message, saveFailed: false });

      return undefined;
    }

    committedRef.current = true;
    try {
      const created = patterns.createPatternWithSections(mapped.input);
      setRaw('');
      setPhase({ kind: 'input' });

      return created.pattern.id;
    } catch {
      // The write is one transaction, so nothing was kept; the draft is.
      committedRef.current = false;
      setPhase({ ...phase, saveError: PATTERN_PASTE_SAVE_FAILED, saveFailed: true });

      return undefined;
    }
  }, [patterns, phase]);

  return {
    raw,
    phase,
    reviewAttempt,
    saveAttempt,
    setRaw,
    review,
    editText,
    discard,
    setTitle: (title) => {
      updateDraft((draft) => ({ ...draft, title }));
    },
    setNotes: (notes) => {
      updateDraft((draft) => ({ ...draft, notes }));
    },
    editStep: (stepKey, text) => {
      updateDraft((draft) => editDraftStep(draft, stepKey, text));
    },
    removeStep: (stepKey) => {
      updateDraft((draft) => removeDraftStep(draft, stepKey));
    },
    moveStep: (stepKey, direction) => {
      updateDraft((draft) => moveDraftStep(draft, stepKey, direction));
    },
    renameSection: (sectionKey, name) => {
      updateDraft((draft) => renameDraftSection(draft, sectionKey, name));
    },
    save,
  };
}
