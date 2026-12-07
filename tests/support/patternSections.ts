import type { PatternRepository } from '@/data/contracts/patternRepository';

/**
 * The id of a pattern's first section (issue #82). Every pattern has at least
 * one, and a pattern created or migrated without sections in mind has exactly
 * one, so suites that predate sections use this wherever they used to pass the
 * pattern id to a step write. Throws rather than returning `''`, so a missing
 * section fails loudly at the call site instead of as a later no-op.
 */
export function firstSectionId(
  patterns: PatternRepository,
  patternId: string,
): string {
  const section = patterns.getPatternWithSteps(patternId)?.sections[0];
  if (section === undefined) {
    throw new Error(`Pattern ${patternId} has no section.`);
  }

  return section.id;
}
