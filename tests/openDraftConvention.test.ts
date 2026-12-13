/** @jest-environment node */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

import { parseSource, syntaxErrors } from './support/parseSource';

/**
 * Issue #98 §6.4: a text field cannot be added without someone deciding what a
 * screen's main Save does with text left in it.
 *
 * It walks every `.ts`/`.tsx` file under `src/`, defaulting each to included,
 * and reports a text field written in one of these forms (each has a
 * known-bad sample in the non-tautology block below):
 *
 * 1. a `<CraftTextField …>` opening tag, including one that spans lines and has
 *    an arrow function before its label (`<CraftTextField onChangeText={(v) =>
 *    …} accessibilityLabel="Yarn weight" />`);
 * 2. a `<TextInput …>` opening tag (`<TextInput accessibilityLabel="Hook size" />`);
 * 3. a namespaced tag of either (`<Animated.TextInput accessibilityLabel={hookLabel} />`);
 * 4. a tag of a local alias of either: `const Field = CraftTextField`,
 *    `import { TextInput as HookInput }`, or
 *    `const Animated2 = Animated.createAnimatedComponent(TextInput)`.
 *
 * Any other spelling is not claimed. Each field found must appear in the
 * closed manifest below with a reason, and each entry must still have its
 * field. A field marked `registered` must sit in a top-level `function`
 * component whose parsed syntax tree **calls** `useOpenDraft(…)` (sample: a
 * component whose only mention is a comment or string is reported); a call in
 * an arrow-function component or a class is not claimed. The plan scoped the
 * walk to `src/features/patterns`; it walks all of `src/` so the guide
 * editor's fields (#119, now `registered`) and any new screen's fields are
 * classified too.
 *
 * **What it does not see (PR #122 verify; `docs/runbooks/test-debt.md`):** a
 * field rendered through a wrapper component — a new form rendering the
 * existing `<NotesField>`, `<AddStepField>` or `<PatternStepEditorRow>` — is
 * classified once, where the wrapper renders its tag, not at each new use. A
 * new form that reuses a wrapper therefore needs its own router case; this
 * guard cannot ask for one.
 *
 * The router cases in `openDraftSave.test.tsx` are what prove a `registered`
 * field actually works; this guard makes a human classify every new one.
 */

type Classification =
  /** Registers with its form's open-drafts registry (`useOpenDraft`). */
  | 'registered'
  /** Form state the main Save already reads (title, notes, creator). */
  | 'saved-by-main-save'
  /** No main Save on that screen can leave this text behind. */
  | 'no-main-save'
  /** The field primitive's own input. */
  | 'primitive';

const MANIFEST: Readonly<Record<string, Classification>> = {
  // Pattern editor and New pattern form (PatternEditorScreen).
  'src/features/patterns/presentation/PatternEditorScreen.tsx :: CreatePatternForm :: "Pattern title"':
    'saved-by-main-save',
  'src/features/patterns/presentation/PatternEditorScreen.tsx :: EditPatternForm :: "Pattern title"':
    'saved-by-main-save',
  'src/features/patterns/presentation/PatternEditorScreen.tsx :: NotesField :: "Pattern notes"':
    'saved-by-main-save',
  'src/features/patterns/presentation/PatternEditorScreen.tsx :: AddSectionField :: "New section name"':
    'registered',
  'src/features/patterns/presentation/PatternEditorScreen.tsx :: AddStepField :: {fieldLabel}':
    'registered',
  'src/features/patterns/presentation/PatternStepEditorRow.tsx :: PatternStepEditorRow :: {`Edit step ${number}`}':
    'registered',
  "src/features/patterns/presentation/PatternSectionEditor.tsx :: PatternSectionEditor :: {label('nameField')}":
    'registered',
  // Paste a pattern.
  'src/features/patterns/presentation/PastePatternScreen.tsx :: PasteInput :: "Pasted pattern text"':
    'no-main-save',
  'src/features/patterns/presentation/PastePatternScreen.tsx :: PasteReview :: "Pattern title"':
    'saved-by-main-save',
  'src/features/patterns/presentation/PastePatternScreen.tsx :: PasteReview :: "Pattern notes"':
    'saved-by-main-save',
  "src/features/patterns/presentation/PastePatternScreen.tsx :: PastedSectionReview :: {label('nameField')}":
    'registered',
  // Guides.
  'src/features/guides/presentation/GuideEditorScreen.tsx :: EditGuideForm :: "Guide title"':
    'saved-by-main-save',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: EditGuideForm :: "Guide notes"':
    'saved-by-main-save',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: AddGuideStepField :: "New step instruction"':
    'registered',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: AddGuideStepField :: "New step timestamp"':
    'registered',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: AddGuideStepField :: "New step transcript excerpt"':
    'registered',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: AddGuideStepField :: "New step note"':
    'registered',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} instruction`}':
    'registered',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} timestamp`}':
    'registered',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} transcript excerpt`}':
    'registered',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} note`}':
    'registered',
  // In the guide editor, beside its Save details. A paste is written only after
  // its own review and confirm, so Save details leaves it alone (#119 owner
  // decision Q2 (a), https://github.com/ciaran-slow/MellowMaker/issues/119#issuecomment-7640415353).
  'src/features/guides/presentation/GuidePasteSection.tsx :: GuidePasteSection :: "Pasted YouTube chapters or transcript"':
    'no-main-save',
  'src/features/guides/presentation/GuideImportScreen.tsx :: UrlEntryForm :: "YouTube link"':
    'no-main-save',
  'src/features/guides/presentation/GuideImportScreen.tsx :: GuideReviewForm :: "Guide title"':
    'saved-by-main-save',
  'src/features/guides/presentation/GuideImportScreen.tsx :: GuideReviewForm :: "Guide creator"':
    'saved-by-main-save',
  'src/features/guides/presentation/SaveGuideAsPatternScreen.tsx :: ReviewForm :: "Pattern title"':
    'saved-by-main-save',
  // Elsewhere.
  'src/features/dictionary/presentation/DictionaryScreen.tsx :: DictionaryScreen :: "Search stitches"':
    'no-main-save',
  'src/ui/components/CraftCounter.tsx :: CraftCounter :: "Counter name"': 'no-main-save',
  'src/ui/components/CraftTextField.tsx :: CraftTextField :: (none)': 'primitive',
};

const repoRoot = path.resolve(__dirname, '..');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }

    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

/** Index just past the balanced `{…}` starting at `open`. */
function skipBraces(source: string, open: number): number {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const char = source[index];
    if (char === '{') {
      depth += 1;
    } else if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return index + 1;
      }
    }
  }

  return source.length;
}

/** The opening tag's text, from after its name to its closing `>` at depth 0. */
function tagBody(source: string, from: number): string {
  let index = from;
  while (index < source.length) {
    const char = source[index];
    if (char === '{') {
      index = skipBraces(source, index);
      continue;
    }
    if (char === '"' || char === "'") {
      index = source.indexOf(char, index + 1) + 1;
      continue;
    }
    if (char === '>') {
      return source.slice(from, index);
    }
    index += 1;
  }

  return source.slice(from);
}

function labelOf(tag: string): string {
  const match = /\baccessibilityLabel=/.exec(tag);
  if (match === null) {
    return '(none)';
  }
  const start = match.index + match[0].length;
  if (tag[start] === '{') {
    return tag.slice(start, skipBraces(tag, start));
  }
  const quote = tag[start] as string;

  return tag.slice(start, tag.indexOf(quote, start + 1) + 1);
}

const COMPONENT = /^(?:export )?function (\w+)/gm;

/** Every component in a source: its name and its text up to the next one. */
function componentsOf(source: string): { name: string; start: number; text: string }[] {
  const starts = [...source.matchAll(COMPONENT)].map((match) => ({
    name: match[1] as string,
    start: match.index,
  }));

  return starts.map((each, index) => ({
    ...each,
    text: source.slice(each.start, starts[index + 1]?.start ?? source.length),
  }));
}

interface FoundField {
  readonly key: string;
  /** The enclosing top-level component's name. */
  readonly owner: string;
}

const FIELD_NAMES = '(?:CraftTextField|TextInput)';

/** The field primitives' names in this source, with any local alias of them. */
function fieldTagNames(source: string): string[] {
  const names = [`(?:\\w+\\.)?${FIELD_NAMES}`];
  const aliases = [
    // import { TextInput as Field } from 'react-native'
    new RegExp(`\\b${FIELD_NAMES}\\s+as\\s+(\\w+)`, 'g'),
    // const Field = CraftTextField; const Field = Animated.createAnimatedComponent(TextInput)
    new RegExp(
      `\\b(?:const|let|var)\\s+(\\w+)\\s*=\\s*(?:[\\w.]+\\(\\s*)?(?:\\w+\\.)?${FIELD_NAMES}\\b`,
      'g',
    ),
  ];
  for (const alias of aliases) {
    for (const match of source.matchAll(alias)) {
      names.push(match[1] as string);
    }
  }

  return names;
}

/** Every text field in one source, keyed `file :: component :: label`. */
function findFields(file: string, source: string): FoundField[] {
  const components = componentsOf(source);
  const tags = new RegExp(`(?<![\\w.])<(?:${fieldTagNames(source).join('|')})\\b`, 'g');

  return [...source.matchAll(tags)].map((match) => {
    const tag = tagBody(source, match.index + match[0].length);
    const owner = [...components].reverse().find((each) => each.start < match.index);

    return {
      key: `${file} :: ${owner?.name ?? '(module)'} :: ${labelOf(tag)}`,
      owner: owner?.name ?? '(module)',
    };
  });
}

/**
 * The top-level components whose syntax tree calls `useOpenDraft(…)`. Read
 * from the parsed tree, so a comment or a string naming the hook does not
 * count (PR #122 verify).
 */
function registeringComponents(file: string, source: string): Set<string> {
  const tree = parseSource(file, source);
  const errors = syntaxErrors(tree);
  if (errors.length > 0) {
    throw new Error(`${file} did not parse: ${errors.join('; ')}`);
  }
  const names = new Set<string>();
  const visit = (node: ts.Node, owner: string | undefined) => {
    const current =
      ts.isFunctionDeclaration(node) && node.name !== undefined && ts.isSourceFile(node.parent)
        ? node.name.text
        : owner;
    if (
      current !== undefined &&
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'useOpenDraft'
    ) {
      names.add(current);
    }
    ts.forEachChild(node, (child) => {
      visit(child, current);
    });
  };
  visit(tree, undefined);

  return names;
}

/** What the guard reports for a set of sources: empty when the tree conforms. */
function violations(
  sources: readonly { file: string; source: string }[],
  manifest: Readonly<Record<string, Classification>>,
): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();

  for (const { file, source } of sources) {
    const registering = registeringComponents(file, source);
    for (const field of findFields(file, source)) {
      seen.add(field.key);
      const classification = manifest[field.key];
      if (classification === undefined) {
        problems.push(`unclassified field: ${field.key}`);
      } else if (classification === 'registered' && !registering.has(field.owner)) {
        problems.push(`registered but its component never calls useOpenDraft(: ${field.key}`);
      }
    }
  }
  for (const key of Object.keys(manifest)) {
    if (!seen.has(key)) {
      problems.push(`manifest entry with no field: ${key}`);
    }
  }

  return problems;
}

const sources = walk(path.join(repoRoot, 'src')).map((file) => ({
  file: path.relative(repoRoot, file),
  source: readFileSync(file, 'utf8'),
}));

describe('every text field is classified for the main Save (issue #98)', () => {
  it('walks a non-trivial tree and finds the known fields (not vacuous)', () => {
    expect(sources.length).toBeGreaterThan(30);
    const found = sources.flatMap(({ file, source }) => findFields(file, source));
    expect(found.length).toBe(Object.keys(MANIFEST).length);
  });

  it('every field is in the manifest, every entry has a field, and every registered field registers', () => {
    expect(violations(sources, MANIFEST)).toStrictEqual([]);
  });

  it('every component that calls useOpenDraft( renders a field the manifest marks registered', () => {
    const registering = sources.flatMap(({ file, source }) =>
      [...registeringComponents(file, source)].map((name) => `${file} :: ${name}`),
    );
    const registeredOwners = Object.entries(MANIFEST)
      .filter(([, classification]) => classification === 'registered')
      .map(([key]) => key.split(' :: ').slice(0, 2).join(' :: '));

    expect([...new Set(registering)].sort()).toStrictEqual([...new Set(registeredOwners)].sort());
  });

  describe('non-tautology: one planted violation per carrier', () => {
    const file = 'src/features/patterns/presentation/Planted.tsx';

    it('reports an unlisted <CraftTextField, even with an arrow function before its label', () => {
      const source = `function YarnForm() {
  return (
    <CraftTextField
      onChangeText={(value) => setYarn(value > '' ? value : '')}
      accessibilityLabel="Yarn weight"
    />
  );
}`;
      expect(violations([{ file, source }], {})).toStrictEqual([
        `unclassified field: ${file} :: YarnForm :: "Yarn weight"`,
      ]);
    });

    it('reports an unlisted <TextInput and an <Animated.TextInput', () => {
      const source = `export function HookForm() {
  return <><TextInput accessibilityLabel="Hook size" /><Animated.TextInput accessibilityLabel={hookLabel} /></>;
}`;
      expect(violations([{ file, source }], {})).toStrictEqual([
        `unclassified field: ${file} :: HookForm :: "Hook size"`,
        `unclassified field: ${file} :: HookForm :: {hookLabel}`,
      ]);
    });

    it('reports a registered field whose component does not call useOpenDraft(, even when another component in the file does', () => {
      const source = `function Registers() {
  useOpenDraft(undefined);
  return <CraftTextField accessibilityLabel="One" />;
}

function Forgets() {
  return <CraftTextField accessibilityLabel="Two" />;
}`;
      expect(
        violations([{ file, source }], {
          [`${file} :: Registers :: "One"`]: 'registered',
          [`${file} :: Forgets :: "Two"`]: 'registered',
        }),
      ).toStrictEqual([
        `registered but its component never calls useOpenDraft(: ${file} :: Forgets :: "Two"`,
      ]);
    });

    it('reports an unlisted field rendered through a local alias (const or import-as)', () => {
      const source = `import { TextInput as HookInput } from 'react-native';
const Field = CraftTextField;
const Animated2 = Animated.createAnimatedComponent(TextInput);

export function AliasForm() {
  return <><Field accessibilityLabel="Yarn weight" /><HookInput accessibilityLabel="Hook size" /><Animated2 accessibilityLabel="Gauge" /></>;
}`;
      expect(violations([{ file, source }], {})).toStrictEqual([
        `unclassified field: ${file} :: AliasForm :: "Yarn weight"`,
        `unclassified field: ${file} :: AliasForm :: "Hook size"`,
        `unclassified field: ${file} :: AliasForm :: "Gauge"`,
      ]);
    });

    it('does not accept a comment or a string naming useOpenDraft( as the call', () => {
      const source = `function Commented() {
  // useOpenDraft(draft) — registers while open
  const note = 'useOpenDraft(';
  return <CraftTextField accessibilityLabel="One" />;
}`;
      expect(
        violations([{ file, source }], { [`${file} :: Commented :: "One"`]: 'registered' }),
      ).toStrictEqual([
        `registered but its component never calls useOpenDraft(: ${file} :: Commented :: "One"`,
      ]);
    });

    it('reports a manifest entry whose field is gone', () => {
      expect(
        violations([{ file, source: 'function Empty() { return null; }' }], {
          [`${file} :: Empty :: "Gone"`]: 'no-main-save',
        }),
      ).toStrictEqual([`manifest entry with no field: ${file} :: Empty :: "Gone"`]);
    });
  });
});
