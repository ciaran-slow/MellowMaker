import { fireEvent, render, screen } from '@testing-library/react-native';
import { renderRouter, screen as routerScreen } from 'expo-router/testing-library';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { useContext } from 'react';
import { ScrollView } from 'react-native';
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
 * fires with the exact delta when a focused multiline field's box grows, and
 * never otherwise). Where the caret actually lands on glass is the owner's
 * device check — the acceptance criterion for this issue — scripted in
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
 * The walk defaults every `src/` file to "included" — there is no allowlist —
 * so a screen that grows a seventh scroll container joins this guard on the day
 * it is written rather than escaping it.
 */
describe('one keyboard rule for every scroll container (issue #81)', () => {
  it('walks a non-trivial set of source files (guard is not vacuous)', () => {
    expect(sourceFiles.length).toBeGreaterThan(30);
  });

  it('finds exactly the six scroll containers it claims to cover', () => {
    // Set equality, not a subset: a rename, a deletion, or a new container
    // reddens here instead of silently shrinking the two carriers below.
    // `[\s>]` keeps the match to a rendered element: `useRef<FlatList<StepView>>`
    // in `usePatternPositionRestore` is a type argument, not a container.
    expect(filesMatching(/<(?:ScrollView|FlatList)[\s>]/)).toStrictEqual(
      SCROLL_CONTAINERS,
    );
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

/**
 * The multiline half. The native reveal runs only from a keyboard frame
 * notification, so it never re-runs while the maker types, and it gives a
 * multiline caret no cushion at all — the next wrapped line lands 24pt under the
 * keyboard. `CraftTextField` reports how much its *box* grew and `Screen`
 * scrolls by exactly that, which restores the caret's screen position without
 * measuring anything.
 *
 * Every expected value below is a literal. `tokens.touch.minimum` is
 * deliberately not imported, matching `tests/CraftTextField.test.tsx`: a token
 * edit that breaks the arithmetic must fail here rather than move the
 * expectation with it.
 */
describe('a growing multiline field reports its box delta (issue #81 AC2)', () => {
  function renderField(
    reportFieldGrowth: jest.Mock,
    props: { multiline?: boolean } = { multiline: true },
  ) {
    return render(
      <FieldGrowthContext.Provider value={{ reportFieldGrowth }}>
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
    // The scenario the whole clause serves: typing an instruction that wraps to
    // a second and a third line. Uncompensated, the caret is 24pt under the
    // keyboard at line two and 48pt under it at line three.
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

  it('measures growth from the field box, not from the text inside it', async () => {
    // Must not break: a short instruction. The event carries the *text* height,
    // and the box does not move until the text passes the field's 48pt minimum,
    // so 12 -> 24 grows nothing at all and the first real growth is measured
    // from 48. Uncompensated by the clamp this reports 12 and then 48, which
    // over-scrolls the screen by 24 on a field that only ever grew by 24.
    const reportFieldGrowth = jest.fn();
    await renderField(reportFieldGrowth);

    await fireEvent(screen.getByTestId('step-field'), 'focus');
    await grow(12);
    await grow(24);
    await grow(72);

    expect(reportFieldGrowth.mock.calls).toStrictEqual([[24]]);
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
});
