import { useLocalSearchParams } from 'expo-router';

import { GuideEditorScreen } from '@/features/guides/presentation/GuideEditorScreen';

export default function GuideEditorRoute() {
  const { guideId } = useLocalSearchParams<{ guideId: string }>();

  // Keyed on the record id: this hidden tab route stays mounted, so another
  // record must be a fresh screen, never this one's drafts (architecture §10, #91).
  return <GuideEditorScreen key={guideId} guideId={guideId} />;
}
