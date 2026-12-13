# The flake lane

Owner decision of 2026-12-14, recorded on #92
(https://github.com/ciaran-slow/MellowMaker/issues/92#issuecomment-7682031581).
It came from the #92 retro's Q1, option A
(https://github.com/ciaran-slow/MellowMaker/issues/92#issuecomment-7680881064):
#92's viewer tests failed at random in four checks over 13 days before the owner
was asked about them.

It mirrors the data-safety lane (`data-safety-lane.md`, #129): a label, a place
in the printed order, and nothing else changed.

## 1. Definition

A **`flake`** issue is a test or check that **fails at random**: it fails, and
passes again on the same commit with no change.
- In scope: a Jest case, a CI job or another gate that has failed and then passed
  on the same commit.
- Not in scope: a check that fails every time, which is an ordinary failure; and
  the render/`findBy` timeouts of a parallel `npm test` under CPU contention,
  which the build and verify skills already settle by re-running `test:ci`.

## 2. Who labels

The stage that hits the failure (plan, build or verify), or the orchestrating
session, applies the `flake` label when the issue is filed. There is no prior ask.

## 3. Order

`node scripts/next-issue.js` lists open `flake` issues **right after `data-safety`
issues** and before every other open issue, oldest first within each group. An
issue with both labels is listed as `data-safety`, and that lane's rules apply.

## 4. Each failure is linked on its issue

**Any stage that hits a flaky failure adds the failed run's link to that issue**
as a comment: the CI run URL, the commit, and the failing test or job. For a local
run, give the command, the commit and the failing test instead.

If no open issue covers the failure yet, file one with the `flake` label, the run
link and the failing test's name. The issue then holds every failure, so how
often it fails is read from the issue, not from anyone's memory.

## 5. Merge evidence: unchanged

The lane changes the order and adds the link. It does not change what a gate
needs to pass (build skill §7, verify skill §2).
