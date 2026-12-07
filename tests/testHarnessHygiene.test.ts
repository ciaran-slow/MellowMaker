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

/** An `unmount()` call — `view.unmount()`, `screen.unmount()` or a bare
 *  destructured `unmount()` — not directly preceded by `await`. */
const UNAWAITED_UNMOUNT = /(?<!\bawait\s+)(?<![\w.])(?:\w+\s*\.\s*)*unmount\s*\(\s*\)/g;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }

    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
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
    expect(
      unawaitedUnmounts(
        'await screen.unmount();\nawait unmount();\nawait view.unmount();',
      ),
    ).toStrictEqual([]);
    // A declaration, or a mention without a call, is not a call.
    expect(
      unawaitedUnmounts('const unmount = async () => {};\n// unmount on blur'),
    ).toStrictEqual([]);
  });
});
