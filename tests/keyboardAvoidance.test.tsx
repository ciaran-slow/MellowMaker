import { fireEvent, render, screen } from '@testing-library/react-native';
import { renderRouter, screen as routerScreen } from 'expo-router/testing-library';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { useContext } from 'react';
import {
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type TextStyle,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createAppDatabase } from '@/platform/database/createAppDatabase';
import { CraftTextField } from '@/ui/components/CraftTextField';
import { Screen } from '@/ui/components/Screen';
import {
  FieldGrowthContext,
  keyboardAwareScrollProps,
  type FieldGrowthReporter,
} from '@/ui/components/screenLayout';

/**
 * Issue #81: with the keyboard open, the step field being edited was hidden
 * from the second step onward. Nothing in the app responded to the keyboard at
 * all — `automaticallyAdjustKeyboardInsets` defaults to `false`, there was no
 * `KeyboardAvoidingView`, and iOS never scrolls a first responder into view on
 * its own — so the field stayed exactly where the maker tapped it, which is
 * further down the screen with every step they add.
 *
 * **What this suite pins, and what it deliberately cannot.** Jest has no layout
 * engine, no keyboard, and no `UIScrollView`. Nothing in this repository can
 * observe that a field ends up above the keyboard's top edge, so no assertion
 * here claims to: these cases pin the *structure* (the one shared rule reaches
 * every scroll container and every editor route) and the *growth report* (it
 * fires with the exact delta when a focused multiline field's text height
 * grows, and never otherwise) and the *Add-step hold* (it scrolls by exactly
 * how far a held field moved down, and never otherwise). Where the caret
 * actually lands on glass is the owner's device check — the acceptance
 * criterion for this issue — scripted in
 * `docs/runbooks/deferred-smokes/081-issue-81.md`.
 */

const repoRoot = path.resolve(__dirname, '..');
const srcDir = path.join(repoRoot, 'src');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walk(full);
    }

    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const sourceFiles = walk(srcDir);
const rel = (file: string) => path.relative(repoRoot, file);
const read = (file: string) => readFileSync(file, 'utf8');
const filesMatching = (pattern: RegExp) =>
  sourceFiles.filter((file) => pattern.test(read(file))).map(rel);
// Only a `.tsx` can render a field, so the field-level walks scope to those.
const componentFilesMatching = (pattern: RegExp) =>
  sourceFiles
    .filter((file) => file.endsWith('.tsx') && pattern.test(read(file)))
    .map(rel);

const SCROLL_CONTAINERS = [
  'src/features/dictionary/presentation/DictionaryScreen.tsx',
  'src/features/guides/presentation/GuideWorkingViewScreen.tsx',
  'src/features/guides/presentation/GuidesScreen.tsx',
  'src/features/patterns/presentation/PatternViewerScreen.tsx',
  'src/features/patterns/presentation/PatternsScreen.tsx',
  'src/ui/components/Screen.tsx',
];

/**
 * Does this source render a scroll container, in any spelling? The plain
 * `<ScrollView`/`<FlatList` match missed `SectionList`, `VirtualizedList`,
 * `Animated.ScrollView`/`Animated.FlatList`, a generic `<FlatList<T>`, an
 * aliased import and an animated wrapper (PR #84 verify, coverage gap 1), so a
 * seventh container in any of those forms escaped the guard. The opening `<`
 * must not follow a word character or a dot, which keeps a type argument such
 * as `useRef<FlatList<StepView>>` in `usePatternPositionRestore` out of it.
 */
const CONTAINER_NAMES =
  '(?:ScrollView|FlatList|SectionList|VirtualizedList|VirtualizedSectionList)';

function rendersScrollContainer(source: string): boolean {
  const names = [`(?:Animated\\.)?${CONTAINER_NAMES}`];
  const aliases = [
    // import { FlatList as StepList } from 'react-native'
    new RegExp(`\\b${CONTAINER_NAMES}\\s+as\\s+(\\w+)`, 'g'),
    // const AnimatedList = Animated.createAnimatedComponent(FlatList)
    new RegExp(
      `(\\w+)\\s*=\\s*(?:Animated\\.)?createAnimatedComponent\\(\\s*${CONTAINER_NAMES}\\s*\\)`,
      'g',
    ),
  ];
  for (const alias of aliases) {
    for (const match of source.matchAll(alias)) {
      names.push(match[1] as string);
    }
  }

  return new RegExp(`(?<![\\w.])<(?:${names.join('|')})[\\s>/<]`).test(source);
}

/**
 * The walk defaults every `src/` file to "included" — there is no allowlist —
 * so a screen that grows a seventh scroll container, in any of the spellings
 * `rendersScrollContainer` knows, joins this guard on the day it is written
 * rather than escaping it.
 */
describe('one keyboard rule for every scroll container (issue #81)', () => {
  it('walks a non-trivial set of source files (guard is not vacuous)', () => {
    expect(sourceFiles.length).toBeGreaterThan(30);
  });

  it('finds exactly the six scroll containers it claims to cover', () => {
    // Set equality, not a subset: a rename, a deletion, or a new container
    // reddens here instead of silently shrinking the two carriers below.
    const found = sourceFiles
      .filter((file) => rendersScrollContainer(read(file)))
      .map(rel);

    expect(found).toStrictEqual(SCROLL_CONTAINERS);
  });

  it.each([
    ['a SectionList', '<SectionList sections={[]} />'],
    ['a VirtualizedList', '<VirtualizedList data={[]} />'],
    ['an Animated.ScrollView', '<Animated.ScrollView>{children}</Animated.ScrollView>'],
    ['an Animated.FlatList', '<Animated.FlatList data={[]} />'],
    ['a generic FlatList', '<FlatList<string> data={[]} />'],
    [
      'an aliased import',
      "import { FlatList as StepList } from 'react-native';\nconst x = <StepList data={[]} />;",
    ],
    [
      'an animated wrapper',
      'const AnimatedList = Animated.createAnimatedComponent(FlatList);\nconst x = <AnimatedList data={[]} />;',
    ],
  ])('recognises %s as a scroll container', (_label, source) => {
    expect(rendersScrollContainer(source)).toBe(true);
  });

  it('does not mistake a type argument for a rendered container', () => {
    expect(
      rendersScrollContainer('const listRef = useRef<FlatList<StepView>>(null);'),
    ).toBe(false);
  });

  it('spreads keyboardAwareScrollProps on every one of them (carrier A)', () => {
    const covered = SCROLL_CONTAINERS.filter((file) =>
      /\{\.\.\.keyboardAwareScrollProps\}/.test(
        read(path.join(repoRoot, file)),
      ),
    );

    expect(covered).toStrictEqual(SCROLL_CONTAINERS);
  });

  it('lets no file but screenLayout.ts write either keyboard prop (carrier B)', () => {
    // The second carrier: a screen could satisfy carrier A and *also* keep a
    // literal of its own beside the spread, which is the second convention
    // architecture §10 exists to forbid. Three lists carried
    // `keyboardShouldPersistTaps` literally before this change.
    expect(
      filesMatching(
        /automaticallyAdjustKeyboardInsets|keyboardShouldPersistTaps/,
      ),
    ).toStrictEqual(['src/ui/components/screenLayout.ts']);
  });

  it('is exactly the two props, written as literals here', () => {
    expect(keyboardAwareScrollProps).toStrictEqual({
      automaticallyAdjustKeyboardInsets: true,
      keyboardShouldPersistTaps: 'handled',
    });
  });

  it('keeps every multiline field under a Screen, where the growth report is provided', () => {
    // The growth compensation is provided by `Screen` and by nothing else, so a
    // `multiline` field added under one of the two `FlatList` working views
    // would silently lose it. This reddens on that day. `CraftTextField` is in
    // the list because it defines the prop.
    expect(componentFilesMatching(/\bmultiline\b/)).toStrictEqual([
      'src/features/guides/presentation/GuideEditorScreen.tsx',
      'src/features/guides/presentation/GuidePasteSection.tsx',
      'src/features/guides/presentation/GuideStepEditorRow.tsx',
      'src/features/patterns/presentation/PastePatternScreen.tsx',
      'src/features/patterns/presentation/PatternEditorScreen.tsx',
      'src/features/patterns/presentation/PatternStepEditorRow.tsx',
      'src/ui/components/CraftTextField.tsx',
    ]);
  });

  it('keeps the growth context inside the three files that own it', () => {
    // The assertable form of "neither working view provides a reporter": a
    // provider anywhere else in `src/` reddens here. There is no way to inject a
    // probe child into a screen the router renders, so this stands in for it.
    expect(filesMatching(/\bFieldGrowthContext\b/)).toStrictEqual([
      'src/ui/components/CraftTextField.tsx',
      'src/ui/components/Screen.tsx',
      'src/ui/components/screenLayout.ts',
    ]);
  });
});

/**
 * The primitive has to reach the routes, not merely exist. Each case renders the
 * real router and reads both props off the rendered scroll host — removing the
 * spread from `Screen.tsx` reddens the five `Screen` routes at once, and
 * removing it from one `FlatList` reddens exactly that route.
 */
describe('every route carries the keyboard rule (issue #81 AC4)', () => {
  async function expectKeyboardAware(host: {
    props: Record<string, unknown>;
  }): Promise<void> {
    expect(host.props.automaticallyAdjustKeyboardInsets).toBe(true);
    expect(host.props.keyboardShouldPersistTaps).toBe('handled');
  }

  async function seedPattern(): Promise<string> {
    const database = await createAppDatabase();

    return database.repositories.patterns.createPattern({
      title: 'Meadow Wrap',
      steps: ['Chain 20', 'Turn'],
    }).pattern.id;
  }

  async function seedGuide(): Promise<string> {
    const database = await createAppDatabase();

    return database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
    }).guide.id;
  }

  it('covers the new-pattern editor', async () => {
    await renderRouter('src/app', { initialUrl: '/patterns/new' });

    await expectKeyboardAware(
      await routerScreen.findByLabelText('Pattern editor screen'),
    );
  });

  it('covers the pattern paste screen (issue #93)', async () => {
    await renderRouter('src/app', { initialUrl: '/patterns/paste' });

    await expectKeyboardAware(
      await routerScreen.findByLabelText('Paste a pattern screen'),
    );
  });

  it('covers the pattern editor for a saved pattern', async () => {
    const patternId = await seedPattern();
    await renderRouter('src/app', {
      initialUrl: `/patterns/${patternId}/edit`,
    });

    await expectKeyboardAware(
      await routerScreen.findByLabelText('Pattern editor screen'),
    );
  });

  it('covers the guide editor', async () => {
    const guideId = await seedGuide();
    await renderRouter('src/app', { initialUrl: `/guides/${guideId}/edit` });

    await expectKeyboardAware(
      await routerScreen.findByLabelText('Guide editor screen'),
    );
  });

  it('covers the guide import screen', async () => {
    await renderRouter('src/app', { initialUrl: '/guides/import' });

    await expectKeyboardAware(
      await routerScreen.findByLabelText('Import guide screen'),
    );
  });

  it('covers the save-as-pattern review', async () => {
    const guideId = await seedGuide();
    await renderRouter('src/app', {
      initialUrl: `/guides/${guideId}/save-as-pattern`,
    });

    await expectKeyboardAware(
      await routerScreen.findByLabelText('Save guide as pattern screen'),
    );
  });

  it('covers the pattern working view, where the counter rename field lives', async () => {
    const patternId = await seedPattern();
    await renderRouter('src/app', { initialUrl: `/patterns/${patternId}` });

    await expectKeyboardAware(await routerScreen.findByTestId('pattern-steps'));
  });

  it('covers the guide working view, where the counter rename field lives', async () => {
    const guideId = await seedGuide();
    await renderRouter('src/app', { initialUrl: `/guides/${guideId}` });

    await expectKeyboardAware(await routerScreen.findByTestId('guide-steps'));
  });

  it('covers the pattern library', async () => {
    await renderRouter('src/app', { initialUrl: '/patterns' });

    await expectKeyboardAware(
      await routerScreen.findByTestId('pattern-results'),
    );
  });

  it('covers the guide library', async () => {
    await renderRouter('src/app', { initialUrl: '/guides' });

    await expectKeyboardAware(await routerScreen.findByTestId('guide-results'));
  });

  it('covers the stitch dictionary', async () => {
    await renderRouter('src/app', { initialUrl: '/dictionary' });

    await expectKeyboardAware(
      await routerScreen.findByTestId('stitch-results'),
    );
  });
});

/** A reporter whose every method is a fresh mock, overridable per case. */
function mockReporter(
  overrides: Partial<FieldGrowthReporter> = {},
): FieldGrowthReporter {
  return {
    reportFieldGrowth: jest.fn(),
    fieldFocused: jest.fn(),
    fieldBlurred: jest.fn(),
    holdFocusedField: jest.fn(),
    ...overrides,
  };
}

/**
 * The multiline half. The native reveal runs only from a keyboard frame
 * notification, so it never re-runs while the maker types, and it gives a
 * multiline caret no cushion at all — so from the first wrap onward each new
 * caret line would land under the keyboard. `CraftTextField` reports how much
 * its *text* grew and `Screen` scrolls by exactly that, which restores the
 * caret's screen position without measuring anything.
 *
 * The fixtures are text heights in 24pt body lines. Whether iOS's
 * `contentSize` counts the field's bottom padding is not knowable here, and it
 * does not matter: a delta is the same either way.
 *
 * Every expected value below is a literal. `tokens.touch.minimum` is
 * deliberately not imported, matching `tests/CraftTextField.test.tsx`: a token
 * edit that breaks the arithmetic must fail here rather than move the
 * expectation with it.
 */
describe('a growing multiline field reports its text delta (issue #81 AC2)', () => {
  function renderField(
    reportFieldGrowth: jest.Mock,
    props: { multiline?: boolean; maxVisibleLines?: number } = { multiline: true },
  ) {
    return render(
      <FieldGrowthContext.Provider value={mockReporter({ reportFieldGrowth })}>
        <CraftTextField
          accessibilityLabel="New step instruction"
          onChangeText={jest.fn()}
          testID="step-field"
          value="Chain 20"
          {...props}
        />
      </FieldGrowthContext.Provider>,
    );
  }

  async function grow(height: number): Promise<void> {
    await fireEvent(screen.getByTestId('step-field'), 'contentSizeChange', {
      nativeEvent: { contentSize: { height, width: 320 } },
    });
  }

  it('reports each line the maker adds while typing a new step', async () => {
    // The scenario the whole clause serves: typing an instruction that keeps
    // wrapping. After the first measurement come two wraps, and uncompensated
    // the caret falls one more 24pt line under the keyboard at each.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(48);
    await grow(72);
    await grow(96);

    expect(reportFieldGrowth.mock.calls).toStrictEqual([[24], [24]]);
  });

  it('stays silent while the field is not focused', async () => {
    // Must not break: `PatternStepEditorRow.beginEdit` seeds the draft with the
    // step's existing instruction before the field is focused. A report here
    // would yank the screen under a maker who only tapped "Edit step".
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await grow(48);
    await grow(72);

    expect(reportFieldGrowth).not.toHaveBeenCalled();
  });

  it('stays silent on the first measurement after focus', async () => {
    // Must not break: a field's first measurement has no previous box to have
    // grown from, so reporting it would scroll the screen every time a field
    // appears — including the add-step field the maker just tapped into.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(48);

    expect(reportFieldGrowth).not.toHaveBeenCalled();
  });

  it('stays silent when the field shrinks', async () => {
    // Must not break: the maker deletes a line, or the add-step field is cleared
    // on submit. The caret moves *up*, where it is already visible, and the view
    // must not jump after it.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(96);
    await grow(72);

    expect(reportFieldGrowth).not.toHaveBeenCalled();
  });

  it('still reports growth that follows a shrink', async () => {
    // Must not break: a maker who deletes a line and types it again. The shrink
    // must not disable the mechanism for the rest of the edit.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(96);
    await grow(72);
    await grow(96);

    expect(reportFieldGrowth.mock.calls).toStrictEqual([[24]]);
  });

  it('stays silent when a measurement repeats the same height', async () => {
    // Must not break: a re-layout that does not change the text (a re-render, a
    // font-metric pass) must not scroll by zero or by anything. Closes the #81
    // re-verify's coverage gap 1, which `<=` -> `<` left green.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(48);
    await grow(72);
    await grow(72);

    expect(reportFieldGrowth.mock.calls).toStrictEqual([[24]]);
  });

  it('reports the first wrap, from line one to line two (D-1)', async () => {
    // Serves: a maker typing a new step whose field the keyboard reveal pinned
    // with the caret on line one, flush to the keyboard's top. The wrap to line
    // two must be compensated like every later one. Measuring the box clamped
    // to its 48 minimum — the previous design — saw 48 -> 48 here and reported
    // nothing, so that caret line stayed under the keyboard and every later
    // compensation preserved the deficit (PR #84 verify, D-1).
    // Must not break: the later wraps, pinned by the case above.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(24);
    await grow(48);

    expect(reportFieldGrowth.mock.calls).toStrictEqual([[24]]);
  });

  it('pads a multiline input by one body line so the first wrap changes its box (D-1)', async () => {
    // iOS emits `onContentSizeChange` only from `updateLayoutMetrics:`, which
    // Fabric calls only when the box changes (`RCTMountingManager.mm`), so the
    // case above can only ever fire on glass if line two grows the box. One
    // body line of bottom padding makes one line 24 + 24 = 48 — today's
    // minimum, so a short field looks exactly as before — and line two 72.
    // Structural proxy for the outcome; the on-device pass proves it.
    // Must not break: the 48 minimum and the single-line padding.
    await renderField(jest.fn());
    const input = screen.getByTestId('step-field');

    expect(input).toHaveStyle({ minHeight: 48, paddingBottom: 24 });
    expect(
      StyleSheet.flatten(input.props.style as StyleProp<TextStyle>)?.paddingTop,
    ).toBeUndefined();
  });

  it('measures from the new baseline after a size change while blurred', async () => {
    // Must not break (PR #84 verify, coverage gap 2): the guide editor seeding
    // a longer draft into a field the maker has left. That growth is not
    // typing and is never reported — but it must still move the baseline, or
    // the next typed line on refocus reports the seeded growth too and
    // over-scrolls the screen by it.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(48);
    await grow(72);
    await fireEvent(screen.getByTestId('step-field'), 'blur');
    await grow(120);
    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(144);

    expect(reportFieldGrowth.mock.calls).toStrictEqual([[24], [24]]);
  });

  it('stops reporting once the field is blurred', async () => {
    // Must not break: a re-render that seeds new text into a field the maker has
    // left — the guide editor's refresh, say — must not move the view.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(48);
    await grow(72);
    await fireEvent(screen.getByTestId('step-field'), 'blur');
    await grow(96);

    expect(reportFieldGrowth.mock.calls).toStrictEqual([[24]]);
  });

  /**
   * Issue #93: the pasted-pattern field holds far more text than a screen, so it
   * stops growing at a visible-line cap and scrolls inside itself. Past the cap
   * the caret no longer moves down the screen, so the screen must not follow:
   * the report is the *box's* growth, clamped at the cap. A field taller than
   * the viewport would otherwise put its own top, and the Review button below
   * it, out of reach while the keyboard is up.
   */
  describe('a field with a visible-line cap (issue #93)', () => {
    it('reports growth up to the cap and nothing beyond it', async () => {
      const reportFieldGrowth = jest.fn();
      await renderField(reportFieldGrowth, { multiline: true, maxVisibleLines: 3 });

      await fireEvent(screen.getByTestId('step-field'), 'focus');
      await grow(24);
      await grow(48);
      await grow(72);
      await grow(96);
      await grow(2_000);

      expect(reportFieldGrowth.mock.calls).toStrictEqual([[24], [24]]);
    });

    it('reports only the growth up to the cap when a paste jumps past it at once', async () => {
      const reportFieldGrowth = jest.fn();
      await renderField(reportFieldGrowth, { multiline: true, maxVisibleLines: 3 });

      await fireEvent(screen.getByTestId('step-field'), 'focus');
      await grow(24);
      await grow(2_000);

      expect(reportFieldGrowth.mock.calls).toStrictEqual([[48]]);
    });

    it('caps the box at the visible lines plus its one blank bottom line', async () => {
      await renderField(jest.fn(), { multiline: true, maxVisibleLines: 3 });

      expect(screen.getByTestId('step-field').props.style).toMatchObject({
        maxHeight: 96,
      });
    });

    it('leaves an uncapped field growing without limit', async () => {
      const reportFieldGrowth = jest.fn();
      await renderField(reportFieldGrowth);

      await fireEvent(screen.getByTestId('step-field'), 'focus');
      await grow(24);
      await grow(2_000);

      expect(reportFieldGrowth.mock.calls).toStrictEqual([[1_976]]);
      expect(screen.getByTestId('step-field').props.style).not.toHaveProperty('maxHeight');
    });
  });

  it('wires no growth handler at all onto a single-line field', async () => {
    // Must not break: the title, link and counter-rename fields. A single-line
    // field cannot grow and already gets iOS's 15pt single-line cushion, so its
    // carrier is the *absence* of the prop — wiring one would let a font-metric
    // wobble scroll the screen.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth, { multiline: false });

    expect(
      screen.getByTestId('step-field').props.onContentSizeChange,
    ).toBeUndefined();
  });

  it('does nothing outside a Screen, where the reporter is a no-op', async () => {
    // `CraftCounter`'s rename field renders inside the two `FlatList` working
    // views, which provide no reporter. The default must be inert rather than
    // absent: this drives the handler with no provider in the tree at all.
    await render(
      <CraftTextField
        accessibilityLabel="Counter name"
        multiline
        onChangeText={jest.fn()}
        testID="step-field"
        value="Rows"
      />,
    );

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(48);
    await grow(72);

    expect(screen.getByTestId('step-field')).toBeOnTheScreen();
  });
});

describe('Screen provides the growth reporter (issue #81)', () => {
  // The frame the working-view suites already render at, so the numbers in the
  // plan's arithmetic and the numbers here come from one place.
  const safeAreaMetrics = {
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 47, right: 0, bottom: 34, left: 0 },
  };
  const reporters: FieldGrowthReporter[] = [];

  function GrowthProbe() {
    reporters.push(useContext(FieldGrowthContext));

    return null;
  }

  beforeEach(() => {
    reporters.length = 0;
  });

  it('hands its children a reporter that is not the default no-op', async () => {
    await render(<GrowthProbe />);
    const [outsideScreen] = reporters;

    await render(
      <SafeAreaProvider initialMetrics={safeAreaMetrics}>
        <Screen accessibilityLabel="Pattern editor screen">
          <GrowthProbe />
        </Screen>
      </SafeAreaProvider>,
    );
    const insideScreen = reporters[1];

    expect(outsideScreen).toBeDefined();
    expect(insideScreen).toBeDefined();
    expect(insideScreen?.reportFieldGrowth).not.toBe(
      outsideScreen?.reportFieldGrowth,
    );
  });

  it('scrolls by exactly the reported delta from where the maker left it', async () => {
    // The other half of the contract: a reporter that exists but scrolls by the
    // wrong amount restores nothing. `scrollTo` is absolute, so `Screen` tracks
    // the live offset from `onScroll` and adds each delta to it — two growths in
    // one beat must both land (124, then 148), unanimated, rather than the
    // second re-reading the stale 100 or jumping to the bare delta.
    const scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');

    try {
      await render(
        <SafeAreaProvider initialMetrics={safeAreaMetrics}>
          <Screen accessibilityLabel="Pattern editor screen">
            <GrowthProbe />
          </Screen>
        </SafeAreaProvider>,
      );
      await fireEvent.scroll(screen.getByLabelText('Pattern editor screen'), {
        nativeEvent: { contentOffset: { x: 0, y: 100 } },
      });

      const reporter = reporters.at(-1);
      reporter?.reportFieldGrowth(24);
      reporter?.reportFieldGrowth(24);

      expect(scrollTo.mock.calls).toStrictEqual([
        [{ y: 124, animated: false }],
        [{ y: 148, animated: false }],
      ]);
    } finally {
      scrollTo.mockRestore();
    }
  });

  it('follows every scroll event, so the offset it adds to is current', async () => {
    // Must not break (PR #84 verify, coverage gap 3): `offsetRef` is only as
    // fresh as the last scroll event `Screen` was sent. 16ms resolves to no
    // throttle at all on iOS (<= 1/60s) and on Android (throttling starts at
    // 17), so the keyboard reveal's own offset change reaches `onScroll` before
    // the first growth report. A coarser throttle leaves a stale offset, and
    // the next compensation scrolls from it — a jump.
    await render(
      <SafeAreaProvider initialMetrics={safeAreaMetrics}>
        <Screen accessibilityLabel="Pattern editor screen">
          <GrowthProbe />
        </Screen>
      </SafeAreaProvider>,
    );

    expect(
      screen.getByLabelText('Pattern editor screen').props.scrollEventThrottle,
    ).toBe(16);
  });
});

/**
 * D-2 (PR #84 verify). With `keyboardShouldPersistTaps: 'handled'`, tapping
 * "Add step" keeps the keyboard up and the add-step field focused, and the new
 * row lands *above* that field — 132pt on the pattern editor — while the
 * offset stays put. The native reveal runs only from a keyboard frame
 * notification and none is posted, so nothing re-revealed the field: a maker
 * adding step after step without re-tapping was typing into a field under the
 * keyboard, the issue's headline symptom by a new route.
 *
 * The fix is deliberately narrow. "Add step" holds the focused field just
 * before it adds; `Screen` measures the field's top then and again on its next
 * content-size change, and scrolls by however far the field moved down. Nothing
 * else that changes content above a focused field moves the view.
 */
describe('Add step keeps the focused field where it was (issue #81 D-2)', () => {
  const safeAreaMetrics = {
    frame: { x: 0, y: 0, width: 390, height: 844 },
    insets: { top: 47, right: 0, bottom: 34, left: 0 },
  };

  describe('CraftTextField tells its Screen when it holds focus', () => {
    it('hands over one stable handle on focus and withdraws that same handle on blur', async () => {
      const reporter = mockReporter();
      await render(
        <FieldGrowthContext.Provider value={reporter}>
          <CraftTextField
            accessibilityLabel="New step instruction"
            multiline
            onChangeText={jest.fn()}
            testID="step-field"
            value=""
          />
        </FieldGrowthContext.Provider>,
      );

      await fireEvent(screen.getByTestId('step-field'), 'focus');
      await fireEvent(screen.getByTestId('step-field'), 'blur');
      await fireEvent(screen.getByTestId('step-field'), 'focus');

      const focused = (reporter.fieldFocused as jest.Mock).mock.calls;
      const blurred = (reporter.fieldBlurred as jest.Mock).mock.calls;
      expect(focused).toHaveLength(2);
      expect(blurred).toHaveLength(1);
      expect(blurred[0]?.[0]).toBe(focused[0]?.[0]);
      expect(focused[1]?.[0]).toBe(focused[0]?.[0]);
    });

    it('withdraws its handle when it unmounts while focused', async () => {
      // Must not break: a step row collapsing on "Save step" unmounts the field
      // it held, and a stale handle must not be what a later hold measures.
      const reporter = mockReporter();
      const { unmount } = await render(
        <FieldGrowthContext.Provider value={reporter}>
          <CraftTextField
            accessibilityLabel="Edit step 3"
            multiline
            onChangeText={jest.fn()}
            testID="step-field"
            value="Chain 20"
          />
        </FieldGrowthContext.Provider>,
      );

      await fireEvent(screen.getByTestId('step-field'), 'focus');
      const [[handle]] = (reporter.fieldFocused as jest.Mock).mock.calls;
      await unmount();

      expect(reporter.fieldBlurred).toHaveBeenCalledWith(handle);
    });

    it('measures its surface against the container it is given', async () => {
      const measureLayout = jest
        .spyOn(View.prototype, 'measureLayout')
        .mockImplementation(function (
          this: View,
          _relativeTo: unknown,
          onSuccess: (x: number, y: number, w: number, h: number) => void,
        ) {
          onSuccess(16, 615, 358, 72);
        });

      try {
        const reporter = mockReporter();
        await render(
          <FieldGrowthContext.Provider value={reporter}>
            <CraftTextField
              accessibilityLabel="New step instruction"
              multiline
              onChangeText={jest.fn()}
              testID="step-field"
              value=""
            />
          </FieldGrowthContext.Provider>,
        );
        await fireEvent(screen.getByTestId('step-field'), 'focus');
        const [[handle]] = (reporter.fieldFocused as jest.Mock).mock.calls;
        const container = {} as never;
        const onTop = jest.fn();

        handle.measureTop(container, onTop);

        expect(onTop).toHaveBeenCalledWith(615);
        expect(measureLayout.mock.calls[0]?.[0]).toBe(container);
        // The surface — the field's own outer `View` — is what is measured.
        expect(
          (measureLayout.mock.contexts[0] as View).props,
        ).toMatchObject({ className: expect.stringMatching(/\bbg-surface\b/) });
      } finally {
        measureLayout.mockRestore();
      }
    });
  });

  describe('Screen follows a held field', () => {
    let top = 0;
    const reporters: FieldGrowthReporter[] = [];
    // A field as `Screen` sees it, at whatever top the case sets.
    const field = {
      measureTop: (_container: unknown, onTop: (y: number) => void) => {
        onTop(top);
      },
    };

    function GrowthProbe() {
      reporters.push(useContext(FieldGrowthContext));

      return null;
    }

    let scrollTo: jest.SpyInstance;

    beforeEach(async () => {
      reporters.length = 0;
      top = 615;
      scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
      await render(
        <SafeAreaProvider initialMetrics={safeAreaMetrics}>
          <Screen accessibilityLabel="Pattern editor screen">
            <GrowthProbe />
          </Screen>
        </SafeAreaProvider>,
      );
      await fireEvent.scroll(screen.getByLabelText('Pattern editor screen'), {
        nativeEvent: { contentOffset: { x: 0, y: 300 } },
      });
    });

    afterEach(() => {
      scrollTo.mockRestore();
    });

    const reporter = () => reporters.at(-1) as FieldGrowthReporter;
    const contentGrows = () =>
      fireEvent(
        screen.getByLabelText('Pattern editor screen'),
        'contentSizeChange',
        390,
        1200,
      );

    it('scrolls by exactly how far the added row pushed the field down', async () => {
      // Serves: the maker taps "Add step" with the keyboard up. The new
      // collapsed row and its gap are 120 + 12 = 132 above the field.
      reporter().fieldFocused(field);
      reporter().holdFocusedField();
      top += 132;
      await contentGrows();

      expect(scrollTo.mock.calls).toStrictEqual([[{ y: 432, animated: false }]]);
    });

    it('does not move the view when content above a focused field grows without a hold', async () => {
      // Must not break: with the add-step field still focused the maker scrolls
      // up and taps "Edit step 1"; that row opens 84pt taller, above the field,
      // right where the maker is looking. Following the field would yank it.
      reporter().fieldFocused(field);
      top += 84;
      await contentGrows();

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('does nothing when no field holds focus', async () => {
      // Must not break: "Add step" tapped with the keyboard down.
      reporter().holdFocusedField();
      top += 132;
      await contentGrows();

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('does nothing when the field did not move down', async () => {
      // Must not break: growth below the field (an inline error appearing) and a
      // field that moved up are both already visible.
      reporter().fieldFocused(field);
      reporter().holdFocusedField();
      await contentGrows();
      reporter().holdFocusedField();
      top -= 132;
      await contentGrows();

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('follows one change per hold', async () => {
      // Must not break: once the add has been followed, a later change above
      // the still-focused field — "Edit step 1" again — is the unheld case.
      reporter().fieldFocused(field);
      reporter().holdFocusedField();
      top += 132;
      await contentGrows();
      top += 84;
      await contentGrows();

      expect(scrollTo.mock.calls).toStrictEqual([[{ y: 432, animated: false }]]);
    });

    it('drops the hold when the field blurs', async () => {
      // Must not break: the maker dismisses the keyboard straight after the
      // tap; a field nobody is typing into must not pull the view.
      reporter().fieldFocused(field);
      reporter().holdFocusedField();
      reporter().fieldBlurred(field);
      top += 132;
      await contentGrows();

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('ignores a blur from a field it is no longer tracking', async () => {
      // Must not break: focus moving from one field to another may deliver the
      // new focus before the old blur; the late blur must not drop the new one.
      const other = { measureTop: field.measureTop };
      reporter().fieldFocused(other);
      reporter().fieldFocused(field);
      reporter().fieldBlurred(other);
      reporter().holdFocusedField();
      top += 132;
      await contentGrows();

      expect(scrollTo.mock.calls).toStrictEqual([[{ y: 432, animated: false }]]);
    });

    it('stops tracking a field once it blurs, so a later hold follows nothing', async () => {
      // Must not break: the maker dismisses the keyboard, then taps "Add step";
      // nothing is focused, so the add must not pull the view. Closes the #81
      // re-verify's coverage gap 3 (a blur that dropped the hold but kept the
      // field was green).
      reporter().fieldFocused(field);
      reporter().fieldBlurred(field);
      reporter().holdFocusedField();
      top += 132;
      await contentGrows();

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('drops a pending hold when another field takes focus', async () => {
      // Must not break: focus moves to another field before the old field's
      // blur arrives; the hold taken for the old field must not follow a later
      // change above the new one. Closes the #81 re-verify's coverage gap 4.
      const other = { measureTop: field.measureTop };
      reporter().fieldFocused(field);
      reporter().holdFocusedField();
      reporter().fieldFocused(other);
      top += 84;
      await contentGrows();

      expect(scrollTo).not.toHaveBeenCalled();
    });
  });

  /**
   * The wiring, at both surfaces that add a row above a focused field. Layout
   * does not exist in Jest, so `measureLayout` answers with a top that grows by
   * one row each time a step is added — the arithmetic, not a measurement.
   * Deleting `holdFocusedField()` from either submit reddens that surface.
   */
  describe('on the real editor routes', () => {
    let top = 0;
    let measureLayout: jest.SpyInstance;
    let scrollTo: jest.SpyInstance;

    beforeEach(() => {
      top = 615;
      measureLayout = jest
        .spyOn(View.prototype, 'measureLayout')
        .mockImplementation(function (
          _relativeTo: unknown,
          onSuccess: (x: number, y: number, w: number, h: number) => void,
        ) {
          onSuccess(16, top, 358, 72);
        });
      scrollTo = jest.spyOn(ScrollView.prototype, 'scrollTo');
    });

    afterEach(() => {
      measureLayout.mockRestore();
      scrollTo.mockRestore();
    });

    it('keeps the pattern add-step field in view across three steps added without re-tapping it', async () => {
      // Serves: the maker types a step, taps "Add step", types the next and
      // taps again — three times — never touching the field in between. Each
      // add pushes the field 132pt down; each must be followed.
      // Must not break: validation (an empty submit adds nothing and must not
      // scroll), and the field keeping focus throughout.
      await renderRouter('src/app', { initialUrl: '/patterns/new' });
      const editor = await routerScreen.findByLabelText('Pattern editor screen');
      const fieldNode = routerScreen.getByLabelText('New step instruction');
      await fireEvent(fieldNode, 'focus');

      for (const step of ['Chain 20', 'Turn', 'Single crochet across']) {
        await fireEvent.changeText(fieldNode, step);
        await fireEvent.press(routerScreen.getByLabelText('Add step'));
        top += 132;
        await fireEvent(editor, 'contentSizeChange', 390, 1200);
      }

      // An empty submit is rejected and adds no row: no hold, no scroll.
      await fireEvent.press(routerScreen.getByLabelText('Add step'));
      await fireEvent(editor, 'contentSizeChange', 390, 1200);

      expect(await routerScreen.findByText('Single crochet across')).toBeOnTheScreen();
      expect(scrollTo.mock.calls).toStrictEqual([
        [{ y: 132, animated: false }],
        [{ y: 264, animated: false }],
        [{ y: 396, animated: false }],
      ]);
    });

    it('keeps the guide "Add a step" field in view after Add step', async () => {
      // Serves: the same maker on the guide editor's "Add a step" card, whose
      // note field is usually the last one typed into before the tap.
      const database = await createAppDatabase();
      const guideId = database.repositories.guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Amigurumi Basics',
        },
        steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
      }).guide.id;
      await renderRouter('src/app', { initialUrl: `/guides/${guideId}/edit` });
      const editor = await routerScreen.findByLabelText('Guide editor screen');

      await fireEvent.changeText(
        await routerScreen.findByLabelText('New step instruction'),
        'Six single crochet into the ring',
      );
      const note = routerScreen.getByLabelText('New step note');
      await fireEvent(note, 'focus');
      await fireEvent.changeText(note, 'Pull the tail tight');
      await fireEvent.press(routerScreen.getByLabelText('Add step'));
      top += 150;
      await fireEvent(editor, 'contentSizeChange', 390, 1600);

      expect(scrollTo.mock.calls).toStrictEqual([[{ y: 150, animated: false }]]);
    });

    /**
     * The hold is taken on the success path only. A rejected submit adds no
     * row, so a hold it armed would follow the next unrelated change above the
     * field — "Edit step 1" opening, say — and yank the view. Each case moves
     * the field after the rejection, which the empty-submit step above cannot
     * (it leaves `top` unchanged, so a hold and no hold look alike). Closes the
     * #81 re-verify's coverage gap 2: moving `holdFocusedField()` above the
     * validation in either submit turns that surface's case red.
     */
    it('takes no hold on a rejected pattern Add step', async () => {
      await renderRouter('src/app', { initialUrl: '/patterns/new' });
      const editor = await routerScreen.findByLabelText('Pattern editor screen');
      await fireEvent(routerScreen.getByLabelText('New step instruction'), 'focus');

      await fireEvent.press(routerScreen.getByLabelText('Add step'));
      top += 84;
      await fireEvent(editor, 'contentSizeChange', 390, 1200);

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it('takes no hold on a rejected guide Add step', async () => {
      const database = await createAppDatabase();
      const guideId = database.repositories.guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Amigurumi Basics',
        },
        steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
      }).guide.id;
      await renderRouter('src/app', { initialUrl: `/guides/${guideId}/edit` });
      const editor = await routerScreen.findByLabelText('Guide editor screen');
      await fireEvent(await routerScreen.findByLabelText('New step note'), 'focus');

      await fireEvent.press(routerScreen.getByLabelText('Add step'));
      top += 84;
      await fireEvent(editor, 'contentSizeChange', 390, 1600);

      expect(scrollTo).not.toHaveBeenCalled();
    });
  });
});
