/** @jest-environment node */

import { parsePastedPattern, type PastedPatternDraft } from '@/domain/patterns/pastedPattern';

import { losslessViolations } from './support/pastedPatternLosslessCheck';

/**
 * Issue #93, fix loop 4: the fourth review's items
 * (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6107170459),
 * each on the paste the review wrote out. Every expected value is written
 * literally. Flattened pastes are written one cell or line per array entry.
 */

const lines = (...parts: readonly string[]) => parts.join('\n');

function draftOf(raw: string): PastedPatternDraft {
  const result = parsePastedPattern(raw);
  if (!result.ok) {
    throw new Error(`Expected a draft, got the rejection "${result.reason}".`);
  }

  return result.draft;
}

function stepsOf(raw: string): string[] {
  return draftOf(raw).sections.flatMap((section) => [...section.steps]);
}

describe('item 1: a word-labelled first row is closed by its own cells; its count is never a row number', () => {
  it('Shawl (four columns, every cell present): the foundation row keeps its count and note, row 1 is row 1', () => {
    const shawl = lines(
      'Shawl', 'Row', 'Instructions', 'Stitch count', 'Notes',
      'Foundation', 'Ch 10', '10', 'Loose chain',
      '1', 'Sc in each ch, 2 sc in last', '11', 'Turn',
      'Fasten off.',
    );

    // The last row stops at its count (architecture §9.4; its note is #99), so
    // `Turn` is its own step here — and composed once a row follows (below).
    expect(stepsOf(shawl)).toStrictEqual([
      'Foundation: Ch 10 (10) — Loose chain',
      'Row 1: Sc in each ch, 2 sc in last (11)',
      'Turn',
      'Fasten off.',
    ]);
    expect(losslessViolations(shawl)).toStrictEqual([]);
  });

  it('Shawl with a second row: row 1 takes its note', () => {
    expect(
      stepsOf(lines(
        'Shawl', 'Row', 'Instructions', 'Stitch count', 'Notes',
        'Foundation', 'Ch 10', '10', 'Loose chain',
        '1', 'Sc in each ch, 2 sc in last', '11', 'Turn',
        '2', 'Sc across, 2 sc in last', '12', 'Turn',
        'Fasten off.',
      )),
    ).toStrictEqual([
      'Foundation: Ch 10 (10) — Loose chain',
      'Row 1: Sc in each ch, 2 sc in last (11) — Turn',
      'Row 2: Sc across, 2 sc in last (12)',
      'Turn',
      'Fasten off.',
    ]);
  });

  it.each([
    ['instruction cells that read as counts', '3 sc', '4 sc'],
    ['ordinary instruction cells', '3 sc in 2nd ch from hook', '4 sc across'],
  ])('Bunting (three columns, %s): no count is shown as a row number', (_how, first, second) => {
    expect(
      stepsOf(lines('Bunting', 'Row', 'Instructions', 'Stitch count', 'Foundation', 'Ch 2', '2', '1', first, '3', '2', second, '4')),
    ).toStrictEqual(['Foundation: Ch 2 (2)', `Row 1: ${first} (3)`, `Row 2: ${second} (4)`]);
  });

  it('MR with a count of one, then round 2 (four columns): the count is not round 1, the note is not round 1’s', () => {
    // `1` could be MR's count or round 1's number (MR then having no count, and
    // every row after it one row out of step): the table is kept as written,
    // cell by cell, and no step is called round 1.
    const ball = [
      'MR', 'Make a magic ring', '1', 'Leave a tail',
      '2', '6 sc in ring', '6', 'Pull tight',
      '3', 'Inc around', '12',
    ];

    expect(stepsOf(lines('Ball', 'Round', 'Instructions', 'Stitch count', 'Notes', ...ball))).toStrictEqual(ball);
  });

  it.each([
    ['one more than the count, cells missing on both sides', ['Row(s)', 'Instructions', 'Total stitches'], ['MR', 'Chain 1', '2', '3', '3', '2 sc in each st', '4']],
    [
      'one more than the count, which is the first row’s number',
      ['Round', 'Instructions', 'Stitch count', 'Notes'],
      ['Setup', 'Chain 1', '10', '[sc, inc] x6', '11', 'Use a marker', '11', '2 sc in each st', '12', 'Stuff now'],
    ],
    ['the count itself', ['Round', 'Instructions', 'Stitch count'], ['Start', 'Ch 5', '5', '5', 'Sc around', '6', '6', 'Sc around', '7']],
  ])('a first row numbered %s: the table is kept as written, never one row out of step', (_how, header, table) => {
    expect(stepsOf(lines('Probe', ...header, ...table))).toStrictEqual(table);
  });

  it.each([
    ['without its note (four columns)', ['Round', 'Instructions', 'Stitch count', 'Notes'], ['Ch 21', '21']],
    ['without its count (three columns)', ['Round', 'Instructions', 'Stitch count'], ['Ch 21']],
    ['without its count or note (four columns)', ['Round', 'Instructions', 'Stitch count', 'Notes'], ['Ch 21']],
  ])('a labelled first row %s ends at row 1', (_how, header, own) => {
    const draft = stepsOf(lines('Strip', ...header, 'Foundation', ...own, '1', 'Sc across', '20', '2', 'Sc across', '20', '3', 'Sc across', '20'));

    expect(draft[0]).toBe(own.length === 2 ? 'Foundation: Ch 21 (21)' : 'Foundation: Ch 21');
    expect(draft.slice(1)).toStrictEqual(['Row 1: Sc across (20)', 'Row 2: Sc across (20)', 'Row 3: Sc across (20)'].map((step) => step.replace('Row', 'Round')));
  });

  it('a labelled first row followed by a range row', () => {
    expect(
      stepsOf(lines('Strip', 'Row', 'Instructions', 'Stitch count', 'Foundation', 'Ch 10', '10', '1–3', 'Sc across', '9', '4', 'Dec at each end', '7')),
    ).toStrictEqual(['Foundation: Ch 10 (10)', 'Row 1–3: Sc across (9)', 'Row 4: Dec at each end (7)']);
  });
});
