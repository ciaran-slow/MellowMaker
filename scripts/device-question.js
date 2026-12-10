#!/usr/bin/env node
/**
 * Prints the owner's device question from the `[AC<n>]` steps of one or more
 * deferred-smoke entries, verbatim and by step number.
 *
 * Issue #91 retro. On 2026-12-08 the owner was asked about the batch in
 * paraphrase ("The editor fix (PR #102): have you checked it on the phones? The
 * check was: …"). The paraphrase left out #91's `[AC2]` step 2 and #86's
 * `[AC1]` step 3, though both scripts were tagged per smoke-verification.md §3,
 * so "Passed on both phones" covered neither, and both had to be asked again the
 * next day. A question printed from the tags cannot drop a step.
 *
 * Issue #98 retro. The script printed only `[AC]` steps, so #98's eight `[AC3]`
 * steps, each a path Jest already proved on the same code, were asked one by
 * one, while the two observations only a phone can give, which open issues
 * were waiting on (step 11, the keyboard after Save details, #105's class; step
 * 13, Add step and Save details in one tick, #72), were `[info]` and never
 * asked. A step tagged `[ask #<n>]` is printed after the required steps, under
 * its own heading: it does not gate a criterion, and it is asked every time.
 *
 * Issue #100 fix loop 1. #100's script began "In Long Test Blanket…", a
 * 300-step pattern the owner had to create first, but the how was in the entry's
 * `*Setup:*` paragraph, which is not a numbered step, so the printed question
 * never said how to make it. An entry's `*Setup:*` paragraph is printed ahead of
 * its required steps.
 *
 * Usage: node scripts/device-question.js docs/runbooks/deferred-smokes/<entry>.md [...]
 * Exits 1 when an entry has no `[AC<n>]` step: tag the script first.
 */

const { readFileSync } = require('node:fs');
const path = require('node:path');

/** A numbered script step whose tag is `[AC<n>]`. */
const AC_STEP = /^\s*(\d+)\.\s+`\[(AC\d+)\]`\s*(.*)$/;
/**
 * A numbered script step whose tag is `[ask #<n>]`: an observation only a device
 * can give, whose answer an open issue `#<n>` is waiting on.
 */
const ASK_STEP = /^\s*(\d+)\.\s+`\[(ask #\d+)\]`\s*(.*)$/;
/** Any numbered step, tagged or not: it ends the previous step's text. */
const ANY_STEP = /^\s*\d+\.\s/;
/** The paragraph that says what to prepare before step 1. */
const SETUP = /^\s*\*Setup:\*\s*(.*)$/;

/**
 * Every `[AC<n>]` step in an entry, with its wrapped lines joined. Record lines
 * that mention a tag (`- \`[AC1]\` step 1 — passed …`) are not numbered steps
 * and are ignored.
 */
function acSteps(markdown) {
  return taggedSteps(markdown, AC_STEP);
}

/** Every `[ask #<n>]` step in an entry, parsed as `acSteps` parses `[AC]` steps. */
function askSteps(markdown) {
  return taggedSteps(markdown, ASK_STEP);
}

/**
 * The text of an entry's `*Setup:*` paragraph, wrapped lines joined, or `null`
 * when it has none. The paragraph ends at a blank line or a numbered step.
 */
function setupText(markdown) {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => SETUP.test(line));
  if (start === -1) {
    return null;
  }
  let text = SETUP.exec(lines[start])[1].trim();
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || ANY_STEP.test(line)) {
      break;
    }
    text = `${text} ${line.trim()}`;
  }

  return text;
}

/** One entry as the question reads it: its name, setup, required and asked steps. */
function entryFromFile(file) {
  const markdown = readFileSync(file, 'utf8');

  return {
    name: path.basename(file, '.md'),
    setup: setupText(markdown),
    steps: acSteps(markdown),
    asks: askSteps(markdown),
  };
}

function taggedSteps(markdown, pattern) {
  const steps = [];
  let current = null;
  for (const line of markdown.split('\n')) {
    const match = pattern.exec(line);
    if (match) {
      current = { number: Number(match[1]), tag: match[2], text: match[3].trim() };
      steps.push(current);
      continue;
    }
    if (current === null) {
      continue;
    }
    if (line.trim() === '' || ANY_STEP.test(line) || /^\S/.test(line)) {
      current = null;
      continue;
    }
    current.text = `${current.text} ${line.trim()}`;
  }

  return steps;
}

function question(entries) {
  const lines = [];
  for (const { name, setup = null, steps, asks = [] } of entries) {
    if (setup !== null) {
      lines.push(`${name} — setup, before step ${steps[0]?.number ?? 1}:`);
      lines.push(`  ${setup}`);
    }
    lines.push(`${name} — required steps ${steps.map((step) => step.number).join(', ')}:`);
    for (const step of steps) {
      lines.push(`  ${step.number}. [${step.tag}] ${step.text}`);
    }
    if (asks.length > 0) {
      lines.push(
        `${name} — also asked, steps ${asks.map((step) => step.number).join(', ')} ` +
          '(each answer decides the open issue named; none gates a criterion):',
      );
      for (const step of asks) {
        lines.push(`  ${step.number}. [${step.tag}] ${step.text}`);
      }
    }
  }
  lines.push(
    'For each numbered step above: passed or failed, on which phone, and which build. ' +
      'A step you did not run: say so, and say whether to run it or defer it to #16.',
  );
  if (entries.some((entry) => (entry.asks ?? []).length > 0)) {
    lines.push('For each "also asked" step: what you saw, on which phone, or that you did not run it.');
  }

  return lines.join('\n');
}

if (require.main === module) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error('Usage: node scripts/device-question.js <deferred-smoke entry.md> [...]');
    process.exit(2);
  }
  const entries = files.map(entryFromFile);
  const untagged = entries.filter((entry) => entry.steps.length === 0);
  if (untagged.length > 0) {
    console.error(
      `No [AC<n>] step in: ${untagged.map((entry) => entry.name).join(', ')}. ` +
        'Tag the device script per docs/runbooks/smoke-verification.md §3 first.',
    );
    process.exit(1);
  }
  console.log(question(entries));
}

module.exports = { acSteps, askSteps, entryFromFile, question, setupText };
