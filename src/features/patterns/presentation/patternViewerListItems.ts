import type { StepView } from '@/domain/patterns/patternProgress';

/**
 * One row of the pattern viewer's single `FlatList` (issue #86). Section
 * headings are ordinary items in the same data as the steps, so a heading is an
 * ordinary cell: measured by its own `onLayout`, relative to the content
 * container, exactly like a step — which is why #63's header-aware restore
 * covers it without any change of its own (architecture §10).
 *
 * A step item spreads `StepView` unchanged, so everything that reads a step's
 * `id`, `index` (pattern-wide, never per section) or `status` keeps working.
 */
export type PatternViewerListItem =
  | ({ readonly kind: 'step' } & StepView)
  | {
      readonly kind: 'section';
      readonly sectionId: string;
      readonly title: string;
      /** 0-based section ordinal, empty sections included. */
      readonly index: number;
      /** `sections.length`, empty sections included, so it matches the editor. */
      readonly count: number;
      /** The section holds no steps. */
      readonly empty: boolean;
    };

function flat(
  stepViews: readonly StepView[],
): readonly PatternViewerListItem[] {
  return stepViews.map((step) => ({ kind: 'step', ...step }));
}

/**
 * Builds the viewer's list: each section's heading, then that section's steps,
 * in reading order.
 *
 * - **No headings** when the pattern has fewer than two sections (owner decision
 *   on #82, upheld on #86 Q1: whatever the lone section is called), or no steps
 *   at all — the list's empty state must still show for a pattern whose
 *   sections are all empty.
 * - An **empty section keeps its heading**, so "Section 2 of 3" means what the
 *   editor says it means.
 * - It **never loses or reorders a step**: if walking the sections does not
 *   reproduce `stepViews` exactly, by id and in order, it returns the plain
 *   list instead. The schema's foreign keys should make that impossible; the
 *   fallback means a viewer bug can never hide a step.
 *
 * `steps` and `stepViews` are the same steps in the same (reading) order:
 * `steps` carries each step's `sectionId`, `stepViews` its progress.
 */
export function buildPatternViewerListItems(
  sections: readonly { readonly id: string; readonly title: string }[],
  steps: readonly { readonly id: string; readonly sectionId: string }[],
  stepViews: readonly StepView[],
): readonly PatternViewerListItem[] {
  if (sections.length < 2 || stepViews.length === 0) {
    return flat(stepViews);
  }

  const sectionOf = new Map(steps.map((step) => [step.id, step.sectionId]));
  const items: PatternViewerListItem[] = [];
  const emitted: StepView[] = [];

  for (const [index, section] of sections.entries()) {
    const members = stepViews.filter(
      (step) => sectionOf.get(step.id) === section.id,
    );
    items.push({
      kind: 'section',
      sectionId: section.id,
      title: section.title,
      index,
      count: sections.length,
      empty: members.length === 0,
    });
    for (const step of members) {
      items.push({ kind: 'step', ...step });
      emitted.push(step);
    }
  }

  const intact =
    emitted.length === stepViews.length &&
    emitted.every((step, position) => step.id === stepViews[position]?.id);

  return intact ? items : flat(stepViews);
}

/**
 * A step's key is its id, as it was before headings existed. A heading's is
 * prefixed: `VirtualizedList` caches each cell's measured metrics by key
 * (`ListMetricsAggregator`), so a heading sharing a key with a step would hand
 * one cell's offset to the other.
 */
export function patternViewerListKey(item: PatternViewerListItem): string {
  return item.kind === 'section' ? `section:${item.sectionId}` : item.id;
}

/**
 * The **list index** the viewer opens at (issue #63's restore, given a list
 * index since #86):
 *
 * - `-1` when nothing is current (no steps, or all complete): no scroll.
 * - `0` when the current step is the **first step of the whole pattern** — no
 *   step row comes before it, whatever headings (empty sections included) do.
 *   The restore treats `0` as "already there", so a pattern not yet started
 *   opens at the top, title and counter in view.
 * - Otherwise its section's heading when it is the first step of its section, so
 *   the maker lands seeing which part of the make they are in, or else its own
 *   row.
 */
export function restoreTargetIndex(
  items: readonly PatternViewerListItem[],
): number {
  const current = items.findIndex(
    (item) => item.kind === 'step' && item.status === 'current',
  );
  if (current === -1) {
    return -1;
  }
  if (!items.slice(0, current).some((item) => item.kind === 'step')) {
    return 0;
  }

  return items[current - 1]?.kind === 'section' ? current - 1 : current;
}
