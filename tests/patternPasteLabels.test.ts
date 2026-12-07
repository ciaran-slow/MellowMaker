/** @jest-environment node */

import type { PastedPatternRejection } from '@/domain/patterns/pastedPattern';
import {
  pasteFoundLabel,
  pasteKeepingLabel,
  patternPasteRejectionMessage,
  patternPasteRejectionMessages,
} from '@/features/patterns/presentation/patternPasteLabels';

/** Issue #93 §3.5: fixed copy per reason, and the spoken parse outcome. */
describe('pattern paste copy', () => {
  const reasons: readonly PastedPatternRejection[] = [
    'empty',
    'too-long',
    'no-steps',
    'too-many-steps',
    'too-many-sections',
  ];

  it('gives every reason its own fixed message', () => {
    expect(Object.keys(patternPasteRejectionMessages).sort()).toStrictEqual(
      [...reasons].sort(),
    );
    const messages = reasons.map(patternPasteRejectionMessage);
    expect(new Set(messages).size).toBe(reasons.length);
    expect(patternPasteRejectionMessage('no-steps')).toBe(
      "We couldn't find any steps in that text. Make sure the rounds or rows are included and try again.",
    );
  });

  it('says how many sections and steps were found', () => {
    expect(pasteFoundLabel(3, 42)).toBe('Found 3 sections and 42 steps.');
    expect(pasteFoundLabel(1, 42)).toBe('Found 42 steps.');
    expect(pasteFoundLabel(1, 1)).toBe('Found 1 step.');
    expect(pasteFoundLabel(2, 1)).toBe('Found 2 sections and 1 step.');
  });

  it('says how many sections and steps will be kept once some are removed', () => {
    expect(pasteKeepingLabel(3, 13)).toBe('Keeping 3 sections and 13 steps.');
    expect(pasteKeepingLabel(1, 13)).toBe('Keeping 13 steps.');
    expect(pasteKeepingLabel(1, 1)).toBe('Keeping 1 step.');
    expect(pasteKeepingLabel(2, 1)).toBe('Keeping 2 sections and 1 step.');
  });
});
