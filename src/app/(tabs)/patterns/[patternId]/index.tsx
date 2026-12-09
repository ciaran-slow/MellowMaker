import { useLocalSearchParams } from 'expo-router';

import { PatternViewerScreen } from '@/features/patterns/presentation/PatternViewerScreen';

export default function PatternViewerRoute() {
  const { patternId } = useLocalSearchParams<{ patternId: string }>();

  // Keyed on the record id: this hidden tab route stays mounted, so another
  // record must be a fresh screen, never this one's drafts (architecture §10, #91).
  return <PatternViewerScreen key={patternId} patternId={patternId} />;
}
