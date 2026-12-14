import { useCallback, useEffect, useState } from 'react';

import type {
  CreatePatternInput,
  PatternEditsInput,
  PatternSection,
  PatternStep,
  PatternSummary,
} from '@/data/contracts/patternRepository';
import {
  groupStepsBySection,
  planStepMove,
  ungroupTarget,
} from '@/domain/patterns/patternSections';
import { useRepositories } from '@/ui/database/useRepositories';

/** Editor detail edit: `notes` may be explicitly cleared to `undefined`. */
export interface PatternDetailsDraft {
  readonly title: string;
  readonly notes: string | undefined;
}

/**
 * The open fields Save details commits with the details (issue #98): every
 * open step edit and section rename, and every add field holding text.
 */
export type PatternOpenEdits = Pick<
  PatternEditsInput,
  'sectionTitles' | 'stepInstructions' | 'addSteps' | 'addSections'
>;

export type PatternEditorState =
  /** No id yet: the maker is composing a brand-new pattern in memory. */
  | { readonly status: 'create' }
  | { readonly status: 'loading' }
  /** The id resolved to no row — a stale link or a just-deleted pattern. */
  | { readonly status: 'missing' }
  | { readonly status: 'failed' }
  | {
      readonly status: 'ready';
      readonly pattern: PatternSummary;
      readonly sections: readonly PatternSection[];
      /** Reading order: section order, then step order. */
      readonly steps: readonly PatternStep[];
    };

/**
 * The editor's status line for structural changes (issue #82). `attempt` is
 * bumped once per successful structural write, so an identical consecutive
 * message — ungrouping two sections both titled "Arm" into the same neighbour —
 * is spoken again. A re-read the maker did not cause never bumps it.
 */
export interface PatternEditorAnnouncement {
  readonly message: string;
  readonly attempt: number;
}

export interface PatternEditor {
  readonly state: PatternEditorState;
  retry(): void;
  /** Re-reads the pattern in place on focus; never shows `loading`. */
  refresh(): void;
  /**
   * Commits a new pattern and its ordered steps in one transaction. Returns the
   * new id, or `undefined` when the write failed; the editor state does not
   * change then, so the create form and its draft stay (issue #117).
   */
  createDraftPattern(input: CreatePatternInput): string | undefined;
  /**
   * Writes the details and every open edit in one transaction; `false` when the
   * write failed (the editor is then `failed`).
   */
  saveDetails(input: PatternDetailsDraft, edits: PatternOpenEdits): boolean;
  readonly announcement: PatternEditorAnnouncement;
  addSection(title: string): void;
  renameSection(sectionId: string, title: string): void;
  moveSectionUp(sectionId: string): void;
  moveSectionDown(sectionId: string): void;
  /** Moves the section's steps into its neighbour and removes the section. */
  ungroupSection(sectionId: string): void;
  addStepToSection(sectionId: string, instruction: string): void;
  editStep(stepId: string, instruction: string): void;
  deleteStep(stepId: string): void;
  /** Within a section, swaps; at a section boundary, crosses into the neighbour. */
  moveStepUp(stepId: string): void;
  moveStepDown(stepId: string): void;
  deletePattern(): void;
}

/**
 * Drives one pattern editor. With no `patternId` it starts in `create` mode and
 * only exposes `createDraftPattern`; with an id it loads the persisted pattern
 * (mirroring `useStitchDetail`'s `loading | missing | failed | ready`) and every
 * mutation writes through the repository and re-reads, so SQLite stays the one
 * authoritative copy. A post-ready read or write failure is screen-local and
 * retryable rather than a crash.
 */
export function usePatternEditor(patternId?: string): PatternEditor {
  const { patterns } = useRepositories();
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<PatternEditorState>(
    patternId === undefined ? { status: 'create' } : { status: 'loading' },
  );
  const [announcement, setAnnouncement] = useState<PatternEditorAnnouncement>({
    message: '',
    attempt: 0,
  });

  const announce = useCallback((message: string) => {
    setAnnouncement((previous) => ({
      message,
      attempt: previous.attempt + 1,
    }));
  }, []);

  const applyLoaded = useCallback(
    (id: string) => {
      const loaded = patterns.getPatternWithSteps(id);
      setState(
        loaded === undefined
          ? { status: 'missing' }
          : {
              status: 'ready',
              pattern: loaded.pattern,
              sections: loaded.sections,
              steps: loaded.steps,
            },
      );
    },
    [patterns],
  );

  useEffect(() => {
    if (patternId === undefined) {
      return;
    }

    let current = true;

    queueMicrotask(() => {
      if (!current) {
        return;
      }

      try {
        applyLoaded(patternId);
      } catch {
        setState({ status: 'failed' });
      }
    });

    return () => {
      current = false;
    };
  }, [attempt, patternId, applyLoaded]);

  /** Writes, re-reads, and reports whether both succeeded. */
  const mutate = useCallback(
    (work: () => void): boolean => {
      if (patternId === undefined) {
        return false;
      }

      try {
        work();
        applyLoaded(patternId);

        return true;
      } catch {
        setState({ status: 'failed' });

        return false;
      }
    },
    [patternId, applyLoaded],
  );

  const createDraftPattern = useCallback(
    (input: CreatePatternInput): string | undefined => {
      try {
        return patterns.createPattern(input).pattern.id;
      } catch {
        // Not `failed`: that card says the pattern is saved and replaces the
        // form, and neither is true of a create (issue #117). The form shows
        // its own line and keeps what was typed.
        return undefined;
      }
    },
    [patterns],
  );

  const saveDetails = useCallback(
    (input: PatternDetailsDraft, edits: PatternOpenEdits): boolean => {
      if (patternId === undefined) {
        return false;
      }

      return mutate(() => {
        patterns.savePatternEdits(
          input.notes === undefined
            ? { id: patternId, title: input.title, ...edits }
            : { id: patternId, title: input.title, notes: input.notes, ...edits },
        );
      });
    },
    [patternId, patterns, mutate],
  );

  const addSection = useCallback(
    (title: string) => {
      if (patternId === undefined) {
        return;
      }

      if (
        mutate(() => {
          patterns.addSection(patternId, title);
        })
      ) {
        announce(`Added section ${title}.`);
      }
    },
    [patternId, patterns, mutate, announce],
  );

  const renameSection = useCallback(
    (sectionId: string, title: string) => {
      if (
        mutate(() => {
          patterns.renameSection(sectionId, title);
        })
      ) {
        announce(`Renamed section to ${title}.`);
      }
    },
    [patterns, mutate, announce],
  );

  const moveSection = useCallback(
    (sectionId: string, direction: 'up' | 'down') => {
      if (state.status !== 'ready' || patternId === undefined) {
        return;
      }

      const order = state.sections.map((section) => section.id);
      const from = order.indexOf(sectionId);
      const to = direction === 'up' ? from - 1 : from + 1;
      const section = state.sections[from];
      const displaced = order[to];
      if (section === undefined || displaced === undefined) {
        return;
      }

      const reordered = [...order];
      reordered[from] = displaced;
      reordered[to] = sectionId;

      if (
        mutate(() => {
          patterns.reorderSections(patternId, reordered);
        })
      ) {
        announce(`Moved section ${section.title} ${direction}.`);
      }
    },
    [state, patternId, patterns, mutate, announce],
  );

  const moveSectionUp = useCallback(
    (sectionId: string) => {
      moveSection(sectionId, 'up');
    },
    [moveSection],
  );

  const moveSectionDown = useCallback(
    (sectionId: string) => {
      moveSection(sectionId, 'down');
    },
    [moveSection],
  );

  const ungroupSection = useCallback(
    (sectionId: string) => {
      if (state.status !== 'ready') {
        return;
      }

      const section = state.sections.find((each) => each.id === sectionId);
      const target = ungroupTarget(state.sections, sectionId);
      const targetSection = state.sections.find(
        (each) => each.id === target?.sectionId,
      );
      if (section === undefined || targetSection === undefined) {
        return;
      }

      if (
        mutate(() => {
          patterns.ungroupSection(sectionId);
        })
      ) {
        announce(
          `Ungrouped ${section.title}. Its steps joined ${targetSection.title}.`,
        );
      }
    },
    [state, patterns, mutate, announce],
  );

  const addStepToSection = useCallback(
    (sectionId: string, instruction: string) => {
      mutate(() => {
        patterns.addStepToSection(sectionId, instruction);
      });
    },
    [patterns, mutate],
  );

  const editStep = useCallback(
    (stepId: string, instruction: string) => {
      mutate(() => {
        patterns.editStep(stepId, instruction);
      });
    },
    [patterns, mutate],
  );

  const deleteStep = useCallback(
    (stepId: string) => {
      mutate(() => {
        patterns.deleteStep(stepId);
      });
    },
    [patterns, mutate],
  );

  const moveStep = useCallback(
    (stepId: string, direction: 'up' | 'down') => {
      if (state.status !== 'ready') {
        return;
      }

      const move = planStepMove(
        groupStepsBySection(state.sections, state.steps),
        stepId,
        direction,
      );
      if (move === undefined) {
        return;
      }

      if (move.kind === 'reorder') {
        mutate(() => {
          patterns.reorderSectionSteps(move.sectionId, move.orderedStepIds);
        });

        return;
      }

      const number = state.steps.findIndex((step) => step.id === stepId) + 1;
      const target = state.sections.find(
        (section) => section.id === move.targetSectionId,
      );
      if (
        mutate(() => {
          patterns.moveStepToSection(
            move.stepId,
            move.targetSectionId,
            move.targetIndex,
          );
        }) &&
        target !== undefined
      ) {
        // Crossing a boundary keeps the step's place in reading order, so its
        // number is the same before and after; only its section changed.
        announce(`Step ${number} moved to ${target.title}.`);
      }
    },
    [state, patterns, mutate, announce],
  );

  const moveStepUp = useCallback(
    (stepId: string) => {
      moveStep(stepId, 'up');
    },
    [moveStep],
  );

  const moveStepDown = useCallback(
    (stepId: string) => {
      moveStep(stepId, 'down');
    },
    [moveStep],
  );

  const deletePattern = useCallback(() => {
    if (patternId === undefined) {
      return;
    }

    patterns.deletePattern(patternId);
  }, [patternId, patterns]);

  const retry = useCallback(() => {
    if (patternId === undefined) {
      return;
    }

    setState({ status: 'loading' });
    setAttempt((previous) => previous + 1);
  }, [patternId]);

  const refresh = useCallback(() => {
    if (patternId === undefined) {
      return;
    }

    // Re-runs the load effect without passing through `loading`, so a focused,
    // already-loaded form stays mounted and keeps its drafts (the
    // `usePatternViewer.refresh` shape). A pattern deleted while this editor
    // sat hidden reads as `missing` (issue #91).
    setAttempt((previous) => previous + 1);
  }, [patternId]);

  return {
    state,
    retry,
    refresh,
    createDraftPattern,
    saveDetails,
    announcement,
    addSection,
    renameSection,
    moveSectionUp,
    moveSectionDown,
    ungroupSection,
    addStepToSection,
    editStep,
    deleteStep,
    moveStepUp,
    moveStepDown,
    deletePattern,
  };
}
