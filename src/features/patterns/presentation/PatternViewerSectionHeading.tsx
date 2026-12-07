import { Text, View } from 'react-native';

import { sectionHeadingLabel } from '@/features/patterns/presentation/patternLabels';

type PatternViewerSectionHeadingProps = {
  title: string;
  /** 0-based section ordinal. */
  index: number;
  count: number;
  /** The section holds no steps. */
  empty: boolean;
};

/**
 * A section heading in the pattern viewer's step list (issue #86). It is an
 * ordinary list cell, not a sticky header (owner decision Q3-A), and it carries
 * the same `header` role, spoken label and classes as the editor's heading
 * (`PatternSectionEditor`), so VoiceOver's Headings rotor and TalkBack's heading
 * navigation move between sections. The title wraps at any text size: nothing
 * here clamps or caps font scaling (A11Y-05).
 */
export function PatternViewerSectionHeading({
  count,
  empty,
  index,
  title,
}: PatternViewerSectionHeadingProps) {
  return (
    <View className="gap-1 pt-2">
      <Text
        accessibilityLabel={sectionHeadingLabel(index, count, title)}
        accessibilityRole="header"
        className="text-heading text-ink"
      >
        {title}
      </Text>
      {empty ? (
        <Text className="text-body text-ink opacity-70">
          No steps in this section yet.
        </Text>
      ) : null}
    </View>
  );
}
