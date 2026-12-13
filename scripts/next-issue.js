#!/usr/bin/env node
/**
 * Lists open issues in the order the workflow takes them: `data-safety` first
 * (docs/runbooks/data-safety-lane.md §3), then `flake` (docs/runbooks/flake-lane.md
 * §3), then every other open issue, oldest first within each group. An issue with
 * both labels is listed as `data-safety`. It orders nothing else: which other
 * issue goes next is still the orchestrator's and the owner's call.
 *
 * #91 (a pattern's details written onto another pattern) waited 11 days behind
 * feature work, and #92 (a test that failed at random) failed four checks over
 * 13 days before the owner was asked. The order is printed, so it does not
 * depend on anyone remembering the lanes.
 *
 * Usage: node scripts/next-issue.js   (needs `gh`)
 */

const { execFileSync } = require('node:child_process');

const REPO = 'ciaran-slow/MellowMaker';

/** Lanes in the order they are taken; an issue goes in the first one it is labelled with. */
const LANES = ['data-safety', 'flake'];

function lane(issue) {
  return LANES.find((name) => issue.labels.some((label) => label.name === name)) ?? 'other';
}

function rank(issue) {
  const index = LANES.indexOf(lane(issue));

  return index === -1 ? LANES.length : index;
}

/** Issues sorted by lane, then by number (oldest first). Does not mutate. */
function order(issues) {
  return [...issues].sort((a, b) => rank(a) - rank(b) || a.number - b.number);
}

function format(issue) {
  return `#${issue.number}\t${lane(issue)}\t${issue.title}`;
}

if (require.main === module) {
  const issues = JSON.parse(
    execFileSync(
      'gh',
      ['issue', 'list', '--repo', REPO, '--state', 'open', '--limit', '500', '--json', 'number,title,labels'],
      { encoding: 'utf8' },
    ),
  );
  console.log(order(issues).map(format).join('\n'));
}

module.exports = { order, format };
