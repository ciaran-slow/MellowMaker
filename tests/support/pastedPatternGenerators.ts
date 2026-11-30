/**
 * Issue #93 (fix loop 2): seeded generators of pasted patterns for the parser's
 * property tests. No library: a linear congruential generator, so every run
 * builds the same pastes and a failure names a reproducible case.
 *
 * Ported from the re-verify's fuzzers (`93-reverify-fuzz.mjs`,
 * `93-reverify-ragged-fuzz.mjs`) and widened with the shapes this loop's rules
 * read: assistant openers and closers, citations on list items, round labels on
 * their own line, code fences, runs of blank lines.
 */

export interface Random {
  next(): number;
  int(below: number): number;
  pick<T>(items: readonly T[]): T;
}

export function seeded(seed: number): Random {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;

    return state / 2 ** 32;
  };
  const int = (below: number) => Math.floor(next() * below);

  return { next, int, pick: <T>(items: readonly T[]) => items[int(items.length)] as T };
}

const HEADS = [
  'Head', 'Body', 'Arms (make 2)', 'Legs (Make 4):', 'Assembly', 'Finishing', 'Left ear', 'Tail:',
  'Part 1: The ball', 'Part 2', 'Section 3 - Ears', 'Yarn A', 'Size small', 'Materials', 'Notes', 'Tips',
  'Abbreviations', 'What you need:', 'Finished result', 'Gauge', 'Round 1', 'Rounds 2-4', 'Top half',
  'Colour change', 'Row 1', 'Hook', 'Eyes and nose', 'Tips of the ears (make 2)', 'Crochet abbreviations',
  'Instructions', 'Pattern',
];
const WRAP_HEAD: readonly ((head: string, random: Random) => string)[] = [
  (h) => h, (h) => `# ${h}`, (h) => `## ${h}`, (h) => `### 🧶 ${h}`, (h) => `**${h}**`, (h) => `__${h}__`,
  (h) => `1. **${h}**`, (h) => `**${h}:**`, (h) => `${h}:`,
];
const STEPS = [
  'Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'R3. (sc, inc) x6 [18 sts]', 'Rounds 4-6: sc around (18)',
  'Row 2 - ch 1, turn, sc across', 'Rnd 7 – dec around (6)', '**Rnd 8:** sc around (6)', '6 sc in magic ring (6)',
  '2 sc in next st', '(sc, inc) x6 (18)', 'Stuff firmly.', 'Fasten off and weave in ends.', 'Ch 21.',
  'Sew the ears to the head', 'Two safety eyes between rounds 8 and 9.', 'Change to blue', 'Using white yarn:',
  'With pink:', 'Yellow yarn:', '12', 'Invisible decrease', 'Hook: 4 mm', 'Yarn: cotton DK', 'Tip: count as you go.',
  'Gauge is not important here', '*sc, inc* repeat 6 times (18)', '* Sc 2, inc; repeat from * around.',
  '**Fasten off.**', '**Leave a long tail**', 'A pinch of stuffing', 'Worsted cotton, 5 mm hook',
  'This little bee works up fast.', ':', '🐝', '🐝 Bee time', 'Row 3: see chart (https://example.com/chart)',
  'Close the hole (see https://example.com/x).', 'Meaning', '10', '3-5',
  // This loop's shapes.
  "Sure! Here's your pattern.", 'Let me know if you would like changes!', 'Happy crocheting! 🧶',
  'Here is the tricky bit: sl st loosely in each st around.', 'Good Luck Clover Keychain',
  'Ball photo (https://images.openai.com/static-rsc-4/abc?purpose=inline)',
  'site.com (https://site.com/a?utm_source=chatgpt.com)',
  'Rnd 9: sc around (12) site.com (https://site.com/b?utm_source=chatgpt.com)',
  'Sew the ears on as shown here (https://site.com/ears?utm_source=chatgpt.com)',
  '### Round 3', '**Round 4:**', 'Round 5', '```', '```text', '---', '', '\n\n\n',
];
const WRAP_STEP: readonly ((step: string, random: Random) => string)[] = [
  (s) => s, (s) => s, (s) => s, (s) => `- ${s}`, (s) => `* ${s}`, (s) => `• ${s}`, (s) => `    •    ${s}`,
  (s, r) => `${1 + r.int(12)}. ${s}`, (s, r) => `${1 + r.int(12)}) ${s}`, (s, r) => `    ${1 + r.int(12)}    ${s}`,
  (s, r) => `${1 + r.int(12)}\t${s}`, (s) => `  ${s}`,
];
const TITLES = ['Tiny Bee', '# Buzzy the Bee', '**Cozy Scarf**', 'A simple granny square for a rainy afternoon', '🐙 Octopus', 'Pattern: Little Bee'];
const HEADERS = [
  ['Round', 'Instructions', 'Stitch count'],
  ['Rnd', 'What to do', 'Sts'],
  ['Row', 'Instructions'],
  ['Round', 'Instructions', 'Stitch count', 'Notes'],
];

function flattenedTable(random: Random): string {
  const header = random.pick(HEADERS);
  const lines = [...header];
  let round = 1 + random.int(3);
  for (let row = 0, rows = 1 + random.int(5); row < rows; row += 1) {
    const cells = [String(round), random.pick(['6 sc in MR', 'inc around', '(sc, inc) x6', 'sc around', '2 sc in each st'])];
    if (header.length >= 3) {
      cells.push(random.pick(['6', '12', '18', '(24)', '30 sts', String(round + 1)]));
    }
    if (header.length >= 4) {
      cells.push(random.pick(['Yellow yarn', 'Stuff now', '—']));
    }
    if (random.next() < 0.25) {
      cells.pop();
    }
    lines.push(...cells);
    round += 1;
  }

  return lines.join('\n');
}

/** A paste of mixed markdown and flattened lines, tables, glossaries and chat noise. */
export function generatePaste(random: Random): string {
  const parts: string[] = [];
  if (random.next() < 0.7) {
    parts.push(random.pick(TITLES));
    if (random.next() < 0.6) {
      parts.push('');
    }
  }
  for (let part = 0, count = 3 + random.int(16); part < count; part += 1) {
    const roll = random.next();
    if (roll < 0.2) {
      parts.push(random.pick(WRAP_HEAD)(random.pick(HEADS), random));
    } else if (roll < 0.3) {
      parts.push('');
    } else if (roll < 0.38) {
      parts.push(flattenedTable(random));
    } else if (roll < 0.42) {
      parts.push(['Abbreviation', 'Meaning', 'MR', 'Magic ring', 'sc', 'Single crochet', 'INC', 'Increase'].join('\n'));
    } else if (roll < 0.45) {
      parts.push(['| Round | Instructions | Stitches |', '|---|---|---|', '| 1 | 6 sc in MR | 6 |', '| 2 | inc around | 12 |', '| 3 | sc around | |'].join('\n'));
    } else {
      parts.push(random.pick(WRAP_STEP)(random.pick(STEPS), random));
    }
  }

  return `${parts.join('\n')}\n`;
}

/**
 * What chat answers really write in an Instructions cell (fix loop 3): most do
 * NOT start with a stitch verb, so no reading that leans on stitch vocabulary
 * can pass. Each is unique to its row within one table (an index is appended),
 * so a cell found in a step names the row it came from.
 */
const TABLE_INSTRUCTIONS = [
  'Decrease around', '2 sc in each st', '(1 SC, INC) repeat 6 times', '[sc, inc] x6', 'Single crochet in each',
  'Increase in each stitch', 'Stuff firmly', 'Change to white yarn', 'BLO sc around', 'Work even', 'Sc around',
  'Place eyes between rounds 8 and 9', '*sc, inc* repeat', 'In back loops only: sc around', 'Repeat round 4',
];
const TABLE_NOTES = ['Red yarn', 'Use a marker', 'Stuff now', 'Change colour here', 'Keep tension tight', 'Optional'];
const TABLE_HEADERS: readonly (readonly string[])[] = [
  ['Round', 'Instructions', 'Stitch count'],
  ['Rnd', 'What to do', 'Sts'],
  ['Row', 'Instructions'],
  ['Round', 'Instructions', 'Stitch count', 'Notes'],
  ['Row(s)', 'Instructions', 'Total stitches'],
];

export interface GeneratedRow {
  readonly round: number;
  readonly instruction: string | undefined;
  readonly count: string | undefined;
  readonly note: string | undefined;
}

export interface GeneratedTable {
  readonly raw: string;
  /** The word a composed row is labelled with (`Row` for a `Row(s)` header). */
  readonly label: string;
  readonly rows: readonly GeneratedRow[];
}

/**
 * A flattened round table whose counts collide with round numbers on purpose
 * (a count equal to its round, or to the NEXT round), with `deletions` cells
 * (an instruction, a count or a note — never a round number) left out at
 * random, as a clipboard that writes nothing for an empty cell would.
 */
export function generateTable(random: Random, deletions: number): GeneratedTable {
  const header = random.pick(TABLE_HEADERS);
  const width = header.length;
  const start = 1 + random.int(12);
  const total = 2 + random.int(9);
  const cells: (string | undefined)[][] = [];
  for (let index = 0; index < total; index += 1) {
    const round = start + index;
    const kind = random.int(5);
    const count = kind <= 1 ? round + 1 : kind === 2 ? round : kind === 3 ? 6 * (index + 1) : 12;
    cells.push([
      `${random.pick(TABLE_INSTRUCTIONS)} ${index + 1}`,
      ...(width >= 3 ? [String(count)] : []),
      ...(width >= 4 ? [`${random.pick(TABLE_NOTES)} ${index + 1}`] : []),
    ]);
  }
  for (let left = deletions; left > 0; left -= 1) {
    const at = random.int(total);
    const row = cells[at] ?? [];
    // Not the LAST row's instruction: a last row with no instruction is, line
    // for line, a table whose next line is ordinary text, and that line is read
    // as the instruction (a known limit, documented in architecture §9.4).
    row[at === total - 1 ? 1 + random.int(row.length - 1) : random.int(row.length)] = undefined;
  }

  const lines = ['Probe', ...header];
  const rows: GeneratedRow[] = cells.map((row, index) => {
    lines.push(String(start + index), ...row.filter((cell): cell is string => cell !== undefined));

    return { round: start + index, instruction: row[0], count: width >= 3 ? row[1] : undefined, note: width >= 4 ? row[2] : undefined };
  });
  const tail = random.int(3);
  if (tail === 1) {
    lines.push('Fasten off and weave in the ends.');
  } else if (tail === 2) {
    lines.push('Ears (make 2)', 'Ch 5, sc back along the chain.');
  }

  return { raw: `${lines.join('\n')}\n`, label: header[0] === 'Row(s)' ? 'Row' : header[0] ?? 'Round', rows };
}
