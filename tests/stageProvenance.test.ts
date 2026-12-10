type Block = { source: string; fields: Record<string, string> };

// The checker is a CommonJS repo script (it shells out to `gh`), not app source.
type Commit = { sha: string; parents: number; headline: string };
type After = { verified: string; changes: Commit[]; merges: number } | null;

const { parseBlocks, evaluate, parseTargets, afterLastVerify, unreviewedWarning } =
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('../scripts/check-stage-provenance.js') as {
  afterLastVerify: (reviews: { body: string; commitOid?: string }[], commits: Commit[]) => After;
  unreviewedWarning: (after: After) => string | null;
  parseBlocks: (body: string, source: string) => Block[];
  evaluate: (blocks: Block[]) => { problems: string[]; warnings: string[] };
  parseTargets: (args: string[]) => { issue: string; pr?: string }[] | null;
};

/**
 * Issue #14 retro: plan, build, verify and the blocker fix all ran in one
 * conversation, and the PR body named a builder model that had been switched
 * out immediately before the build. `scripts/check-stage-provenance.js` turns
 * that claim into a checkable record; these cases pin the two things that would
 * otherwise rot silently — the block parser and the rules that decide a run is
 * not independent. A guard that mis-parses is worse than no guard, because it
 * reports "independent" for artifacts it never read.
 */

const block = (fields: Record<string, string>) =>
  ['Stage-Provenance:', ...Object.entries(fields).map(([k, v]) => `  ${k}: ${v}`)].join('\n');

const fresh = (stage: string, model: string) =>
  block({
    stage,
    context: 'fresh',
    'prior-stages-in-this-context': 'none',
    model,
    'model-switched-mid-session': 'no',
  });

const problemsFor = (bodies: string[]) =>
  evaluate(bodies.flatMap((body, i) => parseBlocks(body, `source ${i}`))).problems;

describe('stage-provenance parsing', () => {
  it('reads the fields out of a block surrounded by prose and a fence', () => {
    const body = ['## Builder', '', '```', fresh('build', 'claude-opus-5'), '```', '', 'Trailing prose.'].join(
      '\n',
    );

    expect(parseBlocks(body, 'PR body')).toStrictEqual([
      {
        source: 'PR body',
        fields: {
          stage: 'build',
          context: 'fresh',
          'prior-stages-in-this-context': 'none',
          model: 'claude-opus-5',
          'model-switched-mid-session': 'no',
        },
      },
    ]);
  });

  it('reads a block written as a markdown list with backticked values', () => {
    const body = [
      'Stage-Provenance:',
      '- stage: `verify`',
      '- context: `fresh`',
      '- prior-stages-in-this-context: `none`',
      '- model: `claude-fable-5-1`',
      '- model-switched-mid-session: `no`',
    ].join('\n');

    expect(parseBlocks(body, 'review')[0]?.fields).toStrictEqual({
      stage: 'verify',
      context: 'fresh',
      'prior-stages-in-this-context': 'none',
      model: 'claude-fable-5-1',
      'model-switched-mid-session': 'no',
    });
  });

  it('finds no block in a body that merely mentions the workflow', () => {
    expect(parseBlocks('Plan, build and verify all ran here. model: opus', 'x')).toStrictEqual([]);
  });
});

describe('stage-independence rules', () => {
  it('accepts three fresh stages with distinct models', () => {
    const result = evaluate(
      [fresh('plan', 'model-a'), fresh('build', 'model-b'), fresh('verify', 'model-c')].flatMap(
        (body, i) => parseBlocks(body, `source ${i}`),
      ),
    );

    expect(result.problems).toStrictEqual([]);
    expect(result.warnings).toStrictEqual([]);
  });

  it('flags a missing stage rather than passing on the stages present', () => {
    expect(problemsFor([fresh('plan', 'model-a'), fresh('build', 'model-b')])).toStrictEqual([
      'verify: no Stage-Provenance block found in any posted artifact',
    ]);
  });

  it('fails the #14 shape: every stage in one shared context', () => {
    const shared = (stage: string) =>
      block({
        stage,
        context: 'shared',
        'prior-stages-in-this-context': 'plan, build',
        model: 'unverifiable',
        'model-switched-mid-session': 'yes',
      });

    const problems = problemsFor([shared('plan'), shared('build'), shared('verify')]);

    expect(problems).toHaveLength(3);
    expect(problems.every((p) => p.includes('SHARED context'))).toBe(true);
  });

  // Issue #86 retro: the first reviewer re-verifying a fix loop (#87, #101,
  // #102, #118, #122) is a fresh context that continued its own stage. It
  // writes its own stage in `prior-stages-in-this-context`; naming another
  // stage while claiming `fresh` is a shared context mislabelled.
  const priorStages = (stage: string, prior: string) =>
    block({
      stage,
      context: 'fresh',
      'prior-stages-in-this-context': prior,
      model: `model-${stage}`,
      'model-switched-mid-session': 'no',
    });

  it('accepts a fresh context that continued only its own stage (a re-verify, a fix loop)', () => {
    expect(
      problemsFor([
        fresh('plan', 'model-a'),
        priorStages('build', 'build'),
        fresh('verify', 'model-c'),
        priorStages('verify', 'verify (the first review of this PR; no plan or build)'),
        priorStages('verify', 'none (the same verify context as the first review)'),
        priorStages('record', 'record'),
      ]),
    ).toStrictEqual([]);
  });

  it('fails a fresh context that lists another stage, alias or note notwithstanding', () => {
    expect(
      problemsFor([
        fresh('plan', 'model-a'),
        fresh('build', 'model-b'),
        priorStages('verify', 'build'),
        priorStages('verify', 'verify, frame (the framing)'),
        priorStages('build', 'plan and build'),
      ]),
    ).toStrictEqual([
      'verify: declares `context: fresh` but lists another stage (build) in `prior-stages-in-this-context` — a context that ran another stage of this issue is `shared`',
      'verify: declares `context: fresh` but lists another stage (plan) in `prior-stages-in-this-context` — a context that ran another stage of this issue is `shared`',
      'build: declares `context: fresh` but lists another stage (plan) in `prior-stages-in-this-context` — a context that ran another stage of this issue is `shared`',
    ]);
  });

  it('fails a model id claimed alongside a mid-session switch', () => {
    const claimed = block({
      stage: 'build',
      context: 'fresh',
      'prior-stages-in-this-context': 'none',
      model: 'claude-opus-5',
      'model-switched-mid-session': 'yes',
    });

    expect(
      problemsFor([fresh('plan', 'model-a'), claimed, fresh('verify', 'model-c')]),
    ).toStrictEqual([
      'build: claims model "claude-opus-5" while `model-switched-mid-session` is "yes" — a switched or unstated session must record `model: unverifiable`',
    ]);
  });

  it("accepts a `type: decision` issue's frame/record/verify names", () => {
    const result = evaluate(
      [fresh('frame', 'model-a'), fresh('record', 'model-b'), fresh('verify', 'model-c')].flatMap(
        (body, i) => parseBlocks(body, `source ${i}`),
      ),
    );

    expect(result.problems).toStrictEqual([]);
    expect(result.warnings).toStrictEqual([]);
  });

  it('accepts a retro block without requiring one, and still judges it', () => {
    // #46's AC5 said the go/no-go had to be "posted on the issue", so the retro
    // posted it — and that comment must be able to say which stage wrote it.
    const withRetro = evaluate(
      [
        fresh('plan', 'model-a'),
        fresh('build', 'model-b'),
        fresh('verify', 'model-c'),
        fresh('retro', 'model-d'),
      ].flatMap((body, i) => parseBlocks(body, `source ${i}`)),
    );

    expect(withRetro.problems).toStrictEqual([]);

    // Not required: a cycle mid-flight has no retro yet, and that is not a
    // defect.
    expect(
      problemsFor([fresh('plan', 'model-a'), fresh('build', 'model-b'), fresh('verify', 'model-c')]),
    ).toStrictEqual([]);

    // But a retro block is held to the same context and model rules.
    const sharedRetro = block({
      stage: 'retro',
      context: 'shared',
      'prior-stages-in-this-context': 'verify',
      model: 'unverifiable',
      'model-switched-mid-session': 'no',
    });

    expect(
      problemsFor([
        fresh('plan', 'model-a'),
        fresh('build', 'model-b'),
        fresh('verify', 'model-c'),
        sharedRetro,
      ]),
    ).toStrictEqual([
      'retro: ran in a SHARED context (prior stages: verify) — not the independent pass the workflow intends',
    ]);

    // And an actually unknown stage is still reported.
    expect(
      problemsFor([
        fresh('plan', 'model-a'),
        fresh('build', 'model-b'),
        fresh('verify', 'model-c'),
        fresh('triage', 'model-e'),
      ]),
    ).toStrictEqual([
      'source 3: provenance block has no recognised `stage` (got "triage")',
    ]);
  });

  it('names both spellings when a stage posted no block at all', () => {
    expect(problemsFor([fresh('record', 'model-b'), fresh('verify', 'model-c')])).toStrictEqual([
      'plan (or `frame`): no Stage-Provenance block found in any posted artifact',
    ]);
  });

  it('reports a decision stage under the name it declared, not the alias', () => {
    const shared = block({
      stage: 'record',
      context: 'shared',
      'prior-stages-in-this-context': 'frame',
      model: 'unverifiable',
      'model-switched-mid-session': 'no',
    });

    expect(problemsFor([fresh('frame', 'model-a'), shared, fresh('verify', 'model-c')])).toStrictEqual([
      'record: ran in a SHARED context (prior stages: frame) — not the independent pass the workflow intends',
    ]);
  });

  it('still warns when record and verify share a model', () => {
    expect(
      evaluate(
        [fresh('frame', 'model-a'), fresh('record', 'model-b'), fresh('verify', 'model-b')].flatMap(
          (body, i) => parseBlocks(body, `source ${i}`),
        ),
      ).warnings,
    ).toStrictEqual([
      'build and verify both ran on "model-b" — allowed, but a different model for verify is preferred',
    ]);
  });

  it('warns, without failing, when build and verify share a model', () => {
    const result = evaluate(
      [fresh('plan', 'model-a'), fresh('build', 'model-b'), fresh('verify', 'model-b')].flatMap(
        (body, i) => parseBlocks(body, `source ${i}`),
      ),
    );

    expect(result.problems).toStrictEqual([]);
    expect(result.warnings).toStrictEqual([
      'build and verify both ran on "model-b" — allowed, but a different model for verify is preferred',
    ]);
  });
});

/**
 * Issue #80 retro: #103 merged six PRs under a body saying each had its own
 * plan, build and verify records. #87's verify had been held for the owner's
 * art verdict and was found missing only by chance, and #85 had no stage
 * records at all. The merge gate is one run over every carried issue/PR, so the
 * argument parser must never read a pair list as something else.
 */
describe('stage-provenance targets (the merge gate)', () => {
  it('keeps the single-issue form: <issue> and <issue> <pr>', () => {
    expect(parseTargets(['80'])).toStrictEqual([{ issue: '80', pr: undefined }]);
    expect(parseTargets(['80', '87'])).toStrictEqual([{ issue: '80', pr: '87' }]);
  });

  it('reads every <issue>:<pr> pair of an integration PR, in order', () => {
    expect(parseTargets(['73:88', '79:83', '80:87', '81:84', '82:90'])).toStrictEqual([
      { issue: '73', pr: '88' },
      { issue: '79', pr: '83' },
      { issue: '80', pr: '87' },
      { issue: '81', pr: '84' },
      { issue: '82', pr: '90' },
    ]);
  });

  it('refuses a pair list mixed with bare numbers rather than guessing', () => {
    expect(parseTargets(['80:87', '73', '88'])).toBeNull();
  });

  it('refuses malformed input instead of checking nothing', () => {
    expect(parseTargets([])).toBeNull();
    expect(parseTargets(['80', '87', '88'])).toBeNull();
    expect(parseTargets(['80:87:1'])).toBeNull();
    expect(parseTargets(['80:pr'])).toBeNull();
    expect(parseTargets(['#80'])).toBeNull();
  });

  it('fails a carried PR whose verify never posted, though plan and build did', () => {
    // #87 as it stood on 2026-12-07 before its held verify ran.
    expect(problemsFor([fresh('plan', 'model-a'), fresh('build', 'model-b')])).toStrictEqual([
      'verify: no Stage-Provenance block found in any posted artifact',
    ]);
  });
});

/**
 * Issue #98 retro. PR #122 merged with a round of changes, three merges and a
 * record commit after its last verify review (at `f11af68`), and PR #118 with a
 * fix loop answering its last review's blocker; nothing reported either. The
 * merge gate now warns, listing what no review has read.
 */
describe('commits after the last verify review', () => {
  const commit = (sha: string, parents = 1): Commit => ({ sha, parents, headline: `${sha} work` });
  const commits = [commit('aaa1111'), commit('bbb2222'), commit('ccc3333', 2), commit('ddd4444')];
  const verifyAt = (sha: string) => ({ body: fresh('verify', 'model-v'), commitOid: sha });

  it('lists the non-merge commits after the last review that carries a verify block, and counts merges', () => {
    const reviews = [verifyAt('aaa1111'), verifyAt('bbb2222'), { body: 'a comment', commitOid: 'ddd4444' }];

    expect(afterLastVerify(reviews, commits)).toStrictEqual({
      verified: 'bbb2222',
      changes: [commit('ddd4444')],
      merges: 1,
    });
    expect(unreviewedWarning(afterLastVerify(reviews, commits))).toBe(
      '1 commit(s) and 1 merge(s) after the last verify review (at bbb2222) that no review has read: ' +
        'ddd4444 ddd4444 work. Say in the merge body why each needs no re-verify, or ask for one.',
    );
  });

  it('says nothing when the last verify review is on the head', () => {
    expect(unreviewedWarning(afterLastVerify([verifyAt('ddd4444')], commits))).toBeNull();
  });

  it('says nothing it cannot establish: no verify review, or a reviewed commit not in the list', () => {
    expect(afterLastVerify([{ body: fresh('build', 'model-b'), commitOid: 'aaa1111' }], commits)).toBeNull();
    expect(afterLastVerify([verifyAt('zzz9999')], commits)).toBeNull();
  });
});
