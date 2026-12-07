import { useCallback, useMemo, useRef, type PropsWithChildren } from 'react';
import {
  ScrollView,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

import {
  FieldGrowthContext,
  keyboardAwareScrollProps,
  useScreenContentInsets,
  type FieldGrowthReporter,
  type FocusedFieldHandle,
} from '@/ui/components/screenLayout';

type ScreenProps = PropsWithChildren<{
  accessibilityLabel: string;
}>;

export function Screen({ accessibilityLabel, children }: ScreenProps) {
  const contentInsets = useScreenContentInsets();
  const scrollRef = useRef<ScrollView>(null);
  // The live scroll offset, tracked in a ref so following it costs no render.
  // `scrollTo` is absolute — React Native exposes no relative scroll — which is
  // the only reason the offset is tracked at all.
  const offsetRef = useRef(0);
  // The column the fields live in: the frame a held field's top is measured
  // against. Scrolling never moves a field within it.
  const contentRef = useRef<View>(null);
  const focusedFieldRef = useRef<FocusedFieldHandle | null>(null);
  // Defined only while a hold is armed: the focused field's top when it began.
  const heldTopRef = useRef<number | undefined>(undefined);

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      offsetRef.current = event.nativeEvent.contentOffset.y;
    },
    [],
  );

  const growthReporter = useMemo<FieldGrowthReporter>(() => {
    function scrollBy(delta: number) {
      // Increment the ref *before* scrolling so two growths in the same beat
      // both land, rather than the second reading a stale offset while the
      // native `onScroll` echo is still in flight. `animated: false` keeps the
      // correction in the same visual beat as the layout that caused it; an
      // animated scroll would visibly lag the caret, and animating here would
      // also ignore reduced motion.
      offsetRef.current += delta;
      scrollRef.current?.scrollTo({ y: offsetRef.current, animated: false });
    }

    return {
      reportFieldGrowth: scrollBy,
      fieldFocused(field) {
        focusedFieldRef.current = field;
        heldTopRef.current = undefined;
      },
      fieldBlurred(field) {
        if (focusedFieldRef.current === field) {
          focusedFieldRef.current = null;
          heldTopRef.current = undefined;
        }
      },
      holdFocusedField() {
        heldTopRef.current = undefined;
        const field = focusedFieldRef.current;
        const container = contentRef.current;
        if (field === null || container === null) {
          // Nothing focused: the keyboard is down and nothing needs following.
          return;
        }

        // Fabric answers `measureLayout` synchronously from the committed
        // shadow tree (`NativeDOM::measureLayout`), so this is the field's top
        // *before* the add the caller is about to make.
        field.measureTop(container, (top) => {
          if (focusedFieldRef.current === field) {
            heldTopRef.current = top;
          }
        });
      },
    };
  }, []);

  const handleContentSizeChange = useCallback(() => {
    const before = heldTopRef.current;
    const field = focusedFieldRef.current;
    const container = contentRef.current;
    if (before === undefined || field === null || container === null) {
      // No hold armed. Content changing above a focused field for any other
      // reason — the maker opening "Edit step 1" while the add-step field
      // still has focus, say — happens where the maker is looking, and must
      // not move the view.
      return;
    }

    // One hold covers one change, whatever it turns out to be.
    heldTopRef.current = undefined;
    field.measureTop(container, (after) => {
      if (focusedFieldRef.current === field && after > before) {
        // The rows added above pushed the field down by exactly this much and
        // the offset did not move, so scrolling by it puts the field back.
        growthReporter.reportFieldGrowth(after - before);
      }
    });
  }, [growthReporter]);

  return (
    <FieldGrowthContext.Provider value={growthReporter}>
      <ScrollView
        // The one keyboard rule for every scroll container (issue #81); see
        // `keyboardAwareScrollProps` in `screenLayout.ts` for what it does and
        // why it is not a `KeyboardAvoidingView`.
        {...keyboardAwareScrollProps}
        accessibilityLabel={accessibilityLabel}
        className="flex-1 bg-background"
        contentContainerStyle={{ flexGrow: 1, ...contentInsets }}
        onContentSizeChange={handleContentSizeChange}
        onScroll={handleScroll}
        ref={scrollRef}
        scrollEventThrottle={16}
      >
        <View
          className="w-full max-w-screen-sm self-center gap-6"
          ref={contentRef}
        >
          {children}
        </View>
      </ScrollView>
    </FieldGrowthContext.Provider>
  );
}
