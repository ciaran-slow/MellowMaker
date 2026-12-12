import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import ts from 'typescript';

import { parseSource, syntaxErrors } from './support/parseSource';

/**
 * Issue #91: record-identity convention guard (architecture §10).
 *
 * Every route is a flat, hidden `Tabs` screen that stays mounted, and opening a
 * second record on a dynamic route rewrites the *same* route's params: the
 * screen re-renders with a new id and every `useState`/`useRef` below it — a
 * typed title, an open dialog, a staged paste review, a counter rename draft —
 * survives onto the other record. So a route file with a dynamic segment
 * renders its screen with a React `key` naming its param, and a new record is a
 * fresh mount.
 *
 * Walk-based (the #12 idiom), two carriers:
 *
 * 1. **Route carrier.** Every file under `src/app/` whose path has a dynamic
 *    segment (`[name]` or `[...name]`, directory or file) is a dynamic route.
 *    Every JSX element in it whose tag is a capitalised identifier imported from
 *    `@/` must carry `key={…}` mentioning **every** param of the path as a whole
 *    identifier. A `_layout.tsx` inside a dynamic segment fails outright: it
 *    would hold state above every child and this guard does not cover it.
 * 2. **Screen carrier.** No file under `src/` outside `src/app/` may read the
 *    route itself (`useLocalSearchParams`, `useGlobalSearchParams`,
 *    `useSearchParams`, `useRoute`, `usePathname`, `useSegments`). That is what
 *    makes carrier 1 sufficient: a screen learns its record id only through the
 *    keyed route prop.
 *
 * False positives are avoided by construction: only dynamic-segment route files
 * are inspected (so `patterns/new.tsx`, `patterns/paste.tsx` and the libraries
 * are not), only elements imported from `@/` are held to the key (so a
 * `<Redirect>` from `expo-router` is not), and the key is matched by identifier
 * rather than by text (so `` key={`${a}/${b}`} `` satisfies `[a]/[b]`).
 *
 * Stated limit: a screen that switches record internally, with no param change
 * (none exists), is invisible here and would need its own key.
 *
 * Known false negatives (verify of PR #102; ledgered in
 * `docs/runbooks/test-debt.md`): carrier 1 checks that the key *names* the
 * param, not that it is the param's stable value — `` key={`${id}-${Date.now()}`} ``,
 * `key={String(Boolean(id))}` and a shadowed `const id = 'fixed'` pass; it does
 * not see a screen imported by a relative path, through `import * as`, through
 * a local alias, by `createElement`, or re-exported as the route's default;
 * nor state held in the route component itself; nor a platform-extension route
 * (`[id].ios.tsx` is not discovered). Carrier 2 is a text match, so an aliased
 * import, an indirect call, a nested generic, `useNavigation().getState()` and a
 * helper placed under `src/app/` pass it, and a comment naming the hook is a
 * false positive.
 *
 * 3. **Static-route carrier (fix loop 1).** A route with **no** id that commits
 *    a draft (`/patterns/new`, `/patterns/paste`, `/guides/import`) is also a
 *    hidden screen that stays mounted, and nothing resets it unless it resets
 *    itself — #91's verify found New pattern carrying an un-added step and
 *    Import keeping the created guide's review. Every static route file is
 *    classified in `STATIC_ROUTES` (the walk fails on an unclassified one), and
 *    a route is detected as committing when its screen module, or a
 *    `@/features/…` module that screen imports, calls a write named
 *    `create…(`/`save…(`. A committing route must be classified `commit` and
 *    name two real-router cases that exist by title: the next visit after a
 *    commit starts fresh, and an abandoned draft survives a visit elsewhere.
 *    Limits: detection is by the write's name in text, one import level deep,
 *    following `@/features/` imports only (so `createContext(` or a comment
 *    naming `createPattern(` is flagged, and a write reached through `@/ui/` or
 *    a relative import is not); the title check is a substring match, so a
 *    commented-out, skipped or empty case satisfies it, and two routes may cite
 *    the same titles. The guard proves the cases are named, not what they
 *    assert — the cases are the behavioural proof (ledgered in test-debt).
 */

const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src');

/** The six dynamic routes on this tree; the walk must find exactly these. */
const DYNAMIC_ROUTES = [
  'src/app/(tabs)/dictionary/[stitchId].tsx',
  'src/app/(tabs)/guides/[guideId]/edit.tsx',
  'src/app/(tabs)/guides/[guideId]/index.tsx',
  'src/app/(tabs)/guides/[guideId]/save-as-pattern.tsx',
  'src/app/(tabs)/patterns/[patternId]/edit.tsx',
  'src/app/(tabs)/patterns/[patternId]/index.tsx',
];

const ROUTE_READERS =
  /\b(useLocalSearchParams|useGlobalSearchParams|useSearchParams|useRoute|usePathname|useSegments)\s*(?:<[^>]*>)?\s*\(/;

const DYNAMIC_SEGMENT = /^\[(?:\.\.\.)?([A-Za-z_$][\w$]*)\]$/;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }

    return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
  });
}

/** The params of every dynamic segment in a `src/app/` path, outermost first. */
function routeParams(relative: string): string[] {
  if (!relative.startsWith('src/app/')) {
    return [];
  }

  return relative
    .slice('src/app/'.length)
    .split('/')
    .map((segment) => segment.replace(/\.(ts|tsx)$/, ''))
    .flatMap((segment) => {
      const match = DYNAMIC_SEGMENT.exec(segment);

      return match?.[1] === undefined ? [] : [match[1]];
    });
}

function identifiersIn(node: ts.Node): Set<string> {
  const found = new Set<string>();
  const visit = (each: ts.Node): void => {
    if (ts.isIdentifier(each)) {
      found.add(each.text);
    }
    // `other.patternId` names a property of something else, not the param.
    if (ts.isPropertyAccessExpression(each)) {
      visit(each.expression);

      return;
    }
    ts.forEachChild(each, visit);
  };
  visit(node);

  return found;
}

/** Carrier 1: what is wrong with one dynamic route file, if anything. */
function routeViolations(relative: string, source: string): string[] {
  const params = routeParams(relative);
  if (params.length === 0) {
    return [];
  }

  if (/(^|\/)_layout\.tsx?$/.test(relative)) {
    return [
      `${relative}: a layout inside a dynamic segment holds state above every ` +
        'child record; extend the record-identity guard before adding one (#91)',
    ];
  }

  // Parsed as its extension says, and never walked with syntax errors in it
  // (issue #95 retro: always-TSX hid every node after a `.ts` generic arrow).
  const file = parseSource(relative, source);
  const unreadable = syntaxErrors(file);
  if (unreadable.length > 0) {
    return unreadable.map((error) => `${relative}: parse error ${error}`);
  }

  const fromApp = new Set<string>();
  for (const statement of file.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.startsWith('@/')
    ) {
      const clause = statement.importClause;
      if (clause?.name !== undefined) {
        fromApp.add(clause.name.text);
      }
      const bindings = clause?.namedBindings;
      if (bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          fromApp.add(element.name.text);
        }
      }
    }
  }

  const problems: string[] = [];
  const visit = (node: ts.Node): void => {
    const opening = ts.isJsxElement(node)
      ? node.openingElement
      : ts.isJsxSelfClosingElement(node)
        ? node
        : undefined;
    if (
      opening !== undefined &&
      ts.isIdentifier(opening.tagName) &&
      /^[A-Z]/.test(opening.tagName.text) &&
      fromApp.has(opening.tagName.text)
    ) {
      const tag = opening.tagName.text;
      const key = opening.attributes.properties.find(
        (attribute): attribute is ts.JsxAttribute =>
          ts.isJsxAttribute(attribute) &&
          ts.isIdentifier(attribute.name) &&
          attribute.name.text === 'key',
      );
      const named =
        key?.initializer !== undefined && ts.isJsxExpression(key.initializer)
          ? identifiersIn(key.initializer)
          : new Set<string>();
      const missing = params.filter((param) => !named.has(param));
      if (missing.length > 0) {
        problems.push(
          `${relative}: <${tag}> must be keyed on ${missing
            .map((param) => `\`${param}\``)
            .join(', ')} so another record is a fresh mount (architecture §10, #91)`,
        );
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  return problems;
}

/** Carrier 2: a file outside `src/app/` that reads the route itself. */
function screenViolations(relative: string, source: string): string[] {
  if (relative.startsWith('src/app/')) {
    return [];
  }

  const match = ROUTE_READERS.exec(source);

  return match === null
    ? []
    : [
        `${relative}: calls ${match[1]} — only a route file reads its params, ` +
          'and passes the id to a screen keyed on it (architecture §10, #91)',
      ];
}

const walked = walk(srcDir).map((file) => ({
  file: path.relative(repoRoot, file).split(path.sep).join('/'),
  source: readFileSync(file, 'utf8'),
}));

describe('record-identity convention: a dynamic route keys its screen on its param', () => {
  it('discovers exactly the six dynamic route files (the walk is live)', () => {
    const discovered = walked
      .filter(({ file }) => routeParams(file).length > 0)
      .map(({ file }) => file)
      .sort();

    expect(discovered).toStrictEqual(DYNAMIC_ROUTES);
  });

  it('every dynamic route keys every screen it renders on its param', () => {
    expect(
      walked.flatMap(({ file, source }) => routeViolations(file, source)),
    ).toStrictEqual([]);
  });

  it('no file outside src/app/ reads the route itself', () => {
    expect(
      walked.flatMap(({ file, source }) => screenViolations(file, source)),
    ).toStrictEqual([]);
  });

  describe('non-tautology', () => {
    const imports =
      "import { useLocalSearchParams } from 'expo-router';\n" +
      "import { PatternEditorScreen } from '@/features/patterns/presentation/PatternEditorScreen';\n";
    const patternRoute = 'src/app/(tabs)/patterns/[patternId]/edit.tsx';

    function route(body: string): string {
      return (
        imports +
        'export default function Route() {\n' +
        "  const { patternId } = useLocalSearchParams<{ patternId: string }>();\n" +
        `  return ${body};\n}\n`
      );
    }

    it('(a) a dynamic route rendering its screen with no key is reported', () => {
      expect(
        routeViolations(patternRoute, route('<PatternEditorScreen patternId={patternId} />')),
      ).toHaveLength(1);
    });

    it("(b) a key naming another route's param is reported", () => {
      expect(
        routeViolations(
          patternRoute,
          route('<PatternEditorScreen key={guideId} patternId={patternId} />'),
        ),
      ).toHaveLength(1);
    });

    it('(c) a static key is reported', () => {
      expect(
        routeViolations(
          patternRoute,
          route('<PatternEditorScreen key="static" patternId={patternId} />'),
        ),
      ).toHaveLength(1);
      expect(
        routeViolations(
          patternRoute,
          route("<PatternEditorScreen key={'patternId'} patternId={patternId} />"),
        ),
      ).toHaveLength(1);
      expect(
        routeViolations(
          patternRoute,
          route('<PatternEditorScreen key={props.patternId} patternId={patternId} />'),
        ),
      ).toHaveLength(1);
    });

    it('(d) a two-param route keyed on one param is reported', () => {
      expect(
        routeViolations(
          'src/app/(tabs)/[a]/[b].tsx',
          route('<PatternEditorScreen key={a} patternId={b} />'),
        ),
      ).toHaveLength(1);
    });

    it('(f) a route the parser cannot read is reported, not walked (issue #95 retro)', () => {
      // Keyed correctly, but the element is never closed: walking the
      // error-recovered tree found nothing wrong.
      expect(
        routeViolations(
          patternRoute,
          route('<PatternEditorScreen key={patternId} patternId={patternId}>'),
        ).every((problem) => problem.includes('parse error')),
      ).toBe(true);
      expect(
        routeViolations(
          patternRoute,
          route('<PatternEditorScreen key={patternId} patternId={patternId}>'),
        ).length,
      ).toBeGreaterThan(0);
    });

    it('(e) a layout inside a dynamic segment is reported', () => {
      expect(
        routeViolations(
          'src/app/(tabs)/guides/[guideId]/_layout.tsx',
          "export default function Layout() { return null; }\n",
        ),
      ).toHaveLength(1);
    });

    it('(f, g) a non-route file reading the route is reported', () => {
      expect(
        screenViolations(
          'src/features/example/presentation/ExampleScreen.tsx',
          "const { id } = useLocalSearchParams<{ id: string }>();",
        ),
      ).toHaveLength(1);
      expect(
        screenViolations(
          'src/ui/example/useExample.ts',
          'const params = useGlobalSearchParams();',
        ),
      ).toHaveLength(1);
      expect(
        screenViolations('src/ui/example/useExample.ts', 'const route = useRoute();'),
      ).toHaveLength(1);
    });

    it('(h) a `.ts` file in a dynamic segment is parsed as TS: a generic arrow function is not misread as JSX (PR #122)', () => {
      // Parsed as TSX, the generic arrow is a syntax error and (f) reports it.
      expect(
        routeViolations(
          'src/app/(tabs)/patterns/[patternId]/pick.ts',
          'export const pick = <Value>(value: Value): Value => value;\n' +
            'export default function Route() { return null; }\n',
        ),
      ).toStrictEqual([]);
    });

    it('positives: a keyed screen, a static route, a template key and a Redirect pass', () => {
      expect(
        routeViolations(
          patternRoute,
          route('<PatternEditorScreen key={patternId} patternId={patternId} />'),
        ),
      ).toStrictEqual([]);
      expect(
        routeViolations(
          'src/app/(tabs)/patterns/new.tsx',
          imports + 'export default function Route() { return <PatternEditorScreen />; }\n',
        ),
      ).toStrictEqual([]);
      expect(
        routeViolations(
          'src/app/(tabs)/[a]/[b].tsx',
          route('<PatternEditorScreen key={`${a}/${b}`} patternId={b} />'),
        ),
      ).toStrictEqual([]);
      expect(
        routeViolations(
          patternRoute,
          "import { Redirect } from 'expo-router';\n" +
            "export default function Route() { return <Redirect href=\"/patterns\" />; }\n",
        ),
      ).toStrictEqual([]);
      // A route file itself may read its params; that is where they belong.
      expect(
        screenViolations(patternRoute, 'const { patternId } = useLocalSearchParams();'),
      ).toStrictEqual([]);
    });
  });
});

type StaticRoute =
  | { readonly kind: 'layout' | 'redirect' | 'library' }
  | {
      readonly kind: 'commit';
      /** The real-router suite holding both cases. */
      readonly suite: string;
      /** The next visit after a successful commit starts fresh. */
      readonly afterCommit: string;
      /** An abandoned, uncommitted draft survives a visit elsewhere. */
      readonly abandoned: string;
    }
  | {
      /**
       * A route that commits but holds no maker-typed draft (issue #123's
       * Back up or restore). What it holds while focused — a staged restore,
       * its confirmation, a status line — is dropped on blur by design, so
       * the second case pins that it does **not** survive a visit elsewhere.
       */
      readonly kind: 'commit-without-draft';
      readonly suite: string;
      readonly afterCommit: string;
      readonly droppedOnBlur: string;
    };

/** Every route file with no dynamic segment, classified. */
const STATIC_ROUTES: Readonly<Record<string, StaticRoute>> = {
  'src/app/_layout.tsx': { kind: 'layout' },
  'src/app/(tabs)/_layout.tsx': { kind: 'layout' },
  'src/app/index.tsx': { kind: 'redirect' },
  'src/app/(tabs)/dictionary/index.tsx': { kind: 'library' },
  'src/app/(tabs)/guides/index.tsx': { kind: 'library' },
  'src/app/(tabs)/patterns/index.tsx': { kind: 'library' },
  'src/app/(tabs)/patterns/new.tsx': {
    kind: 'commit',
    suite: 'tests/recordIdentity.test.tsx',
    afterCommit:
      'T-N3: a typed, un-added step is not carried into the next New pattern after a create',
    abandoned:
      'T-N2: an abandoned, uncreated draft survives leaving New pattern and returning',
  },
  'src/app/(tabs)/patterns/paste.tsx': {
    kind: 'commit',
    suite: 'tests/patternsNavigation.test.tsx',
    afterCommit:
      'after a save, the next visit is an empty paste with no review (reset on save)',
    abandoned: 'keeps an abandoned, edited draft across a tab switch',
  },
  'src/app/(tabs)/backup.tsx': {
    kind: 'commit-without-draft',
    suite: 'tests/backupNavigation.test.tsx',
    afterCommit:
      'backup: after a restore, the next visit starts idle with no dialog and shows this phone’s new counts',
    droppedOnBlur:
      'backup: a staged restore and its dialog are dropped by a visit elsewhere, and nothing is restored',
  },
  'src/app/(tabs)/guides/import.tsx': {
    kind: 'commit',
    suite: 'tests/staticRouteDrafts.test.tsx',
    afterCommit:
      'import: after a create, the next import starts at an empty link field and imports another guide',
    abandoned:
      'import: an abandoned link and an abandoned review survive a visit elsewhere',
  },
};

const COMMIT_CALL = /\b(?:create|save)[A-Z]\w*\s*\(/;
const FEATURE_IMPORT = /from\s+'@\/(features\/[^']+)'/g;

function resolveSource(alias: string): string | undefined {
  for (const extension of ['.tsx', '.ts']) {
    try {
      return readFileSync(path.join(srcDir, `${alias}${extension}`), 'utf8');
    } catch {
      // Try the next extension.
    }
  }

  return undefined;
}

/**
 * Whether a static route commits a draft: its screen module (each
 * `@/features/` import or re-export of the route file), or any `@/features/`
 * module that screen imports, calls a `create…(`/`save…(` write. `read`
 * resolves an `@/` path to source.
 */
function commitsDraft(
  routeSource: string,
  read: (alias: string) => string | undefined,
): boolean {
  const screens = [...routeSource.matchAll(FEATURE_IMPORT)].map(
    (match) => match[1] ?? '',
  );

  return screens.some((screen) => {
    const source = read(screen);
    if (source === undefined) {
      return false;
    }
    if (COMMIT_CALL.test(source)) {
      return true;
    }

    return [...source.matchAll(FEATURE_IMPORT)].some((match) =>
      COMMIT_CALL.test(read(match[1] ?? '') ?? ''),
    );
  });
}

function staticRouteViolations(
  routes: readonly { file: string; source: string }[],
  read: (alias: string) => string | undefined,
  suiteSource: (suite: string) => string,
): string[] {
  return routes.flatMap(({ file, source }) => {
    const entry = STATIC_ROUTES[file];
    if (entry === undefined) {
      return [
        `${file}: an unclassified static route — classify it in STATIC_ROUTES (#91)`,
      ];
    }
    if (entry.kind === 'commit-without-draft') {
      const cases = suiteSource(entry.suite);
      return [entry.afterCommit, entry.droppedOnBlur]
        .filter((title) => !cases.includes(`it('${title}`))
        .map((title) => `${file}: no case "${title}" in ${entry.suite} (#123)`);
    }
    if (entry.kind !== 'commit') {
      return commitsDraft(source, read)
        ? [
            `${file}: commits a draft but is classified "${entry.kind}"; a static ` +
              'route that commits must start fresh after the commit and keep an ' +
              'abandoned draft, each pinned by a router case (#91)',
          ]
        : [];
    }
    const cases = suiteSource(entry.suite);

    return [entry.afterCommit, entry.abandoned]
      .filter((title) => !cases.includes(`it('${title}`))
      .map((title) => `${file}: no case "${title}" in ${entry.suite} (#91)`);
  });
}

describe('record-identity convention: a static route that commits starts fresh after the commit', () => {
  const staticRoutes = walked.filter(
    ({ file }) => file.startsWith('src/app/') && routeParams(file).length === 0,
  );
  const suiteSource = (suite: string): string =>
    readFileSync(path.join(repoRoot, suite), 'utf8');

  it('classifies exactly the static route files on the tree (the walk is live)', () => {
    expect(staticRoutes.map(({ file }) => file).sort()).toStrictEqual(
      Object.keys(STATIC_ROUTES).sort(),
    );
  });

  it('detects the four committing routes from their screens', () => {
    expect(
      staticRoutes
        .filter(({ source }) => commitsDraft(source, resolveSource))
        .map(({ file }) => file)
        .sort(),
    ).toStrictEqual([
      'src/app/(tabs)/backup.tsx',
      'src/app/(tabs)/guides/import.tsx',
      'src/app/(tabs)/patterns/new.tsx',
      'src/app/(tabs)/patterns/paste.tsx',
    ]);
  });

  it('every committing static route is held to its two router cases', () => {
    expect(
      staticRouteViolations(staticRoutes, resolveSource, suiteSource),
    ).toStrictEqual([]);
  });

  it('non-tautology: an unclassified route, a committing route classified as a library, and a missing case are reported', () => {
    const fixtures: Readonly<Record<string, string>> = {
      'features/example/presentation/ExampleScreen':
        "import { useExample } from '@/features/example/presentation/useExample';",
      'features/example/presentation/useExample':
        'export function useExample() { repo.createExample(input); }',
    };
    const read = (alias: string): string | undefined => fixtures[alias];
    const route =
      "import { ExampleScreen } from '@/features/example/presentation/ExampleScreen';";

    expect(
      staticRouteViolations(
        [{ file: 'src/app/(tabs)/example/new.tsx', source: route }],
        read,
        () => '',
      ),
    ).toHaveLength(1);
    // A "library" whose screen's hook commits is caught one import level deep.
    expect(
      staticRouteViolations(
        [{ file: 'src/app/(tabs)/patterns/index.tsx', source: route }],
        read,
        () => '',
      ),
    ).toHaveLength(1);
    // A re-exported default screen is seen too.
    expect(
      commitsDraft(
        "export { ExampleScreen as default } from '@/features/example/presentation/ExampleScreen';",
        read,
      ),
    ).toBe(true);
    // A committing route whose two cases are gone: both reported.
    expect(
      staticRouteViolations(
        [{ file: 'src/app/(tabs)/guides/import.tsx', source: route }],
        read,
        () => '',
      ),
    ).toHaveLength(2);
    // The same for a committing route that holds no draft (#123).
    expect(
      staticRouteViolations(
        [{ file: 'src/app/(tabs)/backup.tsx', source: route }],
        read,
        () => '',
      ),
    ).toHaveLength(2);
    // A read-only library is not reported.
    expect(
      staticRouteViolations(
        [
          {
            file: 'src/app/(tabs)/patterns/index.tsx',
            source:
              "export { PatternsScreen as default } from '@/features/patterns/presentation/PatternsScreen';",
          },
        ],
        resolveSource,
        () => '',
      ),
    ).toStrictEqual([]);
  });
});
