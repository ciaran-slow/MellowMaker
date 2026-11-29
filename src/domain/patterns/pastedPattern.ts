/**
 * Pure classification of a whole written pattern a maker pasted — typically
 * copied out of a chat assistant, a notes app or a web page — into a draft of a
 * title, notes and named sections of steps (issue #93; architecture §9.4). The
 * app fetches nothing and runs no model: this module only ever sees a string the
 * maker pasted with the OS paste menu, and presentation shows what it returns for
 * review before anything is written.
 *
 * It imports nothing from React, Expo, `src/ui` or `src/data` (lint enforces the
 * boundary) and never throws on any string.
 *
 * Every classification below is a **closed list** or a fixed shape rule, so each
 * one is reviewable and testable. Misreading at the margins is expected; the
 * review screen is the correction surface (edit, remove, move, rename).
 *
 * **Nothing the maker pasted is lost silently.** When a line is ambiguous it is
 * kept visible — as a step, or in the notes — never dropped. The only text that
 * may vanish is: chat-assistant pleasantries *before* the pattern starts and
 * *after* its last step; a chat app's citation lines (and the image count that
 * rides with them); the header cells of a table; and pure markup.
 *
 * Two clipboard shapes are real and both are read (issue #93, owner device
 * check): **markdown**, what a chat app's Copy button yields, and the
 * **flattened** text a phone puts on the clipboard when a rendered answer is
 * selected and copied — headings as plain lines, tables flattened to one cell
 * per line, bullets as indented `•`, numbered items as an indented number then a
 * run of spaces or a tab, and citation lines. A paste is read as flattened only
 * when it carries one of those signals, so markdown keeps its blank-line rules.
 *
 * The three recorded owner decisions (issue #93, all option A) shape the output:
 * a range line such as `R4–6: sc around (18)` is **one** step kept as written;
 * front matter (materials, hook, yarn, abbreviations, gauge, the intro
 * paragraph) becomes the pattern's **notes** with markdown stripped; round labels
 * and stitch counts are **kept as written** while bare list numbers (`1.`, `2)`)
 * are stripped as list markup, because the app numbers steps itself.
 */

/** One part of the pasted pattern. `name` is absent for an unnamed step run. */
export interface PastedSectionDraft {
  readonly name?: string;
  /** Never empty in an `ok` result. */
  readonly steps: readonly string[];
}

export interface PastedPatternDraft {
  readonly title?: string;
  readonly notes?: string;
  /** Never empty in an `ok` result. */
  readonly sections: readonly PastedSectionDraft[];
}

export type PastedPatternRejection =
  /** Nothing pasted, or whitespace only. */
  | 'empty'
  /** Over the character cap; refused BEFORE any scanning. */
  | 'too-long'
  /** Nothing step-like was found. */
  | 'no-steps'
  /** More steps than the cap; refused, never truncated. */
  | 'too-many-steps'
  /** More sections than the cap; refused, never truncated. */
  | 'too-many-sections';

export type ParsePastedPatternResult =
  | { readonly ok: true; readonly draft: PastedPatternDraft }
  | { readonly ok: false; readonly reason: PastedPatternRejection };

/*
 * Module-private bounds: a test that imported them could not fail when a value
 * moved, so every fixture writes the number it expects literally (the #50 rule).
 */

/** Input bound: refused before any scanning, so a huge blob is never walked. */
const MAX_PASTE_CHARACTERS = 100_000;
/** Output bound on steps across every section. */
const MAX_STEPS = 300;
/** Output bound on sections. */
const MAX_SECTIONS = 30;

/**
 * Chat-assistant pleasantries, matched at the start of a line only. A line that
 * starts with one is dropped only before the pattern starts (leading sentences
 * only, the rest of the line is kept) or after its last step — never a list
 * item, never a line between steps, never a line under a notes heading.
 */
const CHATTY_OPENERS = [
  'sure',
  'certainly',
  'of course',
  'absolutely',
  "here's",
  'here is',
  'here are',
  'let me know',
  'i hope',
  'hope this',
  'happy crocheting',
  'happy hooking',
  'enjoy',
  'feel free',
  "if you'd like",
  'if you would like',
  'would you like',
  'want me to',
  'i can also',
  'good luck',
];

/** A heading starting with one of these opens a block of notes, not steps. */
const FRONT_MATTER_KEYWORDS = [
  'materials',
  'supplies',
  "you'll need",
  'you will need',
  'what you need',
  "what you'll need",
  'what you will need',
  'yarn',
  'hook',
  'tools',
  'notions',
  'abbreviations',
  'stitches used',
  'stitch guide',
  'special stitches',
  'gauge',
  'tension',
  'finished size',
  'size',
  'dimensions',
  'notes',
  'pattern notes',
  'tips',
  'tip',
  'my tip',
  'pro tip',
  'top tip',
  'skill level',
  'difficulty',
  'terms',
  'terminology',
];

/**
 * A heading starting with one of these opens the closing notes (what the
 * finished piece looks like). Unlike front matter, the block is not ended by a
 * blank line — only by a heading or a labelled round.
 */
const CLOSING_KEYWORDS = ['finished result', 'final result', 'end result'];

/** A heading that is exactly one of these opens an unnamed run of steps. */
const GENERIC_STEP_HEADINGS = [
  'instructions',
  'pattern',
  'directions',
  'steps',
  'method',
  "let's begin",
  'how to make it',
];

/** A line starting with one of these is an instruction, never a heading. */
const STEP_OPENERS = [
  'ch',
  'chain',
  'sc',
  'hdc',
  'dc',
  'tr',
  'sl st',
  'slip',
  'mr',
  'magic ring',
  'make',
  'with',
  'join',
  'fasten',
  'finish',
  'sew',
  'stuff',
  'insert',
  'embroider',
  'weave',
  'cut',
  'turn',
  'rep',
  'repeat',
  'attach',
  'place',
  'work',
  'using',
  'start',
  'begin',
  'inc',
  'dec',
  'change',
  'switch',
  'add',
  'close',
  'fill',
  'leave',
  'skip',
  'sk',
  'pull',
  'tie',
  'continue',
  'position',
  'secure',
  'thread',
  'pin',
  'glue',
];

/**
 * A round/row label at the start of a line: `Rnd 1:`, `R1.`, `Round 1 -`,
 * `Row 3:`, `R4–6:`, `Rounds 8 to 9:`, `Rnd 1 (6 sts):`. The terminator is
 * required after the last number (or after one short parenthesised group), so a
 * range counts only when its second number is followed by one: `Rnd 2 - 6 sc in
 * MR (6)` is round 2 with a ` - ` separator, not rounds 2–6. Under owner
 * decision 1 (A) the label only *classifies* a line — a step, never a heading or
 * a title — and its text is kept as written either way.
 */
const ROUND_LABEL =
  /^(?:rounds|round|rnds|rnd|rows|row|r)\s*\d+(?:\s*(?:-|–|—|to|through|thru)\s*\d+)?(?:\s*\([^()]{1,24}\))?(?:\s*[:.)]|\s+[-–—]\s)/i;

/** `Part 1: The Poké Ball`, `Section 2 - Ears`, `Part 3`: a part heading, blank line or not. */
const PART_HEADING = /^(?:part|section)\s+\d{1,3}(?:\s*[:.\-–—]\s*\S.*)?$/i;

/** Emoji and the joiners/selectors/modifiers that ride with them. */
const EMOJI =
  /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}️‍⃣]/gu;

/** Space characters a phone clipboard carries that read as a plain space. */
const WIDE_SPACES = /[   ]/g;

const HORIZONTAL_RULE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const MARKDOWN_HEADING = /^#{1,6}\s+/;
const BULLET = /^[-*•+]\s+/;
/** A bare list number. `3.5 mm hook` is not one: a space must follow. */
const LIST_NUMBER = /^\d{1,3}(?:[.)]\s+|\t\s*)/;
/** A flattened list number: an indented `1` then a run of two or more spaces. */
const SPACED_LIST_NUMBER = /^\d{1,3} {2,}/;
/** The whole line inside ONE `**…**` / `__…__` pair (no second pair inside). */
const BOLD_ONLY = /^(?:\*\*(?:(?!\*\*).)+\*\*|__(?:(?!__).)+__)$/;
/**
 * A markdown bold pair: the content neither starts nor ends with a space and
 * holds no `*`, so crochet's `** … **` repeat brackets (spaces inside) survive.
 */
const BOLD_PAIR = /\*\*([^\s*](?:[^*]*[^\s*])?)\*\*/g;
const UNDERSCORE_PAIR = /__([^\s_](?:[^_]*[^\s_])?)__/g;
/** `(make 2)`, `(Make 4)`, `(x2)`, `(2 pieces)`: the only digits a bare heading may carry. */
const MAKE_GROUP = /\((?:make\s+\d+|x\s*\d+|\d+\s*pieces?)\)/gi;
const TERMINAL_PUNCTUATION = /[.!?,;]$/;
const TITLE_PREFIX = /^(?:pattern|title)\s*:\s*/i;

/** A flattened or markdown table cell holding a round number or range. */
const ROW_NUMBER =
  /^(?:(?:rounds?|rnds?|rows?|r)\s*)?(\d{1,3})(?:\s*(?:-|–|—|to)\s*(\d{1,3}))?$/i;
/** A stitch-count cell: `6`, `(6)`, `60 sts`, `12 stitches`. */
const COUNT_CELL = /^\(?\d{1,4}\)?(?:\s*(?:sts?|stitches)\.?)?$/i;
const EMPTY_CELL = /^[-–—]?$/;

/** First header cell of a round table. */
const ROUND_TABLE_LABELS = ['round', 'rounds', 'rnd', 'rnds', 'row', 'rows', 'r'];
/** First, then second header cell of an abbreviation table. */
const GLOSSARY_FIRST = ['abbreviation', 'abbreviations', 'abbr', 'abbr.', 'abbrev', 'abbrev.', 'term', 'symbol'];
const GLOSSARY_SECOND = [
  'meaning',
  'meanings',
  'description',
  'definition',
  'stands for',
  'what it means',
  'full name',
  'full term',
  'stitch',
  'stitch name',
];
/** Widest table read; a wider header is not read as a table. */
const MAX_TABLE_COLUMNS = 6;

/** Hosts and markers of a chat app's own citation links. */
const CITATION_IMAGE_HOST = 'images.openai.com';
const CITATION_SOURCE_MARKER = 'utm_source=chatgpt.com';

type ListKind = 'none' | 'bullet' | 'number';

interface ClassifiedLine {
  /** Blank, a horizontal rule, or decoration only (emoji with no words). */
  readonly blank: boolean;
  /** Markup stripped (heading hashes, list marker, paired bold), emoji kept. */
  readonly text: string;
  /** `text` with emoji removed and whitespace collapsed: what rules read. */
  readonly bare: string;
  readonly list: ListKind;
  /** The bare list number, kept for a numbered line that lands in notes. */
  readonly listNumber: string | undefined;
  readonly markdownHeading: boolean;
  /** The whole line (after any list marker) inside one bold pair. */
  readonly boldOnly: boolean;
  /** A blank line (or the start of text) came before this one. */
  readonly afterBlank: boolean;
}

function normaliseApostrophes(value: string): string {
  return value.replace(/[‘’]/g, "'");
}

/** True when `lower` starts with `phrase` at a word boundary. */
function startsWithPhrase(lower: string, phrase: string): boolean {
  if (!lower.startsWith(phrase)) {
    return false;
  }

  const next = lower.charAt(phrase.length);

  return next === '' || !/[\p{L}\p{N}]/u.test(next);
}

function startsWithAny(value: string, phrases: readonly string[]): boolean {
  const lower = normaliseApostrophes(value.toLowerCase());

  return phrases.some((phrase) => startsWithPhrase(lower, phrase));
}

function stripEmoji(value: string): string {
  return value.replace(EMOJI, '').replace(/\s+/g, ' ').trim();
}

/** Paired `**…**` / `__…__` only: a single `*` is crochet's repeat marker. */
function stripPairedMarkup(value: string): string {
  return value.replace(BOLD_PAIR, '$1').replace(UNDERSCORE_PAIR, '$1');
}

/**
 * `value` with every trailing character in `chars` (and the spaces among them)
 * removed. A linear scan: an unanchored `[…]+$` regex is quadratic on a long
 * run that does not end the line (issue #93 verify, B4).
 */
function trimTrailing(value: string, chars: string): string {
  let end = value.length;
  while (end > 0) {
    const char = value.charAt(end - 1);
    if (chars.includes(char) || char === ' ') {
      end -= 1;
    } else {
      break;
    }
  }

  return value.slice(0, end);
}

function withoutTrailingColon(value: string): string {
  if (!value.endsWith(':')) {
    return value.trim();
  }

  return trimTrailing(value.slice(0, -1), '').trim();
}

function wordCount(value: string): number {
  return value === '' ? 0 : value.split(/\s+/).length;
}

function lowerOf(value: string): string {
  return normaliseApostrophes(value.toLowerCase());
}

function classify(raw: string, afterBlank: boolean): ClassifiedLine {
  const indented = /^[ \t]/.test(raw);
  let text = raw.trim();
  if (text === '' || HORIZONTAL_RULE.test(text.replace(/\s+/g, ''))) {
    return blankLine(afterBlank);
  }

  const markdownHeading = MARKDOWN_HEADING.test(text);
  if (markdownHeading) {
    text = text.replace(MARKDOWN_HEADING, '');
  }

  let list: ListKind = 'none';
  let listNumber: string | undefined;
  if (!markdownHeading) {
    const bullet = BULLET.exec(text);
    // `* Sc in next 2 sts, inc; repeat from * around` opens with a repeat
    // marker, not a bullet: the star is referenced later in the same line.
    if (
      bullet !== null &&
      !(bullet[0].startsWith('*') && stripPairedMarkup(text.slice(bullet[0].length)).includes('*'))
    ) {
      list = 'bullet';
      text = text.slice(bullet[0].length);
    } else {
      const numbered = LIST_NUMBER.exec(text) ?? (indented ? SPACED_LIST_NUMBER.exec(text) : null);
      if (numbered !== null) {
        list = 'number';
        listNumber = numbered[0].trim();
        text = text.slice(numbered[0].length);
      }
    }
  }

  const boldOnly = list !== 'bullet' && BOLD_ONLY.test(text.trim());
  text = stripPairedMarkup(text).trim();
  const bare = stripEmoji(text);
  if (bare === '') {
    return blankLine(afterBlank);
  }

  return {
    blank: false,
    text,
    bare,
    list,
    listNumber,
    markdownHeading,
    boldOnly,
    afterBlank,
  };
}

function blankLine(afterBlank: boolean): ClassifiedLine {
  return {
    blank: true,
    text: '',
    bare: '',
    list: 'none',
    listNumber: undefined,
    markdownHeading: false,
    boldOnly: false,
    afterBlank,
  };
}

function hasRoundLabel(line: ClassifiedLine): boolean {
  return ROUND_LABEL.test(line.bare);
}

function isChatty(line: ClassifiedLine): boolean {
  return startsWithAny(line.bare, CHATTY_OPENERS);
}

function startsWithOpener(line: ClassifiedLine): boolean {
  return startsWithAny(line.bare, STEP_OPENERS);
}

/** A line that is a step wherever it appears: a round/row label or a step opener. */
function isStepLike(line: ClassifiedLine): boolean {
  return hasRoundLabel(line) || startsWithOpener(line);
}

function isPartHeading(bare: string): boolean {
  return PART_HEADING.test(bare) && wordCount(bare) <= 8 && !TERMINAL_PUNCTUATION.test(bare);
}

/**
 * A bare heading: short, unpunctuated, digit-free apart from `(make N)`. In
 * markdown it must follow a blank line; in a flattened paste headings are plain
 * lines with no blank before them, so that condition is dropped.
 */
function isBareHeading(line: ClassifiedLine, flattened: boolean): boolean {
  const { bare } = line;

  return (
    (line.afterBlank || flattened) &&
    wordCount(bare) <= 4 &&
    // `Gauge: loose` is a keyword and a value, never a bare heading.
    !bare.includes(':') &&
    !TERMINAL_PUNCTUATION.test(bare) &&
    !/\d/.test(bare.replace(MAKE_GROUP, '')) &&
    !startsWithOpener(line)
  );
}

function headingText(line: ClassifiedLine): string {
  return withoutTrailingColon(line.bare);
}

/** How a heading-shaped line earned its shape; a colon lead-in may yield to a part. */
type HeadingShape = 'none' | 'strong' | 'colon';

function headingShape(line: ClassifiedLine, flattened: boolean): HeadingShape {
  if (headingText(line) === '') {
    // `:` or `🐝:` alone names nothing.
    return 'none';
  }
  if (line.list === 'number') {
    // `1. **Head**`: a part numbered outside its bold.
    return line.boldOnly && !hasRoundLabel(line) && !TERMINAL_PUNCTUATION.test(line.bare)
      ? 'strong'
      : 'none';
  }
  if (line.list !== 'none') {
    // A bullet is never a heading, whatever it looks like.
    return 'none';
  }
  if (line.markdownHeading) {
    return 'strong';
  }
  if (hasRoundLabel(line)) {
    // `**Rnd 1: 6 sc in MR (6)**` bolded whole is still a round, not a part.
    return 'none';
  }
  if (line.boldOnly) {
    // `**Fasten off and weave in ends.**` is a sentence, not a part.
    return /[.!?]$/.test(line.bare) ? 'none' : 'strong';
  }
  if (isPartHeading(line.bare)) {
    return 'strong';
  }
  if (line.bare.endsWith(':') && wordCount(line.bare) <= 5) {
    // `Using white yarn:` is an instruction's lead-in, not a part.
    return startsWithOpener(line) ? 'none' : 'colon';
  }

  return isBareHeading(line, flattened) ? 'strong' : 'none';
}

function isHeadingShaped(line: ClassifiedLine, flattened: boolean): boolean {
  return headingShape(line, flattened) !== 'none';
}

function isFrontMatterHeadingText(text: string): boolean {
  return startsWithAny(text, FRONT_MATTER_KEYWORDS);
}

/** `Hook: 4 mm`, `**Yarn:** bulky` — a keyword before the colon and a value after. */
function isFrontMatterLine(line: ClassifiedLine): boolean {
  const colon = line.bare.indexOf(':');
  if (colon <= 0 || line.bare.slice(colon + 1).trim() === '') {
    return false;
  }

  const key = line.bare.slice(0, colon).trim();

  return wordCount(key) <= 4 && startsWithAny(key, FRONT_MATTER_KEYWORDS);
}

function isGenericHeadingText(text: string): boolean {
  return GENERIC_STEP_HEADINGS.includes(trimTrailing(lowerOf(text), '!.'));
}

/**
 * The first non-blank, non-chatty line becomes the title when it reads like
 * one: heading-shaped, or a bare line of eight words or fewer with no terminal
 * `.!?:` — and not front matter, a generic heading, a list item or a step.
 */
function titleFrom(line: ClassifiedLine): string | undefined {
  const bare = stripEmoji(line.bare.replace(TITLE_PREFIX, ''));
  if (bare === '' || line.list !== 'none' || bare.endsWith(':')) {
    return undefined;
  }

  const candidate: ClassifiedLine = { ...line, bare, afterBlank: true };
  if (
    isStepLike(candidate) ||
    isFrontMatterHeadingText(bare) ||
    isFrontMatterLine(candidate) ||
    isGenericHeadingText(bare)
  ) {
    return undefined;
  }

  const shortLine = wordCount(bare) <= 8 && !/[.!?:]$/.test(bare);

  return isHeadingShaped(candidate, false) || shortLine ? bare : undefined;
}

/** A notes line: markup stripped, bullets as `- `, headings as their bare text. */
function notesLine(line: ClassifiedLine, asHeading: boolean): string {
  if (asHeading) {
    return line.bare;
  }
  if (line.list === 'bullet') {
    return `- ${line.text}`;
  }
  if (line.list === 'number') {
    return `${line.listNumber ?? ''} ${line.text}`.trim();
  }

  return line.text;
}

/**
 * `text` without its leading pleasantry sentences: `Here's a simple Poké Ball
 * pattern! We'll make it as one ball.` keeps `We'll make it as one ball.`.
 * Linear: an index walks the line and nothing is re-sliced per sentence.
 */
function withoutLeadingChattySentences(text: string): string {
  let start = 0;
  while (start < text.length) {
    const window = stripEmoji(text.slice(start, start + 48));
    if (window === '' || !startsWithAny(window, CHATTY_OPENERS)) {
      break;
    }

    let end = -1;
    for (let index = start; index < text.length; index += 1) {
      const char = text.charAt(index);
      if ((char === '.' || char === '!' || char === '?') && /\s|^$/.test(text.charAt(index + 1))) {
        end = index + 1;
        break;
      }
    }
    if (end === -1) {
      return '';
    }
    start = end;
    while (start < text.length && /\s/.test(text.charAt(start))) {
      start += 1;
    }
  }

  const rest = text.slice(start);

  return stripEmoji(rest) === '' ? '' : rest;
}

/* ------------------------------------------------------------------------ */
/* Pre-pass: citations, flattened tables and markdown tables.               */
/* ------------------------------------------------------------------------ */

type Item =
  | { readonly kind: 'line'; readonly raw: string }
  /** Text the pre-pass drops: a citation, its image count, a table header cell. */
  | { readonly kind: 'drop' }
  /** One round-table row composed into one step. */
  | { readonly kind: 'row'; readonly text: string }
  /** One abbreviation-table row, bound for the notes. */
  | { readonly kind: 'glossary'; readonly text: string }
  /** The header of an abbreviation table (dropped, but a heading before it reads it). */
  | { readonly kind: 'glossary-header' };

interface RowNumber {
  readonly start: number;
  readonly end: number;
  /** The cell carries its own label (`R4`, `Rnd 4`). */
  readonly labelled: boolean;
}

function rowNumberOf(cell: string): RowNumber | undefined {
  const match = ROW_NUMBER.exec(cell);
  if (match === null) {
    return undefined;
  }

  const start = Number(match[1]);
  const end = match[2] === undefined ? start : Number(match[2]);

  return { start, end, labelled: /^[a-z]/i.test(cell) };
}

type ColumnRole = 'label' | 'instruction' | 'count' | 'extra';

function columnRoles(header: readonly string[]): ColumnRole[] {
  const roles: ColumnRole[] = ['label'];
  let haveInstruction = false;
  for (const cell of header.slice(1)) {
    const lower = lowerOf(cell);
    const isCount =
      lower.includes('count') ||
      lower.includes('total') ||
      (haveInstruction && ['stitches', 'sts', 'st', '# sts', '# of sts'].includes(lower));
    if (isCount) {
      roles.push('count');
    } else if (!haveInstruction) {
      roles.push('instruction');
      haveInstruction = true;
    } else {
      roles.push('extra');
    }
  }

  return roles;
}

function isHeaderCell(cell: string): boolean {
  return (
    cell !== '' &&
    cell.length <= 32 &&
    wordCount(cell) <= 4 &&
    !/\d/.test(cell) &&
    !/[.!?,;:]$/.test(cell)
  );
}

/** Does `cell` fit a column of this role? A flattened cell is never blank. */
function fitsColumn(role: ColumnRole | undefined, cell: string): boolean {
  if (role === undefined || cell === '') {
    return false;
  }
  if (role === 'count') {
    return COUNT_CELL.test(cell) || EMPTY_CELL.test(cell);
  }

  return rowNumberOf(cell) === undefined;
}

function composeRowLabel(headerLabel: string, cell: string, number: RowNumber): string {
  if (number.labelled) {
    return cell;
  }

  return headerLabel.length === 1 ? `${headerLabel}${cell}` : `${headerLabel} ${cell}`;
}

/**
 * A full row becomes ONE step: `<label header> <n>: <instruction> (<count>)`,
 * any further column appended after ` — `. The label and count are kept as
 * written (owner decision 3); a range in the first column stays one step
 * (decision 1).
 */
function composeRow(
  header: readonly string[],
  roles: readonly ColumnRole[],
  cells: readonly string[],
  number: RowNumber,
): string {
  const label = composeRowLabel(header[0] ?? '', cells[0] ?? '', number);
  let instruction = '';
  const counts: string[] = [];
  const extras: string[] = [];
  cells.forEach((cell, column) => {
    if (column === 0 || EMPTY_CELL.test(cell)) {
      return;
    }
    const role = roles[column];
    if (role === 'instruction') {
      instruction = cell;
    } else if (role === 'count') {
      counts.push(cell.replace(/^\(/, '').replace(/\)$/, ''));
    } else {
      extras.push(cell);
    }
  });

  let step = instruction === '' ? label : `${label}: ${instruction}`;
  for (const count of counts) {
    step += ` (${count})`;
  }
  for (const extra of extras) {
    step += ` — ${extra}`;
  }

  return step;
}

/**
 * A row that does not fill the header's columns: every cell kept, joined with
 * ` | ` so the review shows the misfit instead of a silently misaligned step.
 */
function composeRaggedRow(header: readonly string[], cells: readonly string[]): string {
  const first = cells[0] ?? '';
  const number = rowNumberOf(first);
  const label = number === undefined ? first : composeRowLabel(header[0] ?? '', first, number);

  return [label, ...cells.slice(1)].filter((cell) => cell !== '').join(' | ');
}

interface ScannedTable {
  /** Index of the first line after the table. */
  readonly next: number;
  readonly items: readonly Item[];
}

/**
 * A flattened round table: a label header cell (`Round`), one to five more
 * header cells, then rows of that many cells, the first a round number or
 * range. Rows continue while the next line is the next round in sequence.
 */
function scanFlattenedRoundTable(cells: readonly string[], at: number): ScannedTable | undefined {
  if (!ROUND_TABLE_LABELS.includes(lowerOf(cells[at] ?? ''))) {
    return undefined;
  }

  const header = [cells[at] ?? ''];
  let index = at + 1;
  while (
    index < cells.length &&
    header.length < MAX_TABLE_COLUMNS &&
    rowNumberOf(cells[index] ?? '') === undefined &&
    isHeaderCell(cells[index] ?? '')
  ) {
    header.push(cells[index] ?? '');
    index += 1;
  }
  if (header.length < 2 || rowNumberOf(cells[index] ?? '') === undefined) {
    return undefined;
  }

  const roles = columnRoles(header);
  const width = header.length;

  /** A whole row of cells that fit their columns starts at `start`. */
  function fullRowAt(start: number): boolean {
    for (let column = 1; column < width; column += 1) {
      if (!fitsColumn(roles[column], cells[start + column] ?? '')) {
        return false;
      }
    }

    return true;
  }

  const items: Item[] = header.map(() => ({ kind: 'drop' }) as const);
  let previousEnd: number | undefined;
  let rows = 0;
  while (index < cells.length) {
    const number = rowNumberOf(cells[index] ?? '');
    if (number === undefined || (previousEnd !== undefined && number.start !== previousEnd + 1)) {
      break;
    }

    const row = [cells[index] ?? ''];
    for (let column = 1; column < width; column += 1) {
      const at = index + column;
      const cell = cells[at] ?? '';
      if (!fitsColumn(roles[column], cell)) {
        break;
      }
      const next = rowNumberOf(cell);
      if (next !== undefined && next.start === number.end + 1 && fullRowAt(at)) {
        // The count cell is missing and this is the next round: stop here.
        break;
      }
      row.push(cell);
    }
    if (rows === 0 && row.length < 2) {
      return undefined;
    }

    items.push({
      kind: 'row',
      text: row.length === width ? composeRow(header, roles, row, number) : composeRaggedRow(header, row),
    });
    for (let extra = 1; extra < row.length; extra += 1) {
      items.push({ kind: 'drop' });
    }
    rows += 1;
    index += row.length;
    previousEnd = number.end;
  }

  return { next: index, items };
}

function isGlossaryAbbreviation(cell: string): boolean {
  return cell !== '' && cell.length <= 10 && !cell.includes(':') && !/[.!?]$/.test(cell);
}

function isGlossaryMeaning(cell: string): boolean {
  const lower = lowerOf(cell);

  return (
    cell !== '' &&
    !ROUND_LABEL.test(cell) &&
    !isPartHeading(cell) &&
    !ROUND_TABLE_LABELS.includes(lower) &&
    !GLOSSARY_FIRST.includes(lower)
  );
}

/** A flattened abbreviation table: `Abbreviation` / `Meaning`, then pairs. */
function scanFlattenedGlossary(cells: readonly string[], at: number): ScannedTable | undefined {
  if (
    !GLOSSARY_FIRST.includes(lowerOf(cells[at] ?? '')) ||
    !GLOSSARY_SECOND.includes(lowerOf(cells[at + 1] ?? ''))
  ) {
    return undefined;
  }

  const items: Item[] = [{ kind: 'glossary-header' }, { kind: 'drop' }];
  let index = at + 2;
  while (
    isGlossaryAbbreviation(cells[index] ?? '') &&
    isGlossaryMeaning(cells[index + 1] ?? '')
  ) {
    items.push({ kind: 'glossary', text: `${cells[index] ?? ''} — ${cells[index + 1] ?? ''}` });
    items.push({ kind: 'drop' });
    index += 2;
  }

  return items.length > 2 ? { next: index, items } : undefined;
}

function isPipeRow(cell: string): boolean {
  return cell.length >= 3 && cell.startsWith('|') && cell.endsWith('|');
}

function pipeCells(cell: string): string[] {
  return cell
    .slice(1, -1)
    .split('|')
    .map((part) => stripPairedMarkup(part.trim()));
}

function isPipeSeparator(cell: string): boolean {
  return isPipeRow(cell) && pipeCells(cell).every((part) => /^:?-+:?$/.test(part));
}

/**
 * A markdown table (`| Round | Instructions | Stitches |`, a `|---|` rule, then
 * `| 1 | 6 sc in MR | 6 |` rows): a round table's rows become steps by the same
 * composition as a flattened one; an abbreviation table's rows go to notes.
 * Any other table is left as written.
 */
function scanMarkdownTable(cells: readonly string[], at: number): ScannedTable | undefined {
  const first = cells[at] ?? '';
  if (!isPipeRow(first) || !isPipeSeparator(cells[at + 1] ?? '')) {
    return undefined;
  }

  const header = pipeCells(first);
  const label = lowerOf(header[0] ?? '');
  const glossary =
    header.length === 2 &&
    GLOSSARY_FIRST.includes(label) &&
    GLOSSARY_SECOND.includes(lowerOf(header[1] ?? ''));
  if (!glossary && !ROUND_TABLE_LABELS.includes(label)) {
    return undefined;
  }

  const roles = columnRoles(header);
  const items: Item[] = [glossary ? { kind: 'glossary-header' } : { kind: 'drop' }, { kind: 'drop' }];
  let index = at + 2;
  while (index < cells.length && isPipeRow(cells[index] ?? '')) {
    const row = pipeCells(cells[index] ?? '');
    if (glossary) {
      items.push({ kind: 'glossary', text: row.filter((cell) => cell !== '').join(' — ') });
    } else {
      const number = rowNumberOf(row[0] ?? '');
      const fits =
        number !== undefined &&
        row.length === header.length &&
        row.every((cell, column) => column === 0 || cell === '' || fitsColumn(roles[column], cell));
      items.push({
        kind: 'row',
        text:
          fits && number !== undefined
            ? composeRow(header, roles, row, number)
            : composeRaggedRow(header, row),
      });
    }
    index += 1;
  }

  return { next: index, items };
}

/**
 * A chat app's citation line: `<label> (<url>)` filling the whole line, where
 * the url is the app's own image host or carries its source marker. A line with
 * a round label, or a sentence break inside its label, is never one: that is
 * pattern text with a link on it, and it is kept.
 */
function isCitationNoise(cell: string): boolean {
  if (!cell.endsWith(')')) {
    return false;
  }

  const open = cell.lastIndexOf(' (http');
  if (open <= 0) {
    return false;
  }

  const url = cell.slice(open + 2, -1);
  const label = cell.slice(0, open);
  if (/\s/.test(url) || ROUND_LABEL.test(label) || /[.!?]\s/.test(label)) {
    return false;
  }

  const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0]?.toLowerCase() ?? '';

  return host === CITATION_IMAGE_HOST || url.includes(CITATION_SOURCE_MARKER);
}

/** Signals of the flattened select-and-copy shape on one raw line. */
function isFlattenedListLine(raw: string): boolean {
  return /^[ \t]+•/.test(raw) || /^[ \t]+\d{1,3}(?:\t| {2,})\S/.test(raw) || /^\d{1,3}\t\S/.test(raw);
}

interface Segmented {
  readonly items: readonly Item[];
  readonly flattened: boolean;
}

function segment(lines: readonly string[]): Segmented {
  const cells = lines.map((line) => line.trim());
  const items: Item[] = [];
  let flattened = false;
  let afterCitation = false;
  let index = 0;
  while (index < lines.length) {
    const cell = cells[index] ?? '';

    if (isCitationNoise(cell)) {
      flattened = true;
      afterCitation = true;
      items.push({ kind: 'drop' });
      index += 1;
      continue;
    }
    if (cell === '') {
      items.push({ kind: 'line', raw: '' });
      index += 1;
      continue;
    }
    if (afterCitation && /^\d{1,3}$/.test(cell)) {
      // The image count a chat app prints after its citation thumbnails.
      afterCitation = false;
      items.push({ kind: 'drop' });
      index += 1;
      continue;
    }
    afterCitation = false;

    const markdownTable = scanMarkdownTable(cells, index);
    if (markdownTable !== undefined) {
      items.push(...markdownTable.items);
      index = markdownTable.next;
      continue;
    }

    const table = scanFlattenedRoundTable(cells, index) ?? scanFlattenedGlossary(cells, index);
    if (table !== undefined) {
      flattened = true;
      items.push(...table.items);
      index = table.next;
      continue;
    }

    if (isFlattenedListLine(lines[index] ?? '')) {
      flattened = true;
    }
    items.push({ kind: 'line', raw: lines[index] ?? '' });
    index += 1;
  }

  return { items, flattened };
}

/* ------------------------------------------------------------------------ */
/* Main pass.                                                               */
/* ------------------------------------------------------------------------ */

interface NotesEntry {
  readonly text: string;
  readonly list: boolean;
}

type PendingEntry =
  | { readonly kind: 'prose'; readonly text: string }
  | { readonly kind: 'notes'; readonly text: string; readonly list: boolean }
  | { readonly kind: 'blank' };

interface OpenSection {
  readonly name: string | undefined;
  readonly steps: string[];
  /** Per step: dropped if it is a trailing pleasantry after the last real step. */
  readonly chatty: boolean[];
  /** A named section's prose before its first step, held until a step or the next heading. */
  pending: PendingEntry[];
}

function composeNotes(entries: readonly NotesEntry[]): string | undefined {
  const collapsed: string[] = [];
  for (const { text } of entries) {
    if (text === '' && (collapsed.length === 0 || collapsed[collapsed.length - 1] === '')) {
      continue;
    }
    collapsed.push(text);
  }
  while (collapsed[collapsed.length - 1] === '') {
    collapsed.pop();
  }

  const notes = collapsed.join('\n').trim();

  return notes === '' ? undefined : notes;
}

type Block = 'none' | 'front' | 'closing';

/**
 * Turns one pasted block into a reviewable draft, or an actionable reason code.
 * Copy for each reason lives in presentation, and no reason carries any of the
 * maker's own text (NFR-12).
 */
export function parsePastedPattern(raw: string): ParsePastedPatternResult {
  if (raw.length > MAX_PASTE_CHARACTERS) {
    // Checked first, so an oversized blob is never scanned at all.
    return { ok: false, reason: 'too-long' };
  }
  if (raw.trim() === '') {
    return { ok: false, reason: 'empty' };
  }

  const lines = raw.replace(/\r\n?/g, '\n').replace(WIDE_SPACES, ' ').split('\n');
  const { items, flattened } = segment(lines);

  /** Index of the next item that carries content (not blank, not dropped). */
  const nextContent: number[] = new Array<number>(items.length + 1).fill(-1);
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const following = items[index + 1];
    const followingIsContent =
      following !== undefined &&
      following.kind !== 'drop' &&
      !(following.kind === 'line' && following.raw.trim() === '');
    nextContent[index] = followingIsContent ? index + 1 : (nextContent[index + 1] ?? -1);
  }

  function itemAt(index: number): Item | undefined {
    return index < 0 ? undefined : items[index];
  }

  /** The next content item, classified when it is a line. */
  function peek(index: number): { item: Item | undefined; line: ClassifiedLine | undefined } {
    const item = itemAt(nextContent[index] ?? -1);
    if (item?.kind === 'line') {
      return { item, line: classify(item.raw, false) };
    }

    return { item, line: undefined };
  }

  const notes: NotesEntry[] = [];
  const sections: OpenSection[] = [];
  let title: string | undefined;
  let titleSettled = false;
  /** Something other than the title, a citation or a pleasantry has been read. */
  let patternStarted = false;
  let block: Block = 'none';
  let blockLastWasList = false;
  let afterBlank = true;

  function stepsSoFar(): boolean {
    return sections.some((section) => section.steps.length > 0);
  }

  function currentSection(): OpenSection | undefined {
    return sections[sections.length - 1];
  }

  /** The open section is named and still waiting for its first step. */
  function awaitingFirstStep(): OpenSection | undefined {
    const section = currentSection();

    return section !== undefined && section.name !== undefined && section.steps.length === 0
      ? section
      : undefined;
  }

  function pushNotes(text: string, list: boolean) {
    const waiting = awaitingFirstStep();
    if (waiting !== undefined) {
      waiting.pending.push({ kind: 'notes', text, list });
      return;
    }
    if (list) {
      // A loose list (blank lines between items, as a phone copies it) reads tight.
      let last = notes.length - 1;
      while (last >= 0 && notes[last]?.text === '') {
        last -= 1;
      }
      if (last >= 0 && notes[last]?.list === true) {
        notes.length = last + 1;
      }
    }
    notes.push({ text, list });
  }

  function pushBlank() {
    const waiting = awaitingFirstStep();
    if (waiting !== undefined) {
      waiting.pending.push({ kind: 'blank' });
      return;
    }
    notes.push({ text: '', list: false });
  }

  function flushPending(section: OpenSection) {
    const pending = section.pending;
    section.pending = [];
    for (const entry of pending) {
      if (entry.kind === 'prose') {
        section.steps.push(entry.text);
        section.chatty.push(false);
      } else if (entry.kind === 'notes') {
        notes.push({ text: entry.text, list: entry.list });
      }
    }
  }

  function addStep(text: string, chatty: boolean) {
    let section = currentSection();
    if (section === undefined) {
      section = { name: undefined, steps: [], chatty: [], pending: [] };
      sections.push(section);
    }
    if (section.steps.length === 0) {
      flushPending(section);
    }
    section.steps.push(text);
    section.chatty.push(chatty);
  }

  /** Prose in a part: held while the part has no step yet, a step otherwise. */
  function addProse(text: string, chatty: boolean) {
    const waiting = awaitingFirstStep();
    if (waiting !== undefined && !chatty) {
      waiting.pending.push({ kind: 'prose', text });
      return;
    }
    addStep(text, chatty);
  }

  /**
   * The open section is closed with no step of its own (another heading came,
   * or the text ended). Its name and held prose are never dropped: the first
   * such heading before any step becomes the title when there is none; before
   * any step they go to the notes; after a step they stay steps, at the end of
   * the section before.
   */
  function retireEmptySection() {
    const section = currentSection();
    if (section === undefined || section.steps.length > 0) {
      return;
    }
    sections.pop();
    if (section.name === undefined) {
      return;
    }

    const hasProse = section.pending.some((entry) => entry.kind === 'prose');
    const previous = currentSection();
    if (!stepsSoFar() || previous === undefined) {
      if (title === undefined) {
        title = section.name;
      } else {
        if (hasProse) {
          notes.push({ text: '', list: false });
        }
        notes.push({ text: section.name, list: false });
      }
      for (const entry of section.pending) {
        if (entry.kind === 'blank') {
          notes.push({ text: '', list: false });
        } else {
          notes.push({ text: entry.text, list: entry.kind === 'notes' && entry.list });
        }
      }
      return;
    }

    previous.steps.push(section.name);
    previous.chatty.push(false);
    for (const entry of section.pending) {
      if (entry.kind === 'prose') {
        previous.steps.push(entry.text);
        previous.chatty.push(false);
      } else if (entry.kind === 'notes') {
        notes.push({ text: entry.text, list: entry.list });
      }
    }
  }

  function openSection(name: string | undefined) {
    retireEmptySection();
    const current = currentSection();
    if (name === undefined && current !== undefined && current.name === undefined && current.steps.length === 0) {
      return;
    }
    sections.push({ name, steps: [], chatty: [], pending: [] });
  }

  /** Is the next content a labelled round or a table row (so a keyword heading names a part)? */
  function nextIsRound(index: number): boolean {
    const { item, line } = peek(index);

    return item?.kind === 'row' || (line !== undefined && !line.blank && hasRoundLabel(line));
  }

  items.forEach((item, index) => {
    if (item.kind === 'drop' || item.kind === 'glossary-header') {
      return;
    }
    if (item.kind === 'row') {
      block = 'none';
      patternStarted = true;
      titleSettled = true;
      addStep(item.text, false);
      afterBlank = false;
      return;
    }
    if (item.kind === 'glossary') {
      patternStarted = true;
      titleSettled = true;
      pushNotes(item.text, true);
      afterBlank = false;
      return;
    }

    let line = classify(item.raw, afterBlank);
    afterBlank = line.blank;

    if (line.blank) {
      if (block === 'front' && blockLastWasList) {
        // A blank after a materials list ends the block, unless the list goes on.
        const { line: following } = peek(index);
        if (following === undefined || following.list === 'none') {
          block = 'none';
        }
      }
      pushBlank();
      return;
    }

    let chatty = false;
    if (isChatty(line)) {
      if (!patternStarted) {
        // Before the pattern starts: drop the pleasantry, keep what follows it.
        const rest = withoutLeadingChattySentences(line.text);
        if (rest === '') {
          return;
        }
        line = classify(rest, line.afterBlank);
        if (line.blank) {
          return;
        }
      } else {
        // Kept wherever it is; dropped at the end only if no real step follows.
        chatty = line.list === 'none' && block === 'none';
      }
    }

    if (!titleSettled) {
      titleSettled = true;
      if (!chatty) {
        title = titleFrom(line);
        if (title !== undefined) {
          return;
        }
      }
    }
    patternStarted = true;

    const shape = chatty ? 'none' : headingShape(line, flattened);
    if (shape !== 'none') {
      const name = headingText(line);
      const { item: following } = peek(index);
      const introducesGlossary = following?.kind === 'glossary' || following?.kind === 'glossary-header';
      const keyword = isFrontMatterHeadingText(name);
      const closing = startsWithAny(name, CLOSING_KEYWORDS);

      if (shape === 'colon' && awaitingFirstStep() !== undefined && !keyword && !closing) {
        // `## Body` then `Yellow yarn:`: the lead-in does not displace the part.
        addProse(line.text, false);
        return;
      }
      if (introducesGlossary || closing || (keyword && !nextIsRound(index))) {
        retireEmptySection();
        block = closing ? 'closing' : 'front';
        blockLastWasList = false;
        pushNotes(notesLine(line, true), false);
        return;
      }
      block = 'none';
      if (isGenericHeadingText(name)) {
        openSection(undefined);
        return;
      }
      openSection(name);
      return;
    }

    const labelled = hasRoundLabel(line);
    if (block !== 'none') {
      if (!labelled) {
        blockLastWasList = line.list !== 'none';
        pushNotes(notesLine(line, false), line.list !== 'none');
        return;
      }
      // A labelled round always ends a notes block.
      block = 'none';
    }
    if (!labelled && isFrontMatterLine(line)) {
      pushNotes(notesLine(line, false), false);
      return;
    }

    const inStepZone = sections.length > 0;
    if (!inStepZone && !isStepLike(line) && line.list !== 'number') {
      // Front-zone prose (an intro paragraph, a bare `Worsted cotton, 5 mm
      // hook`, a bulleted list with no opener or label) is front matter.
      pushNotes(notesLine(line, false), line.list !== 'none');
      return;
    }

    if (isStepLike(line) || line.list !== 'none') {
      addStep(line.text, chatty);
    } else {
      addProse(line.text, chatty);
    }
  });

  const last = currentSection();
  if (last !== undefined && last.steps.length === 0) {
    if (last.pending.some((entry) => entry.kind === 'prose')) {
      flushPending(last);
    } else {
      retireEmptySection();
    }
  }

  // Trailing pleasantries after the last real step are the only ones dropped.
  const tail = currentSection();
  if (tail !== undefined) {
    while (tail.chatty[tail.chatty.length - 1] === true) {
      tail.chatty.pop();
      tail.steps.pop();
    }
    // A part left with nothing but pleasantries keeps its name, as a step.
    retireEmptySection();
  }

  const kept = sections.filter((section) => section.steps.length > 0);
  if (kept.length === 0) {
    return { ok: false, reason: 'no-steps' };
  }
  if (kept.length > MAX_SECTIONS) {
    return { ok: false, reason: 'too-many-sections' };
  }
  if (kept.reduce((total, section) => total + section.steps.length, 0) > MAX_STEPS) {
    // Refused, never truncated: silently dropping the tail of a pattern would
    // look like a successful import that lost the maker's rounds.
    return { ok: false, reason: 'too-many-steps' };
  }

  const composedNotes = composeNotes(notes);

  return {
    ok: true,
    draft: {
      ...(title === undefined ? {} : { title }),
      ...(composedNotes === undefined ? {} : { notes: composedNotes }),
      sections: kept.map((section) =>
        section.name === undefined
          ? { steps: section.steps }
          : { name: section.name, steps: section.steps },
      ),
    },
  };
}
