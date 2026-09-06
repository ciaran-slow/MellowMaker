import { createContext } from 'react';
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
 * step field low on an editor screen was simply covered. The prop is iOS-only —
 * Android already scrolls a focused child into view (`ReactScrollView`'s
 * `scrollsChildToFocus`, default `true`) under Expo's default `adjustResize`
 * window mode — so it is set unconditionally and is inert on Android rather
 * than branching on `Platform.OS`.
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
 * Reports that the focused field's box just grew by `delta` points, so the
 * scroll container can move down by exactly that much and leave the caret where
 * it was on screen.
 */
export interface FieldGrowthReporter {
  /** The positive point delta by which a focused field's box just grew. */
  reportFieldGrowth(delta: number): void;
}

/**
 * The multiline half of the keyboard rule (issue #81), and the reason it cannot
 * be left to the native reveal above: that reveal runs *only* from a keyboard
 * frame notification, and typing posts none — so it never re-runs while the
 * maker writes. Worse for a multiline field, iOS's 15pt cushion
 * (`kSingleLineKeyboardBottomOffset`) is added only for a non-`UITextView`
 * input, so a multiline caret is pinned flush to the keyboard's top edge with no
 * headroom at all, and the next wrapped line lands under it.
 *
 * Compensating needs no geometry: when the focused field's box grows by Δ,
 * everything at and below the caret moves down by exactly Δ in content
 * coordinates while the scroll offset stays put, so scrolling by Δ restores the
 * caret's screen position exactly. That is platform-neutral, so there is no
 * `Platform` branch here either — Android's `scrollToChild` fires on focus
 * change and likewise never re-runs on growth.
 *
 * The default is a **no-op**, so a `CraftTextField` rendered outside a `Screen`
 * — the counter rename field in either working view, and every isolated
 * component test — behaves exactly as it did before. Architecture §11 sanctions
 * a narrow context for cross-screen ephemeral coordination; this is one.
 */
export const FieldGrowthContext = createContext<FieldGrowthReporter>({
  reportFieldGrowth: () => {},
});
