import { useLocalSearchParams } from 'expo-router';

import { SaveGuideAsPatternScreen } from '@/features/guides/presentation/SaveGuideAsPatternScreen';

export default function SaveGuideAsPatternRoute() {
  const { guideId } = useLocalSearchParams<{ guideId: string }>();

  // Keyed on the record id: this hidden tab route stays mounted, so another
  // record must be a fresh screen, never this one's drafts (architecture §10, #91).
  return <SaveGuideAsPatternScreen key={guideId} guideId={guideId} />;
}
