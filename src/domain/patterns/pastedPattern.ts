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
 * **Every non-blank line gets exactly one disposition** from a closed set: the
 * title, the notes, a section name, a step (alone or as one cell of a composed
 * table row), or dropped with one of four named reasons — a chat app's citation
 * link, a table's header cell, a line of markup only, or the `Pattern:` label in
 * front of the title. Nothing else is ever dropped. The heuristics below decide
 * only *where* a line goes; a line no rule claims falls through to a step (inside
 * a section) or the notes (before any section). `explainPastedPattern` returns
 * the disposition of every line, so the guarantee is testable line by line.
 *
 * The pipeline runs in fixed passes, each linear in the paste:
 * 1. **Citations** — a citation link is cut from the end of a line; a line that
 *    is nothing but a citation is dropped.
 * 2. **Segment** — flattened tables (one cell per line), abbreviation tables and
 *    markdown pipe tables are read into composed rows, kept cells and dropped
 *    header cells; every other line passes through.
 * 3. **Classify** — every line is classified once, and the next content unit of
 *    each unit is precomputed, so no rule ever scans ahead.
 * 4. **Place** — one walk gives each unit its target.
 * 5. **Assemble** — a heading with no step under it becomes notes; the draft is
 *    built from the placements.
 *
 * Two clipboard shapes are real and both are read (issue #93, owner device
 * check): **markdown**, what a chat app's Copy button yields, and the
 * **flattened** text a phone puts on the clipboard when a rendered answer is
 * selected and copied — headings as plain lines, tables flattened to one cell
 * per line, bullets as indented `•`, numbered items as an indented number then a
 * run of spaces or a tab, and citation lines. A paste is read as flattened only
 * when it carries one of those signals, so markdown keeps its blank-line rule
 * for bare headings.
 *
 * The recorded owner decisions (issue #93) shape the output: (1) a range line
 * such as `R4–6: sc around (18)` is **one** step kept as written; (2) front
 * matter becomes the pattern's **notes**; (3) round labels and stitch counts are
 * kept as written while bare list numbers (`1.`, `2)`) are stripped as list
 * markup; (5) an assistant's opener or closer goes to the **notes**, never
 * dropped; (6) **every heading starts a section and every line under it is a
 * step**, except a front-matter or closing-matter heading, whose lines are notes.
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

/** The only reasons pasted text may be left out of the draft. */
export type PastedLineDropReason =
  /** A chat app's citation: an image card or source link, and the image count after them. */
  | 'citation-link'
  /** A flattened or pipe table's header cell (`Round`, `Instructions`, `Abbreviation`). */
  | 'table-header-cell'
  /** A line with no letter or digit: a rule, a code fence, an emoji alone. */
  | 'markup-only'
  /** The `Pattern:` / `Title:` label in front of the title. */
  | 'title-label';

export type PastedLineDisposition =
  | { readonly kind: 'blank' }
  | { readonly kind: 'title' }
  | { readonly kind: 'notes' }
  | { readonly kind: 'section-name'; readonly section: number }
  /** `step` indexes the section's steps; a composed table row shares one step across its cells. */
  | { readonly kind: 'step'; readonly section: number; readonly step: number }
  | { readonly kind: 'dropped'; readonly reason: PastedLineDropReason };

export interface PastedLineReport {
  /** The input line after line-ending and wide-space normalisation. */
  readonly line: string;
  readonly disposition: PastedLineDisposition;
  /** Text cut from a line that is otherwise kept: a citation link, or the title's label. */
  readonly removed?: { readonly text: string; readonly reason: PastedLineDropReason };
}

export interface PastedPatternExplanation {
  readonly result: ParsePastedPatternResult;
  /** One report per input line; empty when the paste is refused before scanning (`empty`, `too-long`). */
  readonly lines: readonly PastedLineReport[];
}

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
 * Chat-assistant pleasantries, matched at the start of a line. They only ROUTE
 * a line (owner decision 5): an opener before the title is passed over for the
 * title, a closer after everything else goes to the notes, and neither is ever
 * read as a heading. No line is ever dropped for starting with one.
 */
const CHATTY_OPENERS = [
  'sure', 'certainly', 'of course', 'absolutely', "here's", 'here is', 'here are', 'let me know',
  'i hope', 'hope this', 'happy crocheting', 'happy hooking', 'enjoy', 'feel free',
  "if you'd like", 'if you would like', 'would you like', 'want me to', 'i can also', 'good luck',
  'great', 'okay', 'ok', 'below is', 'below are', 'no problem', 'here you go', "i've", "i'll",
];

/**
 * A heading led by one of these opens a block of notes, not a section (owner
 * decisions 2 and 6): front matter and closing matter.
 */
const NOTES_KEYWORDS = [
  'materials', 'supplies', "you'll need", 'you will need', 'what you need', "what you'll need",
  'what you will need', 'yarn', 'hook', 'tools', 'notions', 'abbreviations', 'stitches used',
  'stitch guide', 'special stitches', 'gauge', 'tension', 'finished size', 'size', 'dimensions',
  'notes', 'pattern notes', 'tips', 'tip', 'my tip', 'pro tip', 'top tip', 'skill level',
  'difficulty', 'terms', 'terminology', 'finished result', 'final result', 'end result',
  'variations', 'care instructions', 'care', 'final thoughts', 'summary', 'customization ideas',
  'customisation ideas', 'customization', 'customisation', 'troubleshooting', 'optional additions',
  'overview', 'time', 'before you start', 'stitch key',
];

/** A heading holding one of these anywhere is an abbreviation list's: `Abbreviations (US terms)`, `Stitches & Abbreviations`. */
const ABBREVIATION_HEADING = /\b(?:abbreviations?|abbrevs?\.?|stitch key)\b/i;

/** A short heading ending in one of these is notes too: `Crochet abbreviations`, `US crochet terminology`. */
const NOTES_TAIL_WORDS = ['abbreviations', 'terminology', 'materials', 'supplies', 'notes', 'tips', 'gauge', 'tools'];

/** A line starting with one of these is an instruction, never a heading. */
const STEP_OPENERS = [
  'ch', 'chain', 'sc', 'hdc', 'dc', 'tr', 'sl st', 'slip', 'mr', 'magic ring', 'make', 'with',
  'join', 'fasten', 'finish', 'sew', 'stuff', 'insert', 'embroider', 'weave', 'cut', 'turn', 'rep',
  'repeat', 'attach', 'place', 'work', 'using', 'start', 'begin', 'inc', 'dec', 'change', 'switch',
  'add', 'close', 'fill', 'leave', 'skip', 'sk', 'pull', 'tie', 'continue', 'position', 'secure',
  'thread', 'pin', 'glue',
];

/**
 * A round/row label at the start of a line: `Rnd 1:`, `R1.`, `Round 1 -`,
 * `Row 3:`, `R4–6:`, `Rounds 8 to 9:`, `Rnd 1 (6 sts):`. The terminator is
 * required after the last number (or after one short parenthesised group), so a
 * range counts only when its second number is followed by one: `Rnd 2 - 6 sc in
 * MR (6)` is round 2 with a ` - ` separator, not rounds 2–6. The label only
 * *classifies* a line — a step, never a heading or a title — and its text is kept
 * as written (owner decisions 1 and 3).
 */
const ROUND_LABEL =
  /^(?:rounds|round|rnds|rnd|rows|row|r)\s*\d+(?:\s*(?:-|–|—|to|through|thru)\s*\d+)?(?:\s*\([^()]{1,24}\))?(?:\s*[:.)]|\s+[-–—]\s)/i;

/** A line that is a round label and nothing else: `Round 1`, `### Rounds 4-6`, `**Round 1:**`. */
const ROUND_ONLY =
  /^(?:rounds|round|rnds|rnd|rows|row|r)\s*\d+(?:\s*(?:-|–|—|to|through|thru)\s*\d+)?\s*:?$/i;

/**
 * `Step 1: Ch 5 and join…`, `Step 2 - Work the rows`: a step label with text
 * after it. Kept as written, as a step — or, when it is a short title over list
 * items, as a section heading (`Step 1: Make the foundation chain` over `•`
 * bullets). Group 1 is the text after the label.
 */
const STEP_LABEL = /^step\s*\d{1,3}\s*(?:[:.)]|\s[-–—]\s)\s*(\S.*)$/i;

/** `Part 1: The Poké Ball`, `Section 2 - Ears`, `Part 3`: a part heading, blank line or not. */
const PART_HEADING = /^(?:part|section)\s+\d{1,3}(?:\s*[:.\-–—]\s*\S.*)?$/i;

/** Emoji and the joiners/selectors/modifiers that ride with them. */
const EMOJI =
  /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}️‍⃣]/gu;

/** Space characters a phone clipboard carries that read as a plain space. */
const WIDE_SPACES = /[\u00A0\u2007\u202F]/g;

/** A letter or digit: a line without one is markup only. */
const WORD_CHARACTER = /[\p{L}\p{N}]/u;
/** A markdown code fence, with or without its language tag. */
const CODE_FENCE = /^(?:`{3,}|~{3,})[\w+-]*$/;
const MARKDOWN_HEADING = /^#{1,6}\s+/;
const BLOCK_QUOTE = /^>\s?/;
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
/**
 * A stitch-count cell: it starts with a digit and is a count, not an
 * instruction — `6`, `(6)`, `12 (+6)`, `60 (66, 72)`, `6 sc`, `60 sts`,
 * `12 stitches`, `12 sts total`. `2 sc in each st` is not one.
 */
const COUNT_CELL =
  /^\(?\d{1,4}\)?(?:\s*\([^()]{1,16}\))?(?:\s*(?:sts?|stitches|sc|hdc|dc)\.?)?(?:\s+total)?$/i;
/** A cell that is a number and nothing else: never an instruction. */
const NUMBER_CELL = /^\(?\d{1,4}\)?$/;
/** A cell written as empty: a dash. (An empty line is skipped, never a cell.) */
const EMPTY_CELL = /^[-–—]$/;

/** First header cell of a round table, and the word a composed row is labelled with. */
const ROUND_TABLE_LABELS: ReadonlyMap<string, string> = new Map([
  ['round', 'Round'], ['rounds', 'Round'], ['round(s)', 'Round'], ['round number', 'Round'], ['round #', 'Round'],
  ['rnd', 'Rnd'], ['rnd.', 'Rnd'], ['rnds', 'Rnd'], ['rnd #', 'Rnd'],
  ['row', 'Row'], ['rows', 'Row'], ['row(s)', 'Row'], ['row number', 'Row'], ['row #', 'Row'],
  ['r', 'R'], ['step', 'Step'], ['steps', 'Step'], ['#', '#'],
]);
/** Words a round table's later header cells are made of (closed list). */
const TABLE_HEADER_WORD =
  /\b(?:instructions?|directions?|what to do|steps?|stitch(?:es)?|sts?|count|total|notes?|comments?|colou?r|yarn|description|details|pattern)\b/i;
/** A later header cell naming the stitch-count column. */
const COUNT_HEADER = /^(?:(?:total |end |st |stitch )?count|total(?: stitches| sts)?|stitches|sts|st|number of stitches|# sts|# of sts|stitch total)$/i;
/** First, then second header cell of an abbreviation table. */
const GLOSSARY_FIRST = ['abbreviation', 'abbreviations', 'abbr', 'abbr.', 'abbrev', 'abbrev.', 'term', 'symbol'];
const GLOSSARY_SECOND = [
  'meaning', 'meanings', 'description', 'definition', 'stands for', 'what it means', 'full name',
  'full term', 'stitch', 'stitch name',
];
/** Common abbreviations written in mixed case, so a glossary key such as `Ch` reads as one. */
const ABBREVIATIONS = [
  'ch', 'sc', 'hdc', 'dc', 'tr', 'dtr', 'sl st', 'ss', 'st', 'sts', 'inc', 'dec', 'mr', 'rnd', 'rep',
  'sk', 'sp', 'yo', 'blo', 'flo', 'bl', 'fl', 'fo', 'pm', 'sm', 'beg', 'tog', 'inv dec', 'sc2tog',
  'dc2tog', 'hdc2tog', 'fpdc', 'bpdc', 'fpsc', 'bpsc', 'ch-sp', 'rs', 'ws',
];
/** Widest table read; a wider header is not read as a table. */
const MAX_TABLE_COLUMNS = 6;

/** Hosts and markers of a chat app's own citation links. */
const CITATION_IMAGE_HOST = 'images.openai.com';
const CITATION_SOURCE_MARKER = 'utm_source=chatgpt.com';
const BARE_DOMAIN = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;

/* ------------------------------------------------------------------------ */
/* Text helpers.                                                            */
/* ------------------------------------------------------------------------ */

function normaliseApostrophes(value: string): string {
  return value.replace(/[‘’]/g, "'");
}

function lowerOf(value: string): string {
  return normaliseApostrophes(value.toLowerCase());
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
  const lower = lowerOf(value);

  return phrases.some((phrase) => startsWithPhrase(lower, phrase));
}

function stripEmoji(value: string): string {
  return value.replace(EMOJI, '').replace(/\s+/g, ' ').trim();
}

/** Paired `**…**` / `__…__` only: a single `*` is crochet's repeat marker. */
function stripPairedMarkup(value: string): string {
  return value.replace(BOLD_PAIR, '$1').replace(UNDERSCORE_PAIR, '$1');
}

function withoutTrailingColon(value: string): string {
  return value.endsWith(':') ? value.slice(0, -1).trim() : value.trim();
}

function wordCount(value: string): number {
  return value === '' ? 0 : value.split(/\s+/).length;
}

/* ------------------------------------------------------------------------ */
/* Line classification.                                                     */
/* ------------------------------------------------------------------------ */

type ListKind = 'none' | 'bullet' | 'number';

interface ClassifiedLine {
  /** No letter or digit once markup is stripped (or nothing at all). */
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

function classify(raw: string, afterBlank: boolean): ClassifiedLine {
  const indented = /^[ \t]/.test(raw);
  let text = raw.trim();
  if (text === '' || CODE_FENCE.test(text)) {
    return blankLine(afterBlank);
  }

  text = text.replace(BLOCK_QUOTE, '');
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
  if (!WORD_CHARACTER.test(bare)) {
    return blankLine(afterBlank);
  }

  return { blank: false, text, bare, list, listNumber, markdownHeading, boldOnly, afterBlank };
}

function hasRoundLabel(line: ClassifiedLine): boolean {
  return ROUND_LABEL.test(line.bare);
}

function isRoundOnly(line: ClassifiedLine): boolean {
  return ROUND_ONLY.test(line.bare);
}

function startsWithOpener(line: ClassifiedLine): boolean {
  return startsWithAny(line.bare, STEP_OPENERS);
}

/** `2 sc in each st (12)`, `sc around (12 sts).`: a line ending in a parenthesised stitch count. */
const STITCH_COUNT_END = /\(\s*\d{1,4}(?:\s*(?:sts?|stitches))?\s*\)\.?$/i;
/** `6 sc in magic ring`, `2 dc in next st`: a number, then a stitch abbreviation. */
const NUMBER_THEN_STITCH =
  /^\d{1,3}\s+(?:sc|hdc|dc|tr|dtr|ch|sl\s?st|ss|inc|dec|sc2tog|hdc2tog|dc2tog|inv\s+dec|blo|flo|fpdc|bpdc|fpsc|bpsc)\b/i;

/**
 * An unlabelled instruction's shape, read only on the first line after a notes
 * block has ended at a blank line: it ends in a stitch count or starts with a
 * number and a stitch abbreviation.
 */
function hasStitchShape(line: ClassifiedLine): boolean {
  return STITCH_COUNT_END.test(line.bare) || NUMBER_THEN_STITCH.test(line.bare);
}

function hasStepLabel(line: ClassifiedLine): boolean {
  return STEP_LABEL.test(line.bare);
}

/** `Step 1: Make the foundation chain`: a step label, then a short title (six words at most, no sentence end). */
function isStepTitle(line: ClassifiedLine): boolean {
  const title = STEP_LABEL.exec(line.bare)?.[1];

  return line.list === 'none' && title !== undefined && wordCount(title) <= 6 && !TERMINAL_PUNCTUATION.test(title);
}

/** A line that is a step wherever it appears: a round/row/step label or a step opener. */
function isStepLike(line: ClassifiedLine): boolean {
  return hasRoundLabel(line) || hasStepLabel(line) || startsWithOpener(line);
}

function isChatty(line: ClassifiedLine): boolean {
  return startsWithAny(line.bare, CHATTY_OPENERS);
}

/** An assistant's opener sentence: chatty-led and punctuated (`Sure! Here's…`), so `Good Luck Clover Keychain` is not one. */
function isOpenerSentence(line: ClassifiedLine): boolean {
  return line.list === 'none' && isChatty(line) && /[.!?:,]/.test(line.bare);
}

function isTableLabelWord(cell: string): boolean {
  const lower = lowerOf(cell);

  return ROUND_TABLE_LABELS.has(lower) || GLOSSARY_FIRST.includes(lower);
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
    !startsWithOpener(line) &&
    !isTableLabelWord(bare)
  );
}

function headingText(line: ClassifiedLine): string {
  return withoutTrailingColon(line.bare);
}

/** How a heading-shaped line earned its shape. A `bare` heading is the weakest. */
type HeadingShape = 'none' | 'strong' | 'colon' | 'bare';

function headingShape(line: ClassifiedLine, flattened: boolean): HeadingShape {
  if (headingText(line) === '') {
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
  if (hasRoundLabel(line)) {
    // `**Rnd 1: 6 sc in MR (6)**` bolded whole, or `### Round 1: 6 sc in MR (6)`
    // written as a heading, is still a round, not a part.
    return 'none';
  }
  if (line.markdownHeading) {
    return 'strong';
  }
  if (line.boldOnly) {
    // `**Fasten off and weave in ends.**` is a sentence, not a part.
    return /[.!?]$/.test(line.bare) ? 'none' : 'strong';
  }
  if (isChatty(line)) {
    // `Here are the parts:` / `Happy crocheting` is the assistant talking.
    return 'none';
  }
  if (PART_HEADING.test(line.bare) && wordCount(line.bare) <= 8 && !TERMINAL_PUNCTUATION.test(line.bare)) {
    return 'strong';
  }
  if (line.bare.endsWith(':') && wordCount(line.bare) <= 5) {
    // `Using white yarn:` is an instruction's lead-in, not a part.
    return startsWithOpener(line) ? 'none' : 'colon';
  }

  return isBareHeading(line, flattened) ? 'bare' : 'none';
}

/**
 * A notes heading names front or closing matter: `exact` when it is a notes
 * keyword alone (`Materials`, `What you'll need`, `Finished result`), `led`
 * when a short heading starts or ends with one (`Yarn tail`, `Crochet
 * abbreviations`). A part name such as `Tips of the ears (make 2)` is neither.
 */
function notesHeadingKind(name: string): 'exact' | 'led' | undefined {
  const text = lowerOf(stripEmoji(withoutTrailingColon(name)));
  if (new RegExp(MAKE_GROUP.source, 'i').test(text) || /\bof\b/.test(text)) {
    return undefined;
  }
  if (NOTES_KEYWORDS.some((keyword) => text === keyword || text === `${keyword}s`) || ABBREVIATION_HEADING.test(text)) {
    // An abbreviation list's entries start with stitch abbreviations (`ch – chain`),
    // so its heading must not yield to a stitch-verb line, only to a round.
    return 'exact';
  }

  const words = wordCount(text);
  const led =
    (words <= 4 && startsWithAny(text, NOTES_KEYWORDS)) ||
    (words <= 3 && NOTES_TAIL_WORDS.some((word) => text.endsWith(` ${word}`)));

  return led ? 'led' : undefined;
}

/** `Hook: 4 mm`, `**Yarn:** bulky` — a keyword before the colon and a value after. */
function isFrontMatterLine(line: ClassifiedLine): boolean {
  const colon = line.bare.indexOf(':');
  if (colon <= 0 || line.bare.slice(colon + 1).trim() === '') {
    return false;
  }

  const key = line.bare.slice(0, colon).trim();

  return wordCount(key) <= 4 && startsWithAny(key, NOTES_KEYWORDS);
}

interface TitleRead {
  readonly title: string;
  /** The `Pattern:` / `Title:` label cut from in front of it. */
  readonly label: string | undefined;
}

/**
 * The title is the first content line (after any assistant opener sentences)
 * when it reads like one: a heading, or a short line of eight words or fewer —
 * never a sentence ending in `.`, `!`, `?` or `:`, a list item, a round, a
 * step, or front matter.
 */
function titleFrom(line: ClassifiedLine): TitleRead | undefined {
  const prefix = TITLE_PREFIX.exec(line.bare);
  const bare = stripEmoji(line.bare.replace(TITLE_PREFIX, ''));
  if (bare === '' || line.list !== 'none' || /[.!?:]$/.test(bare)) {
    return undefined;
  }

  const candidate: ClassifiedLine = { ...line, bare, afterBlank: true };
  if (
    isStepLike(candidate) ||
    isRoundOnly(candidate) ||
    notesHeadingKind(bare) !== undefined ||
    isFrontMatterLine(candidate)
  ) {
    return undefined;
  }
  if (headingShape(candidate, false) === 'none' && wordCount(bare) > 8) {
    return undefined;
  }

  return { title: bare, label: prefix === null ? undefined : prefix[0].trim() };
}

/** A notes line: markup stripped, bullets as `- `, a numbered line keeps its number. */
function notesLine(line: ClassifiedLine): string {
  if (line.list === 'bullet') {
    return `- ${line.text}`;
  }
  if (line.list === 'number') {
    return `${line.listNumber ?? ''} ${line.text}`.trim();
  }

  return line.text;
}

/* ------------------------------------------------------------------------ */
/* Pass 1: citations.                                                       */
/* ------------------------------------------------------------------------ */

interface CitationCut {
  /** The whole line is a citation and is dropped. */
  readonly whole: boolean;
  /** An image card's caption line (its image count may follow it). */
  readonly image: boolean;
  /** The line with the citation cut off (unused when `whole`). */
  readonly kept: string;
  /** The text cut off. */
  readonly removed: string;
}

/**
 * A bare domain a chat app prints before its source link (`ballwool.com`,
 * `www.yarn-shop.co.uk`): its last label is two or more letters, and no label
 * is a stitch abbreviation. So `Hook 3.5`, `U.S`, `ch-sp.rep` and `sc2tog.dec`
 * are text, never cut.
 */
function isDomainWord(word: string): boolean {
  const labels = word.split('.');

  return (
    BARE_DOMAIN.test(word) &&
    /^[a-z]{2,}$/i.test(labels[labels.length - 1] ?? '') &&
    labels.every((label) => !ABBREVIATIONS.includes(label.toLowerCase()))
  );
}

/** A markdown chat citation: `([site](https://…utm_source=chatgpt.com))`. */
const MARKDOWN_CITATION = / ?\(\[[^\]\n]{0,200}\]\(https?:\/\/[^\s()]*utm_source=chatgpt\.com[^\s()]*\)\)/g;

/**
 * A chat app's citation at the end of a line, `<label> (<url>)`, where the url
 * (no space in it) is on the app's image host or carries its source marker;
 * and its markdown form anywhere in a line. Only the link is ever cut — with,
 * for a source link, a bare domain word right before it (`ballwool.com`) — and
 * the line is dropped only when nothing but markup is left. An image card's
 * caption line is dropped whole by `isImageCaption`, in context. Dashes, pipes
 * and separators in the kept text never change the outcome.
 */
function citationOf(line: string): CitationCut | undefined {
  let trimmed = line.trimEnd();
  const markdown = trimmed.match(MARKDOWN_CITATION);
  const cutMarkdown = markdown === null ? [] : markdown.map((part) => part.trim());
  trimmed = trimmed.replace(MARKDOWN_CITATION, '');

  const spaced = trimmed.endsWith(')') ? trimmed.lastIndexOf(' (http') : -1;
  const open =
    spaced >= 0 ? spaced + 1 : trimmed.endsWith(')') && trimmed.trimStart().startsWith('(http') ? trimmed.indexOf('(http') : -1;
  const url = open < 0 ? '' : trimmed.slice(open + 1, -1);
  const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0]?.toLowerCase() ?? '';
  const image = host === CITATION_IMAGE_HOST;
  const link = open >= 0 && !/\s/.test(url) && (image || url.includes(CITATION_SOURCE_MARKER));
  if (!link && cutMarkdown.length === 0) {
    return undefined;
  }

  let kept = link ? trimmed.slice(0, open).trimEnd() : trimmed;
  const removed = link ? [trimmed.slice(open)] : [];
  if (link && !image) {
    const word = /(?:^|\s)(\S+)$/.exec(kept)?.[1] ?? '';
    if (isDomainWord(word)) {
      removed.unshift(word);
      kept = kept.slice(0, kept.length - word.length).trimEnd();
    }
  }

  return {
    whole: classify(kept, false).blank,
    image: link && image,
    kept,
    removed: [...removed, ...cutMarkdown].join(' '),
  };
}

/**
 * An image card's caption line, dropped whole: nothing but `<caption> (<image
 * url>)`, with no list marker, no round label, no stitch verb or sentence, and
 * not between two list items.
 */
function isImageCaption(cut: CitationCut, previous: string | undefined, next: string | undefined): boolean {
  const label = classify(cut.kept, false);
  const listItem = (raw: string | undefined) => raw !== undefined && classify(raw, false).list !== 'none';

  return (
    cut.image &&
    label.list === 'none' &&
    !isStepLike(label) &&
    !/[.!?](?:\s|$)/.test(label.bare) &&
    !(listItem(previous) && listItem(next))
  );
}

/* ------------------------------------------------------------------------ */
/* Pass 2: segment tables.                                                  */
/* ------------------------------------------------------------------------ */

type Unit =
  | { readonly kind: 'line'; readonly at: number; readonly raw: string }
  | { readonly kind: 'drop'; readonly at: number; readonly reason: PastedLineDropReason }
  /** One table row composed into one step. */
  | { readonly kind: 'row'; readonly lines: readonly number[]; readonly text: string }
  /** One table cell kept as its own step (a row that did not fit). */
  | { readonly kind: 'cell'; readonly at: number; readonly text: string }
  /** One abbreviation-table row, bound for the notes. */
  | { readonly kind: 'glossary'; readonly lines: readonly number[]; readonly text: string }
  /** An abbreviation table's header cells (dropped; a heading before it is notes). */
  | { readonly kind: 'glossary-header'; readonly lines: readonly number[] };

interface RowNumber {
  readonly start: number;
  readonly end: number;
  /** The cell carries its own label (`R4`, `Rnd 4`). */
  readonly labelled: boolean;
  /** A bare number, not a range or a labelled cell. */
  readonly bare: boolean;
}

function rowNumberOf(cell: string | null): RowNumber | undefined {
  const match = cell === null ? null : ROW_NUMBER.exec(cell);
  if (match === null || cell === null) {
    return undefined;
  }

  const start = Number(match[1]);
  const end = match[2] === undefined ? start : Number(match[2]);
  const labelled = /^[a-z]/i.test(cell);

  return { start, end, labelled, bare: !labelled && match[2] === undefined };
}

function isHeaderCell(cell: string | null): cell is string {
  return (
    cell !== null &&
    cell !== '' &&
    cell.length <= 32 &&
    wordCount(cell) <= 4 &&
    !/\d/.test(cell) &&
    TABLE_HEADER_WORD.test(cell)
  );
}

/** A line that starts the row numbered `expected`: that number, or a range starting at it. */
function isBoundary(cell: string | null, expected: number): boolean {
  return rowNumberOf(cell)?.start === expected;
}

/**
 * What a round table's header says: the word its rows are labelled with, how
 * many columns it has, and which column (if any) holds the stitch count.
 */
interface TableShape {
  readonly word: string;
  readonly width: number;
  /** Header index of the count column, or -1. */
  readonly countColumn: number;
  /** Header index of the instruction column (the first column that is not the count). */
  readonly instructionColumn: number;
}

function tableShape(header: readonly string[]): TableShape {
  const countColumn = header.findIndex((cell, column) => column > 0 && COUNT_HEADER.test(cell.trim()));
  const instructionColumn = countColumn === 1 && header.length > 2 ? 2 : 1;

  return {
    word: ROUND_TABLE_LABELS.get(lowerOf(header[0] ?? '')) ?? header[0] ?? '',
    width: header.length,
    countColumn,
    instructionColumn,
  };
}

function rowLabel(shape: TableShape, cell: string, number: RowNumber): string {
  if (number.labelled) {
    return cell;
  }

  return shape.word.length === 1 ? `${shape.word}${cell}` : `${shape.word} ${cell}`;
}

/**
 * One row's cells (its number excluded) as ONE step,
 * `<lead>: <instruction> (<count>) — <note>`, or `undefined` when the cells
 * cannot be placed with certainty — then the caller keeps them verbatim.
 *
 * - A **full** row (one cell per column) is read by position; its count
 *   column must hold a count (`6`, `12 (+6)`, `6 sc`) or a dash.
 * - A **short** row (a cell missing, as a clipboard writes an empty cell) is
 *   read by shape: the first cell is the instruction; a cell starting with a
 *   digit after it is the count, and only when it is the only one; any other
 *   cell is a note, and only when the table has a column for it.
 */
function composeCells(
  shape: TableShape,
  lead: string,
  cells: readonly string[],
): { readonly text: string; readonly counted: boolean } | undefined {
  const { width, countColumn, instructionColumn } = shape;
  let instruction = '';
  let count: string | undefined;
  const notes: string[] = [];
  if (cells.length === width - 1) {
    for (const [index, cell] of cells.entries()) {
      const column = index + 1;
      if (column === countColumn) {
        if (!EMPTY_CELL.test(cell) && !COUNT_CELL.test(cell)) {
          return undefined;
        }
        count = EMPTY_CELL.test(cell) ? undefined : cell;
      } else if (column === instructionColumn) {
        instruction = EMPTY_CELL.test(cell) ? '' : cell;
      } else if (!EMPTY_CELL.test(cell)) {
        notes.push(cell);
      }
    }
  } else if (cells.length < width - 1) {
    const [first, ...rest] = cells;
    if (first !== undefined) {
      if ((countColumn >= 0 && countColumn < instructionColumn) || NUMBER_CELL.test(first)) {
        // A count where the instruction should be: which cell is missing is unknown.
        return undefined;
      }
      instruction = EMPTY_CELL.test(first) ? '' : first;
    }
    for (const cell of rest) {
      if (EMPTY_CELL.test(cell)) {
        continue;
      }
      if (/^\(?\d/.test(cell)) {
        if (count !== undefined || countColumn < 0 || !COUNT_CELL.test(cell)) {
          return undefined;
        }
        count = cell;
      } else {
        notes.push(cell);
      }
    }
    if (notes.length > width - 2 - (countColumn >= 0 ? 1 : 0)) {
      return undefined;
    }
  } else {
    return undefined;
  }

  let step = instruction === '' ? lead : `${lead}: ${instruction}`;
  if (count !== undefined) {
    step += ` (${/^\(\d+\)$/.test(count) ? count.slice(1, -1) : count})`;
  }
  for (const note of notes) {
    step += ` — ${note}`;
  }

  return { text: step, counted: count !== undefined };
}

/**
 * Could these cells be one row, read as written or with its instruction cell
 * missing (`6` / `Red yarn`: a count, then a note)?
 */
function couldBeRow(shape: TableShape, cells: readonly string[]): boolean {
  if (composeCells(shape, '', cells) !== undefined) {
    return true;
  }
  const [first = '', ...rest] = cells;
  const noteColumns = shape.width - 2 - (shape.countColumn >= 0 ? 1 : 0);

  return (
    shape.countColumn >= 0 &&
    NUMBER_CELL.test(first) &&
    rest.length <= noteColumns &&
    rest.every((cell) => !/^\(?\d/.test(cell))
  );
}

interface Cells {
  /** The trimmed text of line `index`; `null` past the end or on a citation line. */
  at(index: number): string | null;
  readonly count: number;
}

/** A table cell kept as its own step, or dropped when it holds no letter or digit. */
function keptCell(at: number, cell: string): Unit {
  return WORD_CHARACTER.test(cell)
    ? { kind: 'cell', at, text: cell }
    : { kind: 'drop', at, reason: 'markup-only' };
}

/** The first non-blank line at or after `from` (`count` if none). */
function nonBlankFrom(cells: Cells, from: number): number {
  let index = from;
  while (cells.at(index) === '') {
    index += 1;
  }

  return index;
}

/**
 * The line where the row numbered `expected` starts, looking at most `limit`
 * non-blank lines ahead from `from` and never past another table's header —
 * or -1.
 */
function boundaryWithin(cells: Cells, from: number, expected: number, limit: number): number {
  let index = from;
  for (let seen = 0; seen < limit; seen += 1) {
    index = nonBlankFrom(cells, index);
    const cell = cells.at(index);
    if (cell === null || isTableLabelWord(cell)) {
      return -1;
    }
    if (isBoundary(cell, expected)) {
      return index;
    }
    index += 1;
  }

  return -1;
}

/**
 * The cells of the row whose next number is `expected`, from `from`: up to
 * that number (a bare repeat of it inside the row's room is a cell), or to the
 * end of the text. `undefined` when the number does not come within the row.
 */
function cellsBefore(cells: Cells, from: number, expected: number, width: number): string[] | undefined {
  const found: string[] = [];
  for (let index = nonBlankFrom(cells, from); ; index = nonBlankFrom(cells, index + 1)) {
    const cell = cells.at(index);
    const room = width - 1 - found.length;
    if (
      cell === null ||
      (isBoundary(cell, expected) &&
        !(room > 0 && rowNumberOf(cell)?.bare === true && boundaryWithin(cells, index + 1, expected, room) >= 0))
    ) {
      return found;
    }
    if (room <= 0) {
      return undefined;
    }
    found.push(cell);
  }
}

/** Nothing but blank lines and dashes (empty cells) between lines `from` and `to`. */
function onlyEmptyBetween(cells: Cells, from: number, to: number): boolean {
  for (let index = from + 1; index < to; index += 1) {
    const cell = cells.at(index);
    if (cell !== '' && !EMPTY_CELL.test(cell ?? '')) {
      return false;
    }
  }

  return true;
}

/**
 * Whether the row from `from` composes as a table's last row: its cells up to
 * and including its count (the count column's cell), no further, as the last
 * row is read below.
 */
function lastRowComposes(cells: Cells, shape: TableShape, from: number): boolean {
  const own: string[] = [];
  for (let index = nonBlankFrom(cells, from); own.length < shape.countColumn; index = nonBlankFrom(cells, index + 1)) {
    const cell = cells.at(index);
    if (cell === null) {
      return false;
    }
    own.push(cell);
  }

  return COUNT_CELL.test(own[own.length - 1] ?? '') && composeCells(shape, '', own) !== undefined;
}

/**
 * The lines, within `limit` cells from `from`, that start the row numbered
 * `expected` (or a range from it): blank lines and dash cells not counted,
 * never past a line that is not a cell or another table's header.
 */
function rowsWithin(cells: Cells, from: number, expected: number, limit: number): number[] {
  const found: number[] = [];
  let index = from;
  for (let seen = 0; seen < limit; index += 1) {
    const cell = cells.at(index);
    if (cell === null || isTableLabelWord(cell)) {
      break;
    }
    if (cell === '' || EMPTY_CELL.test(cell)) {
      continue;
    }
    if (isBoundary(cell, expected)) {
      found.push(index);
    }
    seen += 1;
  }

  return found;
}

/**
 * Where a flattened table that starts with a row labelled with a word
 * (`Foundation`, `MR`) ends, or -1 when no row number follows the label within
 * one row's width (then it is not a table). Such a table is never composed:
 * with a cell missing, a regular reading of it cannot be told apart from one
 * shifted by a cell. Its extent only says how far "kept as written" reaches.
 *
 * From each row number in the label row's room, the chain of consecutive
 * numbers is followed, each within one row's width of the one before (blank
 * lines and dash cells not counted; every line reading the next number is
 * tried, since a count can read as one). The last row is the furthest line any
 * chain reaches; the table ends after its cells: at most `width` − 1 lines,
 * stopped early by a blank line, a line that is not a cell, another table's
 * header or the end of the text. A chain through a count that rises by one
 * only moves that end; it never changes a cell.
 */
function labelledTableEnd(cells: Cells, width: number, labelRow: number): number {
  const starts: number[] = [];
  let index = labelRow + 1;
  for (let seen = 0; seen < width; seen += 1) {
    index = nonBlankFrom(cells, index);
    const cell = cells.at(index);
    if (cell === null || isTableLabelWord(cell)) {
      break;
    }
    if (rowNumberOf(cell) !== undefined) {
      starts.push(index);
    }
    index += 1;
  }
  if (starts.length === 0) {
    return -1;
  }

  // Breadth first: every line reached is visited once, so the walk is linear.
  const reached = new Set<number>(starts);
  let frontier = starts;
  let last = Math.max(...starts);
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const line of frontier) {
      for (const found of rowsWithin(cells, line + 1, (rowNumberOf(cells.at(line))?.end ?? 0) + 1, width)) {
        if (!reached.has(found)) {
          reached.add(found);
          next.push(found);
          last = Math.max(last, found);
        }
      }
    }
    frontier = next;
  }

  let end = last + 1;
  for (let taken = 0; taken < width - 1; taken += 1) {
    const cell = cells.at(end);
    if (cell === null || cell === '' || isTableLabelWord(cell)) {
      break;
    }
    end += 1;
  }

  return end;
}

/**
 * A flattened round table: a label header cell (`Round`, `Rnd.`, `Row(s)`,
 * `#`), one to five more header cells from a closed vocabulary, then rows.
 *
 * **Rows are read by anchoring on the row-number sequence**, never on what a
 * cell says: `expected` is the next row's number, and a row starts at a bare
 * line equal to it (or a range starting at it). The lines between two row
 * starts are that row's cells — at most one per column, blank lines skipped. A
 * row whose cells read with certainty (`composeCells`) becomes one step; one
 * that does not keeps its number and each cell as separate steps, and the walk
 * re-anchors at the next row's number. A table whose first row is labelled
 * with a word (`Foundation`, `MR`) is never composed: every line of its
 * extent (`labelledTableEnd`) is its own step, as written. A header whose next
 * line is not a cell (a list item, heading, bold line or citation) is not a
 * table.
 *
 * One ambiguity is resolved by rule: a line equal to `expected` followed by
 * another equal line is the row's count, and the second starts the next row,
 * when the other reading does not fit or the table's earlier rows settle it.
 * One is left unresolved: when the last row has no count and the row before it
 * had none either, its number could be that row's count, so the number is kept
 * as written and nothing after it is composed.
 *
 * The table ends when a row is complete or cannot grow and the next row's
 * number does not follow; the last row takes cells only up to its count, so a
 * line after the table is never read as a note.
 */
function scanFlattenedRoundTable(cells: Cells, at: number, out: Unit[]): number | undefined {
  const label = cells.at(at);
  if (label === null || !ROUND_TABLE_LABELS.has(lowerOf(label))) {
    return undefined;
  }

  const header = [label];
  let index = at + 1;
  for (let cell = cells.at(index); header.length < MAX_TABLE_COLUMNS && isHeaderCell(cell); cell = cells.at(index)) {
    header.push(cell);
    index += 1;
  }
  if (header.length < 2) {
    return undefined;
  }

  const shape = tableShape(header);
  const { width } = shape;
  const headerEnd = index;
  const first = nonBlankFrom(cells, index);
  const firstCell = cells.at(first);
  if (firstCell === null) {
    // A list item, heading, bold line or citation (or the end of the text)
    // straight under the header: not a table at all, read line by line.
    return undefined;
  }
  // A first row with a word for its number (`Foundation`, `MR`, `Start`): kept as written.
  const labelledEnd = rowNumberOf(firstCell) === undefined ? labelledTableEnd(cells, width, first) : undefined;
  if (labelledEnd !== undefined && labelledEnd < 0) {
    return undefined;
  }

  for (let line = at; line < headerEnd; line += 1) {
    out.push({ kind: 'drop', at: line, reason: 'table-header-cell' });
  }
  if (labelledEnd !== undefined) {
    for (let line = headerEnd; line < labelledEnd; line += 1) {
      const cell = cells.at(line);
      out.push(cell === '' ? { kind: 'line', at: line, raw: '' } : keptCell(line, cell ?? ''));
    }

    return labelledEnd;
  }

  /** Blank lines are kept as blank; the rest become the cells of one row. */
  const nonBlank = (from: number, to: number) => {
    const kept: number[] = [];
    for (let line = from; line < to; line += 1) {
      if (cells.at(line) === '') {
        out.push({ kind: 'line', at: line, raw: '' });
      } else {
        kept.push(line);
      }
    }

    return kept;
  };
  const verbatim = (lead: Unit | undefined, lines: readonly number[]) => {
    if (lead !== undefined) {
      out.push(lead);
    }
    for (const line of lines) {
      out.push(keptCell(line, cells.at(line) ?? ''));
    }
  };
  /** Rows read so far, and whether every one of them was composed with a count. */
  let rowsRead = 0;
  let everyRowCounted = true;
  /** Composes one row, or keeps it verbatim; true when it was given no count. */
  const emit = (leadAt: number, lead: string, lines: readonly number[], doubtful = false) => {
    const row = doubtful ? undefined : composeCells(shape, lead, lines.map((line) => cells.at(line) ?? ''));
    if (row === undefined) {
      verbatim({ kind: 'cell', at: leadAt, text: lead }, lines);
    } else {
      out.push({ kind: 'row', lines: [leadAt, ...lines], text: row.text });
    }
    rowsRead += 1;
    everyRowCounted &&= row?.counted === true;

    return row?.counted !== true;
  };

  let start = first;
  /** The row before had no count: its next number could have been that count. */
  let previousShort = false;
  /** This row's number could be the row before's count: none of it is composed. */
  let doubtful = false;
  for (;;) {
    const number = rowNumberOf(cells.at(start)) ?? { start: 0, end: 0, labelled: false, bare: true };
    const lead = rowLabel(shape, cells.at(start) ?? '', number);
    const expected = number.end + 1;
    const lines: number[] = [];
    let index = start + 1;
    let next = -1;
    let reanchored = false;
    for (;;) {
      const cell = cells.at(index);
      if (cell === null) {
        break;
      }
      if (cell === '') {
        index += 1;
        continue;
      }
      if (isBoundary(cell, expected)) {
        // `4` then (a note, then) `4` while this row still has room: the first
        // is this row's count and the second starts the next row — unless the
        // other reading also fits (`4` starts a row whose count is the second
        // `4`, or the second `4` would start an empty row). Then both rows are
        // kept verbatim.
        const room = width - 1 - lines.length;
        const bareRoom = room > 0 && rowNumberOf(cell)?.bare === true;
        if (bareRoom && cells.at(nonBlankFrom(cells, index + 1)) === null) {
          // The last line of the text: a count, not a row with nothing in it.
          lines.push(index);
          index += 1;
          continue;
        }
        const second = bareRoom ? boundaryWithin(cells, index + 1, expected, room) : -1;
        if (second < 0) {
          next = index;
          break;
        }
        // Reading A: the first is this row's count. Reading B: the first starts
        // the next row and the second is that row's count. A is taken when the
        // next row it leaves can be placed and either B cannot fit (B's row
        // would run past one row's width before the row after it starts) or
        // the table's own evidence settles it: every earlier row had its count,
        // and the first falls where this row's count goes — so this row did not
        // lose its count either (`11` / `(1 SC, DEC) repeat 6 times` / `12` /
        // `12` / `DEC around` / `6`).
        const afterSecond = (rowNumberOf(cells.at(second))?.end ?? expected) + 1;
        const nextA = cellsBefore(cells, second + 1, afterSecond, width);
        const nextB = cellsBefore(cells, index + 1, expected + 1, width);
        const fitsB =
          nextB === undefined
            ? boundaryWithin(cells, index + 1, expected + 1, 2 * width) < 0
            : couldBeRow(shape, nextB);
        const countsSettleIt =
          rowsRead > 0 &&
          everyRowCounted &&
          lines.length === shape.countColumn - 1 &&
          onlyEmptyBetween(cells, index, second);
        // Under that evidence the row reading A leaves may also be the table's
        // last, followed by text: its cells up to its count must compose.
        const placeableA =
          nextA === undefined
            ? countsSettleIt && lastRowComposes(cells, shape, second + 1)
            : nextA.length > 0 && composeCells(shape, '', nextA) !== undefined;
        if (!placeableA || (fitsB && !countsSettleIt)) {
          everyRowCounted = false;
          verbatim({ kind: 'cell', at: start, text: lead }, nonBlank(start + 1, second));
          start = second;
          doubtful = true;
          previousShort = shape.countColumn >= 0;
          reanchored = true;
          break;
        }
        lines.push(index);
        index += 1;
        continue;
      }
      if (lines.length >= width - 1) {
        // Complete, and the next row's number is not here: one cell too many
        // (re-anchor at the next row) or the end of the table.
        next = boundaryWithin(cells, index, expected, width);
        if (next >= 0) {
          everyRowCounted = false;
          verbatim({ kind: 'cell', at: start, text: lead }, nonBlank(start + 1, next));
          start = next;
          doubtful = false;
          previousShort = shape.countColumn >= 0;
          reanchored = true;
        }
        break;
      }
      lines.push(index);
      index += 1;
    }
    if (reanchored) {
      continue;
    }

    if (next >= 0) {
      // Every line up to the next row's number is this row's.
      const own = nonBlank(start + 1, next);
      previousShort = emit(start, lead, own, doubtful) && shape.countColumn >= 0;
      doubtful = false;
      start = next;
      continue;
    }

    // The last row: its cells up to and including its count, no further.
    const [instruction, second] = lines;
    const countAt = shape.countColumn >= 0 && second !== undefined && /^\(?\d/.test(cells.at(second) ?? '') ? 1 : 0;
    const own = instruction === undefined ? [] : lines.slice(0, countAt + 1);
    const last = own[own.length - 1] ?? start;
    if (previousShort && number.bare && countAt === 0) {
      // `3 / Stuff firmly / 4 / Dec around`: `4` may be round 3's count.
      out.push(keptCell(start, cells.at(start) ?? ''));
      return start + 1;
    }
    for (let line = start + 1; line <= last; line += 1) {
      if (cells.at(line) === '') {
        out.push({ kind: 'line', at: line, raw: '' });
      }
    }
    emit(start, lead, own, doubtful);

    return last + 1;
  }
}

/** A line written as list markup or a heading: never an abbreviation-table cell. */
function isMarkedLine(raw: string): boolean {
  const text = raw.trim();

  return (
    MARKDOWN_HEADING.test(text) ||
    BULLET.test(text) ||
    LIST_NUMBER.test(text) ||
    (/^[ \t]/.test(raw) && SPACED_LIST_NUMBER.test(text)) ||
    text.startsWith('**') ||
    text.startsWith('__')
  );
}

/**
 * An abbreviation-table key: short, no colon or sentence end, and written like
 * an abbreviation — all capitals (`MR`, `SL ST`), all lower case (`sc2tog`), or
 * a common one in mixed case (`Ch`, `Inc`). `Head` and `Body` are not.
 */
function isAbbreviationKey(cell: string | null, raw: string): boolean {
  if (cell === null || cell === '' || cell.length > 12 || wordCount(cell) > 3 || isMarkedLine(raw)) {
    return false;
  }
  if (cell.includes(':') || /[.!?]$/.test(cell) || !/\p{L}/u.test(cell)) {
    return false;
  }

  const allCapitals = !/\p{Ll}/u.test(cell);
  const allLower = !/\p{Lu}/u.test(cell) && cell.length <= 8;

  return allCapitals || allLower || ABBREVIATIONS.includes(lowerOf(cell));
}

function isGlossaryMeaning(cell: string | null, raw: string): boolean {
  return (
    cell !== null &&
    cell !== '' &&
    !isMarkedLine(raw) &&
    !ROUND_LABEL.test(cell) &&
    !ROUND_TABLE_LABELS.has(lowerOf(cell)) &&
    !GLOSSARY_FIRST.includes(lowerOf(cell))
  );
}

/**
 * A flattened abbreviation table: `Abbreviation` / `Meaning`, then pairs. It has
 * a hard end: the first key that is not written like an abbreviation, a list
 * item or heading, a blank line, or a meaning that is a round.
 */
function scanFlattenedGlossary(cells: Cells, lines: readonly string[], at: number, out: Unit[]): number | undefined {
  if (
    !GLOSSARY_FIRST.includes(lowerOf(cells.at(at) ?? '')) ||
    !GLOSSARY_SECOND.includes(lowerOf(cells.at(at + 1) ?? ''))
  ) {
    return undefined;
  }

  let index = at + 2;
  const rows: Unit[] = [];
  while (
    isAbbreviationKey(cells.at(index), lines[index] ?? '') &&
    isGlossaryMeaning(cells.at(index + 1), lines[index + 1] ?? '')
  ) {
    rows.push({ kind: 'glossary', lines: [index, index + 1], text: `${cells.at(index) ?? ''} — ${cells.at(index + 1) ?? ''}` });
    index += 2;
  }
  if (rows.length === 0) {
    return undefined;
  }

  out.push({ kind: 'glossary-header', lines: [at, at + 1] }, ...rows);

  return index;
}

function isPipeRow(cell: string | null): cell is string {
  return cell !== null && cell.length >= 3 && cell.startsWith('|') && cell.endsWith('|');
}

function pipeCells(cell: string): string[] {
  return cell
    .slice(1, -1)
    .split('|')
    .map((part) => stripPairedMarkup(part.trim()));
}

function isPipeSeparator(cell: string | null): boolean {
  return isPipeRow(cell) && pipeCells(cell).every((part) => /^:?-+:?$/.test(part));
}

/**
 * A markdown table (`| Round | Instructions | Stitches |`, a `|---|` rule, then
 * `| 1 | 6 sc in MR | 6 |` rows): one line per row, so a row can never borrow
 * another's cell. A round table's rows become steps by the same composition as a
 * flattened one (a row that does not fit keeps every cell, joined by ` | `); an
 * abbreviation table's rows go to notes. Any other table is left as written.
 */
function scanMarkdownTable(cells: Cells, at: number, out: Unit[]): number | undefined {
  const first = cells.at(at);
  if (!isPipeRow(first) || !isPipeSeparator(cells.at(at + 1))) {
    return undefined;
  }

  const header = pipeCells(first);
  const label = lowerOf(header[0] ?? '');
  const glossary =
    header.length === 2 &&
    GLOSSARY_FIRST.includes(label) &&
    GLOSSARY_SECOND.includes(lowerOf(header[1] ?? ''));
  if (!glossary && !ROUND_TABLE_LABELS.has(label)) {
    return undefined;
  }

  const shape = tableShape(header);
  out.push(
    glossary ? { kind: 'glossary-header', lines: [at] } : { kind: 'drop', at, reason: 'table-header-cell' },
    { kind: 'drop', at: at + 1, reason: 'markup-only' },
  );
  let index = at + 2;
  // A header row over its own rule starts the next table.
  for (let cell = cells.at(index); isPipeRow(cell) && !isPipeSeparator(cells.at(index + 1)); cell = cells.at(index)) {
    const row = pipeCells(cell);
    if (glossary) {
      out.push({ kind: 'glossary', lines: [index], text: row.filter((part) => part !== '').join(' — ') });
    } else {
      // Cells are explicit here: an empty cell is simply empty.
      const [first = '', ...rest] = row;
      const number = rowNumberOf(first);
      const lead = number === undefined ? first : rowLabel(shape, first, number);
      const composed =
        number !== undefined && row.length === header.length
          ? composeCells(shape, lead, rest.map((part) => (part === '' ? '—' : part)))
          : undefined;
      const text = composed?.text ?? [lead, ...rest].filter((part) => part !== '').join(' | ');
      out.push(WORD_CHARACTER.test(text) ? { kind: 'cell', at: index, text } : { kind: 'drop', at: index, reason: 'markup-only' });
    }
    index += 1;
  }

  return index;
}

/** Signals of the flattened select-and-copy shape on one raw line. */
function isFlattenedListLine(raw: string): boolean {
  return /^[ \t]+•/.test(raw) || /^[ \t]+\d{1,3}(?:\t| {2,})\S/.test(raw) || /^\d{1,3}\t\S/.test(raw);
}

interface Segmented {
  readonly units: readonly Unit[];
  readonly flattened: boolean;
}

function segment(lines: readonly string[], cuts: readonly (CitationCut | undefined)[]): Segmented {
  const trimmed = lines.map((line, index) => {
    const cut = cuts[index];
    if (cut?.whole === true) {
      return null;
    }

    return (cut === undefined ? line : cut.kept).trim();
  });
  const cells: Cells = {
    at: (index) => (index < 0 || index >= trimmed.length ? null : (trimmed[index] ?? null)),
    count: lines.length,
  };
  // A flattened table's cells are never list items or headings: such a line ends a table.
  const tableCells: Cells = {
    at: (index) => (isMarkedLine(lines[index] ?? '') ? null : cells.at(index)),
    count: lines.length,
  };
  const units: Unit[] = [];
  let flattened = false;
  /** The last non-blank line was a dropped image caption. */
  let afterCaption = false;
  let index = 0;
  while (index < lines.length) {
    const cell = cells.at(index);

    if (cell === null) {
      flattened = true;
      afterCaption = cuts[index]?.image === true;
      units.push({ kind: 'drop', at: index, reason: 'citation-link' });
      index += 1;
      continue;
    }
    if (cell === '') {
      units.push({ kind: 'line', at: index, raw: '' });
      index += 1;
      continue;
    }
    if (afterCaption && /^\d{1,3}$/.test(cell) && (lines[index + 1] ?? '').trim() === '') {
      // The image count a chat app prints after its image cards, on a line of its own.
      afterCaption = false;
      units.push({ kind: 'drop', at: index, reason: 'citation-link' });
      index += 1;
      continue;
    }
    afterCaption = false;

    const markdownTable = scanMarkdownTable(cells, index, units);
    if (markdownTable !== undefined) {
      index = markdownTable;
      continue;
    }

    const table = scanFlattenedRoundTable(tableCells, index, units) ?? scanFlattenedGlossary(cells, lines, index, units);
    if (table !== undefined) {
      flattened = true;
      index = table;
      continue;
    }

    if (isFlattenedListLine(lines[index] ?? '')) {
      flattened = true;
    }
    units.push({ kind: 'line', at: index, raw: cuts[index]?.kept ?? lines[index] ?? '' });
    index += 1;
  }

  return { units: guardDrops(units, (at) => cuts[at]?.kept ?? lines[at] ?? ''), flattened };
}

/** A line a header scan matches: a round-table label or header cell, an abbreviation-table header, or a pipe header row. */
function isHeaderLine(raw: string): boolean {
  const text = raw.trim();
  const lower = lowerOf(isPipeRow(text) ? (pipeCells(text)[0] ?? '') : text);

  return (
    ROUND_TABLE_LABELS.has(lower) ||
    GLOSSARY_FIRST.includes(lower) ||
    (!isPipeRow(text) && (isHeaderCell(text) || GLOSSARY_SECOND.includes(lower)))
  );
}

/**
 * The one guard on dropping a line (fix loop 6): `markup-only` only for a line
 * with no letter or digit once its markup is stripped, `table-header-cell`
 * only for a line a header scan matches. A unit that fails it is read as an
 * ordinary line instead, so its text is placed, never lost.
 */
function guardDrops(units: readonly Unit[], rawAt: (at: number) => string): Unit[] {
  const asLine = (at: number): Unit => ({ kind: 'line', at, raw: rawAt(at) });

  return units.flatMap((unit): Unit[] => {
    if (unit.kind === 'drop') {
      const holds =
        unit.reason === 'markup-only'
          ? classify(rawAt(unit.at), false).blank
          : unit.reason !== 'table-header-cell' || isHeaderLine(rawAt(unit.at));

      return holds ? [unit] : [asLine(unit.at)];
    }
    if (unit.kind === 'glossary-header' && !unit.lines.every((at) => isHeaderLine(rawAt(at)))) {
      return unit.lines.map(asLine);
    }

    return [unit];
  });
}

/* ------------------------------------------------------------------------ */
/* Passes 3–5: classify, place, assemble.                                   */
/* ------------------------------------------------------------------------ */

type Target = 'title' | 'notes' | 'heading' | 'step';

interface Placement {
  target: Target;
  /** The step text, the section name, the title or the notes line. */
  readonly text: string;
  /** What a heading reads as when it ends up in the notes (no step under it). */
  readonly notesText: string;
  readonly lines: readonly number[];
  /** A blank line came before it (spacing in the notes). */
  readonly afterBlank: boolean;
  /** A list item (consecutive list items stay a tight list in the notes). */
  readonly list: boolean;
  /** A notes heading: it closes a heading still waiting for its first step. */
  readonly closesHeading: boolean;
}

function linesOf(unit: Unit): readonly number[] {
  return 'lines' in unit ? unit.lines : [unit.at];
}

/**
 * Turns one pasted block into a reviewable draft, or an actionable reason code,
 * with the disposition of every input line. Copy for each reason lives in
 * presentation, and no reason carries any of the maker's own text (NFR-12).
 */
export function explainPastedPattern(raw: string): PastedPatternExplanation {
  if (raw.length > MAX_PASTE_CHARACTERS) {
    // Checked first, so an oversized blob is never scanned at all.
    return { result: { ok: false, reason: 'too-long' }, lines: [] };
  }
  if (raw.trim() === '') {
    return { result: { ok: false, reason: 'empty' }, lines: [] };
  }

  const lines = raw.replace(/\r\n?/g, '\n').replace(WIDE_SPACES, ' ').split('\n');
  // An image card's caption line is judged in context: never between two list items.
  const found = lines.map(citationOf);
  const neighbour = (from: number, step: number) => {
    for (let at = from + step, seen = 0; at >= 0 && at < lines.length && seen < 8; at += step) {
      if ((lines[at] ?? '').trim() !== '' && found[at] === undefined) {
        return lines[at];
      }
      seen += (lines[at] ?? '').trim() === '' ? 0 : 1;
    }

    return undefined;
  };
  const cuts = found.map((cut, index) =>
    cut !== undefined && !cut.whole && isImageCaption(cut, neighbour(index, -1), neighbour(index, 1))
      ? { ...cut, whole: true }
      : cut,
  );
  const { units, flattened } = segment(lines, cuts);

  const dispositions: PastedLineDisposition[] = lines.map(() => ({ kind: 'blank' }));
  const removed: (PastedLineReport['removed'] | undefined)[] = cuts.map((cut) =>
    cut === undefined || cut.whole ? undefined : { text: cut.removed, reason: 'citation-link' },
  );

  // Pass 3: classify every line unit once; precompute each unit's next content unit.
  const classified: (ClassifiedLine | undefined)[] = [];
  let afterBlank = true;
  for (const unit of units) {
    if (unit.kind === 'line') {
      const line = classify(unit.raw, afterBlank);
      classified.push(line);
      // A blank line, a rule or a fence breaks the text; a table's `|---|` rule does not.
      afterBlank = line.blank && !unit.raw.includes('|');
    } else {
      classified.push(undefined);
      if (unit.kind !== 'drop') {
        afterBlank = false;
      }
    }
  }

  const isContent = (index: number) => {
    const unit = units[index];

    return unit !== undefined && unit.kind !== 'drop' && !(unit.kind === 'line' && classified[index]?.blank === true);
  };
  const nextContent: number[] = new Array<number>(units.length).fill(-1);
  for (let index = units.length - 2; index >= 0; index -= 1) {
    nextContent[index] = isContent(index + 1) ? index + 1 : (nextContent[index + 1] ?? -1);
  }

  /** A closer: chatty-led, not a list item or round, with nothing but closers after it. */
  const trailing: boolean[] = units.map(() => false);
  for (let index = units.length - 1, onlyClosers = true; index >= 0 && onlyClosers; index -= 1) {
    if (!isContent(index)) {
      continue;
    }
    const line = classified[index];
    onlyClosers = line !== undefined && line.list === 'none' && !hasRoundLabel(line) && isChatty(line);
    trailing[index] = onlyClosers;
  }

  const lineAt = (index: number) => (units[index]?.kind === 'line' ? classified[index] : undefined);
  const nextIsRound = (index: number) => {
    const next = nextContent[index] ?? -1;
    const kind = units[next]?.kind;
    const line = lineAt(next);

    return kind === 'row' || kind === 'cell' || (line !== undefined && (hasRoundLabel(line) || isRoundOnly(line)));
  };
  const nextIsStepLike = (index: number) => {
    const line = lineAt(nextContent[index] ?? -1);

    return nextIsRound(index) || (line !== undefined && startsWithOpener(line));
  };
  const nextIsGlossary = (index: number) => {
    const kind = units[nextContent[index] ?? -1]?.kind;

    return kind === 'glossary' || kind === 'glossary-header';
  };

  // Pass 4: place every unit.
  const placements: Placement[] = [];
  let title: string | undefined;
  let titleDone = false;
  /** Intro prose that is not an assistant's opener came before the title. */
  let introProse = false;
  let inSteps = false;
  let inNotesBlock = false;
  /**
   * Whether the notes block's last line was a numbered item (a numbered
   * materials list); `undefined` right under its heading.
   */
  let blockNumbered: boolean | undefined;
  let headingOpen = false;
  const joined: boolean[] = units.map(() => false);

  function place(target: Target, text: string, at: readonly number[], line?: ClassifiedLine, extra?: Partial<Placement>) {
    placements.push({
      target,
      text,
      notesText: text,
      lines: at,
      afterBlank: line?.afterBlank ?? false,
      list: line !== undefined && line.list !== 'none',
      closesHeading: false,
      ...extra,
    });
    if (target === 'step') {
      inSteps = true;
      headingOpen = false;
    }
  }

  units.forEach((unit, index) => {
    switch (unit.kind) {
      case 'drop':
        dispositions[unit.at] = { kind: 'dropped', reason: unit.reason };
        return;
      case 'glossary-header':
        for (const at of unit.lines) {
          dispositions[at] = { kind: 'dropped', reason: 'table-header-cell' };
        }
        return;
      case 'glossary':
        // An abbreviation table has a hard end, so it ends its notes block too.
        titleDone = true;
        inNotesBlock = false;
        place('notes', unit.text, unit.lines);
        return;
      case 'row':
      case 'cell':
        titleDone = true;
        inNotesBlock = false;
        place('step', unit.text, linesOf(unit));
        return;
      case 'line':
        break;
    }

    const line = classified[index];
    if (joined[index] || line === undefined || unit.raw.trim() === '') {
      return;
    }
    if (line.blank) {
      dispositions[unit.at] = { kind: 'dropped', reason: 'markup-only' };
      return;
    }
    const placeLine = (target: Target, text: string, extra?: Partial<Placement>) =>
      place(target, text, [unit.at], line, extra);

    if (!titleDone) {
      // Intro lines before the title go to the notes (owner decision 5): an
      // assistant's opener, any sentence or long line, and an unpunctuated
      // pleasantry (`Sure thing`) with a heading under it. After prose that is
      // not an opener, only a `#` or bold heading is taken as the title.
      const next = lineAt(nextContent[index] ?? -1);
      const headingNext = next !== undefined && (next.markdownHeading || next.boldOnly);
      const opener = isOpenerSentence(line) || (line.list === 'none' && isChatty(line) && headingNext);
      const intro =
        line.list === 'none' &&
        !isStepLike(line) &&
        !line.markdownHeading &&
        (/[.!?:]$/.test(line.bare) || wordCount(line.bare) > 8);
      if (opener || intro) {
        introProse ||= !opener;
        placeLine('notes', notesLine(line));
        return;
      }
      titleDone = true;
      const read = introProse && !line.markdownHeading && !line.boldOnly ? undefined : titleFrom(line);
      if (read !== undefined) {
        title = read.title;
        if (read.label !== undefined) {
          removed[unit.at] = { text: read.label, reason: 'title-label' };
        }
        placeLine('title', read.title);
        return;
      }
    }

    if (trailing[index]) {
      placeLine('notes', notesLine(line));
      return;
    }

    if (isRoundOnly(line)) {
      // `### Round 1` over `6 sc in MR (6)` is one step: `Round 1: 6 sc in MR (6)`.
      inNotesBlock = false;
      const next = nextContent[index] ?? -1;
      const following = lineAt(next);
      const unitNext = units[next];
      if (
        following !== undefined &&
        unitNext?.kind === 'line' &&
        !trailing[next] &&
        !hasRoundLabel(following) &&
        !isRoundOnly(following) &&
        headingShape(following, flattened) === 'none'
      ) {
        joined[next] = true;
        place('step', `${withoutTrailingColon(line.bare)}: ${following.text}`, [unit.at, unitNext.at]);
        return;
      }
      placeLine('step', line.text);
      return;
    }

    // A short `Step N: <title>` over list items heads them; otherwise it is a step.
    const stepHeading = isStepTitle(line) && (lineAt(nextContent[index] ?? -1)?.list ?? 'none') !== 'none';
    const shape = stepHeading ? 'strong' : headingShape(line, flattened);
    if (shape !== 'none') {
      const name = headingText(line);
      // A notes heading's lines are notes, unless a round comes straight under
      // it (`Size small` over its rounds) or, for a heading that only starts
      // with a keyword, any step does (`Yarn tail` over `Cut the yarn…`).
      const kind = notesHeadingKind(name);
      const notesHeading =
        nextIsGlossary(index) ||
        (kind === 'exact' && !nextIsRound(index)) ||
        (kind === 'led' && !nextIsStepLike(index));
      if (shape === 'colon' && headingOpen && !notesHeading) {
        // `## Body` then `Yellow yarn:`: the lead-in does not displace the part.
        placeLine('step', line.text);
        return;
      }
      if (notesHeading) {
        inNotesBlock = true;
        blockNumbered = undefined;
        headingOpen = false;
        placeLine('notes', line.bare, { closesHeading: true });
        return;
      }
      inNotesBlock = false;
      inSteps = true;
      headingOpen = true;
      placeLine('heading', name, { notesText: line.bare });
      return;
    }

    if (inNotesBlock) {
      // A notes heading claims only the block under it. A heading-like line
      // has already ended it (above); so does a change of block: a round, a
      // numbered list after lines that were not one, or a list restarting at
      // 1 after a blank, or after a blank a line shaped like an instruction: a
      // stitch verb first, a stitch count last, or a number and a stitch
      // abbreviation first (`6 sc in magic ring`). Its list items and prose
      // paragraphs stay (`My tip: …`).
      const stitchShaped = line.afterBlank && line.list !== 'bullet' && hasStitchShape(line);
      const leavesBlock =
        hasRoundLabel(line) ||
        hasStepLabel(line) ||
        (line.list === 'number' && (blockNumbered === false || (line.afterBlank && /^1\b/.test(line.listNumber ?? '')))) ||
        (line.afterBlank && line.list !== 'bullet' && startsWithOpener(line)) ||
        stitchShaped;
      if (!leavesBlock) {
        blockNumbered = line.list === 'number';
        placeLine('notes', notesLine(line));
        return;
      }
      inNotesBlock = false;
      if (stitchShaped) {
        placeLine('step', line.text);
        return;
      }
    }

    if (!inSteps && !isStepLike(line) && line.list !== 'number') {
      // Before any section: prose, an assistant's opener, a bulleted list with
      // no stitch verb or label — front matter (owner decisions 2 and 5).
      placeLine('notes', notesLine(line));
      return;
    }

    placeLine('step', line.text);
  });

  // Pass 5: a heading with no step under it is never dropped. Before the first
  // step it is notes (`Beginner friendly`); after one it is a step at the end of
  // the section before, where it was read (`Hide the tail inside`).
  let waiting = -1;
  let stepSeen = false;
  const keepEmptyHeading = () => {
    const empty = placements[waiting];
    if (empty !== undefined) {
      empty.target = stepSeen ? 'step' : 'notes';
    }
  };
  placements.forEach((placement, index) => {
    if (placement.target === 'heading' || (placement.target === 'notes' && placement.closesHeading)) {
      keepEmptyHeading();
      waiting = placement.target === 'heading' ? index : -1;
    } else if (placement.target === 'step') {
      waiting = -1;
      stepSeen = true;
    }
  });
  keepEmptyHeading();

  const notes: string[] = [];
  const sections: { name: string | undefined; steps: string[] }[] = [];
  let pendingName: Placement | undefined;
  let previousWasNotes = false;
  let previousNotesList = false;
  for (const placement of placements) {
    switch (placement.target) {
      case 'title':
        for (const at of placement.lines) {
          dispositions[at] = { kind: 'title' };
        }
        break;
      case 'notes': {
        const tightList = placement.list && previousWasNotes && previousNotesList;
        if (notes.length > 0 && !tightList && (placement.afterBlank || !previousWasNotes)) {
          notes.push('');
        }
        notes.push(placement.notesText);
        previousNotesList = placement.list;
        for (const at of placement.lines) {
          dispositions[at] = { kind: 'notes' };
        }
        break;
      }
      case 'heading':
        pendingName = placement;
        break;
      case 'step': {
        let section = sections[sections.length - 1];
        if (pendingName !== undefined || section === undefined) {
          section = { name: pendingName?.text, steps: [] };
          sections.push(section);
          for (const at of pendingName?.lines ?? []) {
            dispositions[at] = { kind: 'section-name', section: sections.length - 1 };
          }
          pendingName = undefined;
        }
        section.steps.push(placement.text);
        for (const at of placement.lines) {
          dispositions[at] = { kind: 'step', section: sections.length - 1, step: section.steps.length - 1 };
        }
        break;
      }
    }
    previousWasNotes = placement.target === 'notes';
  }

  const report = lines.map((line, index): PastedLineReport => {
    const cut = removed[index];

    return cut === undefined
      ? { line, disposition: dispositions[index] ?? { kind: 'blank' } }
      : { line, disposition: dispositions[index] ?? { kind: 'blank' }, removed: cut };
  });

  return { result: resultOf(title, notes, sections), lines: report };
}

function resultOf(
  title: string | undefined,
  notes: readonly string[],
  sections: readonly { name: string | undefined; steps: readonly string[] }[],
): ParsePastedPatternResult {
  if (sections.length === 0) {
    return { ok: false, reason: 'no-steps' };
  }
  if (sections.length > MAX_SECTIONS) {
    return { ok: false, reason: 'too-many-sections' };
  }
  if (sections.reduce((total, section) => total + section.steps.length, 0) > MAX_STEPS) {
    // Refused, never truncated: silently dropping the tail of a pattern would
    // look like a successful import that lost the maker's rounds.
    return { ok: false, reason: 'too-many-steps' };
  }

  const composedNotes = notes.join('\n').trim();

  return {
    ok: true,
    draft: {
      ...(title === undefined ? {} : { title }),
      ...(composedNotes === '' ? {} : { notes: composedNotes }),
      sections: sections.map((section) =>
        section.name === undefined ? { steps: section.steps } : { name: section.name, steps: section.steps },
      ),
    },
  };
}

/** The draft alone; `explainPastedPattern` also returns every line's disposition. */
export function parsePastedPattern(raw: string): ParsePastedPatternResult {
  return explainPastedPattern(raw).result;
}
