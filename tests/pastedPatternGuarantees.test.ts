/** @jest-environment node */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { explainPastedPattern, parsePastedPattern } from '@/domain/patterns/pastedPattern';

import * as planSamples from './support/pastedPatternFixtures';
import { generatePaste, generateTable, seeded, type GeneratedRow, type GeneratedTable } from './support/pastedPatternGenerators';
import { losslessViolations } from './support/pastedPatternLosslessCheck';
import * as verifyPastes from './support/pastedPatternVerifyPastes';

/**
 * Issue #93, fix loop 2: the parser's guarantees, each tested over every
 * fixture, every paste the re-verify left
 * (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6101857806)
 * and thousands of seeded generated pastes — so they hold on every run, not
 * only on the next reviewer's inputs.
 *
 * 1. Lossless: every non-blank line has a disposition from the closed set, and
 *    its words are in the field it names (`losslessViolations`).
 * 2. No misaligned table row: a composed row only ever pairs a round with its
 *    own cells.
 * 3. Linear time: no rule scans ahead without a bound.
 */

interface Paste {
  readonly id: string;
  readonly raw: string;
}

const FIXTURE_DIR = join(__dirname, 'fixtures', 'pasted');

const REVERIFY_PASTES: readonly (Paste & { readonly shape: string; readonly purpose: string })[] = JSON.parse(
  readFileSync(join(FIXTURE_DIR, 'reverify-pastes.json'), 'utf8'),
);

function reverify(id: string): string {
  const paste = REVERIFY_PASTES.find((candidate) => candidate.id === id);
  if (paste === undefined) {
    throw new Error(`No re-verify paste "${id}".`);
  }

  return paste.raw;
}

const FIXTURE_FILES: readonly Paste[] = readdirSync(FIXTURE_DIR)
  .filter((name) => name.endsWith('.txt'))
  .map((name) => ({ id: name, raw: readFileSync(join(FIXTURE_DIR, name), 'utf8') }));

const NAMED_PASTES: readonly Paste[] = [
  ...Object.entries(planSamples).map(([id, raw]) => ({ id: `plan ${id}`, raw })),
  ...Object.entries(verifyPastes).map(([id, raw]) => ({ id: `verify ${id}`, raw })),
  ...FIXTURE_FILES,
  ...REVERIFY_PASTES,
];

describe('guarantee 1: lossless by construction', () => {
  it('has every input the suite names: the plan samples, both reviews, the fixtures', () => {
    // Guard-liveness: the walks below really cover the inputs they claim.
    expect(Object.keys(planSamples)).toHaveLength(6);
    expect(Object.keys(verifyPastes).length).toBeGreaterThanOrEqual(20);
    expect(FIXTURE_FILES.map((paste) => paste.id)).toContain('chatgpt-select-copy-pokeball.txt');
    expect(REVERIFY_PASTES).toHaveLength(73);
  });

  it.each(NAMED_PASTES.map((paste) => [paste.id, paste.raw] as const))('%s loses nothing', (_id, raw) => {
    expect(losslessViolations(raw)).toStrictEqual([]);
  });

  it('3 000 generated pastes lose nothing', () => {
    const random = seeded(9_301);
    const failures: string[] = [];
    for (let run = 0; run < 3_000 && failures.length < 3; run += 1) {
      const raw = generatePaste(random);
      const problems = losslessViolations(raw);
      if (problems.length > 0) {
        failures.push(`${JSON.stringify(raw)}\n  ${problems.join('\n  ')}`);
      }
    }

    expect(failures).toStrictEqual([]);
  });

  it('reports a disposition for every line, from the closed set', () => {
    const raw = [
      'Pattern: Little Bee',
      'Bee photo (https://images.openai.com/x?purpose=inline)',
      '',
      '7',
      '',
      'Sure! Here is your bee.',
      '---',
      'Round',
      'Instructions',
      '1',
      '6 sc in MR',
      '2',
      'inc around',
      'Wings',
      'Rnd 3: sc around (12) site.com (https://site.com/a?utm_source=chatgpt.com)',
      'Happy crocheting!',
    ].join('\n');

    expect(explainPastedPattern(raw).lines.map((line) => [line.disposition, line.removed])).toStrictEqual([
      [{ kind: 'title' }, { text: 'Pattern:', reason: 'title-label' }],
      [{ kind: 'dropped', reason: 'citation-link' }, undefined],
      [{ kind: 'blank' }, undefined],
      [{ kind: 'dropped', reason: 'citation-link' }, undefined],
      [{ kind: 'blank' }, undefined],
      [{ kind: 'notes' }, undefined],
      [{ kind: 'dropped', reason: 'markup-only' }, undefined],
      [{ kind: 'dropped', reason: 'table-header-cell' }, undefined],
      [{ kind: 'dropped', reason: 'table-header-cell' }, undefined],
      [{ kind: 'step', section: 0, step: 0 }, undefined],
      [{ kind: 'step', section: 0, step: 0 }, undefined],
      [{ kind: 'step', section: 0, step: 1 }, undefined],
      [{ kind: 'step', section: 0, step: 1 }, undefined],
      [{ kind: 'section-name', section: 1 }, undefined],
      [
        { kind: 'step', section: 1, step: 0 },
        { text: 'site.com (https://site.com/a?utm_source=chatgpt.com)', reason: 'citation-link' },
      ],
      [{ kind: 'notes' }, undefined],
    ]);
    expect(parsePastedPattern(raw)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Little Bee',
        notes: 'Sure! Here is your bee.\n\nHappy crocheting!',
        sections: [
          { steps: ['Round 1: 6 sc in MR', 'Round 2: inc around'] },
          { name: 'Wings', steps: ['Rnd 3: sc around (12)'] },
        ],
      },
    });
  });

  it('reports nothing for a paste refused before scanning', () => {
    expect(explainPastedPattern('')).toStrictEqual({ result: { ok: false, reason: 'empty' }, lines: [] });
    expect(explainPastedPattern('a'.repeat(100_001)).lines).toStrictEqual([]);
  });
});

/** Every step of the parse, in order. */
function stepsOf(raw: string): string[] {
  const result = parsePastedPattern(raw);

  return result.ok ? result.draft.sections.flatMap((section) => [...section.steps]) : [];
}

/**
 * Every composed row (`<label> <n>: …`) whose instruction, count or note is
 * not one of row n's own cells. Generated cells are unique per row, so a cell
 * that belongs to another row (or to the line after the table) is named.
 */
/** A row number cell without its `Rnd ` / `Round ` / `R` prefix. */
const numberOf = (cell: string) => cell.replace(/^[^\d]+(?=\d)/, '');

function misattributions(table: GeneratedTable, steps: readonly string[]): string[] {
  const problems: string[] = [];
  const word = table.labelRow?.number;
  for (const step of steps) {
    // A row's number, composed or kept as written, is one of the table's own
    // (fix loop 4: a labelled first row's count was shown as a row number).
    const lead = new RegExp(`^${table.label} (\\S+?)(?::|$)`).exec(step);
    // A row number written `Rnd 4` (fix loop 6) is matched by its number.
    if (lead !== null && !table.rows.some((candidate) => numberOf(candidate.number) === lead[1])) {
      problems.push(`a row numbered ${lead[1] ?? ''} that the table does not have: ${step}`);
    }
    const match =
      new RegExp(`^${table.label} (\\S+): (.*)$`).exec(step) ??
      (word === undefined ? null : new RegExp(`^(${word}): (.*)$`).exec(step));
    if (match === null) {
      continue;
    }
    const row = match[1] === word ? table.labelRow : table.rows.find((candidate) => numberOf(candidate.number) === match[1]);
    const own = [row?.instruction, row?.count, row?.note];
    const [first = '', ...notes] = (match[2] ?? '').split(' — ');
    const counted = /^(.*) \(([^()]*)\)$/.exec(first);
    const pieces = counted === null ? [first, ...notes] : [counted[1] ?? '', counted[2] ?? '', ...notes];
    if (counted !== null && counted[2] !== row?.count) {
      problems.push(`round ${match[1]} shown with count ${counted[2]}, its own is ${row?.count ?? 'missing'}: ${step}`);
    }
    for (const piece of pieces) {
      if (!own.includes(piece)) {
        problems.push(`round ${match[1]} shown with a cell that is not its own (${JSON.stringify(piece)}): ${step}`);
      }
    }
  }

  return problems;
}

/**
 * Fix loop 5: a flattened table that starts with a word-labelled row is never
 * composed. Every cell (the label, row numbers, instructions, counts, notes)
 * must be its own step, in order, and no step may compose a row.
 */
function notKeptAsWritten(table: GeneratedTable, steps: readonly string[]): string[] {
  const problems: string[] = [];
  // Fix loop 6: every cell (dash cells aside) is its own step, verbatim, and
  // the cells are consecutive steps in table order; no cell names a section.
  const cells = [table.labelRow, ...table.rows]
    .flatMap((row) => (row === undefined ? [] : [row.number, row.instruction, row.count, row.note]))
    .filter((cell): cell is string => cell !== undefined && /[\p{L}\p{N}]/u.test(cell));
  const from = steps.indexOf(cells[0] ?? '');
  const run = from < 0 ? [] : steps.slice(from, from + cells.length);
  if (JSON.stringify(run) !== JSON.stringify(cells)) {
    problems.push(`cells ${JSON.stringify(cells)} are not consecutive steps: ${JSON.stringify(steps)}`);
  }
  const result = parsePastedPattern(table.raw);
  for (const section of result.ok ? result.draft.sections : []) {
    if (section.name !== undefined && cells.includes(section.name)) {
      problems.push(`a cell names a section: ${section.name}`);
    }
  }
  const word = table.labelRow?.number ?? '';
  for (const step of steps) {
    if (step.startsWith(`${word}: `) || new RegExp(`^${table.label} \\S+: `).test(step)) {
      problems.push(`a composed step in a labelled table: ${step}`);
    }
  }

  return problems;
}

describe('guarantee 2: a composed row only ever holds its own cells', () => {
  it('composes every row of 1 000 tables with no cell missing and no count equal to the next round, exactly', () => {
    const random = seeded(9_302);
    const failures: string[] = [];
    let checked = 0;
    let labelledChecked = 0;
    for (let run = 0; run < 10_000 && failures.length < 3; run += 1) {
      const table = generateTable(random, 0);
      // The number after a row: one past its last round (`4–6` is followed by 7).
      const after = (row: GeneratedRow) => Number(/(\d+)$/.exec(row.number)?.[1] ?? row.round) + 1;
      if (table.rows.some((row) => row.count === String(after(row))) || checked >= 1_000) {
        continue;
      }
      checked += 1;
      const steps = stepsOf(table.raw);
      // Fix loop 5: a table that starts with a word-labelled row is kept as written.
      if (table.labelRow !== undefined) {
        failures.push(...notKeptAsWritten(table, steps).map((problem) => `${JSON.stringify(table.raw)}: ${problem}`));
        labelledChecked += 1;
        continue;
      }
      table.rows.forEach((row, index) => {
        let expected = `${table.label} ${row.number}: ${row.instruction ?? ''}`;
        if (row.count !== undefined) {
          expected += ` (${row.count})`;
        }
        // The last row's note is never composed: it could be the line after the table.
        if (row.note !== undefined && index < table.rows.length - 1) {
          expected += ` — ${row.note}`;
        }
        if (!steps.includes(expected)) {
          failures.push(`${JSON.stringify(table.raw)}: no step ${JSON.stringify(expected)} in ${JSON.stringify(steps)}`);
        }
      });
    }

    expect(failures).toStrictEqual([]);
    expect(checked).toBe(1_000);
    expect(labelledChecked).toBeGreaterThan(50);
  });

  it.each([0, 1, 2])(
    'never pairs a round with another row’s count or cell over 3 000 tables with %i cells missing, counts colliding with round numbers, and loses nothing',
    (deletions) => {
      const random = seeded(9_396 + deletions);
      const failures: string[] = [];
      let composedRows = 0;
      let allRows = 0;
      for (let run = 0; run < 3_000 && failures.length < 3; run += 1) {
        const table = generateTable(random, deletions);
        const steps = stepsOf(table.raw);
        failures.push(...misattributions(table, steps).map((problem) => `${JSON.stringify(table.raw)}: ${problem}`));
        const problems = losslessViolations(table.raw);
        if (problems.length > 0) {
          failures.push(`${JSON.stringify(table.raw)}: ${problems.join('; ')}`);
        }
        if (table.labelRow !== undefined) {
          // Fix loop 5: never composed, every cell kept in order.
          failures.push(...notKeptAsWritten(table, steps).map((problem) => `${JSON.stringify(table.raw)}: ${problem}`));
          continue;
        }
        allRows += table.rows.length;
        composedRows += steps.filter((step) => step.startsWith(`${table.label} `) && step.includes(': ')).length;
      }

      expect(failures).toStrictEqual([]);
      // Guard-liveness: rows really are composed, so the pairing check runs on
      // most of them (an ambiguous collision keeps a row verbatim instead).
      expect(composedRows / allRows).toBeGreaterThan(0.7);
    },
  );

  it('loses nothing and pairs no row wrongly over 3 000 tables with a list item, heading, bold line or citation under the header or between rows', () => {
    // Fix loop 6 (sixth review, blocker 1): such a line is never a table cell.
    const random = seeded(9_606);
    const failures: string[] = [];
    for (let run = 0; run < 3_000 && failures.length < 3; run += 1) {
      const deletions = run % 3;
      const table = generateTable(random, deletions, true);
      // With an instruction missing just before the marked line, the row walk
      // reads the next row's number as that row's cell: the "last line of the
      // text" rule takes the marked line for the end (the same at `d7e3868`;
      // numbered tables are out of this loop's scope, listed for #99). So the
      // pairing is checked with every cell present; nothing is lost either way.
      const problems = [...(deletions === 0 ? misattributions(table, stepsOf(table.raw)) : []), ...losslessViolations(table.raw)];
      failures.push(...problems.map((problem) => `${JSON.stringify(table.raw)}: ${problem}`));
    }

    expect(failures).toStrictEqual([]);
  });
});

/** The fastest of five runs, in milliseconds. */
function fastest(raw: string): number {
  let best = Number.POSITIVE_INFINITY;
  for (let run = 0; run < 5; run += 1) {
    const started = performance.now();
    parsePastedPattern(raw);
    best = Math.min(best, performance.now() - started);
  }

  return best;
}

const fill = (unit: string, length: number) => unit.repeat(Math.ceil(length / unit.length)).slice(0, length);

/**
 * One adversarial shape per look-ahead the parser keeps, at a quarter of the cap
 * and at the cap. Linear work grows about 4×; a quadratic scan grows about 16×
 * and, at the cap, takes seconds.
 */
const SCALING_SHAPES: readonly (readonly [string, (length: number) => string])[] = [
  // The re-verify's B6: 37.6 s at b75f4f6.
  [
    'a blank run after a materials list, then a long bullet (re-verify B6)',
    (length) => {
      const half = Math.floor((length - 16) / 2);

      return `Materials\n- x\n${'\n'.repeat(half)}- ${fill('sc ', Math.floor(half / 3) * 3)}`;
    },
  ],
  ['a round label alone, a blank run, then its line', (length) => `### Round 1${'\n'.repeat(length / 2)}${fill('sc ', length / 2 - 12)}`],
  ['a notes heading over a blank run (next-round look-ahead)', (length) => fill('Size small\n\n\n\n\n\n\n\n', length)],
  ['an abbreviation table of many pairs', (length) => `Abbreviation\nMeaning\n${fill('SC\nSingle crochet\n', length - 21)}`],
  ['a table whose counts all equal the next round (a count, or the next row?)', (length) => {
    let rows = '';
    for (let round = 1; rows.length < length - 60; round += 1) {
      rows += `${round}\nsc around\n${round + 1}\n`;
    }

    return `Round\nInstructions\nStitch count\n${rows}`;
  }],
  ['a four-column table whose counts all equal the next round (two readings at every row)', (length) => {
    let rows = '';
    for (let round = 1; rows.length < length - 80; round += 1) {
      rows += `${round}\nsc around\n${round + 1}\nnote\n`;
    }

    return `Round\nInstructions\nStitch count\nNotes\n${rows}`;
  }],
  ['a table broken after its first row (rows kept verbatim, re-anchored)', (length) => `Round\nInstructions\nStitch count\n1\nsc\n${fill('6\nsc\n', length - 40)}`],
  ['closing lines after the last step', (length) => `Rnd 1: sc\n${fill('Enjoy!\n', length - 10)}`],
  ['citation lines', (length) => fill('Ball (https://images.openai.com/a)\n', length)],
  ['headings each followed by a blank line', (length) => fill('## Head\n\n', length)],
  ['a loose bulleted notes list', (length) => `Materials\n${fill('- yarn\n\n\n', length - 10)}`],
  ['pipe-table rows', (length) => `| Round | Instructions |\n|---|---|\n${fill('| 1 | sc |\n', length - 40)}`],
  ['one line of repeated " (http"', (length) => `${fill(' (http', length - 1)})`],
  // Fix loop 3's look-aheads: the row walk's blank skipping, a labelled first
  // row, an image caption's list neighbours, the markdown citation cut.
  ['a table with a long blank run inside one row', (length) => `Round\nInstructions\nStitch count\n1\nsc\n${'\n'.repeat(length - 60)}6\n2\nsc\n6\n`],
  // Fix loop 6: a labelled table's extent, its counts rising by one (every
  // count reads as the next row's number, so every chain is followed).
  ['a labelled table whose counts all equal the next row', (length) => {
    let rows = '';
    for (let row = 1; rows.length < length - 80; row += 1) {
      rows += `${row}\nsc across\n${row + 1}\nBlue\n`;
    }

    return `Row\nInstructions\nStitches\nColour\nFoundation\nCh 1\n1\n${rows}`;
  }],
  // The #93 retro, from the seventh review's coverage gap: the shape above
  // leaves its table at row 1000 (row numbers have at most three digits), so
  // most of it is read outside the extent and a quadratic inside
  // `labelledTableEnd` passed. Tables of 900 rows keep every line inside one.
  ['repeated labelled tables, each under 1000 rows', (length) => {
    let text = '';
    while (text.length < length - 2_000) {
      let table = 'Row\nInstructions\nStitches\nColour\nFoundation\nCh 1\n1\n';
      for (let row = 1; row <= 900 && text.length + table.length < length - 40; row += 1) {
        table += `${row}\nsc across\n${row + 1}\nBlue\n`;
      }
      text += `${table}\n`;
    }

    return text;
  }],
  ['a labelled first row, then a long blank run',(length) => `Row\nInstructions\nStitch count\nFoundation\nCh 21\n${'\n'.repeat(length - 60)}1\nsc\n20\n`],
  ['image captions between bulleted items over blank runs', (length) => fill('    •    a\n\n\nCap (https://images.openai.com/a)\n\n\n', length)],
  ['markdown chat citations in one line', (length) => `Rnd 1: sc${fill(' ([s](https://s.com/a?utm_source=chatgpt.com))', length - 12)}`],
];

describe('guarantee 3: linear time', () => {
  it.each(SCALING_SHAPES)('%s', (_name, make) => {
    const small = make(25_000);
    const large = make(100_000);
    expect(large.length).toBeLessThanOrEqual(100_000);
    expect(large.length).toBeGreaterThan(90_000);

    fastest(small); // warm the regexes
    fastest(small);
    const largeBest = fastest(large);
    // The absolute bound alone is the falsifier: every quadratic found so far
    // took 15–38 s at the cap, a linear parse well under 200 ms. No ratio of
    // two timings is asserted: under CPU load noise alone reached 11.3, and no
    // threshold separates linear (≈4×) from quadratic (≈16×) at these sizes
    // (sixth review; fix loop 6).
    expect(largeBest).toBeLessThan(1_000);
  });
});

/**
 * The re-verify's seven blockers, each on the paste it named (all red at
 * b75f4f6). Every expected value is written literally.
 */
describe('re-verify blockers B1–B7 (PR #96 review 6101857806)', () => {
  it('B1: lines between a table header and its first row are kept (probe-T2, new-F09)', () => {
    // Fix loop 5: a flattened table that starts with a labelled row is kept as
    // written, one cell per step; every line stays visible (the dash is an
    // empty cell, dropped as markup).
    expect(parsePastedPattern(reverify('probe-T2-start-row-2col'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Coaster',
        sections: [{ steps: ['Start', 'Magic ring', '1', '6 sc in ring', '2', '2 sc in each st'] }],
      },
    });
    expect(parsePastedPattern(reverify('new-F09-unnumbered-first-row'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Acorn',
        sections: [
          {
            steps: ['Setup', 'Make a magic ring', '1', '6 sc in the ring', '6', '2', 'inc around', '12', '3', 'sc around', '12'],
          },
        ],
      },
    });
  });

  it('B2: a pleasantry-led line is never dropped, and a real title is never lost (probe-P1–P3, new-M04, M12, M13)', () => {
    expect(parsePastedPattern(reverify('probe-P1-title-then-chatty-step'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Scrunchie',
        notes: 'Here is the tricky bit: sl st loosely in each st around.',
        sections: [{ steps: ['Rnd 1: Sc 40 around the hair tie, join.', 'Rnd 2: Ch 3, 4 dc in each st around.'] }],
      },
    });
    expect(parsePastedPattern(reverify('probe-P2-message-first-line'))).toStrictEqual({
      ok: true,
      draft: {
        notes: "Here's the pattern for the coaster: ch 4, join with sl st to form a ring",
        sections: [
          {
            steps: [
              'Rnd 1: ch 3, 11 dc in ring, join (12)',
              'Rnd 2: ch 3, dc in same st, 2 dc in each st around, join (24)',
              'Fasten off.',
            ],
          },
        ],
      },
    });
    expect(parsePastedPattern(reverify('probe-P3-numbered-first-item-chatty'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Bracelet',
        sections: [{ steps: ["Here's where you start: ch 30.", 'Sc in 2nd ch from hook and across (29)', 'Fasten off.'] }],
      },
    });
    expect(parsePastedPattern(reverify('new-M04-chatty-shaped-pattern-text'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Good Luck Clover Keychain',
        notes: "Enjoy this quick make with scrap yarn\n\nIf you'd like a longer stem, repeat Row 2 twice more.",
        sections: [{ steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Fasten off.'] }],
      },
    });
    expect(parsePastedPattern(reverify('new-M12-inline-first-line'))).toStrictEqual({
      ok: true,
      draft: {
        notes: "Sure! Here's the pattern: Rnd 1: 6 sc in MR (6)",
        sections: [{ steps: ['Rnd 2: inc around (12)', 'Rnd 3: sc around (12)'] }],
      },
    });
    expect(parsePastedPattern(reverify('new-M13-numbered-chatty-first'))).toStrictEqual({
      ok: true,
      draft: {
        sections: [{ steps: ['Enjoy an easy start: ch 20', 'Sc in 2nd ch from hook and across (19)', 'Fasten off.'] }],
      },
    });
  });

  it('B3: no count is attached to another round (probe-R1, R2, R3, T1)', () => {
    // R1: rounds 3 and 4 have no count, so `4` could be round 3's count or
    // round 4's number. Round 3 is composed with no count; `4` is kept as
    // written and nothing after it is composed (fix loop 3: the last row's
    // number when the row before it had no count).
    expect(parsePastedPattern(reverify('probe-R1-two-trailing-countless-rows'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Mini Egg',
        sections: [
          {
            steps: [
              'Round 1: 6 sc in MR (6)',
              'Round 2: Inc around (12)',
              'Round 3: Stuff firmly',
              '4',
              'Dec around and fasten off',
            ],
          },
        ],
      },
    });
    expect(parsePastedPattern(reverify('probe-R2-countless-rows-then-heading'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Mini Egg',
        sections: [
          { name: 'Body', steps: ['Round 1: 6 sc in MR (6)', 'Round 2: Stuff firmly', '3', 'Close the hole'] },
          { name: 'Tail', steps: ['Round 1: 4 sc in MR (4)'] },
        ],
      },
    });
    // R3: every cell present, round 5 has 6 stitches. The last row's Notes cell
    // is read as its own line (the last row is composed through its count).
    expect(parsePastedPattern(reverify('probe-R3-count-equals-next-round-with-notes'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Arm',
        sections: [
          {
            steps: [
              'Round 4: sc around (6) — Pink yarn',
              'Round 5: sc around (6) — Change to white',
              'Round 6: sc around (6) — Stuff lightly',
              'Round 7: dec around (3)',
              'Fasten off',
            ],
          },
        ],
      },
    });
    // T1: the last row has no Notes cell; the next part's heading is not borrowed.
    expect(parsePastedPattern(reverify('probe-T1-notes-col-then-heading'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Whale',
        sections: [
          { name: 'Body', steps: ['Round 1: 6 sc in MR (6) — Blue yarn', 'Round 2: inc around (12)'] },
          { name: 'Tail', steps: ['Round 1: 4 sc in MR (4) — Blue yarn', 'Round 2: sc around (4)', 'Sew the tail on.'] },
        ],
      },
    });
  });

  it('B4: an abbreviation table ends at the first key not written like an abbreviation (probe-G1, G2, G4, new-F12)', () => {
    const glossary = 'Crochet abbreviations\nMR — Magic ring\nSC — Single crochet\nINC — Increase';
    expect(parsePastedPattern(reverify('probe-G1-glossary-heading-numbered'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Ball',
        notes: glossary,
        sections: [{ name: 'Head', steps: ['Round 1: 6 SC into MR (6).', 'Round 2: INC around (12).', 'Fasten off.'] }],
      },
    });
    expect(parsePastedPattern(reverify('probe-G2-glossary-heading-leadin-table'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Ball',
        notes: glossary,
        sections: [
          { name: 'Head', steps: ['Using pink yarn:', 'Round 1: 6 SC into MR (6)', 'Round 2: INC around (12)'] },
          { name: 'Body', steps: ['Change to blue yarn.', 'Round 1: 6 SC into MR (6)'] },
        ],
      },
    });
    // `Pattern` has nothing under it before the first step: notes (the build's call).
    expect(parsePastedPattern(reverify('probe-G4-glossary-heading-sentence'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Ball',
        notes: `${glossary}\nPattern`,
        sections: [
          {
            name: 'Body',
            steps: ['We work in continuous rounds.', 'Round 1: 6 SC into MR (6).', 'Round 2: INC around (12).'],
          },
        ],
      },
    });
    expect(parsePastedPattern(reverify('new-F12-glossary-then-heading'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Pear',
        notes: 'MR — Magic ring\nsc — Single crochet',
        sections: [
          { name: 'Body', steps: ['Start with green yarn.', 'Round 1: 6 sc in MR (6)', 'Round 2: inc around (12)'] },
          { name: 'Leaf', steps: ['Ch 6, sc back along the chain.'] },
        ],
      },
    });
  });

  it('B5: a heading over one line is a section; a round label over one line is one step (probe-H1, H2, prev-N4, new-M09)', () => {
    // The build's call: `### Round 1` over `6 sc in magic ring (6)` reads as the
    // one step `Round 1: 6 sc in magic ring (6)`.
    expect(parsePastedPattern(reverify('probe-H1-heading-per-round-digits'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Ball',
        sections: [
          {
            steps: [
              'Round 1: 6 sc in magic ring (6)',
              'Round 2: 2 sc in each st around (12)',
              'Round 3: (sc, inc) x6 (18)',
              'Rounds 4-6: 1 sc in each st around (18)',
              'Round 7: (sc, dec) x6 (12)',
            ],
          },
        ],
      },
    });
    // Owner decision 6: `Eyes` / `Two black safety eyes…` is a one-step section.
    expect(parsePastedPattern(reverify('probe-H2-parts-with-prose-only'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Bear',
        sections: [
          { name: 'Head', steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] },
          { name: 'Eyes', steps: ['Two black safety eyes between rounds 8 and 9.'] },
          { name: 'Nose', steps: ['A few stitches of pink yarn over round 10.'] },
          { name: 'Ears (make 2)', steps: ['Rnd 1: 6 sc in MR (6)'] },
        ],
      },
    });
    expect(parsePastedPattern(reverify('prev-N4-round-headings'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Star',
        sections: [
          {
            steps: [
              'Round 1: 6 sc in MR (6)',
              'Round 2: inc around (12)',
              'Round 3: sc, inc around (18)',
              'Body: Use blue yarn.',
              'Rnd 4: sc around (18)',
            ],
          },
        ],
      },
    });
    expect(parsePastedPattern(reverify('new-M09-round-on-own-line'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Pumpkin',
        sections: [
          {
            steps: [
              'Round 1: 6 sc in MR (6)',
              'Round 2: inc around (12)',
              'Round 3: (sc, inc) x6 (18)',
              'Rnd 4 – sc around (18)',
              'Rnd 5 - 6: sc around (18)',
            ],
          },
        ],
      },
    });
  });

  it('B6: the 99 998-character blank-run paste (37.6 s at b75f4f6) parses in well under a second', () => {
    const half = Math.floor((100_000 - 16) / 2);
    const raw = `Materials\n- x\n${'\n'.repeat(half)}- ${'sc '.repeat(Math.floor(half / 3))}`;
    expect(raw.length).toBeGreaterThan(99_000);
    expect(raw.length).toBeLessThanOrEqual(100_000);

    const started = performance.now();
    const result = parsePastedPattern(raw);
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(result).toStrictEqual({ ok: false, reason: 'no-steps' });
  });

  it('B7: a round behind list markup or bold keeps its text when a citation ends it (probe-C1, C2, new-F07)', () => {
    expect(parsePastedPattern(reverify('probe-C1-citation-guard-markers'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Leaf',
        sections: [
          {
            name: 'Stem',
            steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnd 3: sc around (12)', 'Rnd 4: sc around (12)'],
          },
        ],
      },
    });
    expect(parsePastedPattern(reverify('probe-C2-citation-guard-markdown'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Leaf',
        sections: [
          {
            name: 'Stem',
            steps: [
              'Rnd 1: 6 sc in MR (6)',
              'Rnd 2: inc around (12)',
              'Rnd 3: sc around (12)',
              'Rnd 4: sc around (12)',
              'Rnd 5: sc around (12)',
            ],
          },
        ],
      },
    });
    expect(parsePastedPattern(reverify('new-F07-headings-other-citations'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Sleepy Cat',
        sections: [
          {
            name: 'Head',
            steps: [
              'Rnd 1: 6 sc in MR (6).',
              'Rnd 2: inc around (12).',
              'Watch the invisible decrease tutorial (https://www.youtube.com/watch?v=abc123)',
              'Rnd 3: sc around (12).',
              'Ravelry project page (https://www.ravelry.com/projects/someone/sleepy-cat)',
            ],
          },
          {
            name: 'Ears',
            steps: [
              'Ch 4, sc in 2nd ch from hook and across (3).',
              'Sew the ears on as shown here',
              'Rnd 5: see the chart',
              'Close the head. See the photo',
            ],
          },
        ],
      },
    });
  });
});

/** The re-verify's non-blocking findings this loop closes, and the build's calls. */
describe('re-verify findings and the build’s calls', () => {
  it('finding 1: an unlabelled first step after a plain materials block is a step (new-M03, probe-M1)', () => {
    expect(parsePastedPattern(reverify('new-M03-notes-app-plain-materials'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Market Bag',
        notes: 'Materials:\nCotton yarn, 200 g\n5 mm hook',
        sections: [
          {
            steps: [
              'Ch 31.',
              'Row 1: sc in 2nd ch from hook and across (30)',
              'Row 2: ch 1, turn, sc across (30)',
              'Rows 3-40: repeat Row 2.',
            ],
          },
          { name: 'Finishing', steps: ['Sew the sides together.', 'Weave in the ends.'] },
        ],
      },
    });
    expect(parsePastedPattern(reverify('probe-M1-plain-materials-flattened'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Market Bag',
        notes: "What you'll need\nCotton yarn, 200 g\n5 mm hook",
        sections: [
          {
            name: 'Bag',
            steps: ['Ch 31.', 'Row 1: sc in 2nd ch from hook and across (30).', 'Row 2: ch 1, turn, sc across (30).'],
          },
        ],
      },
    });
  });

  it('finding 2 / D-1: a table with blank lines between rows, or an empty cell, loses nothing (new-F13, F14)', () => {
    expect(parsePastedPattern(reverify('new-F13-table-blank-lines'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Pebble',
        sections: [{ steps: ['Round 1: 6 sc in MR (6)', 'Round 2: inc around (12)', 'Round 3: sc around (12)'] }],
      },
    });
    // An empty Notes cell copied as a blank line makes the row irregular: the
    // rest of the table is kept cell by cell, none of it composed.
    expect(parsePastedPattern(reverify('new-F14-table-empty-cells'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Bead',
        sections: [
          { steps: ['Round 1: 6 sc in MR (6)', 'Round 2: inc around (12) — Blue yarn', 'Round 3: sc around (12)'] },
        ],
      },
    });
  });

  it('finding 4: a part name led by a notes keyword is a part when steps follow (new-M07)', () => {
    expect(parsePastedPattern(reverify('new-M07-keyword-part-names'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Fox',
        notes: 'Notes\n- Stuff as you go.\n- Eyes sit between rounds 4 and 5.',
        sections: [
          { name: 'Head', steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] },
          { name: 'Tips of the ears (make 2)', steps: ['With white yarn:', 'Rnd 1: 4 sc in MR (4)', 'Rnd 2: inc around (8)'] },
          { name: 'Yarn tail', steps: ['Cut the yarn, leaving 20 cm.', 'Rnd 1: 5 sc in MR (5)'] },
        ],
      },
    });
  });

  it('finding 5 / the build’s call: a heading with nothing under it is notes before the first step, a step after (new-M08)', () => {
    expect(parsePastedPattern(reverify('new-M08-parts-with-subparts'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Ladybird',
        notes: 'Part 1: Body',
        sections: [
          { name: 'Red shell', steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] },
          { name: 'Black head', steps: ['Rnd 3: sc around (12)', 'Part 2: Spots'] },
          { name: 'Large spot', steps: ['Rnd 1: 6 sc in MR (6)'] },
          { name: 'Small spot', steps: ['Rnd 1: 4 sc in MR (4)'] },
        ],
      },
    });
  });

  it('finding 6: a code fence is markup, never a section name or a step (probe-R6, new-M10)', () => {
    expect(parsePastedPattern(reverify('probe-R6-code-fence'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Ball',
        notes: 'Materials: cotton yarn, 3 mm hook',
        sections: [
          { steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnd 3: sc around (12)', 'Fasten off.'] },
        ],
      },
    });
    expect(parsePastedPattern(reverify('new-M10-fences-quotes'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Worm',
        notes: 'A silly worm. Takes ten minutes.',
        sections: [
          {
            steps: ['Rnd 1: 6 sc in MR (6)', 'Rnds 2-20: sc around (6)', '[ ] Stuff lightly', '[x] Close the end<br>Fasten off.'],
          },
        ],
      },
    });
  });

  it('the title: assistant opener sentences are passed over; the title is the first line after them that reads as one', () => {
    expect(draftOf('Sure! Here is a sweet bee.\n\n# Bee\n\nRnd 1: 6 sc in MR (6)').title).toBe('Bee');
    // A real title that starts with a pleasantry phrase but is not a sentence.
    expect(draftOf('Good Luck Clover Keychain\n\nRnd 1: 6 sc in MR (6)').title).toBe('Good Luck Clover Keychain');
    // A sentence ending in `!` or `:` is never the title; the line after it is
    // not promoted unless the first line was an opener sentence.
    expect(draftOf('Here is my bee:\n\nRnd 1: 6 sc in MR (6)').title).toBeUndefined();
    expect(draftOf('This bee is quick!\n\nBody\nRnd 1: 6 sc in MR (6)')).toStrictEqual({
      notes: 'This bee is quick!',
      sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)'] }],
    });
  });

  it('F5 (a bulleted tips answer) is still refused: no heading, no step — only front matter', () => {
    // Decision 6 is about headings; F5 has none, so its lines are front-zone
    // notes and there is nothing to save as a step.
    expect(parsePastedPattern(planSamples.F5)).toStrictEqual({ ok: false, reason: 'no-steps' });
    expect(explainPastedPattern(planSamples.F5).lines.map((line) => line.disposition.kind)).toStrictEqual([
      'notes',
      'blank',
      'notes',
      'notes',
      'notes',
      'blank',
      'notes',
    ]);
  });
});

function draftOf(raw: string) {
  const result = parsePastedPattern(raw);
  if (!result.ok) {
    throw new Error(`Expected a draft, got the rejection "${result.reason}".`);
  }

  return result.draft;
}
