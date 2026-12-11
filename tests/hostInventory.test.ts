import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { parseSource, syntaxErrors } from './support/parseSource';

/**
 * Issue #133: every place the app's own code under `src/` can name or reach a
 * network host, as a closed list that `docs/architecture.md` §12's host table
 * must agree with.
 *
 * **Coverage, a closed list of carriers** (TypeScript AST of every `.ts`/`.tsx`
 * file under `src/`; comments are not nodes, so a URL in a comment is never
 * reported):
 *
 * - **C1** a string, no-substitution template, template head/middle/tail or
 *   regular-expression literal whose text contains `://`
 *   (sample: `'https://evil.example/x'`; a regular expression holds `://` only
 *   inside a character class, `/[://]/`, so an escaped `/https?:\/\//` is not
 *   reported);
 * - **C2** a call whose callee name ends in `fetch` or is `fetchFn`
 *   (`fetch(u)`, `window.fetch(u)`, `Image.prefetch(u)`, `fetchFn(u)`), and
 *   `new XMLHttpRequest`, `new WebSocket`, `new EventSource`
 *   (sample: `fetch(u)`);
 * - **C3** a JSX `source` attribute whose value is an object literal with a
 *   `uri` property (sample: `<Image source={{ uri: u }} />`);
 * - **C4** an import of `react-native-webview`, `react-native-youtube-iframe`,
 *   `expo-image`, `expo-web-browser` or `expo-linking`, and `Linking` imported
 *   from `react-native` (sample: `import { WebView } from 'react-native-webview'`).
 *
 * Any other spelling is not claimed: for example a URL assembled from pieces
 * none of which contains `://`, a `require()` of one of the C4 modules, a call
 * through an alias (`const get = fetch; get(u)`), or a request a dependency
 * makes on its own (the update check, YouTube's player: §12 lists those).
 * Also not claimed (#133 verify, each planted and not reported): `Linking`
 * reached through a namespace or default import of `react-native`
 * (`import * as RN …; RN.Linking.openURL(u)`); a re-export or dynamic import of
 * a C4 module (`export { WebView } from 'react-native-webview'`,
 * `import('react-native-webview')`, `import W = require(…)`); a `source` whose
 * `uri` arrives through a variable or an array (`source={s}`,
 * `source={[{ uri: u }]}`); `<Image src={u} />`; `Image.getSize(u, …)`;
 * `navigator.sendBeacon(u)`; an expo-router `router.push(u)` of an outside URL;
 * and `<SvgUri uri={u} />`. None of these is in `src/` today (the reviewer's
 * grep). And what the app hands to the page by `injectJavaScript` (a tapped
 * step's time, through the library's `seekTo`) is not a carrier here; §12's
 * table has a row for it, naming `useGuidePlayer.ts` without its `src/` path so
 * T6's file match stays the list of files that make or cause a request.
 *
 * The inventory is matched by file, carrier and text, not by line, so an edit
 * nearby does not churn it (plan D4). A new site is red until it is classified
 * here, and a removed one is red until its row is removed.
 */

type Carrier = 'C1' | 'C2' | 'C3' | 'C4';

type Site = { readonly file: string; readonly carrier: Carrier; readonly text: string };

type InventoryRow = Site & {
  /** Whether this site makes, or causes the platform to make, a request. */
  readonly requests: boolean;
  readonly role: string;
};

const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src');

const FETCH_CALLEE = /(?:fetch|^fetchFn)$/;
const REQUEST_CONSTRUCTORS = new Set(['XMLHttpRequest', 'WebSocket', 'EventSource']);
const NETWORK_MODULES = new Set([
  'react-native-webview',
  'react-native-youtube-iframe',
  'expo-image',
  'expo-web-browser',
  'expo-linking',
]);

/** The closed list. Text for C3 is the JSX element's tag name. */
export const INVENTORY: readonly InventoryRow[] = [
  {
    file: 'src/platform/network/youtubeOembedGateway.ts',
    carrier: 'C1',
    text: 'https://www.youtube.com/watch?v=',
    requests: false,
    role: 'oEmbed parameter: the watch URL sent as the url= query value',
  },
  {
    file: 'src/platform/network/youtubeOembedGateway.ts',
    carrier: 'C1',
    text: 'https://www.youtube.com/oembed?url=',
    requests: true,
    role: 'the oEmbed request to www.youtube.com',
  },
  {
    file: 'src/platform/network/youtubeOembedGateway.ts',
    carrier: 'C2',
    text: 'fetchFn',
    requests: true,
    role: 'sends the oEmbed request',
  },
  {
    file: 'src/domain/guides/youtubeUrl.ts',
    carrier: 'C1',
    text: 'https://www.youtube.com/watch?v=',
    requests: false,
    role: 'canonical watch link: stored, and opened only by the link-out',
  },
  {
    file: 'src/domain/guides/youtubeUrl.ts',
    carrier: 'C1',
    text: 'https://',
    requests: false,
    role: 'scheme prefix added to pasted text before parsing; never requested',
  },
  {
    file: 'src/features/guides/presentation/GuideImportScreen.tsx',
    carrier: 'C3',
    text: 'Image',
    requests: true,
    role: 'thumbnail <Image>; the host is whatever oEmbed named',
  },
  {
    file: 'src/features/guides/presentation/GuideListRow.tsx',
    carrier: 'C3',
    text: 'Image',
    requests: true,
    role: 'thumbnail <Image>; the host is whatever oEmbed named',
  },
  {
    file: 'src/features/guides/presentation/GuideVideoPlayer.tsx',
    carrier: 'C4',
    text: 'react-native-youtube-iframe',
    requests: true,
    role: 'the player web view (its page asks www.youtube.com for the IFrame API)',
  },
  {
    file: 'src/features/guides/presentation/GuideVideoPlayer.tsx',
    carrier: 'C1',
    text: 'https://com.ciaranslow.mellowmaker',
    requests: false,
    role: "the in-app page's base address, its origin and Referer: the app and its libraries make no request to it (read); whether the platform web views do is not established",
  },
  {
    file: 'src/features/guides/presentation/useGuidePlayer.ts',
    carrier: 'C4',
    text: 'react-native-youtube-iframe',
    requests: false,
    role: 'import type { YoutubeIframeRef }: a type only, erased at build',
  },
  {
    file: 'src/features/guides/presentation/GuidePlayerPlaceholder.tsx',
    carrier: 'C4',
    text: 'Linking',
    requests: true,
    role: 'link-out: hands the watch URL to the OS',
  },
];

function stringLiteralText(node: ts.Node): string | undefined {
  if (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
  ) {
    return node.text;
  }
  if (ts.isRegularExpressionLiteral(node)) {
    return node.text;
  }
  return undefined;
}

function calleeName(expression: ts.Expression): string | undefined {
  if (ts.isIdentifier(expression)) {
    return expression.text;
  }
  if (ts.isPropertyAccessExpression(expression)) {
    return expression.name.text;
  }
  return undefined;
}

function jsxTagName(attribute: ts.JsxAttribute): string {
  const element = attribute.parent.parent;
  return ts.isJsxSelfClosingElement(element) || ts.isJsxOpeningElement(element)
    ? element.tagName.getText()
    : '?';
}

/**
 * Every C1–C4 site in one file's text. `fileName` is the repository-relative
 * path; it decides the parse kind and is what the sites carry.
 */
export function sitesIn(fileName: string, text: string): Site[] {
  const file = parseSource(fileName, text);
  const errors = syntaxErrors(file);
  if (errors.length > 0) {
    throw new Error(`${fileName} did not parse:\n${errors.join('\n')}`);
  }

  const sites: Site[] = [];
  const add = (carrier: Carrier, siteText: string) =>
    sites.push({ file: fileName, carrier, text: siteText });

  function visit(node: ts.Node): void {
    const literal = stringLiteralText(node);
    if (literal !== undefined && literal.includes('://')) {
      add('C1', literal);
    }

    if (ts.isCallExpression(node)) {
      const name = calleeName(node.expression);
      if (name !== undefined && FETCH_CALLEE.test(name)) {
        add('C2', name);
      }
    }
    if (ts.isNewExpression(node)) {
      const name = calleeName(node.expression);
      if (name !== undefined && REQUEST_CONSTRUCTORS.has(name)) {
        add('C2', `new ${name}`);
      }
    }

    if (
      ts.isJsxAttribute(node) &&
      node.name.getText() === 'source' &&
      node.initializer !== undefined &&
      ts.isJsxExpression(node.initializer) &&
      node.initializer.expression !== undefined &&
      ts.isObjectLiteralExpression(node.initializer.expression) &&
      node.initializer.expression.properties.some(
        (property) => property.name !== undefined && property.name.getText() === 'uri',
      )
    ) {
      add('C3', jsxTagName(node));
    }

    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const moduleName = node.moduleSpecifier.text;
      if (NETWORK_MODULES.has(moduleName)) {
        add('C4', moduleName);
      }
      const bindings = node.importClause?.namedBindings;
      if (moduleName === 'react-native' && bindings !== undefined && ts.isNamedImports(bindings)) {
        for (const element of bindings.elements) {
          if ((element.propertyName ?? element.name).text === 'Linking') {
            add('C4', 'Linking');
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(file);
  return sites;
}

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function key(site: Site): string {
  return `${site.file} | ${site.carrier} | ${site.text}`;
}

/** Sites the inventory does not list, and inventory rows no site matched (multiset). */
function compare(sites: readonly Site[], inventory: readonly Site[]) {
  const remaining = inventory.map(key);
  const unclassified: string[] = [];
  for (const site of sites) {
    const index = remaining.indexOf(key(site));
    if (index === -1) {
      unclassified.push(key(site));
    } else {
      remaining.splice(index, 1);
    }
  }
  return { unclassified, unmatched: remaining };
}

function srcSites(): Site[] {
  return walk(srcDir)
    .sort()
    .flatMap((full) =>
      sitesIn(path.relative(repoRoot, full).split(path.sep).join('/'), readFileSync(full, 'utf8')),
    );
}

const EVIDENCE_LABELS = ['read upstream', 'read', 'observed', 'documented', 'not established'];

type HostRow = { what: string; host: string; where: string; evidence: string };

/** The rows of the table between the `host-inventory` markers. */
export function hostTable(markdown: string): HostRow[] {
  const start = markdown.indexOf('<!-- host-inventory:start -->');
  const end = markdown.indexOf('<!-- host-inventory:end -->');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('host-inventory markers not found');
  }
  const lines = markdown
    .slice(start, end)
    .split('\n')
    .filter((line) => line.trim().startsWith('|'));
  const [header, separator, ...rows] = lines;
  const cells = (line: string) =>
    line
      .trim()
      .replace(/^\||\|$/g, '')
      .split('|')
      .map((cell) => cell.trim());
  if (header === undefined || separator === undefined) {
    throw new Error('host-inventory table has no header');
  }
  expect(cells(header)).toStrictEqual(['What', 'Host', 'Where', 'Evidence']);

  return rows.map((row) => {
    const [what = '', host = '', where = '', evidence = ''] = cells(row);
    return { what, host, where, evidence };
  });
}

function srcPathsIn(rows: readonly HostRow[]): string[] {
  return [
    ...new Set(rows.flatMap((row) => row.where.match(/src\/[\w./-]+\.tsx?/g) ?? [])),
  ].sort();
}

function badEvidence(rows: readonly HostRow[]): string[] {
  return rows
    .filter((row) => {
      const cell = row.evidence.replace(/^\*+/, '').toLowerCase();
      return !EVIDENCE_LABELS.some((label) => cell.startsWith(label));
    })
    .map((row) => `${row.what}: ${row.evidence}`);
}

const requestFiles = [
  ...new Set(INVENTORY.filter((row) => row.requests).map((row) => row.file)),
].sort();

describe('host inventory (issue #133)', () => {
  it('T4: the walk of src/ finds exactly the inventory', () => {
    expect(compare(srcSites(), INVENTORY)).toStrictEqual({
      unclassified: [],
      unmatched: [],
    });
  });

  describe('T5: each carrier reports a planted site, and a comment does not', () => {
    it.each<[Carrier, string, string, string]>([
      ['C1', 'src/planted/url.ts', "export const u = 'https://evil.example/x';\n", 'https://evil.example/x'],
      ['C2', 'src/planted/request.ts', 'export const r = (u: string) => fetch(u);\n', 'fetch'],
      [
        'C3',
        'src/planted/Picture.tsx',
        "import { Image } from 'react-native';\nexport const P = ({ u }: { u: string }) => <Image source={{ uri: u }} />;\n",
        'Image',
      ],
      [
        'C4',
        'src/planted/Page.tsx',
        "import { WebView } from 'react-native-webview';\nexport const W = WebView;\n",
        'react-native-webview',
      ],
    ])('%s comes back unclassified', (carrier, fileName, text, siteText) => {
      const { unclassified } = compare([...srcSites(), ...sitesIn(fileName, text)], INVENTORY);

      expect(unclassified).toStrictEqual([`${fileName} | ${carrier} | ${siteText}`]);
    });

    it.each<[string, string, string]>([
      ['C1', 'export const u = `https://evil.example/${1}/x`;\n', 'https://evil.example/'],
      ['C1', 'export const u = `a${1}https://evil.example/${2}`;\n', 'https://evil.example/'],
      ['C1', 'export const u = `a${1}b${2}https://evil.example/x`;\n', 'https://evil.example/x'],
      ['C1', 'export const u = `https://evil.example/x`;\n', 'https://evil.example/x'],
      ['C1', 'export const r = /[://]/;\n', '/[://]/'],
      ['C2', 'export const r = (u: string) => window.fetch(u);\n', 'fetch'],
      ['C2', "import { Image } from 'react-native';\nexport const r = (u: string) => Image.prefetch(u);\n", 'prefetch'],
      ['C2', 'export const r = () => new XMLHttpRequest();\n', 'new XMLHttpRequest'],
      ['C2', 'export const r = (u: string) => new WebSocket(u);\n', 'new WebSocket'],
      ['C2', 'export const r = (u: string) => new EventSource(u);\n', 'new EventSource'],
      ['C4', "import * as Browser from 'expo-web-browser';\nexport const b = Browser;\n", 'expo-web-browser'],
      ['C4', "import { Image } from 'expo-image';\nexport const i = Image;\n", 'expo-image'],
      ['C4', "import * as L from 'expo-linking';\nexport const l = L;\n", 'expo-linking'],
      ['C4', "import { Linking as L } from 'react-native';\nexport const l = L;\n", 'Linking'],
    ])('%s also reports the listed spelling in %p', (carrier, text, siteText) => {
      expect(sitesIn('src/planted/spelling.ts', text)).toStrictEqual([
        { file: 'src/planted/spelling.ts', carrier, text: siteText },
      ]);
    });

    it('a URL inside a comment is not reported', () => {
      const text =
        "// see https://evil.example/x\n/** https://evil.example/y */\nexport const n = 1;\n";

      expect(sitesIn('src/planted/commented.ts', text)).toStrictEqual([]);
      // The same text as a literal is reported, so the fixture reaches C1.
      expect(sitesIn('src/planted/literal.ts', "export const u = 'see https://evil.example/x';\n")).toHaveLength(1);
    });
  });

  describe('T6: architecture §12 host table agrees', () => {
    const architecture = readFileSync(path.join(repoRoot, 'docs', 'architecture.md'), 'utf8');

    it('names exactly the src/ files that make or cause a request, each row with an evidence label', () => {
      const rows = hostTable(architecture);

      expect(srcPathsIn(rows)).toStrictEqual(requestFiles);
      expect(badEvidence(rows)).toStrictEqual([]);
    });

    it('goes red on a table missing the player row', () => {
      const rows = hostTable(architecture).filter(
        (row) => !row.where.includes('GuideVideoPlayer.tsx'),
      );

      expect(srcPathsIn(rows)).not.toStrictEqual(requestFiles);
      expect(requestFiles).toContain('src/features/guides/presentation/GuideVideoPlayer.tsx');
    });

    it('goes red on a row without an evidence label', () => {
      const planted = [
        '<!-- host-inventory:start -->',
        '| What | Host | Where | Evidence |',
        '| --- | --- | --- | --- |',
        '| Thumbnail | oEmbed host | `src/features/guides/presentation/GuideListRow.tsx` | probably fine |',
        '<!-- host-inventory:end -->',
      ].join('\n');

      expect(badEvidence(hostTable(planted))).toStrictEqual(['Thumbnail: probably fine']);
    });
  });
});
