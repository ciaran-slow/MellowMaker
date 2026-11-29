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
];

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
/** A stitch-count cell: `6`, `(6)`, `60 sts`, `12 stitches`. */
const COUNT_CELL = /^\(?\d{1,4}\)?(?:\s*(?:sts?|stitches)\.?)?$/i;
const EMPTY_CELL = /^[-–—]?$/;

/** First header cell of a round table. */
const ROUND_TABLE_LABELS = ['round', 'rounds', 'rnd', 'rnds', 'row', 'rows', 'r', 'round #', 'row #', 'rnd #', 'step'];
/** Words a round table's later header cells are made of (closed list). */
const TABLE_HEADER_WORD =
  /\b(?:instructions?|directions?|what to do|steps?|stitch(?:es)?|sts?|count|total|notes?|comments?|colou?r|yarn|description|details|pattern)\b/i;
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
/** Lines allowed between a table's header and its first numbered row (`Start` / `Magic ring`). */
const MAX_LINES_BEFORE_FIRST_ROW = 4;

/** Hosts and markers of a chat app's own citation links. */
const CITATION_IMAGE_HOST = 'images.openai.com';
const CITATION_SOURCE_MARKER = 'utm_source=chatgpt.com';
const BARE_DOMAIN = /^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
/** A page title's separators: `Pattern | Site`, `Pokeball - Free pattern`. */
const TITLE_SEPARATOR = / [|\-–—] /;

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

/** A line that is a step wherever it appears: a round/row label or a step opener. */
function isStepLike(line: ClassifiedLine): boolean {
  return hasRoundLabel(line) || startsWithOpener(line);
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

  return ROUND_TABLE_LABELS.includes(lower) || GLOSSARY_FIRST.includes(lower);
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
  if (NOTES_KEYWORDS.some((keyword) => text === keyword || text === `${keyword}s`)) {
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
  /** The line with the citation cut off (unused when `whole`). */
  readonly kept: string;
  /** The text cut off. */
  readonly removed: string;
}

/** Real text, as opposed to a page title: a round, a stitch verb, or a sentence. */
function readsAsInstruction(label: ClassifiedLine): boolean {
  return isStepLike(label) || /[.!?](?:\s|$)/.test(label.bare);
}

/**
 * A chat app's citation at the end of a line: `<label> (<url>)` where the url,
 * with no space in it, is on the app's image host or carries its source marker.
 * The label is read with list markup and bold stripped (`    1    Rnd 1: …`,
 * `**Rnd 4:** …`). A label word naming the link's own host goes with the link.
 *
 * - The **whole line** is dropped when what is left of the label is empty, a
 *   bare domain (`ballwool.com`), an image card's title, or a source link's page
 *   title (`Pattern | Site`) — and is not a round, a stitch-verb line or a
 *   sentence.
 * - Otherwise only the link is cut and the text is kept: `Sew the ears on as
 *   shown here (…utm_source=chatgpt.com)` keeps `Sew the ears on as shown here`.
 */
function citationOf(line: string): CitationCut | undefined {
  const trimmed = line.trimEnd();
  if (!trimmed.endsWith(')')) {
    return undefined;
  }

  const spaced = trimmed.lastIndexOf(' (http');
  const open = spaced >= 0 ? spaced + 1 : trimmed.trimStart().startsWith('(http') ? trimmed.indexOf('(http') : -1;
  if (open < 0) {
    return undefined;
  }

  const url = trimmed.slice(open + 1, -1);
  if (/\s/.test(url)) {
    return undefined;
  }

  const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0]?.toLowerCase() ?? '';
  const image = host === CITATION_IMAGE_HOST;
  if (!image && !url.includes(CITATION_SOURCE_MARKER)) {
    return undefined;
  }

  let kept = trimmed.slice(0, open).trimEnd();
  let removed = trimmed.slice(open);
  const hostName = host.replace(/^www\./, '');
  if (kept.toLowerCase().endsWith(hostName) && /(?:^|\s)$/.test(kept.slice(0, kept.length - hostName.length))) {
    removed = `${kept.slice(kept.length - hostName.length)} ${removed}`;
    kept = kept.slice(0, kept.length - hostName.length).trimEnd();
  }

  const label = classify(kept, false);
  const pageTitle = image || TITLE_SEPARATOR.test(label.bare);
  const whole =
    label.blank || BARE_DOMAIN.test(label.bare) || (pageTitle && !readsAsInstruction(label));

  return { whole, kept, removed: removed.trim() };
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
}

function rowNumberOf(cell: string | null): RowNumber | undefined {
  const match = cell === null ? null : ROW_NUMBER.exec(cell);
  if (match === null || cell === null) {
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

/** Does a present, non-blank `cell` fit a column of this role? */
function fitsColumn(role: ColumnRole | undefined, cell: string): boolean {
  if (role === 'count') {
    return COUNT_CELL.test(cell) || EMPTY_CELL.test(cell);
  }

  return role !== undefined && rowNumberOf(cell) === undefined && !isTableLabelWord(cell);
}

/** A table cell that reads as an instruction: a stitch verb or abbreviation first. */
function isInstructionCell(cell: string | null): boolean {
  return cell !== null && startsWithAny(cell.replace(/^[(*\s]+/, ''), STEP_OPENERS);
}

function composeRowLabel(headerLabel: string, cell: string, number: RowNumber): string {
  if (number.labelled) {
    return cell;
  }

  const word = headerLabel.replace(/\s*#$/, '');

  return word.length === 1 ? `${word}${cell}` : `${word} ${cell}`;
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

/** A pipe-table row that does not fit its header: every cell kept, joined with ` | `. */
function composeRaggedRow(header: readonly string[], cells: readonly string[]): string {
  const first = cells[0] ?? '';
  const number = rowNumberOf(first);
  const label = number === undefined ? first : composeRowLabel(header[0] ?? '', first, number);

  return [label, ...cells.slice(1)].filter((cell) => cell !== '').join(' | ');
}

/**
 * Rows read in sequence from a table position, and how the run of them ends:
 * `full` at the end of the text or a blank line; `text` at a line that is not a
 * number (the table is over); `cut` on a last row cut short by either; `break`
 * on a number that does not continue the rows — a cell the reading cannot
 * explain.
 */
interface Chain {
  readonly rows: number;
  readonly ending: 'full' | 'text' | 'cut' | 'break';
}

interface Cells {
  /** The trimmed text of line `index`; `null` past the end or on a citation line. */
  at(index: number): string | null;
  readonly count: number;
}

function range(from: number, to: number): number[] {
  return Array.from({ length: to - from }, (_unused, offset) => from + offset);
}

/** A table cell kept as its own step, or dropped when it holds no letter or digit. */
function keptCell(at: number, cell: string): Unit {
  return WORD_CHARACTER.test(cell)
    ? { kind: 'cell', at, text: cell }
    : { kind: 'drop', at, reason: 'markup-only' };
}

/**
 * A flattened round table: a label header cell (`Round`), one to five more
 * header cells from a closed vocabulary, then rows of exactly that many cells.
 *
 * **Rows are composed by strict chunking only.** A chunk is accepted when its
 * first cell is the next round in sequence (a range counts as its last round),
 * every cell is present and non-blank, and every cell fits its column (a count
 * column holds a count; no other column holds a round number). An accepted chunk
 * is confirmed by what follows it: the next chunk, a blank line or the end. The
 * last, unconfirmed chunk is composed only through its last count column — a
 * free-text column after it might be the next line — and not at all when one of
 * its cells could be the next round's number.
 *
 * A row that fails is **irregular**: its round number becomes a step of its own
 * (`Round 3`) and each of its cells another, verbatim, until a chunk fits again.
 * No cell is ever looked ahead for, borrowed, or attached to another round. A
 * gap or repeat in the numbering ends the table; the lines after it are
 * ordinary lines.
 */
function scanFlattenedRoundTable(cells: Cells, at: number, out: Unit[]): number | undefined {
  const label = cells.at(at);
  if (label === null || !ROUND_TABLE_LABELS.includes(lowerOf(label))) {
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

  const firstRowAt = index;
  while (
    index - firstRowAt < MAX_LINES_BEFORE_FIRST_ROW &&
    cells.at(index) !== null &&
    rowNumberOf(cells.at(index)) === undefined
  ) {
    index += 1;
  }
  if (rowNumberOf(cells.at(index)) === undefined) {
    return undefined;
  }

  for (const line of range(at, firstRowAt)) {
    out.push({ kind: 'drop', at: line, reason: 'table-header-cell' });
  }
  for (const line of range(firstRowAt, index)) {
    const cell = cells.at(line) ?? '';
    out.push(cell === '' ? { kind: 'line', at: line, raw: '' } : keptCell(line, cell));
  }

  const roles = columnRoles(header);
  const width = header.length;
  const chains = new Map<number, Chain>();
  const instructionColumn = Math.max(1, roles.indexOf('instruction'));

  /** The round number of a chunk that fits at `start`, continuing `expected`. */
  function chunkAt(start: number, expected: number | undefined): RowNumber | undefined {
    const number = rowNumberOf(cells.at(start));
    if (number === undefined || (expected !== undefined && number.start !== expected)) {
      return undefined;
    }
    for (let column = 1; column < width; column += 1) {
      const cell = cells.at(start + column);
      if (cell === null || cell === '' || !fitsColumn(roles[column], cell)) {
        return undefined;
      }
    }

    return number;
  }

  /**
   * The row at `start` could be a table's last row with a cell missing: its
   * number and instruction fit, then the text ends, a blank line comes, or a
   * cell that does not fit its column (the line after the table).
   */
  function isCutShort(start: number): boolean {
    if (rowNumberOf(cells.at(start)) === undefined) {
      return false;
    }
    for (let column = 1; column < width; column += 1) {
      const cell = cells.at(start + column);
      if (start + column >= cells.count || cell === null || cell === '' || !fitsColumn(roles[column], cell)) {
        return column >= 2;
      }
    }

    return false;
  }

  /** How a run of rows ends at `at`, the cell where the next row would start. */
  function endingAt(at: number, expected: number): Chain['ending'] | undefined {
    if (at >= cells.count || cells.at(at) === '') {
      return 'full';
    }
    const number = rowNumberOf(cells.at(at));
    if (number === undefined) {
      return 'text';
    }

    return number.start === expected ? undefined : 'break';
  }

  /**
   * The rows that read in sequence from a row number at `start`, and how the
   * run ends. Memoised, so every line is read into a chain once (linear).
   */
  function chainFrom(start: number): Chain {
    const path: number[] = [];
    let at = start;
    let tail: Chain | undefined;
    while (tail === undefined) {
      const known = chains.get(at);
      const number = known === undefined ? chunkAt(at, undefined) : undefined;
      if (known !== undefined) {
        tail = known;
      } else if (number === undefined) {
        tail = { rows: 0, ending: isCutShort(at) ? 'cut' : 'break' };
        chains.set(at, tail);
      } else {
        path.push(at);
        const ending = endingAt(at + width, number.end + 1);
        if (ending === undefined) {
          at += width;
        } else {
          tail = { rows: 0, ending };
        }
      }
    }
    let chain = tail;
    for (let step = path.length - 1; step >= 0; step -= 1) {
      chain = { rows: chain.rows + 1, ending: chain.ending };
      chains.set(path[step] ?? -1, chain);
    }

    return chains.get(start) ?? tail;
  }

  /**
   * A fitting chunk is trusted unless one of its cells could be the next
   * round's number (round 3's count `4` before round 4) — a rival reading in
   * which this row is short. Then it is trusted only when the rows as written
   * run to the end of the text, or when the rival reading meets a number it
   * cannot explain while the rows as written do not, or run on for longer.
   * Where both readings explain every cell and the rival's row reads as an
   * instruction (round 3 `Stuff firmly` / `4` / `Dec around and fasten off` at
   * the end of a table), nothing is composed.
   */
  function isTrusted(start: number, number: RowNumber): boolean {
    let rivalRows = -1;
    let rivalExplainsAll = false;
    for (let column = 1; column < width; column += 1) {
      if (rowNumberOf(cells.at(start + column))?.start === number.end + 1) {
        const chain = chainFrom(start + column);
        rivalRows = Math.max(rivalRows, chain.rows);
        // The rival is only as plausible as its own instruction cell reads.
        rivalExplainsAll ||= chain.ending !== 'break' && isInstructionCell(cells.at(start + column + instructionColumn));
      }
    }
    if (rivalRows < 0) {
      return true;
    }

    const ending = endingAt(start + width, number.end + 1);
    const after = ending === undefined ? chainFrom(start + width) : { rows: 0, ending };
    if (after.ending === 'full') {
      return true;
    }

    return !rivalExplainsAll && (after.ending === 'text' || after.rows > rivalRows);
  }

  function pushRow(start: number, columns: number, number: RowNumber) {
    const row = range(start, start + columns).map((line) => cells.at(line) ?? '');
    out.push({
      kind: 'row',
      lines: range(start, start + columns),
      text: composeRow(header.slice(0, columns), roles.slice(0, columns), row, number),
    });
  }

  let expected: number | undefined;
  while (index < cells.count) {
    while (cells.at(index) === '') {
      // Blank lines between rows (a clipboard that spaces them) are not cells.
      out.push({ kind: 'line', at: index, raw: '' });
      index += 1;
    }

    const number = chunkAt(index, expected);
    if (number !== undefined && isTrusted(index, number)) {
      const next = index + width;
      if (chunkAt(next, number.end + 1) !== undefined) {
        pushRow(index, width, number);
        expected = number.end + 1;
        index = next;
        continue;
      }

      // The table's last row: composed through its last count column only.
      let columns = width;
      while (columns > 2 && roles[columns - 1] !== 'count') {
        columns -= 1;
      }
      pushRow(index, columns, number);
      if (columns < width) {
        // The free-text cells after the count are left to be read as lines.
        return index + columns;
      }
      expected = number.end + 1;
      index = next;
      continue;
    }

    // Irregular: the round number alone, then the rest of the table verbatim.
    const irregular = rowNumberOf(cells.at(index));
    if (irregular === undefined || (expected !== undefined && irregular.start !== expected)) {
      break;
    }
    out.push({
      kind: 'cell',
      at: index,
      text: composeRowLabel(header[0] ?? '', cells.at(index) ?? '', irregular),
    });

    return keepRemainderVerbatim(cells, index + 1, width, out);
  }

  return index;
}

/**
 * The rest of a table after an irregular row: every cell is its own step,
 * verbatim, with no label and no composition, so none can land on another
 * round. The table is taken to go on while a number (a round or a count) is
 * still within one row's width ahead — a blank line too, which may be an empty
 * cell; it ends at a new table, or a row's width of lines with no number.
 */
function keepRemainderVerbatim(cells: Cells, from: number, width: number, out: Unit[]): number {
  let index = from;
  /** The nearest line at or after `index` holding a bare number; found once per line. */
  let numberAt = -1;
  while (index < cells.count) {
    const cell = cells.at(index);
    if (cell === null || isTableLabelWord(cell)) {
      break;
    }
    if (numberAt < index) {
      numberAt = index;
      while (numberAt < index + width && rowNumberOf(cells.at(numberAt)) === undefined) {
        numberAt += 1;
      }
    }
    if (numberAt >= index + width) {
      break;
    }
    out.push(cell === '' ? { kind: 'line', at: index, raw: '' } : keptCell(index, cell));
    index += 1;
  }

  return index;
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
    !ROUND_TABLE_LABELS.includes(lowerOf(cell)) &&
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
  if (!glossary && !ROUND_TABLE_LABELS.includes(label)) {
    return undefined;
  }

  const roles = columnRoles(header);
  out.push(
    glossary ? { kind: 'glossary-header', lines: [at] } : { kind: 'drop', at, reason: 'table-header-cell' },
    { kind: 'drop', at: at + 1, reason: 'markup-only' },
  );
  let index = at + 2;
  for (let cell = cells.at(index); isPipeRow(cell); cell = cells.at(index)) {
    const row = pipeCells(cell);
    if (glossary) {
      out.push({ kind: 'glossary', lines: [index], text: row.filter((part) => part !== '').join(' — ') });
    } else {
      const number = rowNumberOf(row[0] ?? '');
      const fits =
        number !== undefined &&
        row.length === header.length &&
        row.every((part, column) => column === 0 || part === '' || fitsColumn(roles[column], part));
      const text = fits && number !== undefined ? composeRow(header, roles, row, number) : composeRaggedRow(header, row);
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
  const units: Unit[] = [];
  let flattened = false;
  let afterCitation = false;
  let index = 0;
  while (index < lines.length) {
    const cell = cells.at(index);

    if (cell === null) {
      flattened = true;
      afterCitation = true;
      units.push({ kind: 'drop', at: index, reason: 'citation-link' });
      index += 1;
      continue;
    }
    if (cell === '') {
      units.push({ kind: 'line', at: index, raw: '' });
      index += 1;
      continue;
    }
    if (afterCitation && /^\d{1,3}$/.test(cell)) {
      // The image count a chat app prints after its citation thumbnails.
      afterCitation = false;
      units.push({ kind: 'drop', at: index, reason: 'citation-link' });
      index += 1;
      continue;
    }
    afterCitation = false;

    const markdownTable = scanMarkdownTable(cells, index, units);
    if (markdownTable !== undefined) {
      index = markdownTable;
      continue;
    }

    const table = scanFlattenedRoundTable(cells, index, units) ?? scanFlattenedGlossary(cells, lines, index, units);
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

  return { units, flattened };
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
  const cuts = lines.map(citationOf);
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
  let inSteps = false;
  let inNotesBlock = false;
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
      if (isOpenerSentence(line)) {
        placeLine('notes', notesLine(line));
        return;
      }
      titleDone = true;
      const read = titleFrom(line);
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

    const shape = headingShape(line, flattened);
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
      if (inNotesBlock && shape === 'bare' && !notesHeading && !nextIsStepLike(index)) {
        // A short plain line inside a materials or closing block stays there.
        placeLine('notes', notesLine(line));
        return;
      }
      if (shape === 'colon' && headingOpen && !notesHeading) {
        // `## Body` then `Yellow yarn:`: the lead-in does not displace the part.
        placeLine('step', line.text);
        return;
      }
      if (notesHeading) {
        inNotesBlock = true;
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
      const leavesBlock =
        hasRoundLabel(line) || (line.afterBlank && line.list !== 'bullet' && startsWithOpener(line));
      if (!leavesBlock) {
        placeLine('notes', notesLine(line));
        return;
      }
      inNotesBlock = false;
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

  // Never nowhere: a line no pass placed (there should be none) is kept, in the notes.
  lines.forEach((line, index) => {
    if (dispositions[index]?.kind === 'blank' && line.trim() !== '') {
      notes.push(line.trim());
      dispositions[index] = { kind: 'notes' };
    }
  });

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
