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
 * which is how #51's Cancel acquired it. Scope is `src/` only: on a library
 * root, where no screen listener answers, Android's system back still reaches
 * expo-router's container, which dispatches `GO_BACK`; this bans app code
 * calling it, not the platform. If nested per-tab stacks are ever
 * introduced, this guard is what must be revisited.
 *
 * Owner decision 2026-11-29: Android system back lands where the on-screen
 * control does. Both are owned by one primitive, `useBackToParent`, so the
 * "system back follows the on-screen control" block below fails any
 * back-control screen that does not use it (its system back would fall
 * through to the navigator, i.e. Stitches) and any other
 * `hardwareBackPress` listener in `src/` (a second system-back convention).
 *
 * Issue #95: a post-commit landing on a library root uses `router.navigate`,
 * never `router.replace`, which would collapse the tab history so the next
 * system back exits; the "post-commit landings" block fails any such `replace`
 * in `src/`.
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
  // Spellings PR #88's first verify found green on the four above (issue #73
  // retro): an alias (`nav.back()`), a chained or optional call
  // (`useRouter().back()`, `router?.back()`), computed access, a raw `GO_BACK`
  // action, and a `'..'` href, which expo-router's `linkTo` turns into
  // `goBack()`. A wrapper hook is still invisible to a text guard; the
  // `useBackToParent` block below and each screen's behaviour cases cover it.
  { name: '.back(', pattern: /\.\s*back\s*\(/ },
  { name: "['back']", pattern: /\[\s*(['"`])back\1\s*\]/ },
  { name: 'GO_BACK action', pattern: /(['"])GO_BACK\1/ },
  { name: "'..' href", pattern: /(['"`])\.\.\/?\1/ },
];

/**
 * Every screen that carries a back control, so a rename cannot drop one. Those
 * whose control reads "Back to …" are also discovered by the walk below; this
 * list is what covers a differently labelled one (save-as-pattern's "Cancel").
 */
const BACK_CONTROL_SCREENS = [
  'src/features/dictionary/presentation/StitchDetailScreen.tsx',
  'src/features/guides/presentation/GuideEditorScreen.tsx',
  'src/features/guides/presentation/GuideImportScreen.tsx',
  'src/features/guides/presentation/GuideWorkingViewScreen.tsx',
  'src/features/guides/presentation/SaveGuideAsPatternScreen.tsx',
  'src/features/patterns/presentation/PastePatternScreen.tsx',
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
      '.back(',
    ]);
    // The spellings the first four missed (issue #73 retro), one per carrier.
    expect(violations('const nav = useRouter(); nav.back();')).toStrictEqual([
      '.back(',
    ]);
    expect(violations('useRouter().back();')).toStrictEqual(['.back(']);
    expect(violations('router?.back();')).toStrictEqual(['.back(']);
    expect(violations("router['back']();")).toStrictEqual(["['back']"]);
    expect(
      violations("navigation.dispatch({ type: 'GO_BACK' });"),
    ).toStrictEqual(['GO_BACK action']);
    expect(violations("router.navigate('..');")).toStrictEqual(["'..' href"]);
    expect(violations('<Link href="../">Up</Link>')).toStrictEqual([
      "'..' href",
    ]);
    // A relative import, and prose naming the action (as useBackToParent's
    // header does, in backticks), do not trip.
    expect(
      violations("import { x } from '../x';\n// dispatches `GO_BACK`"),
    ).toStrictEqual([]);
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

/**
 * A `replace(` whose target is a library root (Patterns, Guides, Stitches), in
 * a quoted string, a template literal, or an object href's `pathname:`, with
 * or without the `/(tabs)` group and a trailing `/`. The closing quote is the
 * anchor that lets a child landing (`'/patterns/new'`,
 * `'/patterns/[patternId]'`) through.
 */
const LIBRARY_ROOT_REPLACE =
  /\breplace\s*\(\s*(?:\{[^}]*?\bpathname\s*:\s*)?(['"`])(?:\/\(tabs\))?\/(?:patterns|guides|dictionary)\/?\1/;

/** Comments are prose, not calls (`useGuidePlayer` names the old landing). */
function withoutComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/.*$/gm, '$1');
}

function replacesOntoLibraryRoot(source: string): boolean {
  return LIBRARY_ROOT_REPLACE.test(withoutComments(source));
}

describe('post-commit landings: no router.replace onto a library root (issue #95)', () => {
  // Under `'firstRoute'`, expo-router's `REPLACE` cuts the tab history using
  // route indexes as history indexes, so a replace onto a library root (route
  // index 1 or 2) leaves no entry to go back to and the next Android system
  // back exits the app. A landing on a library root uses `router.navigate`
  // (architecture §10). Not caught: a computed href, a `<Redirect>` or a
  // `Link replace`; the "right after a delete" cases in
  // `tests/systemBackNavigation.test.tsx` are the behavioural pin.
  it('finds no replace onto a library root in production source', () => {
    const offenders = sourceFiles
      .filter((file) => replacesOntoLibraryRoot(readFileSync(file, 'utf8')))
      .map((file) => path.relative(repoRoot, file).split(path.sep).join('/'));

    expect(offenders).toStrictEqual([]);
  });

  it('non-tautology: the matcher trips on each carrier', () => {
    expect(replacesOntoLibraryRoot("router.replace('/patterns');")).toBe(true);
    expect(replacesOntoLibraryRoot('router.replace("/guides");')).toBe(true);
    expect(replacesOntoLibraryRoot('router.replace(`/dictionary`);')).toBe(true);
    expect(
      replacesOntoLibraryRoot("router.replace({ pathname: '/guides' });"),
    ).toBe(true);
    expect(replacesOntoLibraryRoot("router.replace('/(tabs)/patterns');")).toBe(
      true,
    );
    expect(replacesOntoLibraryRoot("router.replace('/guides/');")).toBe(true);
    expect(
      replacesOntoLibraryRoot("const { replace } = useRouter();\nreplace('/patterns');"),
    ).toBe(true);
  });

  it('allows a landing on a child route, a navigate to a root, and prose', () => {
    expect(
      replacesOntoLibraryRoot(
        "router.replace({ pathname: '/patterns/[patternId]', params });",
      ),
    ).toBe(false);
    expect(replacesOntoLibraryRoot("router.replace('/patterns/new');")).toBe(
      false,
    );
    expect(replacesOntoLibraryRoot("router.navigate('/patterns');")).toBe(false);
    expect(
      replacesOntoLibraryRoot(
        "// the flat bottom-tab `replace('/guides')` fallback\n/* replace('/patterns') */",
      ),
    ).toBe(false);
    expect(
      replacesOntoLibraryRoot("router.navigate('/guides'); // not replace('/guides')"),
    ).toBe(false);
  });

  it('a URL is not read as a comment that hides the call after it', () => {
    expect(
      replacesOntoLibraryRoot("const url = 'https://example.com'; router.replace('/guides');"),
    ).toBe(true);
  });
});

/** A string literal that starts "Back to …" — the shape of every back label. */
const BACK_LABEL = /(['"`])Back to [a-z][^'"`\n]*\1/;
const USES_PRIMITIVE = /\buseBackToParent\s*\(/;
const SYSTEM_BACK_LISTENER = /\bhardwareBackPress\b/;

/**
 * The only files that may listen for system back: the primitive itself, and the
 * confirmation dialog, which must take the press first while it is open.
 */
const SYSTEM_BACK_OWNERS = [
  'src/ui/navigation/useBackToParent.ts',
  'src/ui/components/CraftConfirmDialog.tsx',
];

const SAVE_AS_PATTERN = 'src/features/guides/presentation/SaveGuideAsPatternScreen.tsx';

function isBackControlScreen(relative: string, source: string): boolean {
  return (
    BACK_CONTROL_SCREENS.includes(relative) ||
    (relative.endsWith('.tsx') && BACK_LABEL.test(source))
  );
}

function missingSystemBack(relative: string, source: string): boolean {
  return isBackControlScreen(relative, source) && !USES_PRIMITIVE.test(source);
}

function strayListener(relative: string, source: string): boolean {
  return (
    !SYSTEM_BACK_OWNERS.includes(relative) && SYSTEM_BACK_LISTENER.test(source)
  );
}

describe('back-control convention: system back follows the on-screen control', () => {
  const walked = relativeFiles.map((file, index) => ({
    file,
    source: readFileSync(sourceFiles[index] ?? '', 'utf8'),
  }));

  it('discovers every hand-listed "Back to" screen by its label (the walk is live)', () => {
    const discovered = walked
      .filter(({ file, source }) => file.endsWith('.tsx') && BACK_LABEL.test(source))
      .map(({ file }) => file);

    expect(
      BACK_CONTROL_SCREENS.filter(
        (file) => file !== SAVE_AS_PATTERN && !discovered.includes(file),
      ),
    ).toStrictEqual([]);
  });

  it('every back-control screen owns its back through useBackToParent', () => {
    const offenders = walked
      .filter(({ file, source }) => missingSystemBack(file, source))
      .map(({ file }) => file);

    expect(offenders).toStrictEqual([]);
  });

  it('nothing else in src/ listens for hardwareBackPress', () => {
    const offenders = walked
      .filter(({ file, source }) => strayListener(file, source))
      .map(({ file }) => file);

    expect(offenders).toStrictEqual([]);
    // The owners are real files that really listen, so the allowlist is live.
    expect(
      SYSTEM_BACK_OWNERS.filter((owner) => {
        const entry = walked.find(({ file }) => file === owner);

        return entry === undefined || !SYSTEM_BACK_LISTENER.test(entry.source);
      }),
    ).toStrictEqual([]);
  });

  it('non-tautology: a back control without the primitive, and a stray listener, are reported', () => {
    const screenFile = 'src/features/example/presentation/ExampleScreen.tsx';
    const wired =
      "const goBack = useBackToParent('/patterns');\n<CraftPressable accessibilityLabel=\"Back to patterns\" onPress={goBack} />";
    const unwired =
      "const goBack = () => router.navigate('/patterns');\n<CraftPressable accessibilityLabel=\"Back to patterns\" onPress={goBack} />";
    const ternaryLabel =
      "const label = id === undefined ? 'Back to patterns' : 'Back to pattern';";

    expect(missingSystemBack(screenFile, unwired)).toBe(true);
    expect(missingSystemBack(screenFile, ternaryLabel)).toBe(true);
    expect(missingSystemBack(screenFile, wired)).toBe(false);
    // A hand-listed screen with no "Back to" label is still held to the rule.
    expect(
      missingSystemBack(SAVE_AS_PATTERN, "const cancel = () => router.navigate('/guides');"),
    ).toBe(true);
    // Prose that merely mentions going back is not a back control.
    expect(
      missingSystemBack(screenFile, '/** Back to input, writing nothing. */'),
    ).toBe(false);
    expect(
      strayListener(
        screenFile,
        "BackHandler.addEventListener('hardwareBackPress', () => true);",
      ),
    ).toBe(true);
    expect(
      strayListener(
        'src/ui/components/CraftConfirmDialog.tsx',
        "BackHandler.addEventListener('hardwareBackPress', () => true);",
      ),
    ).toBe(false);
  });
});

/**
 * Every `CraftConfirmDialog` owner, with the router case that pins its dialog
 * being cancelled when its screen blurs (architecture §10). The cancel-on-blur
 * mechanism lives in the primitive, so an owner cannot skip it; what an owner
 * can still get wrong is an `onCancel` that does not close the dialog, and only
 * a scenario on the real router sees that. A new owner fails the walk below
 * until it is listed here with a case of its own.
 */
const CONFIRM_DIALOG_OWNERS: Readonly<Record<string, readonly string[]>> = {
  'src/features/guides/presentation/GuideEditorScreen.tsx': [
    'guide editor: a dialog left by a tab press is gone on re-entry',
  ],
  'src/features/patterns/presentation/PatternEditorScreen.tsx': [
    'pattern editor: a dialog left by a tab press is gone on re-entry',
  ],
  // The counter is rendered by both working views; each is its own surface.
  'src/ui/components/CraftCounter.tsx': [
    'pattern viewer counter: a Reset dialog left by a tab press is gone on return',
    'guide working view counter: a Reset dialog left by a tab press is gone on return',
  ],
};

const RENDERS_CONFIRM_DIALOG = /<CraftConfirmDialog\b/;
const BLUR_SCENARIOS = readFileSync(
  path.join(repoRoot, 'tests/systemBackNavigation.test.tsx'),
  'utf8',
);

function unlistedDialogOwners(
  files: readonly { file: string; source: string }[],
): string[] {
  return files
    .filter(
      ({ file, source }) =>
        RENDERS_CONFIRM_DIALOG.test(source) && !(file in CONFIRM_DIALOG_OWNERS),
    )
    .map(({ file }) => file);
}

function missingBlurCases(scenarios: string): string[] {
  return Object.values(CONFIRM_DIALOG_OWNERS)
    .flat()
    .filter((title) => !scenarios.includes(`it('${title}`));
}

describe('confirmation-dialog convention: every owner is held to a cancel-on-blur case', () => {
  const walked = relativeFiles.map((file, index) => ({
    file,
    source: readFileSync(sourceFiles[index] ?? '', 'utf8'),
  }));

  it('every file that renders CraftConfirmDialog is a listed owner', () => {
    expect(unlistedDialogOwners(walked)).toStrictEqual([]);
  });

  it('every listed owner really renders the dialog (the list is live)', () => {
    expect(
      Object.keys(CONFIRM_DIALOG_OWNERS).filter((owner) => {
        const entry = walked.find(({ file }) => file === owner);

        return entry === undefined || !RENDERS_CONFIRM_DIALOG.test(entry.source);
      }),
    ).toStrictEqual([]);
  });

  it("every owner's cancel-on-blur case exists in systemBackNavigation.test.tsx", () => {
    expect(missingBlurCases(BLUR_SCENARIOS)).toStrictEqual([]);
  });

  it('non-tautology: an unlisted owner, and a missing case, are reported', () => {
    expect(
      unlistedDialogOwners([
        {
          file: 'src/features/example/presentation/ExampleScreen.tsx',
          source: '<CraftConfirmDialog visible={open} onCancel={close} />',
        },
      ]),
    ).toStrictEqual(['src/features/example/presentation/ExampleScreen.tsx']);
    expect(missingBlurCases('')).toHaveLength(4);
  });
});
