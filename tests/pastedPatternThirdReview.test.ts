/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { parsePastedPattern, type PastedPatternDraft } from '@/domain/patterns/pastedPattern';

/**
 * Issue #93, fix loop 3: the third review's blockers
 * (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6104863576),
 * each on the paste it named, plus the pastes this loop found while building the
 * row-number-anchored table reading. Every expected value is written literally.
 * Flattened pastes are written one cell or line per array entry.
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

const OWNER_PASTE = readFileSync(join(__dirname, 'fixtures', 'pasted', 'chatgpt-select-copy-pokeball.txt'), 'utf8');

/** The owner's paste with round 3's count cell (`18`, line 81) replaced. */
function ownerWithRound3Count(replacement: readonly string[]): string {
  const all = OWNER_PASTE.split('\n');
  const at = all.findIndex(
    (line, index) => line === '18' && all[index - 1] === '(1 SC, INC) repeat 6 times' && all[index - 2] === '3',
  );
  expect(at).toBe(80);

  return [...all.slice(0, at), ...replacement, ...all.slice(at + 1)].join('\n');
}

const RED_SECTION_WITHOUT_ROUND_3_COUNT = [
  'Round 1: 6 SC into MR (6)',
  'Round 2: INC around (12)',
  'Round 3: (1 SC, INC) repeat 6 times',
  'Round 4: (2 SC, INC) repeat 6 times (24)',
  'Round 5: (3 SC, INC) repeat 6 times (30)',
  'Round 6: (4 SC, INC) repeat 6 times (36)',
  'Round 7: (5 SC, INC) repeat 6 times (42)',
  'Round 8: (6 SC, INC) repeat 6 times (48)',
  'Round 9: (7 SC, INC) repeat 6 times (54)',
  'Round 10: (8 SC, INC) repeat 6 times (60)',
];

describe('blocker 1 / 4: a table is read by its row numbers, never by what a cell says', () => {
  it.each([
    ['removed (the clipboard writes nothing for the empty cell)', []],
    ['emptied (the clipboard writes an empty line)', ['']],
    ['written as a dash', ['—']],
  ])('the owner’s paste with round 3’s count %s: round 3 has no count, every other round is exact', (_how, replacement) => {
    const draft = draftOf(ownerWithRound3Count(replacement));
    const owner = draftOf(OWNER_PASTE);

    expect(draft.sections.map((section) => [section.name, section.steps.length])).toStrictEqual([
      ['Part 1: The Poké Ball', 1],
      ['Red section', 10],
      ['Black middle band', 3],
      ['White section', 14],
      ['Part 2: The Poké Ball button', 8],
      ['Part 3: Assembly', 4],
    ]);
    expect(draft.sections[1]?.steps).toStrictEqual(RED_SECTION_WITHOUT_ROUND_3_COUNT);
    // Every section after the first table is the owner's, step for step.
    expect(draft.sections.slice(2)).toStrictEqual(owner.sections.slice(2));
    expect(draft.notes).toBe(owner.notes);
  });

  it('Dec → Decrease (the last review’s B3 paste, one word changed) gives no round a count it does not have', () => {
    expect(
      stepsOf(
        lines('Mini Egg', 'Round', 'Instructions', 'Stitch count', '1', '6 sc in MR', '6', '2', 'Increase in each st', '12', '3', 'Stuff firmly', '4', 'Decrease around and fasten off'),
      ),
    ).toStrictEqual([
      'Round 1: 6 sc in MR (6)',
      'Round 2: Increase in each st (12)',
      'Round 3: Stuff firmly',
      // Round 3 has no count, so `4` may be its count or round 4's number:
      // the last row is kept as written, never composed.
      '4',
      'Decrease around and fasten off',
    ]);
  });

  it('a missing count mid-table, the next instruction starting with a digit (A28b)', () => {
    expect(
      stepsOf(
        lines('Little Ball', 'Round', 'Instructions', 'Stitch count', '1', '6 sc in MR', '6', '2', '2 sc in each st', '12', '3', 'Place a marker and stuff lightly', '4', '1 sc in each st around', '12', '5', 'Single crochet 2 together around', '6', '6', 'Fasten off and close'),
      ),
    ).toStrictEqual([
      'Round 1: 6 sc in MR (6)',
      'Round 2: 2 sc in each st (12)',
      'Round 3: Place a marker and stuff lightly',
      'Round 4: 1 sc in each st around (12)',
      // `6` then `6`: the first is round 5's count, the second round 6.
      'Round 5: Single crochet 2 together around (6)',
      'Round 6: Fasten off and close',
    ]);
  });

  it('a first row labelled with a word: `Foundation` and `MR` are rows, never `Row 21` or `Round 6` (A29)', () => {
    expect(
      stepsOf(
        lines('Textured Scarf', 'Row', 'Instructions', 'Stitch count', 'Foundation', 'Ch 21', '21', '1', 'Sc in 2nd ch from hook and across', '20', '2', 'Ch 1, turn, sc in back loop across', '20', '3–80', 'Repeat row 2', '20'),
      ),
    ).toStrictEqual([
      'Foundation: Ch 21 (21)',
      'Row 1: Sc in 2nd ch from hook and across (20)',
      'Row 2: Ch 1, turn, sc in back loop across (20)',
      'Row 3–80: Repeat row 2 (20)',
    ]);
    expect(
      stepsOf(lines('Tiny Ball', 'Round', 'Instructions', 'Stitch count', 'MR', '6 sc in magic ring', '6', '2', 'Inc in each st', '12', '3', 'Sc around', '12')),
    ).toStrictEqual(['MR: 6 sc in magic ring (6)', 'Round 2: Inc in each st (12)', 'Round 3: Sc around (12)']);
  });

  it.each([
    ['omitted', []],
    ['written as an empty line', ['']],
  ])('a four-column table whose Notes cell is %s on some rows composes every row (A39, A40)', (_how, empty) => {
    expect(
      stepsOf(
        lines('Cactus', 'Round', 'Instructions', 'Stitch count', 'Notes', '1', '6 SC into MR', '6', 'Green yarn', '2', 'INC around', '12', ...empty, '3', 'SC around', '12', ...empty, '4', 'SC around', '12', 'Add stuffing', '5', 'DEC around', '6'),
      ),
    ).toStrictEqual([
      'Round 1: 6 SC into MR (6) — Green yarn',
      'Round 2: INC around (12)',
      'Round 3: SC around (12)',
      'Round 4: SC around (12) — Add stuffing',
      'Round 5: DEC around (6)',
    ]);
  });

  it('header vocabulary: `#`, `Rnd.`, `Row(s)`, `Round number`, `Number of stitches`, counts `6 sc` and `12 (+6)`', () => {
    expect(stepsOf(lines('Egg', '#', 'Instructions', 'Stitch count', '1', '6 sc in MR', '6', '2', 'Inc around', '12'))).toStrictEqual([
      '#1: 6 sc in MR (6)',
      '#2: Inc around (12)',
    ]);
    expect(stepsOf(lines('Egg', 'Rnd.', 'Instructions', 'Sts', '1', '6 sc in MR', '6', '2', 'Inc around', '12'))).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'Rnd 2: Inc around (12)',
    ]);
    expect(stepsOf(lines('Scarf', 'Row(s)', 'Instructions', '1', 'Ch 21, turn', '2–20', 'Sc across'))).toStrictEqual([
      'Row 1: Ch 21, turn',
      'Row 2–20: Sc across',
    ]);
    expect(
      stepsOf(lines('Egg', 'Round number', 'Instructions', 'Number of stitches', '1', '6 sc in MR', '6 sc', '2', 'Inc around', '12 (+6)')),
    ).toStrictEqual(['Round 1: 6 sc in MR (6 sc)', 'Round 2: Inc around (12 (+6))']);
  });

  it('a markdown pipe table with an empty count cell composes that row with no count', () => {
    expect(
      stepsOf(lines('## Egg', '', '| Round | Instructions | Stitches |', '|---|---|---|', '| 1 | 6 sc in MR | 6 |', '| 2 | Stuff firmly | |', '| 3 | Decrease around | 6 |')),
    ).toStrictEqual(['Round 1: 6 sc in MR (6)', 'Round 2: Stuff firmly', 'Round 3: Decrease around (6)']);
  });
});

describe('fix loop 3: pastes the prescribed walk alone reads wrong (each pinned)', () => {
  it('`4` then a note then `4`: the first `4` is the row’s count when only that reading fits', () => {
    // Four columns, round 3's count is 4 (the next round's number), every cell present.
    expect(
      stepsOf(lines('Arm', 'Round', 'Instructions', 'Stitch count', 'Notes', '3', 'sc around', '4', 'Red', '4', 'Inc around', '24', 'Blue', '5', 'sc', '30')),
    ).toStrictEqual(['Round 3: sc around (4) — Red', 'Round 4: Inc around (24) — Blue', 'Round 5: sc (30)']);
  });

  it('`7` then `7` where round 6 lost its count and round 7 its instruction: neither row is composed', () => {
    // Read as the prescribed rule alone reads it, round 6 would show `(7)`,
    // round 7's count. Both readings fit, so both rows stay as written.
    expect(stepsOf(lines('Arm', 'Round', 'Instructions', 'Stitch count', '6', 'Work even', '7', '7', '8', 'Dec around', '6'))).toStrictEqual([
      'Round 6',
      'Work even',
      '7',
      'Round 7',
      'Round 8: Dec around (6)',
    ]);
    expect(
      stepsOf(lines('Arm', 'Round', 'Instructions', 'Stitch count', 'Notes', '4', 'sc around', '4', '5', '5', 'Stuff now', '6', 'Dec around', '18', 'Red')),
    ).toStrictEqual(['Round 4', 'sc around', '4', '5', 'Round 5', 'Stuff now', 'Round 6: Dec around (18)', 'Red']);
  });

  it('a count equal to the next round on the table’s last line is a count, not an empty row', () => {
    expect(stepsOf(lines('Arm', 'Round', 'Instructions', 'Stitch count', '6', 'sc around', '12', '7', 'dec around', '8'))).toStrictEqual([
      'Round 6: sc around (12)',
      'Round 7: dec around (8)',
    ]);
  });
});
