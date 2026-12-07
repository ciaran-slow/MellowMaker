import type { StepView } from '@/domain/patterns/patternProgress';
import {
  buildPatternViewerListItems,
  patternViewerListKey,
  restoreTargetIndex,
  type PatternViewerListItem,
} from '@/features/patterns/presentation/patternViewerListItems';

/**
 * Issue #86 — the viewer's list, built from sections and steps. Every expected
 * value below is written literally (plan §6.1); nothing is derived from the
 * module under test.
 */

type Step = { readonly id: string; readonly sectionId: string };

/** Steps in reading order, with `current` at `currentAt` (none when -1). */
function viewsOf(steps: readonly Step[], currentAt = 0): StepView[] {
  return steps.map((step, index) => ({
    id: step.id,
    index,
    instruction: `Do ${step.id}`,
    status:
      index < currentAt ? 'completed' : index === currentAt ? 'current' : 'todo',
  }));
}

function shape(items: readonly PatternViewerListItem[]): string[] {
  return items.map((item) =>
    item.kind === 'section'
      ? `H ${item.title} ${item.index}/${item.count}${item.empty ? ' empty' : ''}`
      : `${item.id}#${item.index}`,
  );
}

const HEAD_BODY_SECTIONS = [
  { id: 'head', title: 'Head' },
  { id: 'body', title: 'Body' },
];
const HEAD_BODY_STEPS: Step[] = [
  { id: 's0', sectionId: 'head' },
  { id: 's1', sectionId: 'head' },
  { id: 's2', sectionId: 'head' },
  { id: 's3', sectionId: 'body' },
  { id: 's4', sectionId: 'body' },
  { id: 's5', sectionId: 'body' },
];

function headBody(currentAt = 0): readonly PatternViewerListItem[] {
  return buildPatternViewerListItems(
    HEAD_BODY_SECTIONS,
    HEAD_BODY_STEPS,
    viewsOf(HEAD_BODY_STEPS, currentAt),
  );
}

describe('buildPatternViewerListItems (issue #86)', () => {
  it('U1: shows no heading for a pattern with one section, whatever it is called', () => {
    const steps: Step[] = [
      { id: 'a', sectionId: 'only' },
      { id: 'b', sectionId: 'only' },
      { id: 'c', sectionId: 'only' },
    ];
    const items = buildPatternViewerListItems(
      [{ id: 'only', title: 'Instructions' }],
      steps,
      viewsOf(steps),
    );

    expect(shape(items)).toStrictEqual(['a#0', 'b#1', 'c#2']);
    expect(items.every((item) => item.kind === 'step')).toBe(true);
  });

  it('U2: puts each heading above its own steps, numbering steps across the pattern', () => {
    expect(shape(headBody())).toStrictEqual([
      'H Head 0/2',
      's0#0',
      's1#1',
      's2#2',
      'H Body 1/2',
      's3#3',
      's4#4',
      's5#5',
    ]);
  });

  it('U2: a step item is the StepView plus its kind, nothing dropped', () => {
    expect(headBody(1)[2]).toStrictEqual({
      kind: 'step',
      id: 's1',
      index: 1,
      instruction: 'Do s1',
      status: 'current',
    });
  });

  it('U3: keeps the heading of an empty section, counted among the sections', () => {
    const steps: Step[] = [
      { id: 'a0', sectionId: 'A' },
      { id: 'a1', sectionId: 'A' },
      { id: 'c0', sectionId: 'C' },
    ];
    const items = buildPatternViewerListItems(
      [
        { id: 'A', title: 'A' },
        { id: 'B', title: 'B' },
        { id: 'C', title: 'C' },
      ],
      steps,
      viewsOf(steps),
    );

    expect(shape(items)).toStrictEqual([
      'H A 0/3',
      'a0#0',
      'a1#1',
      'H B 1/3 empty',
      'H C 2/3',
      'c0#2',
    ]);
  });

  it('U4: shows nothing at all for sections with no steps, so the empty state still shows', () => {
    expect(
      buildPatternViewerListItems(
        [
          { id: 'A', title: 'Head' },
          { id: 'B', title: 'Body' },
        ],
        [],
        [],
      ),
    ).toStrictEqual([]);
  });

  it('U5: falls back to the plain list rather than lose a step whose section is unknown', () => {
    const steps: Step[] = [
      { id: 'a0', sectionId: 'A' },
      { id: 'a1', sectionId: 'A' },
      { id: 'b0', sectionId: 'B' },
      { id: 'lost', sectionId: 'no-such-section' },
    ];
    const items = buildPatternViewerListItems(
      [
        { id: 'A', title: 'Head' },
        { id: 'B', title: 'Body' },
      ],
      steps,
      viewsOf(steps),
    );

    expect(shape(items)).toStrictEqual(['a0#0', 'a1#1', 'b0#2', 'lost#3']);
  });

  it('U5: falls back to the plain list rather than reorder steps that are not in section order', () => {
    // Reading order says b0 comes first, but B is the second section: grouping
    // would move it after a0. The viewer must show the order it was given.
    const steps: Step[] = [
      { id: 'b0', sectionId: 'B' },
      { id: 'a0', sectionId: 'A' },
    ];
    const items = buildPatternViewerListItems(
      [
        { id: 'A', title: 'Head' },
        { id: 'B', title: 'Body' },
      ],
      steps,
      viewsOf(steps),
    );

    expect(shape(items)).toStrictEqual(['b0#0', 'a0#1']);
  });
});

describe('restoreTargetIndex (issue #86)', () => {
  it("U6: targets the section's heading for its first step, the row itself otherwise", () => {
    // Items: [H Head, s0, s1, s2, H Body, s3, s4, s5]
    expect(restoreTargetIndex(headBody(3))).toBe(4);
    expect(restoreTargetIndex(headBody(4))).toBe(6);
    // The first step of the pattern: its heading is row 0, which the restore
    // treats as already in view.
    expect(restoreTargetIndex(headBody(0))).toBe(0);
    // Nothing current: every step complete.
    expect(restoreTargetIndex(headBody(6))).toBe(-1);
  });

  it('U6: on a one-section list the target is the step index, as before #86', () => {
    const steps: Step[] = Array.from({ length: 6 }, (_, index) => ({
      id: `r${index}`,
      sectionId: 'only',
    }));
    const items = buildPatternViewerListItems(
      [{ id: 'only', title: 'Steps' }],
      steps,
      viewsOf(steps, 4),
    );

    expect(restoreTargetIndex(items)).toBe(4);
  });

  it('U6: is -1 for an empty list', () => {
    expect(restoreTargetIndex([])).toBe(-1);
  });

  it('U7: builds and targets the paste caps (30 sections x 10 steps)', () => {
    const sections = Array.from({ length: 30 }, (_, index) => ({
      id: `sec${index}`,
      title: `Part ${index + 1}`,
    }));
    const steps: Step[] = Array.from({ length: 300 }, (_, index) => ({
      id: `st${index}`,
      sectionId: `sec${Math.floor(index / 10)}`,
    }));

    const started = performance.now();
    const items = buildPatternViewerListItems(
      sections,
      steps,
      viewsOf(steps, 295),
    );
    const elapsedMs = performance.now() - started;

    expect(items).toHaveLength(330);
    expect(items[319]).toStrictEqual({
      kind: 'section',
      sectionId: 'sec29',
      title: 'Part 30',
      index: 29,
      count: 30,
      empty: false,
    });
    expect(restoreTargetIndex(items)).toBe(325);
    const target = items[325];
    expect(target?.kind === 'step' ? target.id : undefined).toBe('st295');
    // Generous: the build runs once per state change, and at the caps it is
    // well under a millisecond locally. This only catches a pathological
    // (for example quadratic-in-items with a large constant) rewrite.
    expect(elapsedMs).toBeLessThan(50);
  });
});

describe('patternViewerListKey (issue #86)', () => {
  it("U8: gives every row a distinct key, and a step its own id", () => {
    // A section whose id equals a step's id: unprefixed heading keys would
    // collide, and `VirtualizedList` caches measured metrics by key.
    const steps: Step[] = [
      { id: 'x1', sectionId: 'x1' },
      { id: 'x2', sectionId: 'x1' },
      { id: 'x3', sectionId: 'x2' },
    ];
    const items = buildPatternViewerListItems(
      [
        { id: 'x1', title: 'Head' },
        { id: 'x2', title: 'Body' },
      ],
      steps,
      viewsOf(steps),
    );
    const keys = items.map(patternViewerListKey);

    expect(keys).toStrictEqual(['section:x1', 'x1', 'x2', 'section:x2', 'x3']);
    expect(new Set(keys).size).toBe(5);
  });

  it('U8: keys the Head/Body list distinctly, steps by id', () => {
    const keys = headBody().map(patternViewerListKey);

    expect(keys).toStrictEqual([
      'section:head',
      's0',
      's1',
      's2',
      'section:body',
      's3',
      's4',
      's5',
    ]);
  });
});
