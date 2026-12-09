import { useLocalSearchParams } from 'expo-router';

import { StitchDetailScreen } from '@/features/dictionary/presentation/StitchDetailScreen';

export default function StitchDetailRoute() {
  const { stitchId } = useLocalSearchParams<{ stitchId: string }>();

  // Keyed on the record id: this hidden tab route stays mounted, so another
  // record must be a fresh screen, never this one's drafts (architecture §10, #91).
  return <StitchDetailScreen key={stitchId} stitchId={stitchId} />;
}
