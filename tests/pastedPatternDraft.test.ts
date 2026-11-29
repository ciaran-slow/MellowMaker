/** @jest-environment node */

import { parsePastedPattern } from '@/domain/patterns/pastedPattern';
import {
  canMoveDraftStep,
  editDraftStep,
  moveDraftStep,
  removeDraftStep,
  renameDraftSection,
  toCreateInput,
  toReviewDraft,
  type ReviewDraft,
} from '@/domain/patterns/pastedPatternDraft';

import { F2, F4 } from './support/pastedPatternFixtures';

/** Issue #93 §6.3: the review's pure edits and its mapping onto the one write. */

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }

  return value;
}

/** F4 as a review draft: Head (4), Eyes (make 2) (3), Legs (Make 4) (1), Assembly (1). */
function f4Draft(): ReviewDraft {
  const parsed = parsePastedPattern(F4);
  if (!parsed.ok) {
    throw new Error('F4 must parse.');
  }

  return deepFreeze(toReviewDraft(parsed.draft));
}

function layout(draft: ReviewDraft): [string | undefined, string[]][] {
  return draft.sections.map((section) => [
    section.name,
    section.steps.map((step) => step.text),
  ]);
}

function keyOf(draft: ReviewDraft, text: string, occurrence = 0): string {
  const matches = draft.sections.flatMap((section) =>
    section.steps.filter((step) => step.text === text),
  );
  const step = matches[occurrence];
  if (step === undefined) {
    throw new Error(`No step "${text}".`);
  }

  return step.key;
}

describe('toReviewDraft', () => {
  it('keys every section and step uniquely and keeps order and names', () => {
    const draft = f4Draft();
    const keys = draft.sections.flatMap((section) => [
      section.key,
      ...section.steps.map((step) => step.key),
    ]);

    expect(new Set(keys).size).toBe(keys.length);
    expect(draft.title).toBe('Little Frog');
    expect(draft.notes).toBe('');
    expect(layout(draft)).toStrictEqual([
      ['Head', ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnds 3-5: sc around (12)', 'Rnd 6: dec around (6)']],
      ['Eyes (make 2)', ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: sc around (6)', 'Fasten off with a long tail.']],
      ['Legs (Make 4)', ['Ch 6, sl st back along the chain.']],
      ['Assembly', ['Sew the eyes to the top of the head.']],
    ]);
  });
});

describe('moveDraftStep crosses section boundaries as planStepMove does', () => {
  it('moves up from the top of Eyes to the END of Head', () => {
    const draft = f4Draft();
    const moved = moveDraftStep(draft, keyOf(draft, 'Rnd 1: 6 sc in MR (6)', 1), 'up');

    expect(layout(moved).slice(0, 2)).toStrictEqual([
      ['Head', ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnds 3-5: sc around (12)', 'Rnd 6: dec around (6)', 'Rnd 1: 6 sc in MR (6)']],
      ['Eyes (make 2)', ['Rnd 2: sc around (6)', 'Fasten off with a long tail.']],
    ]);
  });

  it('moves down from the bottom of Head to the START of Eyes', () => {
    const draft = f4Draft();
    const moved = moveDraftStep(draft, keyOf(draft, 'Rnd 6: dec around (6)'), 'down');

    expect(layout(moved).slice(0, 2)).toStrictEqual([
      ['Head', ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnds 3-5: sc around (12)']],
      ['Eyes (make 2)', ['Rnd 6: dec around (6)', 'Rnd 1: 6 sc in MR (6)', 'Rnd 2: sc around (6)', 'Fasten off with a long tail.']],
    ]);
  });

  it('swaps within a section', () => {
    const draft = f4Draft();
    const moved = moveDraftStep(draft, keyOf(draft, 'Rnd 2: inc around (12)'), 'up');

    expect(layout(moved)[0]?.[1].slice(0, 2)).toStrictEqual([
      'Rnd 2: inc around (12)',
      'Rnd 1: 6 sc in MR (6)',
    ]);
  });

  it('moves into an empty neighbour at its start', () => {
    const draft = f4Draft();
    const emptied = removeDraftStep(draft, keyOf(draft, 'Ch 6, sl st back along the chain.'));
    const down = moveDraftStep(emptied, keyOf(emptied, 'Fasten off with a long tail.'), 'down');

    expect(layout(down)[2]).toStrictEqual(['Legs (Make 4)', ['Fasten off with a long tail.']]);
  });

  it('has no move for the first step up or the last step down', () => {
    const draft = f4Draft();
    const first = keyOf(draft, 'Rnd 1: 6 sc in MR (6)');
    const last = keyOf(draft, 'Sew the eyes to the top of the head.');

    expect(canMoveDraftStep(draft, first, 'up')).toBe(false);
    expect(canMoveDraftStep(draft, first, 'down')).toBe(true);
    expect(canMoveDraftStep(draft, last, 'down')).toBe(false);
    expect(canMoveDraftStep(draft, last, 'up')).toBe(true);
    expect(moveDraftStep(draft, first, 'up')).toBe(draft);
    expect(moveDraftStep(draft, last, 'down')).toBe(draft);
  });
});

describe('editing, removing and renaming', () => {
  it('edits one step by key, leaving its twin in another section alone', () => {
    const draft = f4Draft();
    const edited = editDraftStep(draft, keyOf(draft, 'Rnd 1: 6 sc in MR (6)', 1), 'Rnd 1: 5 sc in MR (5)');

    expect(layout(edited)[0]?.[1][0]).toBe('Rnd 1: 6 sc in MR (6)');
    expect(layout(edited)[1]?.[1][0]).toBe('Rnd 1: 5 sc in MR (5)');
  });

  it('renames one section', () => {
    const draft = f4Draft();
    const renamed = renameDraftSection(draft, draft.sections[1]?.key ?? '', 'Eyes');

    expect(renamed.sections.map((section) => section.name)).toStrictEqual([
      'Head',
      'Eyes',
      'Legs (Make 4)',
      'Assembly',
    ]);
  });

  it('never mutates its (frozen) input', () => {
    const draft = f4Draft();
    const before = JSON.stringify(draft);

    // Each would throw on a frozen object if it mutated in place.
    editDraftStep(draft, keyOf(draft, 'Rnd 2: inc around (12)'), 'Rnd 2: inc x6 (12)');
    removeDraftStep(draft, keyOf(draft, 'Rnd 2: inc around (12)'));
    renameDraftSection(draft, draft.sections[0]?.key ?? '', 'Top');
    moveDraftStep(draft, keyOf(draft, 'Rnd 6: dec around (6)'), 'down');
    moveDraftStep(draft, keyOf(draft, 'Rnd 2: inc around (12)'), 'up');
    toCreateInput(draft);

    expect(JSON.stringify(draft)).toBe(before);
  });
});

describe('toCreateInput maps the reviewed draft onto the one write', () => {
  it('maps every section and step in order, with notes', () => {
    const draft = f4Draft();

    expect(toCreateInput({ ...draft, notes: '  Worsted yarn  ' })).toStrictEqual({
      ok: true,
      input: {
        title: 'Little Frog',
        notes: 'Worsted yarn',
        sections: [
          { title: 'Head', steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnds 3-5: sc around (12)', 'Rnd 6: dec around (6)'] },
          { title: 'Eyes (make 2)', steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: sc around (6)', 'Fasten off with a long tail.'] },
          { title: 'Legs (Make 4)', steps: ['Ch 6, sl st back along the chain.'] },
          { title: 'Assembly', steps: ['Sew the eyes to the top of the head.'] },
        ],
      },
    });
  });

  it('drops a section whose last step was removed', () => {
    const draft = f4Draft();
    const result = toCreateInput(
      removeDraftStep(draft, keyOf(draft, 'Ch 6, sl st back along the chain.')),
    );

    expect(result.ok && result.input.sections.map((section) => section.title)).toStrictEqual([
      'Head',
      'Eyes (make 2)',
      'Assembly',
    ]);
  });

  it('saves an unnamed section as "Steps" and omits blank notes', () => {
    const parsed = parsePastedPattern(F2);
    if (!parsed.ok) {
      throw new Error('F2 must parse.');
    }
    const draft = { ...toReviewDraft(parsed.draft), notes: '  \n ' };
    const result = toCreateInput(draft);

    expect(result.ok).toBe(true);
    expect(result.ok && result.input.sections.map((section) => section.title)).toStrictEqual(['Steps']);
    expect(result.ok && 'notes' in result.input).toBe(false);
  });

  it('refuses a blanked section name with "Give this section a name."', () => {
    const draft = f4Draft();
    const key = draft.sections[1]?.key ?? '';

    expect(toCreateInput(renameDraftSection(draft, key, '  \t '))).toStrictEqual({
      ok: false,
      field: { section: key },
      message: 'Give this section a name.',
    });
    expect(toCreateInput(renameDraftSection(draft, key, ''))).toStrictEqual({
      ok: false,
      field: { section: key },
      message: 'Give this section a name.',
    });
  });

  it('refuses a blanked step with the step message (verify D1)', () => {
    const draft = f4Draft();
    const edited = editDraftStep(draft, keyOf(draft, 'Rnd 2: inc around (12)'), '   ');

    expect(toCreateInput(edited)).toStrictEqual({
      ok: false,
      field: 'steps',
      message: 'Write what this step does before adding it.',
    });
  });

  it('saves a renamed section name trimmed (verify D2)', () => {
    const draft = f4Draft();
    const result = toCreateInput(renameDraftSection(draft, draft.sections[0]?.key ?? '', '  Head piece  '));

    expect(result.ok && result.input.sections[0]?.title).toBe('Head piece');
  });

  it('refuses an empty title with the title message', () => {
    expect(toCreateInput({ ...f4Draft(), title: '   ' })).toStrictEqual({
      ok: false,
      field: 'title',
      message: 'Give your pattern a name to save it.',
    });
  });

  it('refuses a draft with every step removed', () => {
    let draft = f4Draft();
    for (const step of draft.sections.flatMap((section) => section.steps)) {
      draft = removeDraftStep(draft, step.key);
    }

    expect(toCreateInput(draft)).toStrictEqual({
      ok: false,
      field: 'steps',
      message: 'Keep at least one step to save this pattern.',
    });
  });
});
