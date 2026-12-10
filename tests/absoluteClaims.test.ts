/**
 * @jest-environment node
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';

type Hit = { file: string; line: number; words: string[]; text: string };

// A CommonJS repo script, like `check-stage-provenance.js`, not app source.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { ABSOLUTE_WORDS, absoluteClaims, inScope } = require('../scripts/absolute-claims.js') as {
  ABSOLUTE_WORDS: string[];
  absoluteClaims: (diffText: string) => Hit[];
  inScope: (file: string) => boolean;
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

  it('scans README.md and top-level docs only: runbooks, smoke entries, skills and code are out of scope', () => {
    expect(['README.md', 'docs/architecture.md', 'docs/prd0.md', 'docs/vision.md'].map(inScope)).toStrictEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(
      [
        'docs/runbooks/test-debt.md',
        'docs/runbooks/deferred-smokes/111-issue-111.md',
        '.claude/skills/build/SKILL.md',
        'src/app/index.tsx',
        'tests/analyticsAbsent.test.ts',
        'notes/README.md',
      ].map(inScope),
    ).toStrictEqual([false, false, false, false, false, false]);

    const outOfScope = absoluteClaims(
      diffOf('docs/runbooks/test-debt.md', '@@ -1,0 +1 @@', ['+Never merge without this.']),
    );
    expect(outOfScope).toStrictEqual([]);
  });

  it('exits 2 with a usage line when no range is given', () => {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../scripts/absolute-claims.js')], {
      encoding: 'utf8',
    });

    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Usage: node scripts/absolute-claims.js <git diff range>');
  });
});
