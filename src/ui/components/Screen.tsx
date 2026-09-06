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

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      offsetRef.current = event.nativeEvent.contentOffset.y;
    },
    [],
  );

  const growthReporter = useMemo<FieldGrowthReporter>(
    () => ({
      reportFieldGrowth(delta) {
        // Increment the ref *before* scrolling so two growths in the same beat
        // both land, rather than the second reading a stale offset while the
        // native `onScroll` echo is still in flight. `animated: false` keeps the
        // correction in the same visual beat as the layout that caused it; an
        // animated scroll would visibly lag the caret, and animating here would
        // also ignore reduced motion.
        offsetRef.current += delta;
        scrollRef.current?.scrollTo({ y: offsetRef.current, animated: false });
      },
    }),
    [],
  );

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
        onScroll={handleScroll}
        ref={scrollRef}
        scrollEventThrottle={16}
      >
        <View className="w-full max-w-screen-sm self-center gap-6">
          {children}
        </View>
      </ScrollView>
    </FieldGrowthContext.Provider>
  );
}
