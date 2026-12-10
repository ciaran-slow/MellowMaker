import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import {
  CONFIRM_TITLE,
  confirmBody,
  phoneCountsLabel,
} from '@/features/backup/presentation/backupLabels';
import { useBackup } from '@/features/backup/presentation/useBackup';
import { CraftAnnouncement } from '@/ui/accessibility/CraftAnnouncement';
import { CraftInlineError } from '@/ui/accessibility/CraftInlineError';
import { CraftCard } from '@/ui/components/CraftCard';
import { CraftConfirmDialog } from '@/ui/components/CraftConfirmDialog';
import { CraftPressable } from '@/ui/components/CraftPressable';
import { Screen } from '@/ui/components/Screen';
import { useBackToParent } from '@/ui/navigation/useBackToParent';
import tokens from '@/ui/theme/tokens.json';

/**
 * "Back up or restore" (issue #123; architecture §6.2). Reached from the
 * Patterns library. Back up writes a file to a folder the maker picks; Restore
 * reads a file the maker picks, shows what it holds against what this phone
 * holds, and on confirmation replaces the library.
 *
 * Mounted-tab checklist (plan §5.1): the counts are re-read on every focus; a
 * staged restore, the confirmation and the status line are dropped on blur, so
 * a restore staged before the maker left can never be confirmed against counts
 * that are no longer true.
 */
export function BackupScreen() {
  const goBack = useBackToParent('/patterns');
  const {
    attempt,
    backUp,
    cancelRestore,
    chooseRestore,
    confirmRestore,
    counts,
    leave,
    refresh,
    status,
  } = useBackup();

  useFocusEffect(
    useCallback(() => {
      refresh();
      return () => {
        leave();
      };
    }, [refresh, leave]),
  );

  const working = status.kind === 'working';

  return (
    <View className="flex-1 bg-background">
      <Screen accessibilityLabel="Back up or restore screen">
      <CraftPressable
        accessibilityLabel="Back to patterns"
        className="items-center self-start bg-surface px-4"
        onPress={goBack}
      >
        <MaterialCommunityIcons
          accessibilityElementsHidden
          color={tokens.colors.ink}
          name="arrow-left"
          size={tokens.typography.heading.fontSize}
        />
      </CraftPressable>

      <Text accessibilityRole="header" className="text-display text-ink">
        Back up or restore
      </Text>

      <CraftCard accent="teal">
        {counts === undefined ? null : (
          <Text className="text-heading text-ink">{phoneCountsLabel(counts)}</Text>
        )}
        <Text className="text-body text-ink">
          A backup is a file you keep. MellowMaker never uploads it. Save it
          somewhere that isn&apos;t this phone, like iCloud Drive or Google
          Drive, so it survives if the app is removed. Anyone with the file can
          read your patterns.
        </Text>
      </CraftCard>

      <CraftPressable
        accessibilityHint="Saves everything on this phone to a file in a folder you choose"
        accessibilityLabel="Back up now"
        className="flex-row items-center justify-center gap-2 bg-pinkStrong px-6 py-3"
        disabled={working}
        onPress={() => {
          void backUp();
        }}
      >
        <MaterialCommunityIcons
          accessibilityElementsHidden
          color={tokens.colors.surface}
          name="content-save"
          size={tokens.typography.heading.fontSize}
        />
        <Text className="text-label text-surface">Back up now</Text>
      </CraftPressable>

      <CraftPressable
        accessibilityHint="Replaces everything on this phone with a backup file you choose, after asking you"
        accessibilityLabel="Restore from a backup"
        className="flex-row items-center justify-center gap-2 bg-yellow px-6 py-3"
        disabled={working}
        onPress={() => {
          void chooseRestore();
        }}
      >
        <MaterialCommunityIcons
          accessibilityElementsHidden
          color={tokens.colors.ink}
          name="backup-restore"
          size={tokens.typography.heading.fontSize}
        />
        <Text className="text-label text-ink">Restore from a backup</Text>
      </CraftPressable>

      {working ? (
        <View
          accessible
          accessibilityLabel={
            status.action === 'save' ? 'Saving your backup' : 'Restoring your backup'
          }
          accessibilityLiveRegion="polite"
          accessibilityRole="progressbar"
          accessibilityState={{ busy: true }}
        >
          <ActivityIndicator color={tokens.colors.teal} size="large" />
        </View>
      ) : null}

      <CraftAnnouncement
        attempt={attempt}
        className="text-label text-ink"
        message={status.kind === 'done' ? status.message : ''}
      />
      <CraftInlineError
        attempt={attempt}
        message={status.kind === 'refused' ? status.message : undefined}
      />
      </Screen>

      <CraftConfirmDialog
        body={
          status.kind === 'staged'
            ? confirmBody(status.phone, status.staged.summary)
            : ''
        }
        cancelLabel="Cancel"
        confirmLabel="Restore"
        onCancel={cancelRestore}
        onConfirm={confirmRestore}
        title={CONFIRM_TITLE}
        visible={status.kind === 'staged'}
      />
    </View>
  );
}
