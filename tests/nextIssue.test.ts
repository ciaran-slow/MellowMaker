type Issue = { number: number; title: string; labels: { name: string }[] };

// A CommonJS repo script (it shells out to `gh`), like `check-stage-provenance.js`.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { order, format } = require('../scripts/next-issue.js') as {
  order: (issues: Issue[]) => Issue[];
  format: (issue: Issue) => string;
};

/**
 * Issue #129 (the data-safety lane, docs/runbooks/data-safety-lane.md §3): open
 * `data-safety` issues are listed before every other open issue, so the lane
 * does not depend on anyone remembering it.
 */
describe('scripts/next-issue.js', () => {
  const issue = (number: number, ...labels: string[]): Issue => ({
    number,
    title: `Issue ${number}`,
    labels: labels.map((name) => ({ name })),
  });

  it('puts data-safety issues first, oldest first within each group', () => {
    const input = [
      issue(72, 'bug'),
      issue(130, 'bug', 'data-safety'),
      issue(16, 'enhancement', 'prd0'),
      issue(91, 'data-safety'),
      issue(104, 'enhancement'),
    ];

    expect(order(input).map((each) => each.number)).toStrictEqual([91, 130, 16, 72, 104]);
    // Does not reorder the caller's array.
    expect(input.map((each) => each.number)).toStrictEqual([72, 130, 16, 91, 104]);
  });

  /**
   * Issue #92's retro, Q1 option A (docs/runbooks/flake-lane.md §3): `flake`
   * issues come right after `data-safety` and before every other open issue.
   */
  it('puts flake issues after data-safety and before the rest, oldest first within each group', () => {
    const input = [
      issue(16, 'enhancement'),
      issue(140, 'flake'),
      issue(130, 'data-safety'),
      issue(92, 'bug', 'flake'),
      issue(72, 'bug'),
      issue(150, 'data-safety'),
    ];

    expect(order(input).map((each) => each.number)).toStrictEqual([130, 150, 92, 140, 16, 72]);
  });

  it('sorts an issue with both labels as data-safety', () => {
    const input = [issue(10, 'flake'), issue(20, 'flake', 'data-safety'), issue(5, 'bug')];

    expect(order(input).map((each) => each.number)).toStrictEqual([20, 10, 5]);
    expect(format(issue(20, 'flake', 'data-safety'))).toBe('#20\tdata-safety\tIssue 20');
  });

  it('names the lane on each line', () => {
    expect(format(issue(91, 'bug', 'data-safety'))).toBe('#91\tdata-safety\tIssue 91');
    expect(format(issue(92, 'bug', 'flake'))).toBe('#92\tflake\tIssue 92');
    expect(format(issue(72, 'bug'))).toBe('#72\tother\tIssue 72');
  });
});
