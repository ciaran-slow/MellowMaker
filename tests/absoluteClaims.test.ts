/**
 * @jest-environment node
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

type Hit = { file: string; line: number; words: string[]; text: string };

// A CommonJS repo script, like `check-stage-provenance.js`, not app source.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ABSOLUTE_WORDS, absoluteClaims, inScope, report, sourceProse } = require('../scripts/absolute-claims.js') as {
  ABSOLUTE_WORDS: string[];
  absoluteClaims: (diffText: string) => Hit[];
  inScope: (file: string) => boolean;
  report: (hits: Hit[]) => string;
  sourceProse: (text: string) => string[];
};

function diffOf(file: string, hunkHeader: string, lines: string[]): string {
  return [
    `diff --git a/${file} b/${file}`,
    'index 1111111..2222222 100644',
    `--- a/${file}`,
    `+++ b/${file}`,
    hunkHeader,
    ...lines,
  ].join('\n');
}

/**
 * Issue #111 retro. PR #124's fix loop 3 wrote "its only request carrying device
 * or install data is the launch-time update check" into PRD0 decision 7 and
 * architecture §16 while fixing another absolute sentence; the fourth review
 * found it false. `scripts/absolute-claims.js` lists the absolute words a diff
 * adds to the product documents, so the stage that wrote them checks each one.
 */
describe('scripts/absolute-claims.js', () => {
  it("lists fix loop 3's false clause from PR #124's own diff of docs/prd0.md", () => {
    // `git diff -U0 59cd559 e3c798e -- docs/prd0.md`, the decision-7 hunk, verbatim.
    const diff = diffOf('docs/prd0.md', '@@ -297,3 +297,5 @@ These decisions should be resolved in the issue that first implements them:', [
      '-   reporting, or telemetry in PRD0** — no maker content leaves the device; the',
      '-   launch-time update check is the stated exception (`docs/architecture.md` §12;',
      '-   NFR-13).',
      '+   reporting, or telemetry in PRD0** — the app itself sends no maker content',
      '+   anywhere, and its only request carrying device or install data is the',
      '+   launch-time update check; the phone\'s own backup, under the maker\'s settings,',
      '+   can copy the app\'s data to the maker\'s account or computer',
      '+   (`docs/architecture.md` §12; NFR-13).',
    ]);

    expect(absoluteClaims(diff)).toStrictEqual([
      {
        file: 'docs/prd0.md',
        line: 298,
        words: ['only'],
        text: 'anywhere, and its only request carrying device or install data is the',
      },
    ]);
  });

  it('finds every listed word and phrase as a whole word, in any case', () => {
    const added = ABSOLUTE_WORDS.map((word) => `+A sentence with ${word.toUpperCase()} in it.`);
    const hits = absoluteClaims(diffOf('README.md', `@@ -1,0 +1,${added.length} @@`, added));

    expect(hits.map((hit) => hit.words)).toStrictEqual(ABSOLUTE_WORDS.map((word) => [word]));
    expect(hits.map((hit) => hit.line)).toStrictEqual(ABSOLUTE_WORDS.map((_, index) => 1 + index));
  });

  it('matches a phrase across a run of spaces, and reports each word once per line', () => {
    const hits = absoluteClaims(
      diffOf('docs/architecture.md', '@@ -10,0 +11 @@', ['+Nothing leaves   the device, nothing at all.']),
    );

    expect(hits).toStrictEqual([
      {
        file: 'docs/architecture.md',
        line: 11,
        words: ['nothing', 'leaves the device'],
        text: 'Nothing leaves   the device, nothing at all.',
      },
    ]);
  });

  it('ignores removed and context lines, words inside longer words, and lines with no listed word', () => {
    const hits = absoluteClaims(
      diffOf('README.md', '@@ -5,3 +5,3 @@', [
        '-It only reads the title.',
        ' It never fetches a transcript.',
        '+Everyone singled out the nothingness, everywhere.',
        '+The app reads the public title and thumbnail.',
      ]),
    );

    expect(hits).toStrictEqual([]);
  });

  it('counts new-file line numbers past context and removed lines, across hunks and files', () => {
    const diff = [
      diffOf('README.md', '@@ -3,4 +3,4 @@', [' context', '-removed', '+added, never mind', ' context']),
      '@@ -40 +40,2 @@',
      '-old',
      '+first',
      '+second, exactly',
      diffOf('docs/prd0.md', '@@ -7,0 +8 @@', ['+++ a line of the file that always starts with two pluses']),
    ].join('\n');

    expect(absoluteClaims(diff).map((hit) => [hit.file, hit.line, hit.words])).toStrictEqual([
      ['README.md', 4, ['never']],
      ['README.md', 41, ['exactly']],
      ['docs/prd0.md', 8, ['always']],
    ]);
  });

  it('scans README.md, top-level docs, deferred-smoke entries and src/ source; not other runbooks, skills or tests', () => {
    expect(
      [
        'README.md',
        'docs/architecture.md',
        'docs/prd0.md',
        'docs/vision.md',
        'docs/runbooks/deferred-smokes/111-issue-111.md',
        'src/app/index.tsx',
        'src/features/patterns/presentation/patternPasteLabels.ts',
      ].map(inScope),
    ).toStrictEqual([true, true, true, true, true, true, true]);
    expect(
      [
        'docs/runbooks/test-debt.md',
        'docs/runbooks/smoke-verification.md',
        '.claude/skills/build/SKILL.md',
        'tests/analyticsAbsent.test.ts',
        'src/assets/readme.md',
        'notes/README.md',
      ].map(inScope),
    ).toStrictEqual([false, false, false, false, false, false]);

    const outOfScope = absoluteClaims(
      diffOf('docs/runbooks/test-debt.md', '@@ -1,0 +1 @@', ['+Never merge without this.']),
    );
    expect(outOfScope).toStrictEqual([]);
  });

  /**
   * Issue #132 retro. PR #138's plan said the paste screen's line was "never
   * focusable or announced on its own"; the build copied it into the entry with
   * no evidence label, and the first review found React Native's `Text.js` makes
   * a `<Text>` a VoiceOver element on iOS. The entry was out of scope, so the
   * build's own run of this script listed nothing.
   */
  it("lists PR #138's false screen-reader sentence from its deferred-smoke entry", () => {
    // Commit d6b1356, `docs/runbooks/deferred-smokes/132-issue-132.md` lines 26-27, verbatim.
    const diff = diffOf('docs/runbooks/deferred-smokes/132-issue-132.md', '@@ -0,0 +26,2 @@', [
      '+- **Screen reader:** the line is static text, never focusable or announced on its',
      '+  own, and no role or label changes, so there is no VoiceOver or TalkBack step.',
    ]);

    expect(absoluteClaims(diff)).toStrictEqual([
      {
        file: 'docs/runbooks/deferred-smokes/132-issue-132.md',
        line: 26,
        words: ['never'],
        text: '- **Screen reader:** the line is static text, never focusable or announced on its',
      },
    ]);
  });

  /**
   * Issue #132 retro. Both reviews of PR #138 found that a second sentence
   * beside the narrowed line (`<Text>Nothing ever leaves your phone.</Text>`,
   * the first review's V5) kept every test green and was listed by nothing.
   */
  it("lists the paste screen's line from PR #138's own diff, and a planted sentence beside it", () => {
    // Commit 3ff1807's hunk of `PastePatternScreen.tsx`, verbatim, plus V5 (line 105).
    const diff = diffOf(
      'src/features/patterns/presentation/PastePatternScreen.tsx',
      '@@ -99,8 +99,9 @@ export function PastePatternScreen() {',
      [
        '         Paste a pattern',
        '       </Text>',
        '       <Text className="text-label text-ink opacity-70">',
        '-        MellowMaker reads this text on your phone. Nothing is sent anywhere, and',
        '-        only what you keep is saved.',
        '+        MellowMaker reads this text on your phone and doesn&apos;t send it',
        '+        anywhere. Only what you keep is saved.',
        '       </Text>',
        '+      <Text>Nothing ever leaves your phone.</Text>',
        ' ',
        '       {/*',
      ],
    );

    expect(absoluteClaims(diff).map((hit) => [hit.line, hit.words, hit.text])).toStrictEqual([
      [103, ['only'], 'anywhere. Only what you keep is saved.'],
      [105, ['nothing'], '<Text>Nothing ever leaves your phone.</Text>'],
    ]);
  });

  it("reads a source line's strings, JSX text and lines of text, not its code", () => {
    expect(sourceProse("  title: 'Only the steps you keep',")).toStrictEqual(['Only the steps you keep']);
    expect(sourceProse(`    : "We couldn't save that pattern. Nothing was saved.";`)).toStrictEqual([
      "We couldn't save that pattern. Nothing was saved.",
    ]);
    expect(sourceProse('        Tap "Save" to keep only these steps.')).toStrictEqual([
      'Tap Save to keep only these steps.',
    ]);
    for (const code of [
      '  return items.every((item) => item.done);',
      '  | never',
      '      pointerEvents="none"',
      "  kind: 'none',",
      "  case 'none':",
      '  const only = steps.length === 1;',
      '  // only the first section is shown',
      '   * never called twice',
      '  if (isReady) {',
    ]) {
      expect([code, sourceProse(code)]).toStrictEqual([code, []]);
    }
  });

  it('skips block comments in source, including one opened on an unchanged line', () => {
    const diff = diffOf('src/features/patterns/presentation/PatternViewerScreen.tsx', '@@ -10,4 +10,7 @@', [
      '       {/*',
      '         The policy lives in the hook.',
      '+        It may only name the last measured row, and',
      '+        every row reaches it. */}',
      '+      <Text>Your pattern is saved on this device. Nothing was changed.</Text>',
      '+      /* never inline */ <Text>Only this line counts.</Text>',
      '       </View>',
    ]);

    expect(absoluteClaims(diff).map((hit) => [hit.line, hit.words])).toStrictEqual([
      [14, ['nothing']],
      [15, ['only']],
    ]);
  });

  /**
   * Issue #92 retro. PR #143's build ran the script, which listed
   * `docs/architecture.md`'s "a case that assumes it did not goes red on every
   * run". The build labelled it with the two cases where it held; the first
   * review found `main`'s T12, where it did not. The footer says what evidence
   * for an absolute word has to cover, where the hits are read.
   */
  it('ends its report with what evidence for an absolute word has to cover', () => {
    const hit = { file: 'docs/architecture.md', line: 2354, words: ['every'], text: 'goes red on every run.' };
    const lines = report([hit]).split('\n');

    expect(lines).toStrictEqual([
      'docs/architecture.md:2354: [every] goes red on every run.',
      '1 added line(s) with an absolute word. For each, name its evidence (build skill §8) or narrow it.',
      'Evidence covers the whole set the word names; a case where the claim holds is an example, not evidence.',
    ]);
    // Printed with no hits too, so the line is never missing from a run.
    expect(report([]).split('\n')).toHaveLength(2);
  });

  it('exits 2 with a usage line when no range is given', () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../scripts/absolute-claims.js')], {
      encoding: 'utf8',
    });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Usage: node scripts/absolute-claims.js <git diff range>');
  });
});
