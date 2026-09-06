import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useContext, useRef, type ComponentProps } from 'react';
import {
  TextInput,
  type NativeSyntheticEvent,
  type TextInputContentSizeChangeEventData,
  type TextInputProps,
  View,
} from 'react-native';

import { CraftPressable } from '@/ui/components/CraftPressable';
import { FieldGrowthContext } from '@/ui/components/screenLayout';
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
 * inline token style. A single-line input reaches that same 48px through
 * symmetric vertical padding — `spacing[3]` (12) + the body line height (24) +
 * 12 — instead of a `min-h-touch` class on the input itself, which measured
 * 48px around a 24px line and let iOS top-align the text high in the field.
 * Symmetric padding centres the line under either iOS layout behaviour and
 * keeps the whole surface tappable. Multiline keeps its own minimum — now an
 * inline token style rather than a `min-h-touch` class, because that 48 is also
 * the floor the growth arithmetic below clamps to and a class-expressed value is
 * unassertable under `jest-expo` (architecture §14) — and stays top-aligned.
 *
 * Keyboard (issue #81): a multiline field reports how much its *box* grew while
 * the maker types, so the enclosing `Screen` can scroll by exactly that much and
 * leave the caret where it was on screen. The native keyboard reveal cannot do
 * this — it runs only from a keyboard frame notification, never while typing —
 * and gives a multiline caret no headroom at all. See `FieldGrowthContext`.
 */
export function CraftTextField({
  accessibilityHint,
  accessibilityLabel,
  autoCapitalize = 'none',
  autoCorrect = false,
  clear,
  icon = 'magnify',
  keyboardType,
  multiline = false,
  onChangeText,
  onSubmitEditing,
  placeholder,
  returnKeyType = 'search',
  testID,
  value,
}: CraftTextFieldProps) {
  const { reportFieldGrowth } = useContext(FieldGrowthContext);
  // Both refs: the compensation must not re-render the field mid-keystroke.
  const focusedRef = useRef(false);
  const boxHeightRef = useRef<number | undefined>(undefined);

  function handleContentSizeChange(
    event: NativeSyntheticEvent<TextInputContentSizeChangeEventData>,
  ) {
    // The event carries the *text* height; the rendered box is that clamped to
    // the field's minimum, so the delta that matters is the delta of the clamp.
    // Text growing from one line to two inside a box already pinned at 48 moves
    // nothing, and must scroll nothing.
    const box = Math.max(
      tokens.touch.minimum,
      event.nativeEvent.contentSize.height,
    );
    const previousBox = boxHeightRef.current;
    boxHeightRef.current = box;

    if (previousBox === undefined) {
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

    if (box <= previousBox) {
      // A shrink moves the caret *up*, where it is already visible.
      return;
    }

    reportFieldGrowth(box - previousBox);
  }

  return (
    <View
      className={`flex-row gap-2 rounded-large bg-surface px-4 ${
        multiline ? 'items-start py-3' : 'items-center'
      }`}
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
        className="flex-1 text-body text-ink"
        keyboardType={keyboardType}
        multiline={multiline}
        onBlur={() => {
          focusedRef.current = false;
        }}
        onChangeText={onChangeText}
        // Only a multiline field can grow, and only it lacks iOS's single-line
        // cushion, so a single-line field carries no handler at all rather than
        // one that returns early.
        onContentSizeChange={multiline ? handleContentSizeChange : undefined}
        onFocus={() => {
          focusedRef.current = true;
        }}
        onSubmitEditing={onSubmitEditing}
        placeholder={placeholder}
        placeholderTextColor={tokens.colors.ink}
        returnKeyType={returnKeyType}
        style={
          multiline
            ? { minHeight: tokens.touch.minimum }
            : { paddingVertical: tokens.spacing[3] }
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
