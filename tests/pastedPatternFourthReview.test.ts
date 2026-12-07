/** @jest-environment node */

import { explainPastedPattern, parsePastedPattern, type PastedPatternDraft } from '@/domain/patterns/pastedPattern';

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

describe('item 1 (fix loop 5): a flattened table that starts with a word-labelled row is kept as written', () => {
  // A regular reading of such a table cannot be told apart from one shifted by
  // a cell when a cell is missing (fifth review,
  // https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6108842164),
  // so it is never composed: every cell is its own step, in order.
  const SHAWL = ['Shawl', 'Row', 'Instructions', 'Stitch count', 'Notes'];
  const BUNTING = ['Triangle Bunting', 'Row', 'Instructions', 'Stitch count', 'Notes'];
  const BUNTING_ROWS = [
    '1', 'Sc in 2nd ch from hook and in each ch across', '3', 'Turn',
    '2', 'Ch 1, 2 sc in first st, sc across', '4', 'Turn',
    '3', 'Ch 1, 2 sc in first st, sc across', '5', 'Turn',
  ];

  it.each([
    ['the fifth review’s Triangle Bunting (bare Foundation row, counts rising by one)', BUNTING, ['Foundation', 'Ch 4', ...BUNTING_ROWS]],
    ['the Triangle Bunting with blank lines in the empty cells', BUNTING, ['Foundation', 'Ch 4', '', '', ...BUNTING_ROWS]],
    [
      'a bare Foundation row with counts 20, 21, 22',
      ['Strip', 'Round', 'Instructions', 'Stitch count', 'Notes'],
      ['Foundation', 'Ch 21', '1', 'Sc across', '20', '2', 'Sc across', '21', '3', 'Sc across', '22'],
    ],
    ['Shawl (four columns, every cell present)', SHAWL, ['Foundation', 'Ch 10', '10', 'Loose chain', '1', 'Sc in each ch, 2 sc in last', '11', 'Turn']],
    [
      'Shawl with a second row',
      SHAWL,
      ['Foundation', 'Ch 10', '10', 'Loose chain', '1', 'Sc in each ch, 2 sc in last', '11', 'Turn', '2', 'Sc across, 2 sc in last', '12', 'Turn'],
    ],
    ['Bunting (instruction cells that read as counts)', ['Bunting', 'Row', 'Instructions', 'Stitch count'], ['Foundation', 'Ch 2', '2', '1', '3 sc', '3', '2', '4 sc', '4']],
    [
      'Bunting (ordinary instruction cells)',
      ['Bunting', 'Row', 'Instructions', 'Stitch count'],
      ['Foundation', 'Ch 2', '2', '1', '3 sc in 2nd ch from hook', '3', '2', '4 sc across', '4'],
    ],
    [
      'MR with a count of one, then round 2',
      ['Ball', 'Round', 'Instructions', 'Stitch count', 'Notes'],
      ['MR', 'Make a magic ring', '1', 'Leave a tail', '2', '6 sc in ring', '6', 'Pull tight', '3', 'Inc around', '12'],
    ],
    ['a first row one more than the count, cells missing', ['Probe', 'Row(s)', 'Instructions', 'Total stitches'], ['MR', 'Chain 1', '2', '3', '3', '2 sc in each st', '4']],
    [
      'a first row one more than the count, notes column',
      ['Probe', 'Round', 'Instructions', 'Stitch count', 'Notes'],
      ['Setup', 'Chain 1', '10', '[sc, inc] x6', '11', 'Use a marker', '11', '2 sc in each st', '12', 'Stuff now'],
    ],
    ['a first row numbered the count itself', ['Probe', 'Round', 'Instructions', 'Stitch count'], ['Start', 'Ch 5', '5', '5', 'Sc around', '6', '6', 'Sc around', '7']],
    [
      'a labelled row with its count, four columns',
      ['Strip', 'Round', 'Instructions', 'Stitch count', 'Notes'],
      ['Foundation', 'Ch 21', '21', '1', 'Sc across', '20', '2', 'Sc across', '20', '3', 'Sc across', '20'],
    ],
    [
      'a labelled row without its count, three columns',
      ['Strip', 'Round', 'Instructions', 'Stitch count'],
      ['Foundation', 'Ch 21', '1', 'Sc across', '20', '2', 'Sc across', '20', '3', 'Sc across', '20'],
    ],
    ['a labelled row followed by a range row', ['Strip', 'Row', 'Instructions', 'Stitch count'], ['Foundation', 'Ch 10', '10', '1–3', 'Sc across', '9', '4', 'Dec at each end', '7']],
    ['a range first row not starting at 1', ['Strip', 'Row', 'Instructions', 'Stitch count'], ['Setup', 'Ch 10', '10', '5–7', 'Sc across', '11', '8', 'Sc across', '11']],
    ['a one-row table that does not start at 1', SHAWL, ['Setup', 'Ch 10', '10', 'Loose chain', '5', 'Sc in each ch, 2 sc in last', '11', 'Turn']],
    ['a label row with no instruction', ['Ball', 'Round', 'Instructions', 'Stitch count'], ['Setup', '22', '12', 'Sc around', '22', '13', 'Dec around', '20']],
  ])('%s: every cell is its own step, in order, and nothing is lost', (_name, header, table) => {
    const raw = lines(...header, ...table, 'Fasten off.');

    expect(stepsOf(raw)).toStrictEqual([...table.filter((cell) => cell !== ''), 'Fasten off.']);
    expect(losslessViolations(raw)).toStrictEqual([]);
  });

  it('a markdown pipe table with a labelled first row is read as before: the labelled row joined, numbered rows composed', () => {
    expect(
      stepsOf(lines('Strip', '| Row | Instructions | Stitch count |', '|---|---|---|', '| Foundation | Ch 21 | 21 |', '| 1 | Sc across | 20 |', '| 2 | Sc across | 20 |')),
    ).toStrictEqual(['Foundation | Ch 21 | 21', 'Row 1: Sc across (20)', 'Row 2: Sc across (20)']);
  });
});

describe('item 3: a repeated number at the end of a table is the count when every earlier row had one', () => {
  const BALL = [
    'Ball', 'Round', 'Instructions', 'Stitch count',
    '1', '6 SC into MR', '6', '2', 'INC around', '12', '3', '(1 SC, INC) repeat 6 times', '18',
    '4–10', 'SC around', '18', '11', '(1 SC, DEC) repeat 6 times', '12', '12', 'DEC around', '6',
  ];

  it('the twelve-round ball composes both of its last rows', () => {
    expect(stepsOf(lines(...BALL))).toStrictEqual([
      'Round 1: 6 SC into MR (6)',
      'Round 2: INC around (12)',
      'Round 3: (1 SC, INC) repeat 6 times (18)',
      'Round 4–10: SC around (18)',
      'Round 11: (1 SC, DEC) repeat 6 times (12)',
      'Round 12: DEC around (6)',
    ]);
  });

  it('with text after the table, the last row stops at its count', () => {
    expect(stepsOf(lines(...BALL, 'Stuff firmly and close the gap.')).slice(-3)).toStrictEqual([
      'Round 11: (1 SC, DEC) repeat 6 times (12)',
      'Round 12: DEC around (6)',
      'Stuff firmly and close the gap.',
    ]);
  });

  it('four columns with an empty note written as a dash between the two numbers', () => {
    expect(
      stepsOf(lines(
        'Ball', 'Round', 'Instructions', 'Stitch count', 'Notes',
        '10', 'SC around', '18', 'Red yarn', '11', '(1 SC, DEC) repeat 6 times', '12', '—',
        '12', 'DEC around', '6', '—',
      )),
    ).toStrictEqual(['Round 10: SC around (18) — Red yarn', 'Round 11: (1 SC, DEC) repeat 6 times (12)', 'Round 12: DEC around (6)']);
  });

  it('a real note between the two numbers keeps both rows as written: the note could be either row’s', () => {
    expect(
      stepsOf(lines(
        'Ball', 'Round', 'Instructions', 'Stitch count', 'Notes',
        '10', 'SC around', '18', 'Red yarn', '11', '(1 SC, DEC) repeat 6 times', '12', 'Stuff now',
        '12', 'DEC around', '6', 'Tight',
      )),
    ).toStrictEqual([
      'Round 10: SC around (18) — Red yarn',
      'Round 11', '(1 SC, DEC) repeat 6 times', '12', 'Stuff now',
      'Round 12', 'DEC around', '6', 'Tight',
    ]);
  });

  it('a count followed by a range that starts at the same number', () => {
    expect(
      stepsOf(lines(
        'Strip', 'Row', 'Instructions', 'Sts', '1', 'Sc across', '11', '2–10', 'Ch 1, sc across', '11',
        '11–12', 'Ch 1, sc across', '11', '13', 'Ch 1, sc across', '11',
      )),
    ).toStrictEqual([
      'Row 1: Sc across (11)',
      'Row 2–10: Ch 1, sc across (11)',
      'Row 11–12: Ch 1, sc across (11)',
      'Row 13: Ch 1, sc across (11)',
    ]);
  });

  it('the same tail after a row that had lost its count keeps both rows as written', () => {
    const withoutRound3Count = BALL.filter((cell, index) => !(cell === '18' && BALL[index - 1] === '(1 SC, INC) repeat 6 times'));

    expect(stepsOf(lines(...withoutRound3Count))).toStrictEqual([
      'Round 1: 6 SC into MR (6)',
      'Round 2: INC around (12)',
      'Round 3: (1 SC, INC) repeat 6 times',
      'Round 4–10: SC around (18)',
      'Round 11', '(1 SC, DEC) repeat 6 times', '12', 'Round 12', 'DEC around', '6',
    ]);
  });

  it('a repeated number on the first row has no earlier row to go by, so both rows are kept as written', () => {
    expect(stepsOf(lines('Ball', 'Round', 'Instructions', 'Stitch count', '1', 'Sc around', '2', '2', 'Dec around', '1'))).toStrictEqual([
      'Round 1', 'Sc around', '2', 'Round 2', 'Dec around', '1',
    ]);
  });
});


describe('item 4: `Step N:` is a step, or a heading over list items', () => {
  it.each([
    ['plain', (n: number, text: string) => `Step ${n}: ${text}`],
    ['with the label in bold', (n: number, text: string) => `**Step ${n}:** ${text}`],
  ])('Flower Bookmark (%s): three steps kept as written', (_how, write) => {
    const paste = lines(
      'Flower Bookmark',
      '',
      write(1, 'Ch 5 and join with a sl st to form a ring.'),
      write(2, 'Ch 1, work 10 sc into the ring, join.'),
      write(3, 'Fasten off.'),
    );

    expect(draftOf(paste)).toStrictEqual({
      title: 'Flower Bookmark',
      sections: [
        {
          steps: [
            'Step 1: Ch 5 and join with a sl st to form a ring.',
            'Step 2: Ch 1, work 10 sc into the ring, join.',
            'Step 3: Fasten off.',
          ],
        },
      ],
    });
  });

  it('a flattened tutorial with `Step N:` titles over bullets after a materials list: one section per step title', () => {
    const paste = lines(
      'Easy Coaster',
      "What you'll need",
      '    •    Cotton yarn',
      '    •    4 mm hook',
      'Step 1: Make the foundation chain',
      '    •    Ch 11.',
      '    •    Turn.',
      'Step 2: Work the rows',
      '    •    Sc in 2nd ch from hook and across (10).',
      '    •    Repeat for 10 rows.',
      'Step 3: Finish',
      '    •    Fasten off and weave in the ends.',
    );

    expect(draftOf(paste)).toStrictEqual({
      title: 'Easy Coaster',
      notes: "What you'll need\n- Cotton yarn\n- 4 mm hook",
      sections: [
        { name: 'Step 1: Make the foundation chain', steps: ['Ch 11.', 'Turn.'] },
        { name: 'Step 2: Work the rows', steps: ['Sc in 2nd ch from hook and across (10).', 'Repeat for 10 rows.'] },
        { name: 'Step 3: Finish', steps: ['Fasten off and weave in the ends.'] },
      ],
    });
  });

  it('a short `Step N:` line with no list under it is a step, not a heading', () => {
    expect(stepsOf(lines('Coaster', '', 'Step 1: Make the chain', 'Step 2: Work the rows'))).toStrictEqual([
      'Step 1: Make the chain',
      'Step 2: Work the rows',
    ]);
  });

  it('a long `Step N:` instruction over bullets is a step, not a heading', () => {
    expect(
      draftOf(lines('Coaster', 'Step 1: Ch 11 and turn, then work one sc in each chain across', '    •    Keep it loose.', '    •    Count 10 sts.')).sections,
    ).toStrictEqual([{ steps: ['Step 1: Ch 11 and turn, then work one sc in each chain across', 'Keep it loose.', 'Count 10 sts.'] }]);
  });

  it('a `Step N:` line ends a materials block, blank line or not', () => {
    expect(draftOf(lines('Bookmark', 'Materials:', '- Cotton yarn', 'Step 1: Ch 5 and join.', 'Step 2: Fasten off.'))).toStrictEqual({
      title: 'Bookmark',
      notes: 'Materials:\n- Cotton yarn',
      sections: [{ steps: ['Step 1: Ch 5 and join.', 'Step 2: Fasten off.'] }],
    });
  });
});

describe('item 5: a whole round written as a markdown heading is a step', () => {
  it.each([
    ['one after another', ''],
    ['with blank lines between', '\n'],
  ])('`### Round N: …` lines (%s) are the steps, kept as written', (_how, gap) => {
    const paste = ['# Ball', '', '### Round 1: 6 sc in MR (6)', '### Round 2: inc around (12)', '### Round 3: sc around (12)'].join(`\n${gap}`);

    expect(draftOf(paste)).toStrictEqual({
      title: 'Ball',
      sections: [{ steps: ['Round 1: 6 sc in MR (6)', 'Round 2: inc around (12)', 'Round 3: sc around (12)'] }],
    });
  });

  it('a `###` part heading is still a heading', () => {
    expect(draftOf(lines('# Ball', '', '### Body', 'Round 1: 6 sc in MR (6)')).sections).toStrictEqual([
      { name: 'Body', steps: ['Round 1: 6 sc in MR (6)'] },
    ]);
  });
});

describe('item 6: unlabelled steps after a materials block with no heading', () => {
  it('Mini Ball: four steps after the materials', () => {
    const paste = lines(
      'Mini Ball', '', 'Materials:', 'Scrap yarn', '3 mm hook', '',
      '6 sc in magic ring', '2 sc in each st (12)', 'sc around (12)', 'Fasten off',
    );

    expect(draftOf(paste)).toStrictEqual({
      title: 'Mini Ball',
      notes: 'Materials:\nScrap yarn\n3 mm hook',
      sections: [{ steps: ['6 sc in magic ring', '2 sc in each st (12)', 'sc around (12)', 'Fasten off'] }],
    });
  });

  it('a line ending in a stitch count also leaves the block', () => {
    expect(stepsOf(lines('Mini Ball', '', 'Materials:', 'Scrap yarn', '', 'All around, sc in each st (12)', 'Fasten off'))).toStrictEqual([
      'All around, sc in each st (12)',
      'Fasten off',
    ]);
  });

  it('a prose paragraph after the blank stays in the notes', () => {
    expect(
      parsePastedPattern(lines('Mini Ball', '', 'Materials:', 'Scrap yarn', '', 'Choose a soft yarn (12 colours work).', 'Any hook will do')),
    ).toStrictEqual({ ok: false, reason: 'no-steps' });
  });

  it('inside the block, with no blank line before it, a stitch-shaped line is still a materials line', () => {
    expect(parsePastedPattern(lines('Mini Ball', '', 'Materials:', 'Scrap yarn', '4 sts markers (4)', '2 dc hooks'))).toStrictEqual({
      ok: false,
      reason: 'no-steps',
    });
  });
});

describe('item 7: a citation cut never takes text that is not a domain', () => {
  const SOURCE = '(https://site.com/a?utm_source=chatgpt.com)';

  it.each([
    ['Hook 3.5', 'Hook 3.5'],
    ['Made in the U.S', 'Made in the U.S'],
    ['Work into the ch-sp.rep', 'Work into the ch-sp.rep'],
    ['Finish with sc2tog.dec', 'Finish with sc2tog.dec'],
    ['See the chart at ballwool.com', 'See the chart at'],
    ['See the chart at www.yarn-shop.co.uk', 'See the chart at'],
  ])('`%s (…source link)` keeps `%s`', (text, kept) => {
    const report = explainPastedPattern(lines(`Round 1: ${text} ${SOURCE}`, 'Round 2: sc around (12)'));

    expect(report.result).toStrictEqual({
      ok: true,
      draft: { sections: [{ steps: [`Round 1: ${kept}`, 'Round 2: sc around (12)'] }] },
    });
  });

  it('an image card whose caption is a sentence keeps the sentence and cuts only the link', () => {
    const paste = lines(
      'Ball',
      'Round 1: 6 sc in MR (6)',
      'The finished ball should look like this. (https://images.openai.com/static-rsc-4/abc?purpose=inline)',
      'Round 2: inc around (12)',
    );

    expect(stepsOf(paste)).toStrictEqual([
      'Round 1: 6 sc in MR (6)',
      'The finished ball should look like this.',
      'Round 2: inc around (12)',
    ]);
    expect(losslessViolations(paste)).toStrictEqual([]);
  });
});

/**
 * Fix loop 6: the sixth review's items
 * (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6215588198),
 * each on the paste the review wrote out.
 */
describe('fix loop 6, blocker 1: a line that is not a table cell is never part of a table', () => {
  it.each([
    [
      'A: `1. Magic ring` under a Step header (kept at 2511a36, lost at d7e3868)',
      ['Step', 'Instructions', 'Stitches', '1. Magic ring', '6 sc in MR', '6', '2. Increase', '2 sc in each st', '12', '3. Body', 'Sc around', '12'],
      { title: 'Step', notes: 'Instructions\nStitches', sections: [{ steps: ['Magic ring', '6 sc in MR', '6', 'Increase', '2 sc in each st', '12', 'Body', 'Sc around', '12'] }] },
    ],
    [
      'B: `**Foundation**` as the first row',
      ['Simple Scarf', 'Row', 'Instructions', 'Stitches', '**Foundation**', 'Ch 21', '21', '1', 'Sc across', '20', '2', 'Sc across', '20'],
      { title: 'Simple Scarf', notes: 'Row\nInstructions\nStitches', sections: [{ name: 'Foundation', steps: ['Ch 21', '21', '1', 'Sc across', '20', '2', 'Sc across', '20'] }] },
    ],
    [
      'C: a bullet under a Steps / Notes header',
      ['Steps', 'Notes', '- Work in a spiral, do not join', 'Round 1', '6 sc in MR (6)', 'Round 2', 'Inc around (12)'],
      { title: 'Steps', notes: 'Notes', sections: [{ steps: ['Work in a spiral, do not join', 'Round 1: 6 sc in MR (6)', 'Round 2: Inc around (12)'] }] },
    ],
    [
      'a `## Head` heading under the header',
      ['Ball', 'Round', 'Instructions', 'Stitches', '## Head', '1', '6 sc in MR', '6', '2', 'Inc around', '12'],
      { title: 'Ball', notes: 'Round\nInstructions\nStitches', sections: [{ name: 'Head', steps: ['1', '6 sc in MR', '6', '2', 'Inc around', '12'] }] },
    ],
    [
      'a tab-bullet-tab line under the header',
      ['Ball', 'Round', 'Instructions', 'Stitches', '\t•\tFoundation', 'Ch 21', '21', '1', 'Sc across', '20'],
      { title: 'Ball', notes: 'Round\nInstructions', sections: [{ name: 'Stitches', steps: ['Foundation', 'Ch 21', '21', '1', 'Sc across', '20'] }] },
    ],
  ])('%s: every word is in the draft', (_name, paste, draft) => {
    const raw = lines(...paste);

    expect(parsePastedPattern(raw)).toStrictEqual({ ok: true, draft });
    expect(losslessViolations(raw)).toStrictEqual([]);
  });

  it('B is reported line by line: nothing dropped but the header cells, which are header cells', () => {
    const raw = lines('Simple Scarf', 'Row', 'Instructions', 'Stitches', '**Foundation**', 'Ch 21', '21', '1', 'Sc across', '20');

    expect(explainPastedPattern(raw).lines.filter((line) => line.disposition.kind === 'dropped')).toStrictEqual([]);
  });
});

describe('fix loop 6, blocker 2: a labelled table is kept as written over its whole extent', () => {
  it('Striped Scarf: every cell is its own step, in order, and no cell names a section', () => {
    const cells = [
      'Foundation', 'Ch 21', '21', 'Blue',
      '1', 'Sc across', '20', 'Blue',
      '2', 'Ch 1, turn, sc across', '20', 'White',
      '3', 'Ch 1, turn, sc across', '20', 'Blue',
    ];
    const raw = lines('Striped Scarf', 'Row', 'Instructions', 'Stitches', 'Colour', ...cells, 'Fasten off.');

    // The last row's note `Blue` is inside the extent (row 3's cells: at most
    // three lines after its number); `Fasten off.` is after it and is read as
    // an ordinary line, a step here.
    expect(parsePastedPattern(raw)).toStrictEqual({ ok: true, draft: { title: 'Striped Scarf', sections: [{ steps: [...cells, 'Fasten off.'] }] } });
  });

  it('row numbers written `Rnd n` are kept as written, never joined to the next cell', () => {
    const cells = ['MR', 'Make a magic ring', '6', 'Rnd 1', '6 sc in MR', '6', 'Rnd 2', 'Inc in every st', '12', 'Rnd 3', '(Sc, inc) x 6', '18'];

    expect(stepsOf(lines('Ball', 'Round', 'Instructions', 'Stitches', ...cells))).toStrictEqual(cells);
  });

  it('the label row\'s search for a row number stops at a following table\'s header (M6)', () => {
    expect(
      parsePastedPattern(lines('Ball', 'Round', 'Instructions', 'Stitches', 'Notes', 'MR', 'Round', 'Instructions', '1', '6 sc in MR', '2', 'Inc around')),
    ).toStrictEqual({
      ok: true,
      draft: { title: 'Ball', notes: 'Round\nInstructions\nStitches\nNotes\nMR', sections: [{ steps: ['Round 1: 6 sc in MR', 'Round 2: Inc around'] }] },
    });
  });

  it('two tables back to back, the first labelled: the second is still composed', () => {
    expect(
      stepsOf(lines('Ball', 'Round', 'Instructions', 'Stitches', 'MR', 'Make a magic ring', '6', '1', 'Sc around', '6', 'Round', 'Instructions', 'Stitches', '1', '6 sc in MR', '6', '2', 'Inc around', '12')),
    ).toStrictEqual(['MR', 'Make a magic ring', '6', '1', 'Sc around', '6', 'Round 1: 6 sc in MR (6)', 'Round 2: Inc around (12)']);
  });
});
