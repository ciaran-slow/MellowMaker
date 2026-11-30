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

  it('a range first row not starting at 1 is confirmed by the number after its end', () => {
    expect(
      stepsOf(lines('Strip', 'Row', 'Instructions', 'Stitch count', 'Setup', 'Ch 10', '10', '5–7', 'Sc across', '11', '8', 'Sc across', '11')),
    ).toStrictEqual(['Setup: Ch 10 (10)', 'Row 5–7: Sc across (11)', 'Row 8: Sc across (11)']);
  });

  it('a one-row table that does not start at 1: the count is not taken over the row’s own number', () => {
    // `10` is confirmed by row 5's count `11`; `5` is confirmed by nothing.
    // Either could be the first row's number, so the table is kept as written.
    const table = ['Setup', 'Ch 10', '10', 'Loose chain', '5', 'Sc in each ch, 2 sc in last', '11', 'Turn'];

    expect(stepsOf(lines('Shawl', 'Row', 'Instructions', 'Stitch count', 'Notes', ...table, 'Fasten off.'))).toStrictEqual([
      ...table,
      'Fasten off.',
    ]);
  });

  it('a label row with no instruction: its count is its first count-shaped cell, wherever it falls', () => {
    expect(
      stepsOf(lines('Ball', 'Round', 'Instructions', 'Stitch count', 'Setup', '22', '12', 'Sc around', '22', '13', 'Dec around', '20')),
    ).toStrictEqual(['Setup', '22', 'Round 12: Sc around (22)', 'Round 13: Dec around (20)']);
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
