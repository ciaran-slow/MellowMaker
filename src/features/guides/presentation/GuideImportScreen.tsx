import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Image, Text, View } from 'react-native';

import {
  normalizeGuideCreator,
  validateGuideTitle,
} from '@/domain/guides/guideDraft';
import type { YoutubeUrlRejection } from '@/domain/guides/youtubeUrl';
import {
  GUIDE_CREATE_FAILED,
  metadataUnavailableMessage,
  urlRejectionMessage,
} from '@/features/guides/presentation/guideImportLabels';
import {
  useGuideImport,
  type GuideImport,
  type ImportPhase,
} from '@/features/guides/presentation/useGuideImport';
import { CraftInlineError } from '@/ui/accessibility/CraftInlineError';
import { useAnnouncement } from '@/ui/accessibility/useAnnouncement';
import { CraftCard } from '@/ui/components/CraftCard';
import { CraftPressable } from '@/ui/components/CraftPressable';
import { CraftTextField } from '@/ui/components/CraftTextField';
import { useSaveOnce } from '@/ui/components/openDrafts';
import { Screen } from '@/ui/components/Screen';
import { useBackToParent } from '@/ui/navigation/useBackToParent';
import tokens from '@/ui/theme/tokens.json';

const DUPLICATE_TITLE = 'You already imported this guide';

export function GuideImportScreen() {
  // `/guides/import` has no record id and stays mounted, so its identity is the
  // import: each saved guide remounts the flow below, resetting the phase, the
  // link field and the review (issue #91, fix loop 1). A lookup or review the
  // maker abandoned keeps its key and survives a visit elsewhere; a create that
  // fails never reaches `onCreated`, so it keeps the review (issue #117).
  const [importCount, setImportCount] = useState(0);
  const startNextImport = useCallback(() => {
    setImportCount((count) => count + 1);
  }, []);

  // The back control and Android system back both navigate to the route's
  // parent (architecture §10).
  const goBack = useBackToParent('/guides');

  return (
    <View className="flex-1 bg-background">
      <Screen accessibilityLabel="Import guide screen">
        <CraftPressable
          accessibilityLabel="Back to guides"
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
          Import from YouTube
        </Text>

        <GuideImportFlow key={importCount} onCreated={startNextImport} />
      </Screen>
    </View>
  );
}

type GuideImportFlowProps = {
  onCreated(): void;
};

/** One import, from the link to the saved guide. */
function GuideImportFlow({ onCreated }: GuideImportFlowProps) {
  const guideImport = useGuideImport(onCreated);
  const { phase } = guideImport;

  // Import outcomes are spoken on iOS through the announcement seam (A11Y-07):
  // an already-imported video, and metadata that could not be fetched. Both are
  // transitions into a *state*, announced here over the phase rather than inside
  // the child — the child mounts already showing the text, which the seam's
  // first-render rule would skip. The alert regions in the children remain
  // Android's path.
  //
  // The rejected link is **not** announced here (issue #66): `UrlEntryForm` owns
  // it through `CraftInlineError`, so it can be re-spoken when the maker submits
  // the same bad link again. That is safe only because the form is already
  // mounted when the error arrives — the only transition into `input` carrying a
  // `urlError` is `submitUrl` from `input` itself, and `resetToInput` always
  // clears it — so the first-render rule never swallows it. Announcing it here
  // as well would make VoiceOver speak the rejection twice.
  useAnnouncement(phase.kind === 'duplicate' ? DUPLICATE_TITLE : undefined);
  useAnnouncement(
    phase.kind === 'review' && phase.metadata !== 'ok'
      ? metadataUnavailableMessage(phase.metadata.unavailable)
      : undefined,
  );

  return (
    <>
      {phase.kind === 'input' ? (
        <UrlEntryForm
          onSubmit={guideImport.submitUrl}
          {...(phase.urlError === undefined
            ? {}
            : { urlError: phase.urlError })}
        />
      ) : null}

      {phase.kind === 'fetching' ? (
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Looking up this video"
          accessibilityState={{ busy: true }}
          accessibilityLiveRegion="polite"
        >
          <ActivityIndicator color={tokens.colors.teal} size="large" />
        </View>
      ) : null}

      {phase.kind === 'duplicate' ? (
        <DuplicateNotice
          guideId={phase.guideId}
          onImportAnother={guideImport.resetToInput}
          title={phase.title}
        />
      ) : null}

      {phase.kind === 'review' ? (
        <GuideReviewForm
          key={phase.videoId}
          onCreate={guideImport.createGuide}
          onRetryFetch={guideImport.retryFetch}
          phase={phase}
        />
      ) : null}
    </>
  );
}

type UrlEntryFormProps = {
  onSubmit(raw: string): void;
  urlError?: YoutubeUrlRejection;
};

function UrlEntryForm({ onSubmit, urlError }: UrlEntryFormProps) {
  const [url, setUrl] = useState('');
  // Bumped once per maker-initiated submit, whatever the outcome, so a repeat
  // of the same rejection is spoken again (issue #66).
  const [attempt, setAttempt] = useState(0);

  function submit() {
    setAttempt((n) => n + 1);
    onSubmit(url);
  }

  return (
    <View className="gap-3">
      <Text className="text-label text-ink">YouTube link</Text>
      <CraftTextField
        accessibilityLabel="YouTube link"
        autoCapitalize="none"
        icon="link-variant"
        keyboardType="url"
        onChangeText={setUrl}
        onSubmitEditing={submit}
        placeholder="Paste a YouTube video link"
        returnKeyType="go"
        testID="guide-url-field"
        value={url}
      />
      <CraftInlineError
        attempt={attempt}
        message={urlError === undefined ? undefined : urlRejectionMessage(urlError)}
      />
      <CraftPressable
        accessibilityLabel="Look up video"
        className="items-center bg-tealStrong px-6 py-3"
        onPress={submit}
      >
        <Text className="text-label text-surface">Look up video</Text>
      </CraftPressable>
    </View>
  );
}

type DuplicateNoticeProps = {
  guideId: string;
  title: string;
  onImportAnother(): void;
};

function DuplicateNotice({
  guideId,
  onImportAnother,
  title,
}: DuplicateNoticeProps) {
  const router = useRouter();

  return (
    <View className="gap-4">
      <View accessible accessibilityRole="alert" accessibilityLiveRegion="polite">
        <CraftCard accent="blue">
          <Text accessibilityRole="header" className="text-heading text-ink">
            {DUPLICATE_TITLE}
          </Text>
          <Text className="text-body text-ink">
            “{title}” is already in your guides. Open it to keep making.
          </Text>
        </CraftCard>
      </View>
      <CraftPressable
        accessibilityLabel="Open guide"
        className="items-center bg-pinkStrong px-6 py-3"
        onPress={() => {
          router.replace({
            pathname: '/guides/[guideId]',
            params: { guideId },
          });
        }}
      >
        <Text className="text-label text-surface">Open guide</Text>
      </CraftPressable>
      <CraftPressable
        accessibilityLabel="Import another guide"
        className="items-center bg-surface px-6 py-3"
        onPress={onImportAnother}
      >
        <Text className="text-label text-ink">Import another</Text>
      </CraftPressable>
    </View>
  );
}

type GuideReviewFormProps = {
  phase: Extract<ImportPhase, { kind: 'review' }>;
  onCreate: GuideImport['createGuide'];
  onRetryFetch(): void;
};

function GuideReviewForm({ onCreate, onRetryFetch, phase }: GuideReviewFormProps) {
  const [title, setTitle] = useState(phase.prefillTitle);
  const [creator, setCreator] = useState(phase.prefillCreator);
  // A failed create keeps this form and what was typed, says so in one line
  // above Create guide, and the button tries again (issue #117).
  const [createFailed, setCreateFailed] = useState(false);
  // Bumped on every tap that reaches the write, so a repeated failure is
  // spoken again (#66) and the form re-renders even when `createFailed` was
  // already true, which is what re-arms `beginSave`.
  const [createAttempt, setCreateAttempt] = useState(0);
  // A second activation before the first has re-rendered writes nothing, so
  // a double tap can neither save twice nor fail on the unique video id (#72's
  // Create guide row; issue #117).
  const beginSave = useSaveOnce();

  const titleResult = validateGuideTitle(title);
  const unavailable = phase.metadata !== 'ok' ? phase.metadata.unavailable : undefined;

  function create() {
    if (!titleResult.ok) {
      return;
    }

    if (!beginSave()) {
      return;
    }
    setCreateAttempt((n) => n + 1);
    const outcome = onCreate({
      title: titleResult.value,
      creator: normalizeGuideCreator(creator),
    });
    setCreateFailed(outcome === 'failed');
  }

  return (
    <View className="gap-6">
      {phase.thumbnailUrl === undefined ? null : (
        <Image
          accessibilityElementsHidden
          className="w-full rounded-large bg-surface"
          importantForAccessibility="no-hide-descendants"
          resizeMode="cover"
          source={{ uri: phase.thumbnailUrl }}
          style={{ aspectRatio: 16 / 9 }}
        />
      )}

      {unavailable === undefined ? null : (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
        >
          <CraftCard accent="yellow">
            <Text className="text-body text-ink">
              {metadataUnavailableMessage(unavailable)}
            </Text>
          </CraftCard>
        </View>
      )}

      <View className="gap-3">
        <Text className="text-label text-ink">Title</Text>
        <CraftTextField
          accessibilityLabel="Guide title"
          autoCapitalize="sentences"
          autoCorrect
          icon="format-title"
          onChangeText={setTitle}
          placeholder="Name this guide"
          returnKeyType="done"
          testID="guide-title-field"
          value={title}
        />
        {titleResult.ok ? null : (
          <Text className="text-label text-pinkStrong">{titleResult.message}</Text>
        )}
      </View>

      <View className="gap-3">
        <Text className="text-label text-ink">Creator (optional)</Text>
        <CraftTextField
          accessibilityLabel="Guide creator"
          autoCapitalize="words"
          autoCorrect
          icon="account-outline"
          onChangeText={setCreator}
          placeholder="Who made this tutorial?"
          returnKeyType="done"
          testID="guide-creator-field"
          value={creator}
        />
      </View>

      {unavailable === undefined ? null : (
        <CraftPressable
          accessibilityLabel="Try fetching details again"
          className="items-center bg-yellow px-6 py-3"
          onPress={onRetryFetch}
        >
          <Text className="text-label text-ink">Try again</Text>
        </CraftPressable>
      )}

      <CraftInlineError
        attempt={createAttempt}
        message={createFailed ? GUIDE_CREATE_FAILED : undefined}
      />
      <CraftPressable
        accessibilityLabel="Create guide"
        className="items-center bg-pinkStrong px-6 py-3"
        disabled={!titleResult.ok}
        onPress={create}
      >
        <Text className="text-label text-surface">Create guide</Text>
      </CraftPressable>
    </View>
  );
}
