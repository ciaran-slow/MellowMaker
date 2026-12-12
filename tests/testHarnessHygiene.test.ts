import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Issue #73 retro. `@testing-library/react-native` 14's `unmount()` is async and
 * runs its own `act()`. Left un-awaited, that `act()` is still open when the
 * next test renders, React reports "overlapping act() calls", and the next test
 * in the file fails for no reason of its own. #63's "makes no attempt after the
 * maker has left the viewer" did this: PR #101 found every case appended after
 * it red and had to place its block earlier in the file, and noted that #91 and
 * #92 would hit the same thing. The retro reproduced it (a one-render probe
 * appended after that case: red un-awaited, green awaited) before fixing it.
 *
 * The rule: every `unmount()` in a test is awaited. A leak only shows in the
 * *next* test, so it is a walk guard over `tests/` rather than a review note.
 */

const testsDir = __dirname;
const SELF = path.basename(__filename);
const scriptsDir = path.resolve(__dirname, '..', 'scripts');
const PARSE_HELPER = path.join(testsDir, 'support', 'parseSource.ts');

/** An `unmount()` call — `view.unmount()`, `view?.unmount()`,
 *  `screen.unmount()` or a bare destructured `unmount()` — not directly
 *  preceded by `await`. It reads text, not calls: see
 *  `docs/runbooks/test-debt.md` for what it reports wrongly. */
const UNAWAITED_UNMOUNT = /(?<!\bawait\s+)(?<![\w.])(?:\w+\s*\??\.\s*)*unmount\s*\(\s*\)/g;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }

    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/**
 * Issue #95 retro. PR #118's guard parsed every file as TSX and walked a tree
 * with syntax errors in it, so a `.ts` file with a generic arrow function hid
 * every call after it (its fix loop 2, B2). The fix, `parseSource` /
 * `syntaxErrors` in `tests/support/parseSource.ts`, reached one guard; the
 * sibling `recordIdentityConvention` guard kept the same defect on `main`,
 * named in the build record and owned by no PR. So every TypeScript parse in
 * `tests/` and `scripts/` goes through that helper: a `createSourceFile` call
 * anywhere else is reported.
 */
const DIRECT_PARSE = /\bcreateSourceFile\s*\(/;

function directParses(file: string, source: string): string[] {
  return file !== PARSE_HELPER && DIRECT_PARSE.test(source)
    ? [
        `${path.relative(path.dirname(testsDir), file)}: calls createSourceFile directly — ` +
          'use parseSource (kind by extension) and fail on syntaxErrors (#95)',
      ]
    : [];
}

function walkScripts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walkScripts(full);
    }

    return /\.(c|m)?(js|ts)$/.test(entry.name) ? [full] : [];
  });
}

function unawaitedUnmounts(source: string): string[] {
  return [...source.matchAll(UNAWAITED_UNMOUNT)].map((match) => match[0]);
}

const testFiles = walk(testsDir).filter((file) => path.basename(file) !== SELF);

describe('test harness hygiene', () => {
  it('walks the test suite (guard is not vacuous)', () => {
    expect(testFiles.length).toBeGreaterThan(40);
    expect(
      testFiles.some((file) => file.endsWith('PatternViewerScreen.test.tsx')),
    ).toBe(true);
  });

  it('awaits every unmount(), so its act() cannot leak into the next test', () => {
    const offenders = testFiles.flatMap((file) =>
      unawaitedUnmounts(readFileSync(file, 'utf8')).map(
        (call) =>
          `${path.relative(testsDir, file)}: \`${call}\` is not awaited — ` +
          "RNTL 14's unmount() is async; an un-awaited act() reddens the next test",
      ),
    );

    expect(offenders).toStrictEqual([]);
  });

  it('non-tautology: the matcher trips on each un-awaited form and passes the awaited ones', () => {
    expect(unawaitedUnmounts('screen.unmount();')).toStrictEqual([
      'screen.unmount()',
    ]);
    expect(
      unawaitedUnmounts('await act(async () => {\n  view.unmount();\n});'),
    ).toStrictEqual(['view.unmount()']);
    expect(unawaitedUnmounts('const { unmount } = r;\nunmount();')).toStrictEqual(
      ['unmount()'],
    );
    // An optional-chained call (PR #143's verify).
    expect(unawaitedUnmounts('view?.unmount();')).toStrictEqual([
      'view?.unmount()',
    ]);
    expect(
      unawaitedUnmounts(
        'await screen.unmount();\nawait unmount();\nawait view.unmount();\nawait view?.unmount();',
      ),
    ).toStrictEqual([]);
    // A declaration, or a mention without a call, is not a call.
    expect(
      unawaitedUnmounts('const unmount = async () => {};\n// unmount on blur'),
    ).toStrictEqual([]);
  });
});

describe('every TypeScript parse goes through parseSource (issue #95 retro)', () => {
  const parsed = [...walk(testsDir), ...walkScripts(scriptsDir)].filter(
    (file) => path.basename(file) !== SELF,
  );

  it('walks tests/ and scripts/, including the helper (guard is not vacuous)', () => {
    expect(parsed).toContain(PARSE_HELPER);
    expect(
      parsed.some((file) => file.endsWith('check-stage-provenance.js')),
    ).toBe(true);
  });

  it('no file but tests/support/parseSource.ts calls createSourceFile', () => {
    expect(
      parsed.flatMap((file) => directParses(file, readFileSync(file, 'utf8'))),
    ).toStrictEqual([]);
  });

  it('non-tautology: a direct call is reported, the helper and a parseSource call are not', () => {
    const elsewhere = path.join(testsDir, 'someGuard.test.ts');
    expect(
      directParses(
        elsewhere,
        "const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);",
      ),
    ).toHaveLength(1);
    expect(
      directParses(elsewhere, 'const file = ts.createSourceFile (\n  name,\n);'),
    ).toHaveLength(1);
    expect(
      directParses(PARSE_HELPER, 'return ts.createSourceFile(fileName, text);'),
    ).toStrictEqual([]);
    expect(
      directParses(elsewhere, 'const file = parseSource(name, text);'),
    ).toStrictEqual([]);
  });
});
