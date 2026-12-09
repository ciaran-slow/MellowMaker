import { useLocalSearchParams } from 'expo-router';

import { PatternEditorScreen } from '@/features/patterns/presentation/PatternEditorScreen';

export default function PatternEditorRoute() {
  const { patternId } = useLocalSearchParams<{ patternId: string }>();

  // Keyed on the record id: this hidden tab route stays mounted, so another
  // record must be a fresh screen, never this one's drafts (architecture §10, #91).
  return <PatternEditorScreen key={patternId} patternId={patternId} />;
}
