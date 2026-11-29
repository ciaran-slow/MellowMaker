import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef } from 'react';
import { BackHandler, Text, View } from 'react-native';

import { CraftCard } from '@/ui/components/CraftCard';
import { CraftPressable } from '@/ui/components/CraftPressable';

type CraftConfirmDialogProps = {
  visible: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  onConfirm(): void;
  onCancel(): void;
  /** Tints the confirm action for a destructive choice. Defaults to true. */
  destructive?: boolean;
};

/**
 * The one accessible destructive-confirmation surface. It is an in-tree overlay
 * rather than a React Native `Modal` so it stays fully testable under RNTL and
 * matches the codebase's no-portal habit; the only platform difference is that
 * Android's hardware back button cancels it, which iOS has no equivalent for.
 *
 * Meaning never rests on colour alone: the body spells out the consequence in
 * words and is announced as an assertive `alert`.
 *
 * A confirmation never outlives its screen's focus (architecture §10, #73).
 * The overlay is in-screen, so the tab bar stays reachable under it, and every
 * route is a hidden `Tabs` screen that stays mounted. When the screen blurs
 * while the dialog is open, the dialog cancels itself through `onCancel` — the
 * same path as "Keep …" — so the owner's `visible` state is false before the
 * maker can come back. Without it the dialog reappeared on the next visit
 * (where `useBackToParent`'s freshly focused listener outranked this one and
 * took system back to the screen behind), carried over onto another record's
 * editor, and its listener swallowed a system back on a library root while the
 * screen was hidden. It lives here, not in each owner, so no owner can skip it.
 * The one owner obligation that remains is that `onCancel` closes the dialog,
 * which `tests/systemBackNavigation.test.tsx` pins per owner.
 */
export function CraftConfirmDialog({
  body,
  cancelLabel,
  confirmLabel,
  destructive = true,
  onCancel,
  onConfirm,
  title,
  visible,
}: CraftConfirmDialogProps) {
  // Read at blur time, so the focus effect itself registers once per focus.
  const latest = useRef({ visible, onCancel });
  useEffect(() => {
    latest.current = { visible, onCancel };
  }, [visible, onCancel]);

  useFocusEffect(
    useCallback(
      () => () => {
        if (latest.current.visible) {
          latest.current.onCancel();
        }
      },
      [],
    ),
  );

  useEffect(() => {
    if (!visible) {
      return;
    }

    // The hardware back button on Android cancels the dialog instead of leaving
    // the screen behind it; returning true consumes the event.
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        onCancel();

        return true;
      },
    );

    return () => {
      subscription.remove();
    };
  }, [visible, onCancel]);

  if (!visible) {
    return null;
  }

  return (
    <View
      accessibilityViewIsModal
      className="absolute inset-0 items-center justify-center bg-ink/40 p-6"
      style={{ zIndex: 1 }}
    >
      <View className="w-full max-w-screen-sm gap-4">
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="assertive"
        >
          <CraftCard accent={destructive ? 'pink' : 'blue'}>
            <Text accessibilityRole="header" className="text-heading text-ink">
              {title}
            </Text>
            <Text className="text-body text-ink">{body}</Text>
          </CraftCard>
        </View>
        <View className="flex-row gap-3">
          <CraftPressable
            accessibilityLabel={cancelLabel}
            className="flex-1 items-center bg-surface px-6 py-3"
            onPress={onCancel}
          >
            <Text className="text-label text-ink">{cancelLabel}</Text>
          </CraftPressable>
          <CraftPressable
            accessibilityLabel={confirmLabel}
            className={`flex-1 items-center px-6 py-3 ${
              destructive ? 'bg-pinkStrong' : 'bg-yellow'
            }`}
            onPress={onConfirm}
          >
            <Text
              className={`text-label ${destructive ? 'text-surface' : 'text-ink'}`}
            >
              {confirmLabel}
            </Text>
          </CraftPressable>
        </View>
      </View>
    </View>
  );
}
