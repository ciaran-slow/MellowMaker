#!/usr/bin/env node
/**
 * Lists open issues in the order the workflow takes them: `data-safety` first
 * (docs/runbooks/data-safety-lane.md §3), then every other open issue, oldest
 * first within each group. It orders nothing else: which other issue goes next
 * is still the orchestrator's and the owner's call.
 *
 * #91 (a pattern's details written onto another pattern) waited 11 days behind
 * feature work. The order is printed, so it does not depend on anyone
 * remembering the lane.
 *
 * Usage: node scripts/next-issue.js   (needs `gh`)
 */

const { execFileSync } = require('node:child_process');

const REPO = 'ciaran-slow/MellowMaker';

function rank(issue) {
  return issue.labels.some((label) => label.name === 'data-safety') ? 0 : 1;
}

/** Issues sorted by lane, then by number (oldest first). Does not mutate. */
function order(issues) {
  return [...issues].sort((a, b) => rank(a) - rank(b) || a.number - b.number);
}

function format(issue) {
  const lane = rank(issue) === 0 ? 'data-safety' : 'other';

  return `#${issue.number}\t${lane}\t${issue.title}`;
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
