import { readFileSync } from 'node:fs';
import path from 'node:path';

type Step = { number: number; tag: string; text: string };

// A CommonJS repo script, like `check-stage-provenance.js`, not app source.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { acSteps, question } = require('../scripts/device-question.js') as {
  acSteps: (markdown: string) => Step[];
  question: (entries: { name: string; steps: Step[] }[]) => string;
};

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
      { number: 1, tag: 'AC1', text: 'Open A, then B.' },
      { number: 3, tag: 'AC2', text: 'Last step.' },
    ]);
  });

  it('the printed question names every step by number and asks per step', () => {
    const text = question([{ name: '091-issue-91', steps: acSteps(entry91) }]);

    expect(text).toContain('091-issue-91 — required steps 1, 2, 3:');
    expect(text).toContain('  2. [AC2] In Bravo');
    expect(text).toContain('For each numbered step above');
  });
});
