import { MaterialCommunityIcons } from '@expo/vector-icons';
import {
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ComponentProps,
} from 'react';
import {
  TextInput,
  type NativeSyntheticEvent,
  type TextInputContentSizeChangeEventData,
  type TextInputProps,
  View,
} from 'react-native';

import { CraftPressable } from '@/ui/components/CraftPressable';
import {
  FieldGrowthContext,
  type FocusedFieldHandle,
} from '@/ui/components/screenLayout';
import tokens from '@/ui/theme/tokens.json';

type IconName = ComponentProps<typeof MaterialCommunityIcons>['name'];

type CraftTextFieldProps = {
  accessibilityLabel: string;
  accessibilityHint?: string;
  placeholder?: string;
  /**
   * Native identifier for the input itself. The installed-app smoke flows
   * select the field by identifier, because an accessibility name is not a
   * Maestro `id`.
   */
  testID?: string;
  value: string;
  onChangeText(value: string): void;
  onSubmitEditing?: () => void;
  /**
   * The leading glyph. Defaults to the search magnifier so existing search
   * fields render unchanged; editor fields pass a fitting icon instead.
   */
  icon?: IconName;
  /**
   * Grows to several lines for longer prose such as pattern notes. Defaults to a
   * single-line field.
   */
  multiline?: boolean;
  /**
   * Multiline only: the field stops growing at this many body lines and
   * scrolls inside itself beyond them (issue #93). For a field that can hold
   * far more text than a screen — a whole pasted pattern — so the field, and
   * the controls below it, never become taller than the viewport. Omitted, the
   * field grows without limit, as every other field does.
   */
  maxVisibleLines?: number;
  /** Defaults match the search field; editor fields opt into sentence casing. */
  autoCapitalize?: TextInputProps['autoCapitalize'];
  autoCorrect?: boolean;
  /** Tunes the keyboard for the field's content, e.g. `url` for a link field. */
  keyboardType?: TextInputProps['keyboardType'];
  returnKeyType?: TextInputProps['returnKeyType'];
  /** Trailing clear control, rendered only while the field holds text. */
  clear?: {
    readonly accessibilityLabel: string;
    onPress(): void;
  };
};

/**
 * The one text input in the design system: a controlled field with an
 * accessible name, a token surface, and a full-height touch target. Search
 * fields pass `clear` so a maker can empty the field with one tap; editor fields
 * pass a fitting `icon` and sentence casing. There is deliberately no second
 * input component.
 *
 * Layout (issue #42): the field *surface* owns the 48px touch minimum as an
 * inline token style, instead of a `min-h-touch` class on the input itself,
 * which measured 48px around a 24px line and let iOS top-align the text high in
 * the field. Multiline keeps its own 48 minimum as an inline token style rather
 * than a `min-h-touch` class (a class-expressed value is unassertable under
 * `jest-expo`, architecture §14) and stays deliberately top-aligned. It reaches
 * that 48 as one body line of text plus one body line of bottom padding, so its
 * box always holds a blank line below the last line of text.
 *
 * Layout (issue #79): the single-line input carries the body **font size** as an
 * inline token style and **no line height**, because on the new architecture a
 * `lineHeight` on a single-line `TextInput` is applied as an `NSParagraphStyle`
 * line height without the half-leading baseline correction `<Text>` receives
 * (`RCTApplyBaselineOffset` is called only from `RCTTextLayoutManager`), while
 * Android's `CustomLineHeightSpan` splits the same leading evenly — so the
 * offset was iOS-only and could not be reached by padding. Removing it emits no
 * paragraph style at all, so the input's text rect exactly fits its line and no
 * vertical placement rule applies. Multiline keeps `text-body` (font size *and*
 * the 24px leading that makes prose readable).
 *
 * Keyboard (issue #81): a multiline field reports how much its *text* grew while
 * the maker types, so the enclosing `Screen` can scroll by exactly that much and
 * leave the caret where it was on screen. The native keyboard reveal cannot do
 * this — it runs only from a keyboard frame notification, never while typing —
 * and gives a multiline caret no headroom at all. The bottom padding is what
 * makes the *first* wrap reportable: iOS emits `onContentSizeChange` only from
 * `updateLayoutMetrics:`, which runs only when the box changes, so a box floored
 * at 48 around one 24pt line used to absorb the wrap to line two silently and
 * leave that caret line under the keyboard. With the padding, every wrap grows
 * the box. Every field also tells the `Screen` when it gains and loses focus, so
 * "Add step" can keep it in view. See `FieldGrowthContext`.
 */
export function CraftTextField({
  accessibilityHint,
  accessibilityLabel,
  autoCapitalize = 'none',
  autoCorrect = false,
  clear,
  icon = 'magnify',
  keyboardType,
  maxVisibleLines,
  multiline = false,
  onChangeText,
  onSubmitEditing,
  placeholder,
  returnKeyType = 'search',
  testID,
  value,
}: CraftTextFieldProps) {
  const { fieldBlurred, fieldFocused, reportFieldGrowth } =
    useContext(FieldGrowthContext);
  // All refs: the compensation must not re-render the field mid-keystroke.
  const focusedRef = useRef(false);
  const contentHeightRef = useRef<number | undefined>(undefined);
  const surfaceRef = useRef<View>(null);
  // The tallest the *text* may get before the field scrolls inside itself; a
  // growth report never exceeds what the box itself grew (issue #93).
  const textCap =
    maxVisibleLines === undefined
      ? Number.POSITIVE_INFINITY
      : maxVisibleLines * tokens.typography.body.lineHeight;
  // One stable handle per field, so `fieldBlurred` can tell this field from
  // whichever one took focus after it.
  const focusHandle = useMemo<FocusedFieldHandle>(
    () => ({
      measureTop(container, onTop) {
        surfaceRef.current?.measureLayout(container, (_x, y) => {
          onTop(y);
        });
      },
    }),
    [],
  );

  // A field that unmounts while focused (a step row collapsing on "Save step")
  // must not stay tracked by the `Screen` it left.
  useEffect(
    () => () => {
      fieldBlurred(focusHandle);
    },
    [fieldBlurred, focusHandle],
  );

  function handleContentSizeChange(
    event: NativeSyntheticEvent<TextInputContentSizeChangeEventData>,
  ) {
    // The caret sits on the last line of text, so the distance it just moved is
    // the delta of the *text* height the event carries — not of the box, which
    // the 48 minimum can hold still while the text inside it grows.
    // Clamped at the cap: past it the box stops growing and the text scrolls
    // inside the field, so the caret no longer moves down the screen and the
    // screen must not scroll after it. A paste that jumps past the cap in one
    // event reports only the box's growth up to it.
    const contentHeight = Math.min(event.nativeEvent.contentSize.height, textCap);
    const previousHeight = contentHeightRef.current;
    contentHeightRef.current = contentHeight;

    if (previousHeight === undefined) {
      // First measurement: there is no previous box to have grown from, so a
      // report here would scroll every screen the moment a field appears.
      return;
    }

    if (!focusedRef.current) {
      // A blurred field's box changing is a seeded or programmatic value — the
      // step editor filling the draft when the maker taps "Edit", say — not
      // typing, and must never yank the screen.
      return;
    }

    if (contentHeight <= previousHeight) {
      // A shrink moves the caret *up*, where it is already visible.
      return;
    }

    reportFieldGrowth(contentHeight - previousHeight);
  }

  return (
    <View
      className={`flex-row gap-2 rounded-large bg-surface px-4 ${
        multiline ? 'items-start py-3' : 'items-center'
      }`}
      ref={surfaceRef}
      style={{ minHeight: tokens.touch.minimum }}
    >
      <MaterialCommunityIcons
        accessibilityElementsHidden
        color={tokens.colors.ink}
        name={icon}
        size={tokens.typography.heading.fontSize}
        style={multiline ? { marginTop: tokens.spacing[3] } : undefined}
      />
      <TextInput
        accessibilityHint={accessibilityHint}
        accessibilityLabel={accessibilityLabel}
        autoCapitalize={autoCapitalize}
        autoCorrect={autoCorrect}
        className={`flex-1 text-ink${multiline ? ' text-body' : ''}`}
        keyboardType={keyboardType}
        multiline={multiline}
        onBlur={() => {
          focusedRef.current = false;
          fieldBlurred(focusHandle);
        }}
        onChangeText={onChangeText}
        // Only a multiline field can grow, and only it lacks iOS's single-line
        // cushion, so a single-line field carries no handler at all rather than
        // one that returns early.
        onContentSizeChange={multiline ? handleContentSizeChange : undefined}
        onFocus={() => {
          focusedRef.current = true;
          fieldFocused(focusHandle);
        }}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        placeholderTextColor={tokens.colors.ink}
        returnKeyType={returnKeyType}
        style={
          multiline
            ? {
                minHeight: tokens.touch.minimum,
                // One blank body line below the text: 24 + 24 meets the 48
                // minimum exactly, and the wrap to line two grows the box so
                // iOS reports it (see the doc comment).
                paddingBottom: tokens.typography.body.lineHeight,
                ...(maxVisibleLines === undefined
                  ? {}
                  : { maxHeight: textCap + tokens.typography.body.lineHeight }),
              }
            : {
                fontSize: tokens.typography.body.fontSize,
                paddingVertical: tokens.spacing[3],
              }
        }
        testID={testID}
        textAlignVertical={multiline ? 'top' : 'center'}
        value={value}
      />
      {clear !== undefined && value !== '' ? (
        <CraftPressable
          accessibilityLabel={clear.accessibilityLabel}
          className="items-center px-2"
          onPress={clear.onPress}
        >
          <MaterialCommunityIcons
            accessibilityElementsHidden
            color={tokens.colors.ink}
            name="close-circle"
            size={tokens.typography.heading.fontSize}
          />
        </CraftPressable>
      ) : null}
    </View>
  );
}
