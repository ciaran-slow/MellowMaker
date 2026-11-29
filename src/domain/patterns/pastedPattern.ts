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

/** Chat-assistant pleasantries, matched at the start of a line only. */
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
  'skill level',
  'difficulty',
];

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
];

/**
 * A round/row label at the start of a line: `Rnd 1:`, `R1.`, `Round 1 -`,
 * `Row 3:`, `R4–6:`, `Rounds 8 to 9:`. The terminator is required after the
 * last number, so a range counts only when its second number is followed by
 * one: `Rnd 2 - 6 sc in MR (6)` is round 2 with a ` - ` separator, not rounds
 * 2–6. Under owner decision 1 (A) the label only *classifies* a line — a step,
 * never a heading or a title — and its text is kept as written either way, so
 * whether a range was read changes no output.
 */
const ROUND_LABEL =
  /^(?:rounds|round|rnds|rnd|rows|row|r)\s*\d+(?:\s*(?:-|–|—|to|through|thru)\s*\d+)?(?:\s*[:.)]|\s+[-–—]\s)/i;

/** Emoji and the joiners/selectors/modifiers that ride with them. */
const EMOJI =
  /[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}\u{1F1E6}-\u{1F1FF}️‍⃣]/gu;

const HORIZONTAL_RULE = /^(?:-{3,}|\*{3,}|_{3,})$/;
const MARKDOWN_HEADING = /^#{1,6}\s+/;
const BULLET = /^[-*•+]\s+/;
/** A bare list number. `3.5 mm hook` is not one: a space must follow. */
const LIST_NUMBER = /^\d{1,3}[.)]\s+/;
/** The whole line inside ONE `**…**` / `__…__` pair (no second pair inside). */
const BOLD_ONLY = /^(?:\*\*(?:(?!\*\*).)+\*\*|__(?:(?!__).)+__)$/;
/** `(make 2)`, `(Make 4)`, `(x2)`, `(2 pieces)`: the only digits a bare heading may carry. */
const MAKE_GROUP = /\((?:make\s+\d+|x\s*\d+|\d+\s*pieces?)\)/gi;
const TERMINAL_PUNCTUATION = /[.!?,;]$/;
const TITLE_PREFIX = /^(?:pattern|title)\s*:\s*/i;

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
  return value.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1');
}

function withoutTrailingColon(value: string): string {
  return value.replace(/\s*:$/, '').trim();
}

function wordCount(value: string): number {
  return value === '' ? 0 : value.split(/\s+/).length;
}

function classify(raw: string, afterBlank: boolean): ClassifiedLine {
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
    if (BULLET.test(text)) {
      list = 'bullet';
      text = text.replace(BULLET, '');
    } else {
      const numbered = LIST_NUMBER.exec(text);
      if (numbered !== null) {
        list = 'number';
        listNumber = numbered[0].trim();
        text = text.slice(numbered[0].length);
      }
    }
  }

  const boldOnly = list === 'none' && BOLD_ONLY.test(text.trim());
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

/** A bare heading: short, unpunctuated, digit-free apart from `(make N)`, after a blank. */
function isBareHeading(line: ClassifiedLine): boolean {
  const { bare } = line;

  return (
    line.afterBlank &&
    wordCount(bare) <= 4 &&
    !TERMINAL_PUNCTUATION.test(bare) &&
    !/\d/.test(bare.replace(MAKE_GROUP, '')) &&
    !startsWithOpener(line)
  );
}

function isHeadingShaped(line: ClassifiedLine): boolean {
  if (line.list !== 'none') {
    // A list item is never a heading, whatever it looks like.
    return false;
  }
  if (line.markdownHeading) {
    return true;
  }
  if (hasRoundLabel(line)) {
    // `**Rnd 1: 6 sc in MR (6)**` bolded whole is still a round, not a part.
    return false;
  }
  if (line.boldOnly) {
    return true;
  }
  if (line.bare.endsWith(':') && wordCount(line.bare) <= 5) {
    return true;
  }

  return isBareHeading(line);
}

function headingText(line: ClassifiedLine): string {
  return withoutTrailingColon(line.bare);
}

function isFrontMatterHeading(line: ClassifiedLine): boolean {
  return (
    isHeadingShaped(line) &&
    startsWithAny(headingText(line), FRONT_MATTER_KEYWORDS)
  );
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

function isGenericHeading(line: ClassifiedLine): boolean {
  if (!isHeadingShaped(line)) {
    return false;
  }

  const lower = normaliseApostrophes(headingText(line).toLowerCase()).replace(
    /[!.]+$/,
    '',
  );

  return GENERIC_STEP_HEADINGS.includes(lower);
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
    isFrontMatterHeading(candidate) ||
    isFrontMatterLine(candidate) ||
    isGenericHeading(candidate)
  ) {
    return undefined;
  }

  const shortLine = wordCount(bare) <= 8 && !/[.!?:]$/.test(bare);

  return isHeadingShaped(candidate) || shortLine ? bare : undefined;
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

function composeNotes(lines: readonly string[]): string | undefined {
  const collapsed: string[] = [];
  for (const line of lines) {
    if (line === '' && (collapsed.length === 0 || collapsed[collapsed.length - 1] === '')) {
      continue;
    }
    collapsed.push(line);
  }
  while (collapsed[collapsed.length - 1] === '') {
    collapsed.pop();
  }

  const notes = collapsed.join('\n').trim();

  return notes === '' ? undefined : notes;
}

interface OpenSection {
  readonly name: string | undefined;
  readonly steps: string[];
}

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

  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const notes: string[] = [];
  const sections: OpenSection[] = [];
  let title: string | undefined;
  let titleSettled = false;
  /** Before the first step or part heading: prose here is front matter. */
  let inStepZone = false;
  /** Inside a front-matter block, which runs until the next heading. */
  let inFrontMatterBlock = false;
  let afterBlank = true;

  function openSection(name: string | undefined) {
    const current = sections[sections.length - 1];
    if (name === undefined && current !== undefined && current.name === undefined && current.steps.length === 0) {
      return;
    }
    sections.push({ name, steps: [] });
  }

  function addStep(text: string) {
    if (sections.length === 0) {
      sections.push({ name: undefined, steps: [] });
    }
    sections[sections.length - 1]?.steps.push(text);
  }

  for (const rawLine of lines) {
    const line = classify(rawLine, afterBlank);
    afterBlank = line.blank;

    if (line.blank) {
      notes.push('');
      continue;
    }
    if (isChatty(line)) {
      continue;
    }

    if (!titleSettled) {
      titleSettled = true;
      title = titleFrom(line);
      if (title !== undefined) {
        continue;
      }
    }

    if (isFrontMatterHeading(line)) {
      inFrontMatterBlock = true;
      notes.push(notesLine(line, true));
      continue;
    }
    if (isGenericHeading(line)) {
      inFrontMatterBlock = false;
      inStepZone = true;
      openSection(undefined);
      continue;
    }
    if (isHeadingShaped(line)) {
      inFrontMatterBlock = false;
      inStepZone = true;
      openSection(headingText(line));
      continue;
    }
    if (inFrontMatterBlock || isFrontMatterLine(line)) {
      notes.push(notesLine(line, false));
      continue;
    }
    if (!inStepZone && !isStepLike(line)) {
      // Front-zone prose (an intro paragraph, a bare `Worsted cotton, 5 mm
      // hook`, a bulleted list with no opener or label) is front matter.
      notes.push(notesLine(line, false));
      continue;
    }

    inStepZone = true;
    addStep(line.text);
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
