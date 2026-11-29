import {
  explainPastedPattern,
  type PastedLineReport,
  type PastedPatternDraft,
} from '@/domain/patterns/pastedPattern';

/**
 * Issue #93 (fix loop 2): the lossless contract, checked line by line and
 * independently of the parser's own rules. Ported from the re-verify's checker
 * (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6101857806).
 *
 * For every non-blank input line, `explainPastedPattern` reports where it went.
 * This check never trusts that report on its own:
 * - a **dropped** line must satisfy an independent predicate for its reason (a
 *   citation link on the chat app's hosts, a short digit-free header cell, a
 *   line with no letter or digit) — so a rule cannot hide a loss by naming one;
 * - a **kept** line's word tokens (minus a cut citation or title label, and a
 *   leading list number, which owner decision 3 strips) must appear, in order
 *   and contiguous, inside the very field the report names;
 * - across the whole paste, every kept token must appear in the output at least
 *   as many times as it was pasted.
 */

const WORD = /[\p{L}\p{N}]+/gu;

export function tokens(text: string): string[] {
  return text.normalize('NFC').toLowerCase().replace(/[‘’]/g, "'").match(WORD) ?? [];
}

const CHAT_CITATION = /\((https?:\/\/[^\s()]*)\)\s*$/i;
const LIST_NUMBER = /^\s*\d{1,3}(?:[.)]\s+|\t\s*| {2,})/;
const FENCE = /^\s*(?:`{3,}|~{3,})[\w+-]*\s*$/;

function isChatCitation(text: string): boolean {
  const match = CHAT_CITATION.exec(text);
  const url = match?.[1] ?? '';
  const host = url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0]?.toLowerCase();

  return host === 'images.openai.com' || url.includes('utm_source=chatgpt.com');
}

function dropIsJustified(reports: readonly PastedLineReport[], index: number): string | undefined {
  const report = reports[index];
  if (report === undefined || report.disposition.kind !== 'dropped') {
    return undefined;
  }

  const line = report.line.trim();
  switch (report.disposition.reason) {
    case 'citation-link': {
      if (isChatCitation(line)) {
        return undefined;
      }
      // The image count: 1–3 digits, after a dropped citation line.
      let previous = index - 1;
      while (previous >= 0 && reports[previous]?.line.trim() === '') {
        previous -= 1;
      }
      const before = reports[previous];
      const afterCitation =
        before?.disposition.kind === 'dropped' &&
        before.disposition.reason === 'citation-link' &&
        isChatCitation(before.line.trim());

      return /^\d{1,3}$/.test(line) && afterCitation ? undefined : 'a citation drop that is not a chat citation';
    }
    case 'table-header-cell':
      return !/\d/.test(line) && (line.startsWith('|') || (line.length <= 32 && line.split(/\s+/).length <= 4))
        ? undefined
        : 'a header-cell drop that is not a short digit-free cell';
    case 'markup-only': {
      // A list marker in front (`12. :`, `- ---`) is markup too (owner decision 3).
      const bare = line.replace(LIST_NUMBER, '').replace(/^[-*•+]\s+/, '');

      return !/[\p{L}\p{N}]/u.test(bare) || FENCE.test(bare) ? undefined : 'a markup drop that has words';
    }
    case 'title-label':
      return 'a whole line dropped as a title label';
  }
}

function fieldOf(draft: PastedPatternDraft, report: PastedLineReport): string | undefined {
  const { disposition } = report;
  switch (disposition.kind) {
    case 'title':
      return draft.title;
    case 'notes':
      return draft.notes;
    case 'section-name':
      return draft.sections[disposition.section]?.name;
    case 'step':
      return draft.sections[disposition.section]?.steps[disposition.step];
    default:
      return undefined;
  }
}

function without(haystack: readonly string[], needle: readonly string[]): string[] | undefined {
  if (needle.length === 0) {
    return [...haystack];
  }
  for (let start = haystack.length - needle.length; start >= 0; start -= 1) {
    if (needle.every((token, offset) => haystack[start + offset] === token)) {
      return [...haystack.slice(0, start), ...haystack.slice(start + needle.length)];
    }
  }

  return undefined;
}

function containsRun(haystack: readonly string[], needle: readonly string[]): boolean {
  const joined = ` ${haystack.join(' ')} `;

  return needle.length === 0 || joined.includes(` ${needle.join(' ')} `);
}

/** Every way `raw` breaks the lossless contract; empty when it holds. */
export function losslessViolations(raw: string): string[] {
  const { result, lines } = explainPastedPattern(raw);
  const problems: string[] = [];
  const kept = new Map<string, number>();

  lines.forEach((report, index) => {
    const blank = report.line.trim() === '';
    if (blank !== (report.disposition.kind === 'blank')) {
      problems.push(`line ${index + 1} ${JSON.stringify(report.line)}: blank=${blank} but ${report.disposition.kind}`);
      return;
    }
    if (blank) {
      return;
    }
    if (report.disposition.kind === 'dropped') {
      const unjustified = dropIsJustified(lines, index);
      if (unjustified !== undefined) {
        problems.push(`line ${index + 1} ${JSON.stringify(report.line)}: ${unjustified}`);
      }
      return;
    }

    let expected = tokens(report.line.replace(LIST_NUMBER, ''));
    if (report.removed !== undefined) {
      const { text, reason } = report.removed;
      const justified =
        reason === 'citation-link' ? isChatCitation(text) : reason === 'title-label' && /^(?:pattern|title)\s*:$/i.test(text);
      const rest = without(expected, tokens(text));
      if (!justified || rest === undefined) {
        problems.push(`line ${index + 1} ${JSON.stringify(report.line)}: unjustified cut ${JSON.stringify(text)}`);
        return;
      }
      expected = rest;
    }
    for (const token of expected) {
      kept.set(token, (kept.get(token) ?? 0) + 1);
    }
    if (!result.ok) {
      return;
    }

    const field = fieldOf(result.draft, report);
    if (field === undefined || !containsRun(tokens(field), expected)) {
      problems.push(
        `line ${index + 1} ${JSON.stringify(report.line)}: not in its ${JSON.stringify(report.disposition)} field ${JSON.stringify(field)}`,
      );
    }
  });

  if (result.ok) {
    const { draft } = result;
    const output = new Map<string, number>();
    const fields = [draft.title ?? '', draft.notes ?? '', ...draft.sections.flatMap((s) => [s.name ?? '', ...s.steps])];
    for (const token of fields.flatMap(tokens)) {
      output.set(token, (output.get(token) ?? 0) + 1);
    }
    for (const [token, count] of kept) {
      if ((output.get(token) ?? 0) < count) {
        problems.push(`token ${JSON.stringify(token)} pasted ${count}× but kept ${output.get(token) ?? 0}×`);
      }
    }
    for (const section of draft.sections) {
      if (section.steps.length === 0 || section.steps.some((step) => step.trim() === '') || section.name?.trim() === '') {
        problems.push(`an empty section, step or name: ${JSON.stringify(section)}`);
      }
    }
  } else if (result.reason === 'no-steps') {
    const placed = lines.filter((report) => ['step', 'section-name'].includes(report.disposition.kind));
    if (placed.length > 0) {
      problems.push(`refused as no-steps with ${placed.length} lines placed as steps or names`);
    }
  }

  return problems;
}
