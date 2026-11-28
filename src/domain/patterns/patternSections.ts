/**
 * Pure rules for a pattern's named sections (issue #82). The repository and the
 * editor both import from here, so the neighbour that absorbs an ungrouped
 * section and the way a step crosses a section boundary are decided once.
 *
 * Imports nothing (lint enforces the domain boundary); the shapes below are the
 * minimal structural subset of the data contracts this module needs.
 */

/** The title every pattern's first section gets when nobody named it. */
export const DEFAULT_SECTION_TITLE = 'Steps';

export interface SectionLike {
  readonly id: string;
}

export interface SectionStepLike {
  readonly id: string;
  readonly sectionId: string;
}

export interface SectionGroup<
  Section extends SectionLike = SectionLike,
  Step extends SectionStepLike = SectionStepLike,
> {
  readonly section: Section;
  readonly steps: readonly Step[];
}

/**
 * Groups reading-ordered steps under their sections, in section order. Empty
 * sections are kept — "add a section, then add steps under it" needs them.
 */
export function groupStepsBySection<
  Section extends SectionLike,
  Step extends SectionStepLike,
>(
  sections: readonly Section[],
  steps: readonly Step[],
): SectionGroup<Section, Step>[] {
  return sections.map((section) => ({
    section,
    steps: steps.filter((step) => step.sectionId === section.id),
  }));
}

export interface UngroupTarget {
  readonly sectionId: string;
  /**
   * Where the ungrouped steps land so reading order is unchanged: after the
   * previous section's steps, or before the next section's steps.
   */
  readonly placement: 'append' | 'prepend';
}

/**
 * The section that absorbs `sectionId`'s steps when it is ungrouped: the
 * previous section, or the next one when ungrouping the first. `undefined` for
 * the only section (a pattern always keeps at least one) or an unknown id.
 */
export function ungroupTarget(
  sections: readonly SectionLike[],
  sectionId: string,
): UngroupTarget | undefined {
  const index = sections.findIndex((section) => section.id === sectionId);
  if (index === -1) {
    return undefined;
  }

  const previous = sections[index - 1];
  if (previous !== undefined) {
    return { sectionId: previous.id, placement: 'append' };
  }

  const next = sections[index + 1];
  if (next !== undefined) {
    return { sectionId: next.id, placement: 'prepend' };
  }

  return undefined;
}

export type StepMove =
  | {
      readonly kind: 'reorder';
      readonly sectionId: string;
      readonly orderedStepIds: readonly string[];
    }
  | {
      readonly kind: 'cross';
      readonly stepId: string;
      readonly targetSectionId: string;
      readonly targetIndex: number;
    };

/**
 * What "Move up" / "Move down" on one step does. Inside a section it swaps with
 * its neighbour. At a section boundary it crosses: **up** from the top of a
 * section lands at the **end** of the previous section, **down** from the
 * bottom lands at **index 0** of the next — empty neighbours included. Only the
 * pattern's very first step (up) and very last step (down) have no move, so the
 * editor derives every row's enabled state from whether this returns a move.
 */
export function planStepMove(
  groups: readonly SectionGroup[],
  stepId: string,
  direction: 'up' | 'down',
): StepMove | undefined {
  const groupIndex = groups.findIndex((group) =>
    group.steps.some((step) => step.id === stepId),
  );
  const group = groups[groupIndex];
  if (group === undefined) {
    return undefined;
  }

  const ids = group.steps.map((step) => step.id);
  const from = ids.indexOf(stepId);
  const to = direction === 'up' ? from - 1 : from + 1;
  const displaced = ids[to];

  if (displaced !== undefined) {
    const orderedStepIds = [...ids];
    orderedStepIds[from] = displaced;
    orderedStepIds[to] = stepId;

    return { kind: 'reorder', sectionId: group.section.id, orderedStepIds };
  }

  const neighbour =
    groups[direction === 'up' ? groupIndex - 1 : groupIndex + 1];
  if (neighbour === undefined) {
    return undefined;
  }

  return {
    kind: 'cross',
    stepId,
    targetSectionId: neighbour.section.id,
    targetIndex: direction === 'up' ? neighbour.steps.length : 0,
  };
}
