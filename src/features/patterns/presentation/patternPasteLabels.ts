import type { PastedPatternRejection } from '@/domain/patterns/pastedPattern';

/**
 * Human copy for the pattern paste's stable reason codes (issue #93), the same
 * split `guidePasteLabels.ts` makes: the domain stays copy-free and presentation
 * owns the wording. Each message is distinct.
 *
 * **No message interpolates any of the maker's pasted text** (NFR-12): the paste
 * is maker content, never logged and never placed in an error body, so every
 * entry below is a fixed string.
 */
export const patternPasteRejectionMessages: Record<PastedPatternRejection, string> = {
  empty: 'Paste your pattern text first.',
  'too-long': 'That paste is too long. Paste one pattern at a time.',
  'no-steps':
    "We couldn't find any steps in that text. Make sure the rounds or rows are included and try again.",
  'too-many-steps': 'That pattern has too many steps to bring in at once.',
  'too-many-sections': 'That pattern has too many parts to bring in at once.',
};

export function patternPasteRejectionMessage(reason: PastedPatternRejection): string {
  return patternPasteRejectionMessages[reason];
}

/**
 * The parse outcome, spoken once per Review tap: "Found 3 sections and 42
 * steps." A single section is not worth naming, so it reads "Found 42 steps."
 */
export function pasteFoundLabel(sectionCount: number, stepCount: number): string {
  const steps = stepCount === 1 ? '1 step' : `${stepCount} steps`;
  if (sectionCount <= 1) {
    return `Found ${steps}.`;
  }

  return `Found ${sectionCount} sections and ${steps}.`;
}

/**
 * Replaces the "Found …" line once the maker has removed steps, so the line on
 * screen never names more steps than Save will keep: "Keeping 2 sections and 13
 * steps." Only sections that still hold a step are counted.
 */
export function pasteKeepingLabel(sectionCount: number, stepCount: number): string {
  const steps = stepCount === 1 ? '1 step' : `${stepCount} steps`;
  if (sectionCount <= 1) {
    return `Keeping ${steps}.`;
  }

  return `Keeping ${sectionCount} sections and ${steps}.`;
}

/** Shown, and spoken, when Save pattern's one write fails. */
export const PATTERN_PASTE_SAVE_FAILED =
  "We couldn't save that pattern. Nothing was saved and your review is still here — try again.";
