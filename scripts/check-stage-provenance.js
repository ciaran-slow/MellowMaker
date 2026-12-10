#!/usr/bin/env node
/**
 * Stage-independence check for the per-issue workflow (plan -> build -> verify).
 *
 * Issue #14 ran plan, build, verify and the blocker fix in a single
 * conversation, and the PR body claimed a builder model that could not be true
 * because the session model had been switched immediately before the build. No
 * gate noticed either fact. This script turns the independence claim into
 * something checkable: it reads the provenance blocks each stage is required to
 * post (see docs/runbooks/stage-independence.md) and fails when a stage did not
 * declare its context, declared a shared one, or claimed a model id while also
 * admitting the session model was switched.
 *
 * A `type: decision` issue runs the same stages under the names frame / record /
 * verify (docs/runbooks/decision-issues.md); those names are accepted aliases.
 *
 * Usage: node scripts/check-stage-provenance.js <issue> [<pr>]
 *        node scripts/check-stage-provenance.js <issue>:<pr> [<issue>:<pr> ...]
 *
 * The second form is the merge gate (docs/runbooks/stage-independence.md §3):
 * one run over every issue/PR an integration PR carries. #103 merged six PRs
 * under a body saying each had "its own plan, build and verify records"; #87's
 * verify had been held and was found missing only by chance, and #85 had no
 * stage records at all.
 *
 * Requires the GitHub CLI, and network access, so it is deliberately NOT part
 * of `npm run lint` or `npm run test:ci`: a green build must never be mistaken
 * for a validated independence claim.
 */

const { execFileSync } = require('node:child_process');

const REPO = 'ciaran-slow/MellowMaker';
const STAGES = ['plan', 'build', 'verify'];

/**
 * Stages that may declare provenance but are not required to have posted an
 * artifact. `retro` closes the cycle *after* the PR merges, and it sometimes has
 * to post on the issue itself — #46's AC5 said the go/no-go had to be "posted on
 * the issue", and the retro was the stage that put it there. Such a comment must
 * be able to say which stage wrote it; without this the script would read
 * `stage: retro` as an unrecognised stage and report the retro's own honesty as
 * a problem. It is not added to STAGES because a cycle mid-flight has no retro
 * yet, and a missing one is not an independence defect.
 */
const OPTIONAL_STAGES = ['retro'];
const KNOWN_STAGES = [...STAGES, ...OPTIONAL_STAGES];

/** The decision-issue names carry the same independence obligation, so they
 * resolve onto the canonical stage rather than getting a second script. */
const STAGE_ALIASES = { frame: 'plan', record: 'build' };

/** How a missing stage is named, so a decision issue's report is not confusing. */
const MISSING_LABEL = {
  plan: 'plan (or `frame`)',
  build: 'build (or `record`)',
  verify: 'verify',
};

function gh(args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

/**
 * Parse every `Stage-Provenance:` block in a body. The block is a header line
 * followed by indented `key: value` lines; parsing stops at the first line that
 * is not one of those, so surrounding prose is ignored.
 */
function parseBlocks(body, source) {
  const blocks = [];
  const lines = String(body ?? '').split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    if (!/^\s*(?:[#*>\-`]*\s*)?Stage-Provenance\s*:?\s*$/i.test(lines[i])) {
      continue;
    }

    const fields = {};
    for (let j = i + 1; j < lines.length; j += 1) {
      const match = /^\s*[-*]?\s*([a-z-]+)\s*:\s*(.+?)\s*$/i.exec(lines[j]);
      if (!match) {
        if (/^\s*(?:```)?\s*$/.test(lines[j])) {
          continue;
        }
        break;
      }
      fields[match[1].toLowerCase()] = match[2].replace(/[`*]/g, '').trim();
    }

    if (Object.keys(fields).length > 0) {
      blocks.push({ source, fields });
    }
  }

  return blocks;
}

function collect(issue, pr) {
  const blocks = [];

  const issueJson = JSON.parse(
    gh(['issue', 'view', String(issue), '--repo', REPO, '--json', 'comments']),
  );
  for (const comment of issueJson.comments ?? []) {
    blocks.push(...parseBlocks(comment.body, `issue #${issue} comment`));
  }

  if (pr) {
    const prJson = JSON.parse(
      gh(['pr', 'view', String(pr), '--repo', REPO, '--json', 'body,reviews']),
    );
    blocks.push(...parseBlocks(prJson.body, `PR #${pr} body`));
    for (const review of prJson.reviews ?? []) {
      blocks.push(...parseBlocks(review.body, `PR #${pr} review`));
    }
  }

  return blocks;
}

/**
 * The stages a block's `prior-stages-in-this-context` names other than its own.
 * A context that continued its own stage — the builder running a fix loop, the
 * first reviewer re-verifying that loop — is still fresh and writes its own
 * stage there (#87, #118). Naming any other stage means the context is shared.
 * Parenthesised notes are ignored, so "none (the same verify context …)" reads
 * as "none".
 */
function otherPriorStages(stage, value) {
  const listed = String(value ?? '')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .split(/[\s,;/]+|\band\b/)
    .map((token) => STAGE_ALIASES[token] ?? token)
    .filter((token) => KNOWN_STAGES.includes(token));
  return [...new Set(listed)].filter((token) => token !== stage);
}

/**
 * Judge a set of parsed blocks. Split out from `main` so the parsing and the
 * rules are testable without the network (`tests/stageProvenance.test.js`).
 */
function evaluate(blocks) {
  const problems = [];
  const warnings = [];

  const seen = new Map();
  for (const block of blocks) {
    const declared = (block.fields.stage ?? '').toLowerCase();
    const stage = STAGE_ALIASES[declared] ?? declared;
    if (!KNOWN_STAGES.includes(stage)) {
      problems.push(
        `${block.source}: provenance block has no recognised \`stage\` (got "${block.fields.stage ?? ''}")`,
      );
      continue;
    }
    seen.set(stage, block);

    const context = (block.fields.context ?? '').toLowerCase();
    if (context === 'shared') {
      problems.push(
        `${declared}: ran in a SHARED context (prior stages: ${block.fields['prior-stages-in-this-context'] ?? 'unstated'}) — not the independent pass the workflow intends`,
      );
    } else if (context !== 'fresh') {
      problems.push(`${declared}: \`context\` must be \`fresh\` or \`shared\` (got "${block.fields.context ?? ''}")`);
    } else {
      const others = otherPriorStages(stage, block.fields['prior-stages-in-this-context']);
      if (others.length > 0) {
        problems.push(
          `${declared}: declares \`context: fresh\` but lists another stage (${others.join(', ')}) in \`prior-stages-in-this-context\` — a context that ran another stage of this issue is \`shared\``,
        );
      }
    }

    const model = (block.fields.model ?? '').toLowerCase();
    const switched = (block.fields['model-switched-mid-session'] ?? '').toLowerCase();
    if (!model) {
      problems.push(`${declared}: no \`model\` recorded`);
    } else if (switched !== 'no' && model !== 'unverifiable') {
      problems.push(
        `${declared}: claims model "${block.fields.model}" while \`model-switched-mid-session\` is "${block.fields['model-switched-mid-session'] ?? 'unstated'}" — a switched or unstated session must record \`model: unverifiable\``,
      );
    }
  }

  for (const stage of STAGES) {
    if (!seen.has(stage)) {
      problems.push(`${MISSING_LABEL[stage]}: no Stage-Provenance block found in any posted artifact`);
    }
  }

  const models = [...seen.entries()]
    .map(([stage, block]) => [stage, (block.fields.model ?? '').toLowerCase()])
    .filter(([, model]) => model && model !== 'unverifiable');
  const buildModel = models.find(([stage]) => stage === 'build');
  const verifyModel = models.find(([stage]) => stage === 'verify');
  if (buildModel && verifyModel && buildModel[1] === verifyModel[1]) {
    warnings.push(
      `build and verify both ran on "${buildModel[1]}" — allowed, but a different model for verify is preferred`,
    );
  }

  return { problems, warnings };
}

/**
 * Read the command line into `{ issue, pr }` targets. `<issue> [<pr>]` is the
 * original single-issue form; any argument containing `:` switches to the
 * merge-gate form, where every argument must be `<issue>:<pr>` — a merge
 * always has a PR — so `80:87 73 88` cannot be silently read as three issues.
 * Returns `null` for anything else.
 */
function parseTargets(args) {
  const isNumber = (value) => /^\d+$/.test(value);
  if (args.length === 0) {
    return null;
  }
  if (!args.some((arg) => arg.includes(':'))) {
    if (args.length > 2 || !args.every(isNumber)) {
      return null;
    }
    return [{ issue: args[0], pr: args[1] }];
  }
  const targets = [];
  for (const arg of args) {
    const [issue, pr, extra] = arg.split(':');
    if (extra !== undefined || !isNumber(issue) || pr === undefined || !isNumber(pr)) {
      return null;
    }
    targets.push({ issue, pr });
  }
  return targets;
}

function main() {
  const targets = parseTargets(process.argv.slice(2));

  if (!targets) {
    console.error(
      'usage: node scripts/check-stage-provenance.js <issue> [<pr>]\n' +
        '       node scripts/check-stage-provenance.js <issue>:<pr> [<issue>:<pr> ...]',
    );
    process.exit(2);
  }

  let failed = 0;
  for (const { issue, pr } of targets) {
    const label = pr ? `issue #${issue} / PR #${pr}` : `issue #${issue}`;
    const { problems, warnings } = evaluate(collect(issue, pr));

    for (const warning of warnings) {
      console.log(`warning (${label}): ${warning}`);
    }

    if (problems.length > 0) {
      failed += 1;
      console.error(`Stage independence: ${problems.length} problem(s) for ${label}:`);
      for (const problem of problems) {
        console.error(`  - ${problem}`);
      }
    } else {
      console.log(
        `Stage independence: every stage of ${label} declared a fresh context with a consistent model record.`,
      );
    }
  }

  if (failed > 0) {
    console.error(
      `${failed} of ${targets.length} target(s) failed. Do not merge on them. See docs/runbooks/stage-independence.md.`,
    );
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  parseBlocks,
  evaluate,
  parseTargets,
  STAGES,
  OPTIONAL_STAGES,
  KNOWN_STAGES,
  STAGE_ALIASES,
};
