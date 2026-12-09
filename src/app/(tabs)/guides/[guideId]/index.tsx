import { useLocalSearchParams } from 'expo-router';

import { GuideWorkingViewScreen } from '@/features/guides/presentation/GuideWorkingViewScreen';

export default function GuideWorkingViewRoute() {
  const { guideId } = useLocalSearchParams<{ guideId: string }>();

  // Keyed on the record id: this hidden tab route stays mounted, so another
  // record must be a fresh screen, never this one's drafts (architecture §10, #91).
  return <GuideWorkingViewScreen key={guideId} guideId={guideId} />;
}
