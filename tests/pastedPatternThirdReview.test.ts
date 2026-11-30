/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { explainPastedPattern, parsePastedPattern, type PastedPatternDraft } from '@/domain/patterns/pastedPattern';

import { losslessViolations } from './support/pastedPatternLosslessCheck';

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

const B = '    •    ';
/** A flattened numbered item: an indented number, then a run of spaces. */
const item = (n: number, text: string) => `    ${n}    ${text}`;
/** Flattened list items, two blank lines apart as in the owner's paste. */
const spaced = (...items: readonly string[]) => items.join('\n\n\n');

describe('blocker 2: a notes block ends at the next heading or at a change of block', () => {
  const MATERIALS = { title: 'Mini Ball', notes: 'Materials\n- Scrap yarn\n- 3 mm hook' };

  it('`Instructions` after a materials list is a section with its numbered steps (refused as no-steps at 4c86a7c)', () => {
    expect(
      draftOf('Mini Ball\n\nMaterials\n- Scrap yarn\n- 3 mm hook\n\nInstructions\n1. 6 sc in magic ring (6)\n2. 2 sc in each st (12)\n3. Sc around (12)\n4. Fasten off.'),
    ).toStrictEqual({
      ...MATERIALS,
      sections: [{ name: 'Instructions', steps: ['6 sc in magic ring (6)', '2 sc in each st (12)', 'Sc around (12)', 'Fasten off.'] }],
    });
  });

  it.each([
    ['6 sc in magic ring (6)'],
    ['Create a magic ring with 6 sc (6)'],
    ['Form a magic ring and work 6 sc into it.'],
    ['Foundation: ch 21.'],
    ['Crochet 6 sc into a magic ring (6)'],
  ])('`Body` over an unnumbered first line `%s` is a section of steps', (first) => {
    expect(draftOf(`Mini Ball\n\nMaterials\n- Scrap yarn\n- 3 mm hook\n\nBody\n${first}\nSc around (12)`)).toStrictEqual({
      ...MATERIALS,
      sections: [{ name: 'Body', steps: [first, 'Sc around (12)'] }],
    });
  });

  it('a numbered list after a materials list with no heading at all is steps (A32)', () => {
    expect(draftOf('Mini Ball\n\nMaterials\n- Scrap yarn\n- 3 mm hook\n\n1. 6 sc in magic ring (6)\n2. 2 sc in each st (12)\n3. Fasten off.')).toStrictEqual({
      ...MATERIALS,
      sections: [{ steps: ['6 sc in magic ring (6)', '2 sc in each st (12)', 'Fasten off.'] }],
    });
  });

  it('flattened: `What you’ll need` bullets, then `Head` over list-numbered rounds', () => {
    expect(
      draftOf(
        [
          'Tiny Octopus',
          "What you'll need",
          spaced(`${B}Cotton yarn`, `${B}3 mm hook`),
          'Head',
          spaced(item(1, '6 sc in a magic ring (6)'), item(2, '2 sc in each st (12)'), item(3, '(1 sc, inc) repeat 6 times (18)')),
          'Tentacles (make 8)',
          item(1, 'Ch 12.'),
        ].join('\n'),
      ),
    ).toStrictEqual({
      title: 'Tiny Octopus',
      notes: "What you'll need\n- Cotton yarn\n- 3 mm hook",
      sections: [
        { name: 'Head', steps: ['6 sc in a magic ring (6)', '2 sc in each st (12)', '(1 sc, inc) repeat 6 times (18)'] },
        { name: 'Tentacles (make 8)', steps: ['Ch 12.'] },
      ],
    });
  });

  it('flattened: `Head`, a sentence, then a table, after a materials list', () => {
    expect(
      draftOf(
        ['Tiny Octopus', "What you'll need", `${B}Cotton yarn`, 'Head', 'The head is worked in a spiral.', 'Round', 'Instructions', 'Stitch count', '1', '6 SC into MR', '6', '2', 'INC around', '12'].join('\n'),
      ),
    ).toStrictEqual({
      title: 'Tiny Octopus',
      notes: "What you'll need\n- Cotton yarn",
      sections: [{ name: 'Head', steps: ['The head is worked in a spiral.', 'Round 1: 6 SC into MR (6)', 'Round 2: INC around (12)'] }],
    });
  });

  it('owner decision 6 after a `Tips` block: `Eyes` over one sentence is a one-step section', () => {
    expect(
      draftOf(
        ['Tiny Octopus', 'Head', item(1, 'Round 1: 6 sc in a magic ring (6)'), 'Tips', `${B}Use a marker.`, 'Eyes', 'Two French knots between rounds 3 and 4.', 'Tentacles (make 8)', item(1, 'Ch 12.')].join('\n'),
      ),
    ).toStrictEqual({
      title: 'Tiny Octopus',
      notes: 'Tips\n- Use a marker.',
      sections: [
        { name: 'Head', steps: ['Round 1: 6 sc in a magic ring (6)'] },
        { name: 'Eyes', steps: ['Two French knots between rounds 3 and 4.'] },
        { name: 'Tentacles (make 8)', steps: ['Ch 12.'] },
      ],
    });
  });

  it('a numbered materials list stays in the notes; a list restarting at 1 after a blank is the steps', () => {
    expect(draftOf('Ball\n\nMaterials\n1. Yarn\n2. Hook\n\n1. 6 sc in MR (6)\n2. Inc around (12)')).toStrictEqual({
      title: 'Ball',
      notes: 'Materials\n1. Yarn\n2. Hook',
      sections: [{ steps: ['6 sc in MR (6)', 'Inc around (12)'] }],
    });
  });
});

describe('blocker 3: a source link never takes real text with it', () => {
  it('keeps a materials bullet with `–`/`—`, a numbered step with ` - ` and a `Part 2 - Wings` heading; cuts the link and its domain word (A42)', () => {
    const raw = [
      'Bee Keyring',
      "What you'll need",
      `${B}Cotton DK yarn – about 20 g lovecrafts.com (https://www.lovecrafts.com/x?utm_source=chatgpt.com)`,
      `${B}2.5 mm hook — steel or aluminium (https://example.com/h?utm_source=chatgpt.com)`,
      'Body',
      item(1, 'Rnd 1: 6 sc in MR (6)'),
      item(2, 'Eyes - two French knots between rounds 3 and 4 (https://example.com/e?utm_source=chatgpt.com)'),
      item(3, 'Rnd 3 - sc around (https://example.com/sc?utm_source=chatgpt.com)'),
      'Part 2 - Wings ravelry.com (https://www.ravelry.com/w?utm_source=chatgpt.com)',
      item(1, 'Ch 5, sc back along the chain.'),
    ].join('\n');
    expect(draftOf(raw)).toStrictEqual({
      title: 'Bee Keyring',
      notes: "What you'll need\n- Cotton DK yarn – about 20 g\n- 2.5 mm hook — steel or aluminium",
      sections: [
        { name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)', 'Eyes - two French knots between rounds 3 and 4', 'Rnd 3 - sc around'] },
        { name: 'Part 2 - Wings', steps: ['Ch 5, sc back along the chain.'] },
      ],
    });
  });

  it('strips a markdown chat citation from the text it ends', () => {
    expect(
      stepsOf(
        '# Bee\n\n## Body\nRnd 1: 6 sc in MR (6) ([lovecrafts.com](https://www.lovecrafts.com/x?utm_source=chatgpt.com))\nWings - make 2 ([ravelry.com](https://www.ravelry.com/w?utm_source=chatgpt.com))',
      ),
    ).toStrictEqual(['Rnd 1: 6 sc in MR (6)', 'Wings - make 2']);
  });

  it('drops an image card’s caption line whole only when it is nothing but a caption', () => {
    const image = '(https://images.openai.com/static-rsc-4/abc?purpose=inline)';
    expect(
      draftOf(
        [
          'Ball',
          `Crochet ball - free pattern | Site ${image}`,
          'Body',
          item(1, `Rnd 1: 6 sc in MR (6) ${image}`),
          item(2, `Stuff firmly ${image}`),
          `${B}Hook: 4 mm ${image}`,
          `${B}Yarn: cotton`,
        ].join('\n'),
      ),
    ).toStrictEqual({
      title: 'Ball',
      sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)', 'Stuff firmly', 'Hook: 4 mm', 'Yarn: cotton'] }],
    });
  });

  it('V05: drops one 1–3 digit image count, only right after a dropped caption and before a blank line', () => {
    const caption = 'Ball photo (https://images.openai.com/a?purpose=inline)';
    // The count, then a second bare number: only the first is the count.
    expect(draftOf(['Ball', caption, '', '10', '', '12', '', 'Rnd 1: 6 sc in MR (6)'].join('\n')).notes).toBe('12');
    // A number with text right under it is not an image count.
    expect(draftOf(['Ball', caption, '10', 'Rnd 1: 6 sc in MR (6)'].join('\n')).notes).toBe('10');
    // After a source link (no image card) a number is kept.
    expect(
      draftOf(['Ball', 'site.com (https://site.com/a?utm_source=chatgpt.com)', '', '10', '', 'Rnd 1: 6 sc in MR (6)'].join('\n')).notes,
    ).toBe('10');
  });
});

describe('third review findings 1–3 and 7: abbreviation headings, front and closing matter, the title', () => {
  it.each([['Abbreviations (US terms)'], ['Abbreviations Used'], ['Stitches & Abbreviations'], ['Stitch abbreviations'], ['Stitch key']])(
    '`## %s` sends its `key – meaning` list to the notes, never the steps',
    (heading) => {
      expect(draftOf(`# Bee\n\n## ${heading}\n- ch – chain\n- sc = single crochet\n- MR: magic ring\n\n## Body\nRnd 1: 6 sc in MR (6)`)).toStrictEqual({
        title: 'Bee',
        notes: `${heading}\n- ch – chain\n- sc = single crochet\n- MR: magic ring`,
        sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)'] }],
      });
    },
  );

  it.each([
    ['Variations'], ['Care instructions'], ['Final thoughts'], ['Summary'], ['Customization ideas'], ['Customisation'],
    ['Troubleshooting'], ['Optional additions'], ['Overview'], ['Time'], ['Before you start'], ['Skill level'],
    ['Difficulty'], ['Finished size'], ['Gauge'], ['Tension'], ['Notes'], ['Tips'],
  ])('`## %s` is front or closing matter: notes, not a section', (heading) => {
    expect(draftOf(`# Bee\n\n## Body\nRnd 1: 6 sc in MR (6)\n\n## ${heading}\nA line about it.\n- And an item.`)).toStrictEqual({
      title: 'Bee',
      notes: `${heading}\nA line about it.\n- And an item.`,
      sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)'] }],
    });
  });

  it('a real part led by a notes keyword, with rounds under it, stays a section (`Tips of the ears (make 2)`)', () => {
    expect(draftOf('# Fox\n\n## Head\nRnd 1: 6 sc in MR (6)\n\n## Tips of the ears (make 2)\nRnd 1: 4 sc in MR (4)').sections).toStrictEqual([
      { name: 'Head', steps: ['Rnd 1: 6 sc in MR (6)'] },
      { name: 'Tips of the ears (make 2)', steps: ['Rnd 1: 4 sc in MR (4)'] },
    ]);
  });

  it.each([
    ["I'd be happy to help! Here is a pattern for a little bee."],
    ['What a fun project!'],
    ['Bees are one of the most rewarding little amigurumi to make, and this one works up in under an hour'],
    ['Sure thing'],
    ['Great choice'],
    ['Certainly'],
    ["Here's your bee pattern"],
  ])('after the intro line `%s`, the first `#` heading is the title', (intro) => {
    expect(draftOf(`${intro}\n\n# Buzzy the Bee\n\nRnd 1: 6 sc in MR (6)`)).toStrictEqual({
      title: 'Buzzy the Bee',
      notes: intro,
      sections: [{ steps: ['Rnd 1: 6 sc in MR (6)'] }],
    });
  });

  it('a sentence is never the title, and after plain prose a bare line is not promoted to it', () => {
    expect(draftOf('This bee is quick!\n\nBody\nRnd 1: 6 sc in MR (6)')).toStrictEqual({
      notes: 'This bee is quick!',
      sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)'] }],
    });
    // A stitch-verb sentence is not passed over as intro: it is the first step.
    expect(draftOf('Make a magic ring.\nRnd 1: 6 sc in MR (6)')).toStrictEqual({
      sections: [{ steps: ['Make a magic ring.', 'Rnd 1: 6 sc in MR (6)'] }],
    });
  });
});

describe('the third review’s surviving mutations, pinned', () => {
  it('V01: every non-blank line is placed by the walk itself (the final sweep is gone)', () => {
    // The checker's structural half fails for any line left with no disposition.
    for (const raw of [OWNER_PASTE, ownerWithRound3Count([]), 'Ball\n\n### Round 1\n\n## Arms\n:\n```\nRnd 1: 4 sc in MR (4)']) {
      expect(losslessViolations(raw)).toStrictEqual([]);
      expect(
        explainPastedPattern(raw).lines.filter((line) => line.line.trim() !== '' && line.disposition.kind === 'blank'),
      ).toStrictEqual([]);
    }
  });

  it('V11: a round label alone is never joined to a heading under it', () => {
    expect(draftOf('Ball\n\n### Round 1\n\n## Arms\nRnd 1: 4 sc in MR (4)').sections).toStrictEqual([
      { steps: ['Round 1'] },
      { name: 'Arms', steps: ['Rnd 1: 4 sc in MR (4)'] },
    ]);
  });

  it('V16: a citation line marks the paste as flattened, so a plain heading needs no blank line before it', () => {
    expect(
      draftOf('Ball\nsite.com (https://site.com/a?utm_source=chatgpt.com)\nRnd 1: 6 sc in MR (6)\nBody\nRnd 1: 4 sc in MR (4)').sections,
    ).toStrictEqual([
      { steps: ['Rnd 1: 6 sc in MR (6)'] },
      { name: 'Body', steps: ['Rnd 1: 4 sc in MR (4)'] },
    ]);
  });

  it('V17: an abbreviation key is short — a 18-character capitalised line ends the table', () => {
    const notes = draftOf('Ball\nAbbreviation\nMeaning\nSC\nSingle crochet\nSINGLE CROCHET TOG\nDecrease\nRnd 1: 6 sc in MR (6)').notes;
    expect(notes).toBe('SC — Single crochet\nSINGLE CROCHET TOG');
  });

  it('V21: a table row ends a notes block, so a sentence after the table is a step', () => {
    expect(
      draftOf('Ball\nMaterials\n- yarn\nRound\nInstructions\n1\n6 sc in MR\n2\ninc around\nThe ball is done.'),
    ).toStrictEqual({
      title: 'Ball',
      notes: 'Materials\n- yarn',
      sections: [{ steps: ['Round 1: 6 sc in MR', 'Round 2: inc around', 'The ball is done.'] }],
    });
  });

  it('V22: emoji are stripped from the title and headings only, never from a step', () => {
    expect(draftOf('# 🐝 Bee 🐝\n\n## 🧶 Body\nRnd 1: 6 sc in MR (6) 🧶\n🐝 Sew on the wings.')).toStrictEqual({
      title: 'Bee',
      sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6) 🧶', '🐝 Sew on the wings.'] }],
    });
  });
});

describe('fix loop 3 mutation self-check: guards no case reached', () => {
  it('a row whose only cell is a number is kept verbatim: the instruction or the count is missing, not known which', () => {
    expect(stepsOf(lines('Ball', 'Round', 'Instructions', 'Stitch count', '1', '6 sc in MR', '6', '2', '12', '3', 'sc around', '12'))).toStrictEqual([
      'Round 1: 6 sc in MR (6)',
      'Round 2',
      '12',
      'Round 3: sc around (12)',
    ]);
  });

  it('a row missing its count is kept verbatim when a cell after the instruction starts with a digit but is no count', () => {
    expect(
      stepsOf(lines('Ball', 'Round', 'Instructions', 'Stitch count', 'Notes', '1', '6 sc in MR', '6', 'Red', '2', 'Inc around', '2 strands held together', '3', 'sc around', '18', 'Blue')),
    ).toStrictEqual(['Round 1: 6 sc in MR (6) — Red', 'Round 2', 'Inc around', '2 strands held together', 'Round 3: sc around (18)', 'Blue']);
  });

  it('a markdown list or heading line is never a flattened table cell', () => {
    expect(draftOf(lines('Ball', 'Round', 'Instructions', 'Stitch count', '1', '6 sc in MR', '6', '2', 'inc around', '1. **Part 1: The ball**', 'Rnd 1: 4 sc in MR (4)')).sections).toStrictEqual([
      { steps: ['Round 1: 6 sc in MR (6)', 'Round 2: inc around'] },
      { name: 'Part 1: The ball', steps: ['Rnd 1: 4 sc in MR (4)'] },
    ]);
  });

  it('a pipe header row over its own rule starts a new table', () => {
    expect(
      stepsOf('Ball\n\n| Round | Instructions |\n|---|---|\n| 1 | 6 sc in MR |\n| Round | Instructions |\n|---|---|\n| 1 | 4 sc in MR |'),
    ).toStrictEqual(['Round 1: 6 sc in MR', 'Round 1: 4 sc in MR']);
  });

  it('an image caption between two list items is kept, its link cut', () => {
    expect(draftOf('Ball\n\nMaterials\n- Yarn\nYarn photo (https://images.openai.com/a?purpose=inline)\n- Hook\n\nRnd 1: 6 sc in MR (6)').notes).toBe(
      'Materials\n- Yarn\nYarn photo\n- Hook',
    );
  });
});
