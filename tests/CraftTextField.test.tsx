import { fireEvent, render, screen } from '@testing-library/react-native';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  StyleSheet,
  type StyleProp,
  type TextStyle,
} from 'react-native';

import { CraftTextField } from '@/ui/components/CraftTextField';
import tokens from '@/ui/theme/tokens.json';

/**
 * Issue #42: every single-line field rendered its text high in the surface,
 * because the 48px touch minimum sat on the `TextInput` (a 24px line inside a
 * 48px box, which iOS top-aligns) rather than on the field surface. The fix
 * moves the minimum to the container and pads the single-line input
 * symmetrically.
 *
 * Issue #79: the owner's device pass showed the text still high after #42,
 * because `text-body` also carries `lineHeight: 24`, and on the new
 * architecture a single-line `TextInput` gets that as an `NSParagraphStyle`
 * line height with none of the half-leading baseline correction `<Text>`
 * receives. The single-line branch therefore carries the body font size inline
 * and no line height at all; multiline keeps `text-body`. The single-line
 * input's own box is consequently ~43pt inside the unchanged 48px surface, so
 * `spacing[3] * 2 + body.lineHeight === touch.minimum` below is a token pin and
 * a record of the historical arithmetic, not a live description of that box.
 *
 * Two facts about this repo make the assertions below the shape they are:
 *
 * 1. NativeWind classes are NOT resolved into styles under `jest-expo`
 *    (`global.css` is mapped to `tests/styleMock.js`), so `className` arrives as
 *    a raw prop and `toHaveStyle` can neither see a class-expressed minimum nor
 *    fail when one is present. The `className` assertions are therefore
 *    load-bearing: without them a leftover `min-h-touch` on the input would be
 *    invisible and this suite would pass under the exact bug it prevents.
 * 2. Touch minimums in this repo are already inline token styles
 *    (`CraftPressable`, `CraftTabBarButton`), so an inline minimum is the
 *    existing convention rather than a second one.
 *
 * The layout numbers are pinned as literals (48, 24, 12), never read from
 * `tokens.json`, so a token edit that breaks the arithmetic fails loudly here
 * instead of moving the expectation along with it.
 *
 * Issue #81 applied the same reasoning to the *multiline* branch, which had kept
 * its minimum as a `min-h-touch` class. The keyboard growth compensation
 * depends on that 48 together with the one body line of `paddingBottom` beside
 * it (one line is 24 + 24 = 48, so the wrap to line two grows the box and iOS
 * reports it — PR #84 verify, D-1), and a class-expressed minimum would have
 * left that arithmetic unassertable. Both branches now express their minimum
 * inline, and both `className` assertions stay — they are what catches a class
 * coming back beside the style.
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

describe('CraftTextField layout contract (issue #42)', () => {
  it('gives the field surface the 48px minimum and centres a single line inside it', async () => {
    await render(
      <CraftTextField
        accessibilityLabel="Pattern title"
        onChangeText={jest.fn()}
        testID="title-field"
        value="Sunrise scarf"
      />,
    );

    const input = screen.getByTestId('title-field');
    const surface = input.parent;

    expect(surface).toHaveStyle({ minHeight: 48 });
    // The single-line surface must stay cross-axis centred: the input's own
    // padded box already fills the 48px, but `items-center` is what centres the
    // leading icon and the clear control against it. Without this the surface
    // could be switched to `items-start` with every other assertion still green
    // (verify's non-blocking coverage gap on PR #48).
    expect(surface?.props.className).toMatch(/\bitems-center\b/);
    expect(input).toHaveStyle({ paddingVertical: 12 });
    expect(
      StyleSheet.flatten(input.props.style as StyleProp<TextStyle>)?.minHeight,
    ).toBeUndefined();
    // Load-bearing: a class-expressed minimum is invisible to `toHaveStyle`
    // here, so only this assertion can catch `min-h-touch` coming back.
    expect(input.props.className).not.toMatch(/\bmin-h-/);
    expect(input.props.textAlignVertical).toBe('center');

    // Issue #79. `text-body` is three values, not one — `[16, { lineHeight:
    // '24px', fontWeight: '400' }]` — so the only way to keep the font size
    // without the line height is to drop the class and carry the size inline.
    // The first two are RED on `main`; the rest are carrier guards (see T7).
    expect(input.props.className).not.toMatch(
      /\btext-(display|heading|body|label)\b/,
    );
    expect(input).toHaveStyle({ fontSize: 16 });
    expect(
      StyleSheet.flatten(input.props.style as StyleProp<TextStyle>)?.lineHeight,
    ).toBeUndefined();
    expect(input.props.className).not.toMatch(/\bleading-/);
    expect(input.props.className).toMatch(/\btext-ink\b/);
    // The input must fill the row beside the icon and the clear control; no
    // other assertion sees `flex-1` go (PR #83 verify probe V2, 9/9 green).
    expect(input.props.className).toMatch(/\bflex-1\b/);
  });

  it('carries no line height on the single-line input (issue #79)', async () => {
    await render(
      <CraftTextField
        accessibilityLabel="Pattern title"
        onChangeText={jest.fn()}
        placeholder="Name your pattern"
        testID="title-field"
        value="Sunrise scarf"
      />,
    );

    const input = screen.getByTestId('title-field');

    // The two falsifiers — both RED on `main`, where the input's `className` is
    // `"flex-1 text-body text-ink"` and its `style` is `{ paddingVertical: 12 }`.
    // The 24px line height lives in `text-body`, so the class non-match is the
    // only assertion that can see it (architecture §14).
    expect(input.props.className).not.toMatch(
      /\btext-(display|heading|body|label)\b/,
    );
    expect(input).toHaveStyle({ fontSize: 16 });

    // Carrier guards, NOT falsifiers: both are green on `main` by construction
    // and could never have caught this bug, because on `main` the 24 arrives in
    // a class and no `leading-` utility is in play. They close the other two
    // carriers the line height could come back through.
    expect(
      StyleSheet.flatten(input.props.style as StyleProp<TextStyle>)?.lineHeight,
    ).toBeUndefined();
    expect(input.props.className).not.toMatch(/\bleading-/);

    // The placeholder inherits the value's paragraph style on iOS (a mutable
    // copy of the default text attributes with only the colour swapped), so one
    // edit centres both; it is rendered here so the fixture matches AC1.
    expect(screen.getByPlaceholderText('Name your pattern')).toBe(input);
  });

  it('leaves a multiline field top-aligned with its own inline minimum', async () => {
    await render(
      <CraftTextField
        accessibilityLabel="Pattern notes"
        multiline
        onChangeText={jest.fn()}
        testID="notes-field"
        value="Hook size 4mm"
      />,
    );

    const input = screen.getByTestId('notes-field');
    const surface = input.parent;

    expect(input.props.textAlignVertical).toBe('top');
    // Issue #81 moved this 48 off `min-h-touch` and onto an inline token style,
    // for the #42 reason above, beside the one body line of bottom padding that
    // makes a single line meet it exactly (24 + 24) and lets the first wrap grow
    // the box (`tests/keyboardAvoidance.test.tsx`, D-1). Both must be one
    // assertable style rather than a class this harness cannot see.
    expect(input).toHaveStyle({ minHeight: 48, paddingBottom: 24 });
    expect(input.props.className).not.toMatch(/\bmin-h-/);
    expect(
      StyleSheet.flatten(input.props.style as StyleProp<TextStyle>)?.paddingVertical,
    ).toBeUndefined();
    expect(surface?.props.className).toMatch(/\bitems-start\b/);
    expect(surface).toHaveStyle({ minHeight: 48 });
    expect(input.props.className).toMatch(/\bflex-1\b/);

    // Issue #79's negative branch, and the half that would otherwise ship
    // silently: nothing else in the repository asserts a multiline field's
    // typography. `text-body` must be *moved* onto this branch, not stripped
    // from both — the 24px leading is the paragraph spacing that keeps three
    // paragraphs of notes readable — and the single-line inline size must not
    // be applied unconditionally.
    expect(input.props.className).toMatch(/\btext-body\b/);
    expect(
      StyleSheet.flatten(input.props.style as StyleProp<TextStyle>)?.fontSize,
    ).toBeUndefined();
  });

  it('pins the token literals the field layout depends on', () => {
    expect(tokens.touch.minimum).toBe(48);
    expect(tokens.typography.body.lineHeight).toBe(24);
    expect(tokens.typography.body.fontSize).toBe(16);
    expect(tokens.spacing[3]).toBe(12);
    // 12 + 24 + 12 = 48 now describes the **multiline** body line and the
    // historical single-line arithmetic, not the single-line box. Since #79 the
    // single-line input's own box is 12 + the platform's natural line at 16pt
    // (~19.1) + 12 ≈ 43, held inside a 48px surface by the container's
    // `minHeight` and centred there by `items-center`.
    expect(tokens.spacing[3] * 2 + tokens.typography.body.lineHeight).toBe(
      tokens.touch.minimum,
    );
  });

  it('still edits and submits as a controlled input', async () => {
    const onChangeText = jest.fn();
    const onSubmitEditing = jest.fn();
    await render(
      <CraftTextField
        accessibilityLabel="Search stitches"
        onChangeText={onChangeText}
        onSubmitEditing={onSubmitEditing}
        testID="search-field"
        value=""
      />,
    );

    const input = screen.getByTestId('search-field');
    await fireEvent.changeText(input, 'Sunrise scarf');
    expect(onChangeText).toHaveBeenCalledTimes(1);
    expect(onChangeText).toHaveBeenCalledWith('Sunrise scarf');

    await fireEvent(input, 'submitEditing');
    expect(onSubmitEditing).toHaveBeenCalledTimes(1);
  });

  it('keeps the accessible name and the full-height clear control', async () => {
    const onPress = jest.fn();
    await render(
      <CraftTextField
        accessibilityLabel="Search stitches"
        clear={{ accessibilityLabel: 'Clear search', onPress }}
        onChangeText={jest.fn()}
        testID="search-field"
        value="double"
      />,
    );

    expect(screen.getByLabelText('Search stitches')).toBe(
      screen.getByTestId('search-field'),
    );

    const clear = screen.getByRole('button', { name: 'Clear search' });
    expect(clear).toHaveStyle({ minHeight: 48 });
    await fireEvent.press(clear);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('hides the clear control while the field is empty', async () => {
    await render(
      <CraftTextField
        accessibilityLabel="Search stitches"
        clear={{ accessibilityLabel: 'Clear search', onPress: jest.fn() }}
        onChangeText={jest.fn()}
        testID="search-field"
        value=""
      />,
    );

    expect(screen.queryByRole('button', { name: 'Clear search' })).toBeNull();
  });
});

/**
 * Walk-based ownership guard (the #12/#14 idiom): the layout fix only holds
 * app-wide while every field goes through this one primitive. A screen that
 * hand-rolls a `TextInput` would reintroduce the misalignment and escape the
 * contract above, so the walk defaults every source file to "included" and
 * names the single permitted owner.
 */
describe('CraftTextField owns the one controlled input (architecture §10)', () => {
  it('walks a non-trivial set of source files (guard is not vacuous)', () => {
    expect(sourceFiles.length).toBeGreaterThan(60);
  });

  it('is the only file in src/ that renders a TextInput', () => {
    const owners = sourceFiles
      .filter((file) => /\bTextInput\b/.test(readFileSync(file, 'utf8')))
      .map(rel);

    expect(owners).toStrictEqual(['src/ui/components/CraftTextField.tsx']);
  });
});
