import { readFileSync } from 'node:fs';
import path from 'node:path';

type Step = { number: number; tag: string; tags?: string[]; text: string };
type Entry = {
  name: string;
  setup?: string | null;
  steps: Step[];
  asks?: Step[];
  infos?: number[];
};
type DeviceQuestion = {
  acSteps: (markdown: string) => Step[];
  askSteps: (markdown: string) => Step[];
  entryFromFile: (file: string) => Entry;
  question: (entries: Entry[]) => string;
  resultTemplate: (entries: Entry[], files: string[]) => string;
  setupText: (markdown: string) => string | null;
};

// A CommonJS repo script, like `check-stage-provenance.js`, not app source.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const deviceQuestion = require('../scripts/device-question.js') as DeviceQuestion;
const { acSteps, askSteps, entryFromFile, question, resultTemplate, setupText } = deviceQuestion;

/**
 * Issue #91 retro. The 2026-12-08 owner question paraphrased the batch's device
 * scripts and dropped #91's `[AC2]` step 2 and #86's `[AC1]` step 3, so each had
 * to be asked again. `scripts/device-question.js` prints the question from the
 * tags instead; these cases pin that it finds every `[AC]` step and nothing else.
 */
describe('scripts/device-question.js', () => {
  const entry91 = readFileSync(
    path.join(__dirname, '../docs/runbooks/deferred-smokes/091-issue-91.md'),
    'utf8',
  );

  it("finds every [AC] step of #91's script, including the step the paraphrase dropped", () => {
    const steps = acSteps(entry91);

    expect(steps.map((step) => [step.number, step.tag])).toStrictEqual([
      [1, 'AC1'],
      [2, 'AC2'],
      [3, 'AC3'],
    ]);
    // Wrapped lines are joined, so the step reaches the owner whole.
    expect(steps[1]?.text).toContain('add a step, move it up, delete it');
    expect(steps[1]?.text).toContain('Bravo is now `Bravo typed`');
  });

  it('ignores [info] steps and record lines that mention a tag, and ends a step at the next one', () => {
    const steps = acSteps(
      [
        '- `[AC2]` step 2 — **not reported.**',
        '',
        '1. `[AC1]` Open A,',
        '   then B.',
        '2. `[info]` A control.',
        '   still the control.',
        '3. `[AC2]` Last step.',
        '',
        'Prose after the list.',
      ].join('\n'),
    );

    expect(steps).toStrictEqual([
      { number: 1, tag: 'AC1', tags: ['AC1'], text: 'Open A, then B.' },
      { number: 3, tag: 'AC2', tags: ['AC2'], text: 'Last step.' },
    ]);
  });

  /**
   * Issue #98 retro: the question asked eight `[AC3]` steps and none of the
   * device-only observations open issues were waiting on (steps 11 and 13,
   * `[info]` then). An `[ask #<n>]` step is printed under its own heading.
   */
  it('finds [ask #<n>] steps apart from [AC] steps, and prints them under their own heading', () => {
    const markdown = [
      '1. `[AC1]` Required.',
      '2. `[info]` A control.',
      '3. `[ask #72]` Tap both buttons',
      '   in one go.',
      '4. `[AC1]` Required too.',
    ].join('\n');

    expect(acSteps(markdown).map((step) => step.number)).toStrictEqual([1, 4]);
    expect(askSteps(markdown)).toStrictEqual([
      { number: 3, tag: 'ask #72', tags: ['ask #72'], text: 'Tap both buttons in one go.' },
    ]);

    const text = question([
      { name: 'x', steps: acSteps(markdown), asks: askSteps(markdown) },
    ]);
    expect(text).toContain('x — required steps 1, 4:');
    expect(text).toContain('x — also asked, steps 3 (each answer decides the open issue named');
    expect(text).toContain('  3. [ask #72] Tap both buttons in one go.');
    expect(text).not.toContain('2. [info]');
    expect(text).toContain('For each "also asked" step');
  });

  it("#98's entry asks steps 11 (#105) and 13 (#72) after its eight [AC3] steps", () => {
    const entry98 = readFileSync(
      path.join(__dirname, '../docs/runbooks/deferred-smokes/098-issue-98.md'),
      'utf8',
    );

    expect(acSteps(entry98).map((step) => step.number)).toStrictEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(askSteps(entry98).map((step) => [step.number, step.tag])).toStrictEqual([
      [11, 'ask #105'],
      [13, 'ask #72'],
    ]);
  });

  /**
   * Issue #100 fix loop 1 (verify of PR #134, finding 3). #100's steps begin "In
   * Long Test Blanket…", a pattern the owner creates first; the how was in the
   * entry's `*Setup:*` paragraph, which is not a numbered step, so the printed
   * question never carried it.
   */
  it('reads a *Setup:* paragraph, wrapped lines joined, ending at a blank line or a step', () => {
    expect(
      setupText(
        ['Intro.', '', '*Setup:* Paste the text', '  from the link.', '1. `[AC1]` Go.'].join('\n'),
      ),
    ).toBe('Paste the text from the link.');
    expect(setupText(['*Setup:* Make A.', '', 'Not setup.'].join('\n'))).toBe('Make A.');
    expect(setupText('1. `[AC1]` Go.')).toBeNull();
  });

  /**
   * Issue #100 retro: three choices the re-verify of PR #134 found unpinned
   * (its mutations S7, S10, S11 survived).
   */
  it('takes the first *Setup:* paragraph, only at the start of a line, and names the first required step', () => {
    expect(setupText(['*Setup:* First.', '', '*Setup:* Second.'].join('\n'))).toBe('First.');
    expect(setupText('Prose that mentions *Setup:* mid-line.')).toBeNull();

    const steps = acSteps('3. `[AC1]` Go.');
    expect(question([{ name: 'x', setup: 'Make A.', steps }])).toContain(
      'x — setup, before step 3:',
    );
  });

  it("prints a step's second tag as a tag, not in backticks", () => {
    const [step] = acSteps('2. `[AC2]` `[AC5]` **Timed.** Count.');

    expect(step).toStrictEqual({ number: 2, tag: 'AC2', tags: ['AC2', 'AC5'], text: '**Timed.** Count.' });
    const text = question([{ name: 'x', steps: [step!] }]);
    expect(text).toContain('  2. [AC2] [AC5] **Timed.** Count.');
    expect(text).not.toContain('`');
  });

  it('asks for each phone model and OS version', () => {
    expect(question([{ name: 'x', steps: acSteps('1. `[AC1]` Go.') }])).toContain(
      'And for each phone: its model and OS version',
    );
  });

  /**
   * Issue #100 retro: the result comment was hand-written, with no phone model,
   * no iOS version and no "Records now stale" list.
   */
  it('--result-template quotes the question and leaves one answer line per asked step', () => {
    const entry = entryFromFile(
      path.join(__dirname, '../docs/runbooks/deferred-smokes/100-issue-100.md'),
    );
    const file = 'docs/runbooks/deferred-smokes/100-issue-100.md';
    const text = resultTemplate([entry], [file]);

    expect(text).toContain(question([entry]));
    expect(text).toContain(`\`node scripts/device-question.js ${file}\``);
    for (const line of [
      '- **iPhone:** <model>, iOS <version>',
      '- **Android:** <model>, Android <version>',
      '- 100-issue-100 step 2 `[AC2]` `[AC5]` — <answer, per phone>',
      '- 100-issue-100 step 10 `[ask #89]` — <answer, per phone>',
      '- **Not asked:** 100-issue-100 `[info]` 6, 7, 8, 9, 11, 12, 13, 14',
      'by URL; a decision with no URL was not made — ask',
      '- **Records now stale:**',
    ]) {
      expect(text).toContain(line);
    }
    expect(text.match(/— <answer, per phone>/g)).toHaveLength(6);
  });

  it('prints the setup ahead of the required steps, and nothing for an entry without one', () => {
    const steps = acSteps('1. `[AC1]` Go.');

    const text = question([{ name: 'x', setup: 'Make A.', steps }]);
    expect(text.split('\n').slice(0, 3)).toStrictEqual([
      'x — setup, before step 1:',
      '  Make A.',
      'x — required steps 1:',
    ]);
    expect(question([{ name: 'x', steps }])).not.toContain('setup');
  });

  it("#100's printed question says how to make Long Test Blanket and where to copy its text on a phone", () => {
    const entry = entryFromFile(
      path.join(__dirname, '../docs/runbooks/deferred-smokes/100-issue-100.md'),
    );
    const text = question([entry]);

    const setupAt = text.indexOf('100-issue-100 — setup, before step 1:');
    expect(setupAt).toBe(0);
    expect(text.indexOf('100-issue-100 — required steps 1, 2, 3, 4, 5:')).toBeGreaterThan(setupAt);
    expect(text).toContain('Patterns → New pattern → Paste a pattern');
    expect(text).toContain('"Long Test Blanket", 30 parts and 300 steps');
    // Issue #100 retro: PR #134 has merged, so the Setup names `main` only; the
    // branch URL would 404 once the branch is deleted.
    expect(text).toContain(
      'https://raw.githubusercontent.com/ciaran-slow/MellowMaker/main/tests/fixtures/pasted/long-test-blanket-300.txt',
    );
    expect(text).not.toContain('issue-100-restore-reaches-far-steps');
    expect(entry.asks?.map((step) => [step.number, step.tag])).toStrictEqual([[10, 'ask #89']]);
  });

  it('the printed question names every step by number and asks per step', () => {
    const text = question([{ name: '091-issue-91', steps: acSteps(entry91) }]);

    expect(text).toContain('091-issue-91 — required steps 1, 2, 3:');
    expect(text).toContain('  2. [AC2] In Bravo');
    expect(text).toContain('For each numbered step above');
  });
});
