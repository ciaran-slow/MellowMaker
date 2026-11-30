import { explainPastedPattern, type PastedPatternDraft } from '@/domain/patterns/pastedPattern';

/**
 * Issue #93 (fix loop 3): the lossless contract, checked by an INDEPENDENT
 * reader of the paste and the draft. Ported from the third review's checker
 * (`93-verify3-check.mjs`,
 * https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6104863576).
 *
 * It never reads the parser's dispositions to excuse a loss, so a line wrongly
 * reported as a citation or a header cell cannot pass. For every non-blank
 * pasted line it asks: are this line's word tokens, contiguous and in order,
 * inside ONE output field (title, a notes line, a section name, a step)? If not,
 * the line may be missing only for one of these reasons, each judged from the
 * pasted text alone (owner decisions 3 and 5):
 * - a **chat citation**: the line ends in `(<url>)` on the chat app's image
 *   host or carrying its source marker. The link, a bare domain word right
 *   before a source link, and markdown citations `([site](…))` may go; the rest
 *   of the line must be kept — except an image card's caption line, which may go
 *   whole when it is no list item, no round, no stitch-verb line and no
 *   sentence;
 * - the **image count**: 1–3 digits, on a line of its own after such a caption
 *   line, followed by a blank line or the end;
 * - a **table header cell**: a line from a closed list of header words, next to
 *   another one; or a markdown table's header row above its `|---|` rule;
 * - **markup only**: no letter or digit, or a code fence;
 * - the **title label** `Pattern:` / `Title:`;
 * - a **list number** in front of the line (stripped as list markup).
 * Across the whole paste, every token must also appear in the output at least
 * as often as it was pasted (minus the allowed cuts).
 *
 * The one thing it reads from `explainPastedPattern` is structural: that every
 * non-blank line was given a disposition — never which one.
 */

const WORD = /[\p{L}\p{N}]+/gu;

export function tokens(text: string): string[] {
  return text.normalize('NFC').toLowerCase().replace(/[‘’]/g, "'").match(WORD) ?? [];
}

const HEADER_WORDS = new Set([
  'round', 'rounds', 'rnd', 'rnd.', 'rnds', 'row', 'rows', 'r', 'step', 'steps', 'round #', 'row #', 'rnd #', '#',
  'row(s)', 'round(s)', 'round number', 'row number', 'instructions', 'instruction', 'directions', 'what to do',
  'stitches', 'stitch count', 'sts', 'st', 'count', 'total', 'total stitches', 'total sts', 'stitch total', 'st count',
  'number of stitches', '# sts', 'notes', 'note', 'comments', 'colour', 'color', 'yarn', 'description', 'details',
  'pattern', 'stitch pattern', 'abbreviation', 'abbreviations', 'abbr', 'abbr.', 'abbrev', 'term', 'symbol', 'meaning',
  'meanings', 'definition', 'stands for', 'what it means', 'full name', 'full term', 'stitch', 'stitch name',
]);
const LIST_NUMBER = /^\s*\d{1,3}(?:[.)]\s+|\t\s*| {2,})/;
const LIST_MARK = /^\s*(?:[-*•+]\s+|\d{1,3}(?:[.)]\s+|\t\s*| {2,}))/;
const FENCE = /^(?:`{3,}|~{3,})[\w+-]*$/;
const MARKDOWN_CITATION = /\(\[[^\]]*\]\(https?:\/\/[^\s()]*utm_source=chatgpt\.com[^\s()]*\)\)/g;
const ROUND = /^(?:\*\*)?(?:rounds?|rnds?|rows?|r)\s*\d/i;
const STITCH_VERB = /^(?:ch|chain|sc|hdc|dc|tr|sl st|slip|mr|magic ring|make|with|join|fasten|finish|sew|stuff|insert|embroider|weave|cut|turn|rep|repeat|attach|place|work|using|start|begin|inc|dec|change|switch|add|close|fill|leave|skip|sk|pull|tie|continue|position|secure|thread|pin|glue)\b/i;

interface Citation {
  /** The line with the link (and a source link's domain word) cut. */
  readonly label: string;
  readonly image: boolean;
}

function citationOf(line: string): Citation | undefined {
  const match = /^(.*?)\s*\((https?:\/\/[^\s()]+)\)\s*$/i.exec(line.replace(MARKDOWN_CITATION, '').trim());
  if (match === null) {
    return undefined;
  }
  const url = match[2] ?? '';
  const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0]?.toLowerCase();
  const image = host === 'images.openai.com';
  if (!image && !url.includes('utm_source=chatgpt.com')) {
    return undefined;
  }
  const label = (match[1] ?? '').trim();

  return { label: image ? label : label.replace(/(?:^|\s)(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/i, ''), image };
}

/** An image card's caption: may vanish whole (owner decision 5). */
function isCaption(label: string): boolean {
  const bare = label.replace(/\*\*/g, '').trim();

  return !LIST_MARK.test(label) && !ROUND.test(bare) && !STITCH_VERB.test(bare) && !/[.!?](?:\s|$)/.test(bare);
}

function fieldsOf(draft: PastedPatternDraft): string[][] {
  return [
    draft.title ?? '',
    ...(draft.notes ?? '').split('\n'),
    ...draft.sections.flatMap((section) => [section.name ?? '', ...section.steps]),
  ]
    .filter((field) => field.trim() !== '')
    .map(tokens);
}

/** Every way `raw` breaks the lossless contract; empty when it holds. */
export function losslessViolations(raw: string): string[] {
  const { result, lines: reports } = explainPastedPattern(raw);
  const problems: string[] = [];

  // Structure only: every non-blank line has a disposition, every blank line none.
  reports.forEach((report, index) => {
    if ((report.line.trim() === '') !== (report.disposition.kind === 'blank')) {
      problems.push(`line ${index + 1} ${JSON.stringify(report.line)}: given ${report.disposition.kind}`);
    }
  });

  if (!result.ok) {
    // Nothing is saved from a refused paste; it must only not have placed a step.
    const placed = reports.filter((report) => ['step', 'section-name'].includes(report.disposition.kind));
    if (result.reason === 'no-steps' && placed.length > 0) {
      problems.push(`refused as no-steps with ${placed.length} lines placed as steps or names`);
    }

    return problems;
  }

  const lines = raw.replace(/\r\n?/g, '\n').replace(/[   ]/g, ' ').split('\n');
  const fields = fieldsOf(result.draft);
  const joined = fields.map((field) => ` ${field.join(' ')} `);
  const has = (needle: readonly string[]) => needle.length === 0 || joined.some((field) => field.includes(` ${needle.join(' ')} `));
  const pasted = new Map<string, number>();
  const count = (found: readonly string[]) => {
    for (const token of found) {
      pasted.set(token, (pasted.get(token) ?? 0) + 1);
    }
  };
  const isHeaderWord = (line: string | undefined) => line !== undefined && HEADER_WORDS.has(line.trim().toLowerCase());

  let afterCaption = false;
  lines.forEach((line, index) => {
    const trimmed = line.trim();
    if (trimmed === '') {
      return;
    }
    const wasAfterCaption = afterCaption;
    afterCaption = false;
    const all = tokens(trimmed);
    // Markup only: no word once a list marker is taken off (`12. :`, `- ---`), or a fence.
    if (tokens(trimmed.replace(LIST_MARK, '')).length === 0 || FENCE.test(trimmed)) {
      return;
    }
    if (isHeaderWord(trimmed) && (isHeaderWord(lines[index - 1]) || isHeaderWord(lines[index + 1]))) {
      return;
    }
    if (wasAfterCaption && /^\d{1,3}$/.test(trimmed) && (lines[index + 1] ?? '').trim() === '') {
      return;
    }
    if (trimmed.startsWith('|') && /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/.test(lines[index + 1] ?? '')) {
      return;
    }
    if (has(all)) {
      // A list number may be stripped (owner decision 3), so it is never owed.
      count(tokens(trimmed.replace(LIST_NUMBER, '')));
      return;
    }

    const citation = citationOf(trimmed);
    if (citation !== undefined) {
      const label = tokens(citation.label.replace(LIST_NUMBER, ''));
      if (label.length === 0 || (citation.image && isCaption(citation.label))) {
        afterCaption = citation.image;
        return;
      }
      if (has(label)) {
        count(label);
        return;
      }
      problems.push(`line ${index + 1} ${JSON.stringify(trimmed)}: a citation took the line's text with it`);
      return;
    }
    const label = /^(?:#+\s*)?(?:\*\*)?(?:pattern|title)\s*:\s*(.*)$/i.exec(trimmed);
    if (label !== null && tokens(label[1] ?? '').length > 0 && has(tokens(label[1] ?? ''))) {
      count(tokens(label[1] ?? ''));
      return;
    }
    const numbered = tokens(trimmed.replace(LIST_NUMBER, ''));
    if (LIST_NUMBER.test(line) && numbered.length > 0 && has(numbered)) {
      count(numbered);
      return;
    }
    const withoutMarkdownCitation = tokens(trimmed.replace(MARKDOWN_CITATION, ''));
    if (withoutMarkdownCitation.length < all.length && has(withoutMarkdownCitation)) {
      count(withoutMarkdownCitation);
      return;
    }

    problems.push(`line ${index + 1} ${JSON.stringify(trimmed)}: not in any one field of the draft`);
  });

  {
    const output = new Map<string, number>();
    for (const token of fields.flat()) {
      output.set(token, (output.get(token) ?? 0) + 1);
    }
    for (const [token, times] of pasted) {
      if ((output.get(token) ?? 0) < times) {
        problems.push(`token ${JSON.stringify(token)} pasted ${times}× but kept ${output.get(token) ?? 0}×`);
      }
    }
    for (const section of result.draft.sections) {
      if (section.steps.length === 0 || section.steps.some((step) => step.trim() === '') || section.name?.trim() === '') {
        problems.push(`an empty section, step or name: ${JSON.stringify(section)}`);
      }
    }
  }

  return problems;
}
