/** @jest-environment node */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Issue #98 §6.4: a text field cannot be added without someone deciding what a
 * screen's main Save does with text left in it.
 *
 * The walk finds every field **by what it is** — a `<CraftTextField` or
 * `<TextInput` opening tag, including tags that span lines and spellings such as
 * `<Animated.TextInput` — under the whole of `src/`, defaulting every file to
 * included. Each one must appear in the closed manifest below with a reason.
 * A field marked `registered` must sit in a component that calls
 * `useOpenDraft(`, the call a field has to make so the main Save commits it or
 * stops on it. The plan scoped the walk to `src/features/patterns`; it walks all
 * of `src/` so the guide editor's fields (#119) and any new screen's fields are
 * classified too, rather than escaping.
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
  /** The guide editor's open fields: Save details still ignores them (#119). */
  | 'deferred-119'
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
    'deferred-119',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: AddGuideStepField :: "New step timestamp"':
    'deferred-119',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: AddGuideStepField :: "New step transcript excerpt"':
    'deferred-119',
  'src/features/guides/presentation/GuideEditorScreen.tsx :: AddGuideStepField :: "New step note"':
    'deferred-119',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} instruction`}':
    'deferred-119',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} timestamp`}':
    'deferred-119',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} transcript excerpt`}':
    'deferred-119',
  'src/features/guides/presentation/GuideStepEditorRow.tsx :: GuideStepEditorRow :: {`Edit step ${number} note`}':
    'deferred-119',
  // In the guide editor, beside its Save details; #119 decides what Save does with it.
  'src/features/guides/presentation/GuidePasteSection.tsx :: GuidePasteSection :: "Pasted YouTube chapters or transcript"':
    'deferred-119',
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
  /** The enclosing component's source text. */
  readonly component: string;
}

/** Every text field in one source, keyed `file :: component :: label`. */
function findFields(file: string, source: string): FoundField[] {
  const components = componentsOf(source);
  const tags = /(?<![\w])<(?:\w+\.)?(?:CraftTextField|TextInput)\b/g;

  return [...source.matchAll(tags)].map((match) => {
    const tag = tagBody(source, match.index + match[0].length);
    const owner = [...components].reverse().find((each) => each.start < match.index);

    return {
      key: `${file} :: ${owner?.name ?? '(module)'} :: ${labelOf(tag)}`,
      component: owner?.text ?? source,
    };
  });
}

/** What the guard reports for a set of sources: empty when the tree conforms. */
function violations(
  sources: readonly { file: string; source: string }[],
  manifest: Readonly<Record<string, Classification>>,
): string[] {
  const found = sources.flatMap(({ file, source }) => findFields(file, source));
  const problems: string[] = [];
  const seen = new Set<string>();

  for (const field of found) {
    seen.add(field.key);
    const classification = manifest[field.key];
    if (classification === undefined) {
      problems.push(`unclassified field: ${field.key}`);
    } else if (classification === 'registered' && !field.component.includes('useOpenDraft(')) {
      problems.push(`registered but its component never calls useOpenDraft(: ${field.key}`);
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
    // The hook's own module defines it; it is not a call site.
    const registering = sources.flatMap(({ file, source }) =>
      file === 'src/ui/components/openDrafts.ts' ? [] : componentsOf(source)
        .filter((component) => component.text.includes('useOpenDraft('))
        .map((component) => `${file} :: ${component.name}`),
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

    it('reports a manifest entry whose field is gone', () => {
      expect(
        violations([{ file, source: 'function Empty() { return null; }' }], {
          [`${file} :: Empty :: "Gone"`]: 'no-main-save',
        }),
      ).toStrictEqual([`manifest entry with no field: ${file} :: Empty :: "Gone"`]);
    });
  });
});
