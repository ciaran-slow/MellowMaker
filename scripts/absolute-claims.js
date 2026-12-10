#!/usr/bin/env node
/**
 * Lists the lines a diff adds to the product documents that contain an absolute
 * word, so each one is checked against its evidence before a review reads it.
 *
 * Issue #111 retro. PR #124 was a documentation change and took five reviews.
 * Every review after the first found an absolute sentence that a read of the
 * installed source made false, and fix loop 3 wrote a new one while fixing the
 * last: "its only request carrying device or install data is the launch-time
 * update check" (the app's own YouTube requests carry the same platform
 * headers). That loop's own grep searched for the phrase it was removing, so it
 * could not find the sentence it added. Run over that loop's diff
 * (`59cd559..e3c798e`), this script lists 7 lines. Among them are the false
 * clause (twice: architecture §16 and PRD0 decision 7) and §12's "the single
 * sanctioned network call made by application code", which fix loop 4 also had
 * to correct (thumbnails and the player web view load too).
 *
 * What it does not do: it does not judge a claim. It cannot see a sentence that
 * stays unchanged while a new paragraph makes it false (fix loop 2's three "no
 * maker content leaves the device" sentences), or a wrong claim with no listed
 * word ("into your own Apple or Google account" for a computer backup). Those
 * stay with the stale-records list (smoke-verification.md §2.1) and the reader.
 *
 * Scope, a closed list: `README.md` and the top-level `docs/*.md`. Runbooks,
 * deferred-smoke entries, skills and code comments are not scanned.
 * Words, a closed list: ABSOLUTE_WORDS below. Any other spelling is not claimed.
 *
 * Usage: node scripts/absolute-claims.js <git diff range>
 *   node scripts/absolute-claims.js origin/main...HEAD   # a whole PR
 *   node scripts/absolute-claims.js <last reviewed head>..HEAD   # one fix loop
 * Prints one line per hit and exits 0; exits 2 on a usage or git error.
 */

const { execFileSync } = require('node:child_process');

/** Whole words and phrases that make a sentence absolute. Matched case-insensitively. */
const ABSOLUTE_WORDS = [
  'only',
  'never',
  'nothing',
  'none',
  'no other',
  'exactly',
  'every',
  'always',
  'sole',
  'single',
  'leaves the device',
  'off the device',
  'stays on',
];

const ABSOLUTE_PATTERN = new RegExp(
  `\\b(${ABSOLUTE_WORDS.map((word) => word.replace(/ /g, '\\s+')).join('|')})\\b`,
  'gi',
);

/** `README.md` or a markdown file directly under `docs/`. */
function inScope(file) {
  return file === 'README.md' || /^docs\/[^/]+\.md$/.test(file);
}

/**
 * Every added line in scope that contains a listed word, from `git diff` output
 * (any context size). Line numbers are the new file's.
 */
function absoluteClaims(diffText) {
  const hits = [];
  let file = null;
  let line = 0;
  let inHeader = false;
  for (const raw of diffText.split('\n')) {
    if (raw.startsWith('diff ')) {
      inHeader = true;
      file = null;
      continue;
    }
    if (inHeader) {
      // `diff`, `index`, `---`, `+++` lines up to the first hunk. Only here is a
      // `+++ ` line a file name; inside a hunk it is an added line.
      if (raw.startsWith('+++ ')) {
        file = raw === '+++ /dev/null' ? null : raw.replace(/^\+\+\+ b\//, '');
      }
      if (!raw.startsWith('@@')) {
        continue;
      }
      inHeader = false;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      line = Number(hunk[1]);
      continue;
    }
    if (raw.startsWith('+')) {
      const text = raw.slice(1);
      if (file !== null && inScope(file)) {
        const words = [...text.matchAll(ABSOLUTE_PATTERN)].map((match) =>
          match[1].toLowerCase().replace(/\s+/g, ' '),
        );
        if (words.length > 0) {
          hits.push({ file, line, words: [...new Set(words)], text: text.trim() });
        }
      }
      line += 1;
    } else if (raw.startsWith(' ')) {
      line += 1;
    }
  }

  return hits;
}

function report(hits) {
  const lines = hits.map(
    (hit) => `${hit.file}:${hit.line}: [${hit.words.join(', ')}] ${hit.text}`,
  );
  lines.push(
    `${hits.length} added line(s) with an absolute word. For each, name its evidence (build skill §8) or narrow it.`,
  );
  return lines.join('\n');
}

function main(args) {
  if (args.length !== 1 || args[0].startsWith('-')) {
    process.stderr.write('Usage: node scripts/absolute-claims.js <git diff range>\n');
    return 2;
  }
  let diff;
  try {
    diff = execFileSync('git', ['diff', '-U0', args[0], '--', 'README.md', 'docs'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch (error) {
    process.stderr.write(`git diff failed: ${error.message}\n`);
    return 2;
  }
  process.stdout.write(`${report(absoluteClaims(diff))}\n`);
  return 0;
}

module.exports = { ABSOLUTE_WORDS, absoluteClaims, inScope, report };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
