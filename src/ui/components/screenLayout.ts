import { createContext, useContext } from 'react';
import type { HostInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import tokens from '@/ui/theme/tokens.json';

export interface ScreenContentInsets {
  readonly paddingTop: number;
  readonly paddingRight: number;
  readonly paddingBottom: number;
  readonly paddingLeft: number;
}

/**
 * The one definition of a screen's safe-area + token padding. `Screen` applies
 * it to its scroll content; a screen that owns a virtualized list applies it
 * itself, so both stay identical without a second copy of the token maths or a
 * `FlatList` nested inside a `ScrollView`.
 */
export function useScreenContentInsets(): ScreenContentInsets {
  const insets = useSafeAreaInsets();

  return {
    paddingTop: insets.top + tokens.spacing[6],
    paddingRight: tokens.spacing[4],
    paddingBottom: insets.bottom + tokens.spacing[8],
    paddingLeft: tokens.spacing[4],
  };
}

/**
 * The one keyboard rule for every scroll container in the app (issue #81).
 * Spread it onto `Screen`'s `ScrollView` and onto every `FlatList` a screen
 * owns directly, exactly as `useScreenContentInsets` is applied in both places,
 * so there is never a second copy of the rule to drift.
 *
 * `automaticallyAdjustKeyboardInsets` is what actually keeps a focused field
 * visible on iOS. `RCTScrollViewComponentView.mm` observes
 * `UIKeyboardWillChangeFrameNotification` and, when the prop is set, grows the
 * scroll view's bottom `contentInset` by the keyboard's overlap — computed in
 * absolute window coordinates, so a tab bar below the list is accounted for —
 * and then shifts `contentOffset` by `focusEnd - keyboardTop` so the first
 * responder ends up above the keyboard. Without it the offset does not move at
 * all when the keyboard opens (the prop defaults to `false`), which is why a
 * step field low on an editor screen was simply covered. The prop is iOS-only,
 * so it is set unconditionally and is inert on Android rather than branching on
 * `Platform.OS`. Android's half is **unverified on this React Native version**:
 * `ReactScrollView` does scroll a focused child into view
 * (`scrollsChildToFocus`, default `true`) and Expo does default the window to
 * `adjustResize`, but `react-native` 0.86.2 targets SDK 36 and turns
 * edge-to-edge on wherever the OS enforces it, and no installed Android source
 * was found applying the IME inset to the content view — so whether the window
 * still shrinks above the keyboard is the #16 device pass's question (scenario
 * D-3 in `docs/runbooks/deferred-smokes/081-issue-81.md`), not a fact.
 *
 * `keyboardShouldPersistTaps: 'handled'` travels with it: the default `'never'`
 * spends the first tap on a control inside the scroll surface dismissing the
 * keyboard, so "Save step", "Add step", "Create pattern" and the counter's
 * "Save name" would each need two taps while a field is focused.
 */
export const keyboardAwareScrollProps = {
  automaticallyAdjustKeyboardInsets: true,
  keyboardShouldPersistTaps: 'handled',
} as const;

/**
 * A focused field as its scroll container sees it: something it can locate.
 * `CraftTextField` hands one over on focus and withdraws it on blur.
 */
export interface FocusedFieldHandle {
  /** Reports the field's top edge in `container`'s coordinate space. */
  measureTop(container: HostInstance, onTop: (top: number) => void): void;
}

/**
 * What a `Screen` offers the fields inside it so the field being typed into
 * stays where the maker can see it (issue #81).
 */
export interface FieldGrowthReporter {
  /**
   * The focused field's text just grew by `delta` points. The container scrolls
   * by exactly that much, which leaves the caret where it was on screen.
   */
  reportFieldGrowth(delta: number): void;
  /** `field` now holds focus; it replaces any field tracked before it. */
  fieldFocused(field: FocusedFieldHandle): void;
  /** `field` lost focus or unmounted; ignored unless it is the tracked one. */
  fieldBlurred(field: FocusedFieldHandle): void;
  /**
   * The caller is about to add content *above* the focused field — "Add step"
   * appending a row while the keyboard stays up. The container measures the
   * field now and, on its next content-size change, scrolls by however far the
   * field moved down. One hold covers one change.
   */
  holdFocusedField(): void;
}

/**
 * The multiline half of the keyboard rule (issue #81), and the reason it cannot
 * be left to the native reveal above: that reveal runs *only* from a keyboard
 * frame notification, and typing posts none — so it never re-runs while the
 * maker writes. Worse for a multiline field, iOS's 15pt cushion
 * (`kSingleLineKeyboardBottomOffset`) is added only for a non-`UITextView`
 * input, so a multiline caret is pinned flush to the keyboard's top edge with no
 * headroom at all, and every wrapped line from the second onward would land
 * under it.
 *
 * Compensating needs no geometry: when the focused field's text grows by Δ, the
 * caret moves down by exactly Δ in content coordinates while the scroll offset
 * stays put, so scrolling by Δ restores the caret's screen position exactly.
 * That is platform-neutral, so there is no `Platform` branch here either.
 *
 * The same reveal also never re-runs when content is added *above* a field that
 * keeps focus — with `keyboardShouldPersistTaps: 'handled'`, tapping "Add step"
 * appends a row and leaves the add-step field focused and the keyboard up — so
 * `holdFocusedField` covers that one deliberate case, and nothing else moves the
 * view when content above a focused field changes.
 *
 * The default is a **no-op**, so a `CraftTextField` rendered outside a `Screen`
 * — the counter rename field in either working view, and every isolated
 * component test — behaves exactly as it did before. Architecture §11 sanctions
 * a narrow context for cross-screen ephemeral coordination; this is one.
 */
export const FieldGrowthContext = createContext<FieldGrowthReporter>({
  reportFieldGrowth: () => {},
  fieldFocused: () => {},
  fieldBlurred: () => {},
  holdFocusedField: () => {},
});

/**
 * For a control that adds content above the field the maker is typing into:
 * call the returned function just before the add so the field stays in view.
 * A no-op outside a `Screen`.
 */
export function useHoldFocusedField(): () => void {
  return useContext(FieldGrowthContext).holdFocusedField;
}
