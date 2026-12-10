import type { StepView } from '@/domain/patterns/patternProgress';
import { nowOnStepLabel } from '@/features/patterns/presentation/patternLabels';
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

  // Fix loop 1 (verify blocker 1): the first step of the WHOLE pattern never
  // scrolls on open, whatever headings come before it.
  const leadingEmpty = (
    emptyCount: number,
    currentAt: number,
  ): readonly PatternViewerListItem[] => {
    const sections = [
      ...Array.from({ length: emptyCount }, (_, index) => ({
        id: `e${index}`,
        title: `Empty ${index + 1}`,
      })),
      { id: 'body', title: 'Body' },
    ];
    const steps: Step[] = [
      { id: 'r0', sectionId: 'body' },
      { id: 'r1', sectionId: 'body' },
      { id: 'r2', sectionId: 'body' },
    ];

    return buildPatternViewerListItems(
      sections,
      steps,
      viewsOf(steps, currentAt),
    );
  };

  it("U6b: one leading empty section: the pattern's first step targets 0, not Body's heading", () => {
    const items = leadingEmpty(1, 0);
    // [H Empty 1, H Body, r0, r1, r2], the verify's input. Body's heading is 1.
    expect(shape(items)).toStrictEqual([
      'H Empty 1 0/2 empty',
      'H Body 1/2',
      'r0#0',
      'r1#1',
      'r2#2',
    ]);
    expect(restoreTargetIndex(items)).toBe(0);
    // A later step still targets its own row.
    expect(restoreTargetIndex(leadingEmpty(1, 1))).toBe(3);
  });

  it("U6b: two leading empty sections: the pattern's first step targets 0", () => {
    expect(restoreTargetIndex(leadingEmpty(2, 0))).toBe(0);
    expect(restoreTargetIndex(leadingEmpty(2, 2))).toBe(5);
  });

  it("U6b: every section but the last empty: the pattern's first step targets 0", () => {
    const items = leadingEmpty(4, 0);
    expect(items).toHaveLength(8);
    expect(restoreTargetIndex(items)).toBe(0);
  });

  it("U6b: a later section's first step after an empty section targets its own heading", () => {
    // [H A, a0, H B empty, H C, c0] with c0 current: C's heading (3), not B's.
    const steps: Step[] = [
      { id: 'a0', sectionId: 'A' },
      { id: 'c0', sectionId: 'C' },
    ];
    const items = buildPatternViewerListItems(
      [
        { id: 'A', title: 'A' },
        { id: 'B', title: 'B' },
        { id: 'C', title: 'C' },
      ],
      steps,
      viewsOf(steps, 1),
    );
    expect(restoreTargetIndex(items)).toBe(3);
  });

  it('U6c: follows the current step, not the first incomplete one', () => {
    // "Work on step 5" with steps 1-4 still to do, then step 4 with steps 1-3
    // to do: the target is the CURRENT step's place.
    const build = (currentId: string): readonly PatternViewerListItem[] =>
      buildPatternViewerListItems(
        HEAD_BODY_SECTIONS,
        HEAD_BODY_STEPS,
        HEAD_BODY_STEPS.map((step, index) => ({
          id: step.id,
          index,
          instruction: `Do ${step.id}`,
          status: step.id === currentId ? 'current' : 'todo',
        })),
      );

    expect(restoreTargetIndex(build('s4'))).toBe(6);
    expect(restoreTargetIndex(build('s3'))).toBe(4);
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

    const items = buildPatternViewerListItems(
      sections,
      steps,
      viewsOf(steps, 295),
    );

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
  });
});

describe('patternViewerListKey (issue #86)', () => {
  it('U8: gives every row a distinct key, and a step its own id', () => {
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

describe('nowOnStepLabel (issue #86)', () => {
  it('ends the sentence once, whatever the section title ends with', () => {
    expect(nowOnStepLabel(4, 'Body')).toBe('Now on step 4, in Body.');
    expect(nowOnStepLabel(3, 'Finish. Then rest?')).toBe(
      'Now on step 3, in Finish. Then rest?',
    );
    expect(nowOnStepLabel(2, 'Eyes (make 2)')).toBe(
      'Now on step 2, in Eyes (make 2).',
    );
    expect(nowOnStepLabel(5, 'Last round!')).toBe(
      'Now on step 5, in Last round!',
    );
    expect(nowOnStepLabel(6, 'Edging, etc.')).toBe(
      'Now on step 6, in Edging, etc.',
    );
    expect(nowOnStepLabel(7, 'And so on\u2026')).toBe(
      'Now on step 7, in And so on\u2026',
    );
    // PR #101 re-verify W3: a mark inside the title, not at its end, still
    // gets the full stop (an unanchored match would drop it).
    expect(nowOnStepLabel(4, 'No. 2 sleeve')).toBe(
      'Now on step 4, in No. 2 sleeve.',
    );
  });

  it('is the base wording, byte for byte, without a section', () => {
    expect(nowOnStepLabel(3, undefined)).toBe('Now on step 3.');
  });
});
