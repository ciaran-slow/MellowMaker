import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { parseSource, syntaxErrors } from './support/parseSource';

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
 * system back exits. The "post-commit landings" block parses each file and
 * fails a `replace` call on a router-like receiver whose first argument is a
 * literal library-root path (exact coverage, and what gets past it, at
 * `libraryRootReplaces`; one sample per branch in that block).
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
 * Issue #95 guard, on the TypeScript AST (fix loop 1: the first, regex version
 * missed a query, a hash, a path without its leading `/`, `pathname` after
 * another key, `?.replace(`, `['replace'](` and `replace<Href>(`).
 *
 * Each file is parsed as its extension says (`.ts` as TS, `.tsx` as TSX;
 * `tests/support/parseSource.ts`), and a file with any syntax error is
 * reported by name rather than walked (fix loop 2: parsing a `.ts` file as
 * TSX hid every call after a generic arrow function or `<T>value`).
 *
 * It reports a **call expression** whose callee is a router's `replace`:
 *
 * - `<receiver>.replace(…)`, `<receiver>?.replace(…)`, `<receiver>.replace?.(…)`
 *   or `<receiver>['replace'](…)`, with or without type arguments, where the
 *   receiver (after parentheses, `!`, `as`, `satisfies` and `<T>`) is
 *   **router-like**: the identifier `router` (expo-router's imperative export,
 *   and every screen's `const router = useRouter()`), a call `useRouter()`
 *   (its callee parenthesised or not), or a local identifier initialised with
 *   one;
 * - a bare `replace(…)` (or any local name) bound by destructuring `replace`
 *   (plain, quoted or computed-literal key) from a router-like value
 *   (`const { replace } = useRouter()`), or by
 *   `const r = router.replace`.
 *
 * and whose first argument is a library root: a string or no-substitution
 * template literal, or an object literal's `pathname` property (any key order;
 * a plain, quoted or computed-literal key) holding one, that equals `patterns`, `guides` or `dictionary` after removing
 * any `?query` or `#hash`, one optional leading `/`, an optional `(tabs)/`
 * group and trailing `/`s.
 *
 * `/dictionary` stays banned. Stitches is route 0, so a replace onto it is
 * not the defect #95 measured, but `navigate` lands there identically and the
 * ban then does not depend on the tab order staying as it is.
 *
 * Any spelling not listed above is not claimed (issue #95 retro: a closed
 * list). Among those not caught: `Expo.useRouter().replace(…)`,
 * `(0, router.replace)(…)`, a spread `{ ...{ pathname } }` (PR #118's third
 * review), any other receiver name (a router passed in as `nav`, or
 * `props.router`), `router.replace.call(…)` / `.bind(…)`, a path built at run
 * time or chosen by an expression (a variable, a template with substitutions,
 * a shorthand `{ pathname }`, a ternary of literals), `<Redirect>`,
 * `<Link replace>`, and a navigation `dispatch`.
 * The "right after a delete" cases in `tests/systemBackNavigation.test.tsx`
 * pin the two existing landings by behaviour.
 */
const LIBRARY_ROOTS = new Set(['patterns', 'guides', 'dictionary']);

function isLibraryRootPath(raw: string): boolean {
  const route = raw
    .replace(/[?#].*$/s, '')
    .replace(/^\//, '')
    .replace(/^\(tabs\)\//, '')
    .replace(/\/+$/, '');

  return LIBRARY_ROOTS.has(route);
}

function unwrap(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isTypeAssertionExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }

  return current;
}

function literalText(node: ts.Expression): string | undefined {
  const inner = unwrap(node);

  return ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)
    ? inner.text
    : undefined;
}

/**
 * A property name as text, in every literal form: `name`, `'name'` and
 * `['name']`. Both key sites (an object literal's `pathname`, a destructured
 * `replace`) read names through this one function (fix loop 3).
 */
function propertyNameText(name: ts.PropertyName): string | undefined {
  if (ts.isComputedPropertyName(name)) {
    return literalText(name.expression);
  }

  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

function targetsLibraryRoot(argument: ts.Expression | undefined): boolean {
  if (argument === undefined) {
    return false;
  }
  const inner = unwrap(argument);
  const text = literalText(inner);
  if (text !== undefined) {
    return isLibraryRootPath(text);
  }
  if (!ts.isObjectLiteralExpression(inner)) {
    return false;
  }

  return inner.properties.some((property) => {
    if (!ts.isPropertyAssignment(property)) {
      return false;
    }
    const key = propertyNameText(property.name);
    const value = literalText(property.initializer);

    return key === 'pathname' && value !== undefined && isLibraryRootPath(value);
  });
}

function isUseRouterCall(node: ts.Expression): boolean {
  const inner = unwrap(node);

  if (!ts.isCallExpression(inner)) {
    return false;
  }
  // `(useRouter)()` too: the callee is unwrapped like any other expression.
  const callee = unwrap(inner.expression);

  return ts.isIdentifier(callee) && callee.text === 'useRouter';
}

/** `.replace`, `?.replace` or `['replace']`: the receiver, else undefined. */
function replaceReceiver(node: ts.Expression): ts.Expression | undefined {
  const inner = unwrap(node);
  if (ts.isPropertyAccessExpression(inner) && inner.name.text === 'replace') {
    return inner.expression;
  }
  if (
    ts.isElementAccessExpression(inner) &&
    literalText(inner.argumentExpression) === 'replace'
  ) {
    return inner.expression;
  }

  return undefined;
}

/**
 * Every `.replace(…)` onto a library root, as `line: text`, preceded by every
 * syntax error in the file (`parse error line: message`): a file the parser
 * could not read is reported, never walked as if it were clean. The script
 * kind follows the extension (`parseSource`), so pass the real file name.
 */
function libraryRootReplaces(source: string, fileName = 'fixture.tsx'): string[] {
  const file = parseSource(fileName, source);
  const parseErrors = syntaxErrors(file).map((error) => `parse error ${error}`);
  const routerNames = new Set(['router']);
  const replaceNames = new Set<string>();

  const isRouterLike = (node: ts.Expression): boolean => {
    const inner = unwrap(node);

    return (
      isUseRouterCall(inner) ||
      (ts.isIdentifier(inner) && routerNames.has(inner.text))
    );
  };

  // Bindings first, so a use before its declaration in the text still counts.
  const collect = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && node.initializer !== undefined) {
      const { name, initializer } = node;
      if (ts.isIdentifier(name) && isUseRouterCall(initializer)) {
        routerNames.add(name.text);
      }
      if (ts.isIdentifier(name)) {
        const receiver = replaceReceiver(initializer);
        if (receiver !== undefined && isRouterLike(receiver)) {
          replaceNames.add(name.text);
        }
      }
      if (ts.isObjectBindingPattern(name) && isRouterLike(initializer)) {
        for (const element of name.elements) {
          const key =
            element.propertyName === undefined
              ? ts.isIdentifier(element.name)
                ? element.name.text
                : undefined
              : propertyNameText(element.propertyName);
          if (key === 'replace' && ts.isIdentifier(element.name)) {
            replaceNames.add(element.name.text);
          }
        }
      }
    }
    ts.forEachChild(node, collect);
  };
  collect(file);

  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      const receiver = replaceReceiver(callee);
      const isRouterReplace =
        (receiver !== undefined && isRouterLike(receiver)) ||
        (ts.isIdentifier(callee) && replaceNames.has(callee.text));
      if (isRouterReplace && targetsLibraryRoot(node.arguments[0])) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
        found.push(`${line + 1}: ${node.getText(file).replace(/\s+/g, ' ')}`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  return [...parseErrors, ...found];
}

describe('post-commit landings: no router.replace onto a library root (issue #95)', () => {
  // Under `'firstRoute'`, expo-router's `REPLACE` cuts the tab history using
  // route indexes as history indexes, so a replace onto a library root (route
  // index 1 or 2) leaves no entry to go back to and the next Android system
  // back exits the app. A landing on a library root uses `router.navigate`
  // (architecture §10). What the matcher covers, and what gets past it, is in
  // `libraryRootReplaces`'s comment above; each sample below names one branch.
  it('finds no replace onto a library root in production source', () => {
    const offenders = sourceFiles.flatMap((file) =>
      libraryRootReplaces(readFileSync(file, 'utf8'), file).map(
        (hit) =>
          `${path.relative(repoRoot, file).split(path.sep).join('/')}:${hit}`,
      ),
    );

    expect(offenders).toStrictEqual([]);
  });

  // Every spelling the PR #118 verify found green on the regex guard is here,
  // with the ones it ran on the router (where the first system back exits).
  it.each([
    ['single-quoted string', "router.replace('/patterns');"],
    ['double-quoted string', 'router.replace("/guides");'],
    ['no-substitution template literal', 'router.replace(`/dictionary`);'],
    ['object href pathname', "router.replace({ pathname: '/guides' });"],
    [
      'pathname after another key',
      "router.replace({ params: { a: '1' }, pathname: '/patterns' });",
    ],
    ['quoted pathname key', "router.replace({ 'pathname': '/patterns' });"],
    ['(tabs) group', "router.replace('/(tabs)/patterns');"],
    ['trailing slash', "router.replace('/guides/');"],
    ['two trailing slashes', "router.replace('/guides//');"],
    ['computed pathname key', "router.replace({ ['pathname']: '/guides' });"],
    [
      'destructured through a computed key',
      "const { ['replace']: land } = useRouter();\nland('/guides');",
    ],
    [
      'destructured through a quoted key',
      "const { 'replace': land } = useRouter();\nland('/guides');",
    ],
    ['element access by template literal', 'router[`replace`](\'/patterns\');'],
    ['computed template pathname key', "router.replace({ [`pathname`]: '/guides' });"],
    ['query', "router.replace('/patterns?x=1');"],
    ['hash', "router.replace('/patterns#top');"],
    ['no leading slash', "router.replace('patterns');"],
    ['(tabs) group, no leading slash', "router.replace('(tabs)/patterns');"],
    ['optional call', "router.replace?.('/patterns');"],
    ['optional receiver', "router?.replace('/patterns');"],
    ['element access', "router['replace']('/patterns');"],
    ['type arguments', "router.replace<Href>('/patterns');"],
    ['non-null receiver', "router!.replace('/patterns');"],
    ['cast argument', "router.replace('/patterns' as Href);"],
    ['parenthesised receiver', "(router).replace('/patterns');"],
    ['satisfies argument', "router.replace('/guides' satisfies Href);"],
    ['useRouter() receiver', "useRouter().replace('/guides');"],
    ['alias of useRouter()', "const nav = useRouter();\nnav.replace('/guides');"],
    ['parenthesised useRouter callee', "(useRouter)().replace('/guides');"],
    [
      'alias of a parenthesised useRouter callee',
      "const nav = (useRouter)();\nnav.replace('/guides');",
    ],
    [
      'destructured replace',
      "const { replace } = useRouter();\nreplace('/patterns');",
    ],
    [
      'destructured and renamed',
      "const { replace: land } = useRouter();\nland('/patterns');",
    ],
    ['destructured from router', "const { replace } = router;\nreplace('/guides');"],
    ['replace taken off router', "const land = router.replace;\nland('/guides');"],
    ['Prettier-wrapped call', "router.replace(\n  '/patterns',\n);"],
    [
      'after a string holding // and /*',
      "const url = 'https://x.test/*'; router.replace('/guides');",
    ],
  ])('reports a known-bad landing: %s', (_name, source) => {
    expect(libraryRootReplaces(source)).toHaveLength(1);
  });

  it.each([
    ['a child landing', "router.replace('/patterns/new');"],
    [
      'a child landing by pathname',
      "router.replace({ pathname: '/patterns/[patternId]', params });",
    ],
    ['a deeper path that starts with a root', "router.replace('/guides/import?x=1');"],
    ['a navigate to a root', "router.navigate('/patterns');"],
    ['a string method', "title.replace('/patterns', '');"],
    ['a string method on a literal', "'/patterns'.replace('/patterns', '');"],
    ['a string that mentions the call', "const s = \"router.replace('/patterns')\";"],
    [
      'comments that mention the call',
      "// the old `replace('/guides')` landing\n/* router.replace('/patterns') */",
    ],
    ['a pathname that is not a root', "router.replace({ pathname: '/patternsx' });"],
    ['another key holding a root', "router.replace({ href: '/patterns' });"],
  ])('allows %s', (_name, source) => {
    expect(libraryRootReplaces(source)).toStrictEqual([]);
  });

  // Fix loop 2: a `.ts` file parsed as TSX hid every call after a generic
  // arrow function or an angle-bracket assertion. Each sample puts the landing
  // after one, in a `.ts` file, and must report the landing and nothing else.
  it.each([
    [
      'after a generic arrow function with a block body',
      "const keep = <Value>(value: Value): Value => {\n  return value;\n};\nrouter.replace('/guides');",
    ],
    [
      'after an angle-bracket assertion',
      "const count = <number>value;\nrouter.replace('/guides');",
    ],
    ['with an angle-bracket assertion argument', "router.replace(<Href>'/guides');"],
  ])('reports a known-bad landing in a .ts file: %s', (_name, source) => {
    const hits = libraryRootReplaces(source, 'src/example/useExample.ts');

    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatch(/router\.replace\(/);
  });

  it('still parses JSX in a .tsx file, and reports the landing after it', () => {
    expect(
      libraryRootReplaces(
        "const view = <View><Text>Hi</Text></View>;\nrouter.replace('/guides');",
        'src/example/ExampleScreen.tsx',
      ),
    ).toStrictEqual(["2: router.replace('/guides')"]);
  });

  it('reports a file it cannot parse instead of walking it as clean', () => {
    const hits = libraryRootReplaces(
      "function broken( {\n  router.navigate('/patterns');\n",
      'src/example/broken.ts',
    );

    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.startsWith('parse error '))).toBe(true);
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
// Each owner also lists its params-only case (issue #91): a navigation that
// changes only the record id never blurs, so cancel-on-blur cannot reach it;
// the route's record key is what closes the dialog, and a new owner needs both.
const CONFIRM_DIALOG_OWNERS: Readonly<Record<string, readonly string[]>> = {
  'src/features/guides/presentation/GuideEditorScreen.tsx': [
    'guide editor: a dialog left by a tab press is gone on re-entry',
    'guide editor: a dialog open on A is gone after a params-only navigation to B',
  ],
  'src/features/patterns/presentation/PatternEditorScreen.tsx': [
    'pattern editor: a dialog left by a tab press is gone on re-entry',
    'pattern editor: a dialog open on A is gone after a params-only navigation to B',
  ],
  // Back up or restore (issue #123): no record id, so the tab-press case is
  // its whole blur surface.
  'src/features/backup/presentation/BackupScreen.tsx': [
    'backup: a restore dialog left by a tab press is gone on re-entry, and nothing was restored',
  ],
  // The counter is rendered by both working views; each is its own surface.
  'src/ui/components/CraftCounter.tsx': [
    'pattern viewer counter: a Reset dialog left by a tab press is gone on return',
    'guide working view counter: a Reset dialog left by a tab press is gone on return',
    'pattern viewer counter: a Reset dialog open on A is gone after a params-only navigation to B',
    'guide working view counter: a Reset dialog open on A is gone after a params-only navigation to B',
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
    expect(missingBlurCases('')).toHaveLength(9);
  });
});
