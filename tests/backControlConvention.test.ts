import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Issue #73: back-control convention guard (architecture §10).
 *
 * The app's routes live in one flat `Tabs` navigator whose `TabRouter` defaults
 * to `backBehavior: 'firstRoute'`, so a `GO_BACK` from any route resolves to the
 * first declared tab (Stitches) — and `canGoBack()` is `true` even on a deep
 * link with nothing behind it. A hidden child route's back control therefore
 * navigates, unconditionally and explicitly, to its own parent route, and app
 * code never asks the navigator to go back.
 *
 * Walk-based (the #12 idiom): every `.ts`/`.tsx` under `src/` is scanned by
 * default, so a new screen cannot reintroduce the removed convention unseen —
 * which is how #51's Cancel acquired it. Scope is `src/` only: Android's
 * hardware back still dispatches `GO_BACK` through the navigator; this bans app
 * code calling it, not the platform. If nested per-tab stacks are ever
 * introduced, this guard is what must be revisited.
 */

const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src');

const REASON =
  'this navigator is one flat `Tabs`, so `GO_BACK` always resolves to the ' +
  'first tab; a back control navigates to its parent route with ' +
  '`router.navigate(...)` (architecture §10, issue #73)';

/** Each carrier is a distinct way back into the same defect. */
const CARRIERS: readonly { name: string; pattern: RegExp }[] = [
  { name: 'canGoBack', pattern: /\bcanGoBack\b/ },
  { name: 'router.back(', pattern: /\brouter\s*\.\s*back\s*\(/ },
  { name: '.goBack(', pattern: /\.\s*goBack\s*\(/ },
  {
    name: 'destructured back',
    pattern: /\{[^}]*\bback\b[^}]*\}\s*=\s*(?:useRouter\s*\(\s*\)|router\b)/,
  },
];

/** Every screen that carries a back control, so a rename cannot drop one. */
const BACK_CONTROL_SCREENS = [
  'src/features/dictionary/presentation/StitchDetailScreen.tsx',
  'src/features/guides/presentation/GuideEditorScreen.tsx',
  'src/features/guides/presentation/GuideImportScreen.tsx',
  'src/features/guides/presentation/GuideWorkingViewScreen.tsx',
  'src/features/guides/presentation/SaveGuideAsPatternScreen.tsx',
  'src/features/patterns/presentation/PatternEditorScreen.tsx',
  'src/features/patterns/presentation/PatternViewerScreen.tsx',
];

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }

    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

function violations(source: string): string[] {
  return CARRIERS.filter(({ pattern }) => pattern.test(source)).map(
    ({ name }) => name,
  );
}

const sourceFiles = walk(srcDir);
const relativeFiles = sourceFiles.map((file) =>
  path.relative(repoRoot, file).split(path.sep).join('/'),
);

describe('back-control convention: no navigator back in src/', () => {
  it('walks a non-trivial set of source files (guard is not vacuous)', () => {
    expect(sourceFiles.length).toBeGreaterThan(40);
  });

  it('includes every back-control screen in the walk (the list is live)', () => {
    expect(
      BACK_CONTROL_SCREENS.filter((file) => !relativeFiles.includes(file)),
    ).toStrictEqual([]);
  });

  it('finds no canGoBack, router.back(, .goBack( or destructured back in production source', () => {
    const offenders = sourceFiles.flatMap((file, index) =>
      violations(readFileSync(file, 'utf8')).map(
        (carrier) => `${relativeFiles[index]}: ${carrier} — ${REASON}`,
      ),
    );

    expect(offenders).toStrictEqual([]);
  });

  it('non-tautology: the matcher trips on each carrier', () => {
    expect(
      violations('if (router.canGoBack()) { doSomething(); }'),
    ).toStrictEqual(['canGoBack']);
    expect(violations('onPress={() => router.back()}')).toStrictEqual([
      'router.back(',
    ]);
    expect(violations('navigation.goBack();')).toStrictEqual(['.goBack(']);
    expect(
      violations('const { push, back } = useRouter();\nback();'),
    ).toStrictEqual(['destructured back']);
    expect(violations('const { back } = router; back();')).toStrictEqual([
      'destructured back',
    ]);
    // The explicit destination, and a local handler named `goBack`, do not trip.
    expect(
      violations(
        "function goBack() { router.navigate('/patterns'); }\nonPress={goBack}",
      ),
    ).toStrictEqual([]);
  });
});
