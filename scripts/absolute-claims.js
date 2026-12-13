#!/usr/bin/env node
/**
 * Lists the lines a diff adds to the product documents, the deferred-smoke
 * entries and the app's own text that contain an absolute word, so each one is checked against its evidence before a review reads it.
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
 * Issue #132 retro. PR #138's plan wrote that the paste screen's line was
 * "never focusable or announced on its own" by a screen reader. The build
 * copied it into the deferred-smoke entry and the PR body with no evidence
 * label, and the first review found React Native's `Text.js` says otherwise on
 * iOS. The entry was outside this script's scope, so the build's own run listed
 * nothing. Both reviews of PR #138 also found that a new sentence on a screen
 * had no list at all: a second `<Text>Nothing ever leaves your phone.</Text>`
 * beside the narrowed line kept every test green. Deferred-smoke entries and
 * the maker-visible text in `src/` are now in scope. Over PR #138's first
 * head (`a634f0b..0d92d39`) it lists 10 lines, the false sentence among them.
 * Over all of `src/` at `dfa6fd5`, as if every line were new, it lists 24: 15
 * sentences a maker can see (the #132 plan's G1, G4, G5 and G7) and 9
 * developer messages, and no line of code.
 *
 * Scope, a closed list: `README.md`, the top-level `docs/*.md`, the
 * deferred-smoke entries `docs/runbooks/deferred-smokes/*.md`, and the prose in
 * the `.ts` and `.tsx` files under `src/` (see sourceProse). Other runbooks, skills, tests and code
 * comments are not scanned.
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

/** `README.md`, a markdown file directly under `docs/`, or a deferred-smoke entry. */
function isDocument(file) {
  return (
    file === 'README.md' ||
    /^docs\/[^/]+\.md$/.test(file) ||
    /^docs\/runbooks\/deferred-smokes\/[^/]+\.md$/.test(file)
  );
}

/** A TypeScript source file under `src/`, whose prose (not its code) is scanned. */
function isSource(file) {
  return /^src\/.+\.tsx?$/.test(file);
}

function inScope(file) {
  return isDocument(file) || isSource(file);
}

/** At least two words: a sentence or a phrase, not a single token like `'none'`. */
const PHRASE = /\S\s+\S/;
/** A line that is only a comment, or the start or middle of one. */
const COMMENT_LINE = /^\s*(\/\/|\/\*|\*|\{\s*\/\*)/;
/** A quoted string: '…', "…" or `…`, with escapes. */
const STRING_LITERAL = /(['"`])((?:\\.|(?!\1)[^\\])*)\1/g;
/** An HTML entity in JSX text (`&apos;`), which would otherwise look like code. */
const ENTITY = /&(?:[a-z]+|#\d+);/gi;
/** Characters that make a line code rather than JSX text. */
const CODE_CHARACTER = /[<>{}=;()[\]]/;
/** A line that continues an expression, starts a statement or an object key, or ends an entry. */
const CODE_LINE = /^(?:[|&?:.,+\-*/!]|(?:import|export|return|const|let|var|type|interface|case|if|else|function|await)\b|[\w$]+\??:\s)|,$/;

/**
 * The prose on one added source line, which is where a maker-visible sentence
 * can be: string literals of two or more words, JSX text between tags on the
 * line (`<Text>Nothing is sent.</Text>`), and a whole line of JSX text (the
 * continuation lines of a `<Text>` block). Comment lines give nothing, and
 * neither do identifiers (`items.every(…)`, `: never`) or one-word strings
 * (`pointerEvents="none"`). A developer-only message in a string is listed
 * too: the reader decides, as for a document.
 */
function sourceProse(text) {
  if (COMMENT_LINE.test(text)) {
    return [];
  }
  const pieces = [];
  let rest = text.replace(STRING_LITERAL, (_match, _quote, body) => {
    if (PHRASE.test(body)) {
      pieces.push(body);
      return ' ';
    }
    // A one-word string stays as its word, so `Tap "Save" to keep only these` is still a line of text.
    return body;
  });
  rest = rest.replace(/\/\/.*$/, '').replace(ENTITY, "'");
  for (const match of rest.matchAll(/>([^<>{}]*)</g)) {
    if (PHRASE.test(match[1])) {
      pieces.push(match[1]);
    }
  }
  const line = rest.trim();
  if (PHRASE.test(line) && !CODE_CHARACTER.test(line) && !CODE_LINE.test(line)) {
    pieces.push(line);
  }
  return pieces;
}

/**
 * The line with its block-comment parts removed, and whether a block comment is
 * still open at its end. `main` asks git for whole files, so the state is known
 * on every added line. With less context (`-U0`), a comment opened on an
 * unchanged line is not seen, and its added lines are scanned as text. A `/*`
 * inside a string is taken as a comment: no maker-visible string has one.
 */
function withoutBlockComments(text, inComment) {
  let code = '';
  let rest = text;
  let open = inComment;
  while (rest.length > 0) {
    if (open) {
      const end = rest.indexOf('*/');
      if (end === -1) {
        return { code, inComment: true };
      }
      rest = rest.slice(end + 2);
      open = false;
    } else {
      const start = rest.indexOf('/*');
      if (start === -1) {
        return { code: code + rest, inComment: false };
      }
      code += rest.slice(0, start);
      rest = rest.slice(start + 2);
      open = true;
    }
  }
  return { code, inComment: open };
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
  let inComment = false;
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
      inComment = false;
      continue;
    }
    if (raw.startsWith('+')) {
      const text = raw.slice(1);
      if (file !== null && inScope(file)) {
        let pieces = [text];
        if (isSource(file)) {
          const stripped = withoutBlockComments(text, inComment);
          inComment = stripped.inComment;
          pieces = sourceProse(stripped.code);
        }
        const words = pieces.flatMap((piece) =>
          [...piece.matchAll(ABSOLUTE_PATTERN)].map((match) => match[1].toLowerCase().replace(/\s+/g, ' ')),
        );
        if (words.length > 0) {
          hits.push({ file, line, words: [...new Set(words)], text: text.trim() });
        }
      }
      line += 1;
    } else if (raw.startsWith(' ')) {
      if (file !== null && isSource(file)) {
        inComment = withoutBlockComments(raw.slice(1), inComment).inComment;
      }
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
    // Issue #92 retro: PR #143's build ran this script, listed the false line,
    // and labelled "a case that assumes it did not goes red on every run" with
    // the two cases where it held. The review found the third, where it did not.
    'Evidence covers the whole set the word names; a case where the claim holds is an example, not evidence.',
  );
  return lines.join('\n');
}

/** Context lines enough to hold any file in the repository whole. */
const WHOLE_FILE = 100000;

function main(args) {
  if (args.length !== 1 || args[0].startsWith('-')) {
    process.stderr.write('Usage: node scripts/absolute-claims.js <git diff range>\n');
    return 2;
  }
  let diff;
  try {
    // Whole files as context, so a block comment opened on an unchanged line is
    // seen and its added lines are not read as a screen's text.
    diff = execFileSync('git', ['diff', `-U${WHOLE_FILE}`, args[0], '--', 'README.md', 'docs', 'src'], {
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

module.exports = { ABSOLUTE_WORDS, absoluteClaims, inScope, report, sourceProse };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}
