import { useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';

import type { GuideMetadataUnavailableReason } from '@/data/contracts/guideMetadataGateway';
import type {
  GuideInput,
  GuideWithSteps,
} from '@/data/contracts/guideRepository';
import { validateGuideTitle } from '@/domain/guides/guideDraft';
import {
  normalizeYoutubeUrl,
  type YoutubeUrlRejection,
} from '@/domain/guides/youtubeUrl';
import { useRepositories } from '@/ui/database/useRepositories';
import { useGuideMetadataGateway } from '@/ui/guides/useGuideMetadataGateway';

export type ImportPhase =
  /** Editing the URL; `urlError` present after a rejected submit. */
  | { readonly kind: 'input'; readonly urlError?: YoutubeUrlRejection }
  /** Looking up metadata over the network. */
  | { readonly kind: 'fetching' }
  /** The video is already imported; offer to open the existing guide. */
  | {
      readonly kind: 'duplicate';
      readonly guideId: string;
      readonly title: string;
    }
  /** Staged for an explicit Create tap. Reaching this state writes nothing. */
  | {
      readonly kind: 'review';
      readonly videoId: string;
      readonly sourceUrl: string;
      readonly metadata:
        | 'ok'
        | { readonly unavailable: GuideMetadataUnavailableReason };
      /** Seed values for the editable fields; blank when metadata is unavailable. */
      readonly prefillTitle: string;
      readonly prefillCreator: string;
      readonly thumbnailUrl?: string;
      /** Set only when metadata resolved `ok`. */
      readonly metadataSyncedAt?: number;
    };

export interface GuideDraft {
  readonly title: string;
  readonly creator: string | undefined;
}

/**
 * What one Create guide tap did (issue #117). `created`: the guide is saved and
 * the app is opening it. `already-imported`: the write failed and a guide for
 * this video exists, so the phase is now `duplicate`. `failed`: the write failed
 * and no guide for the video was found; the phase is unchanged, so the review
 * and what the maker typed stay. `not-staged`: nothing to create (no review, or
 * an invalid title); nothing was attempted.
 */
export type CreateGuideResult =
  | 'created'
  | 'already-imported'
  | 'failed'
  | 'not-staged';

export interface GuideImport {
  readonly phase: ImportPhase;
  submitUrl(raw: string): void;
  /**
   * The only write path: commits the staged guide (FR-YT-06 explicit consent).
   * A failing write never throws out of it (issue #117).
   */
  createGuide(draft: GuideDraft): CreateGuideResult;
  retryFetch(): void;
  resetToInput(): void;
}

/**
 * Drives the paste → normalize → dedup → fetch → stage → create state machine.
 * Normalization and dedup happen before any network call or write, so a rejected
 * link and an already-imported video both create nothing. A network failure
 * resolves to a `review` phase with blank editable fields, never a crash, so the
 * maker can always continue manually.
 */
export function useGuideImport(
  /**
   * Called after a guide is saved, before the navigation to it, so the caller
   * can start the next import fresh (issue #91). Not called when the save fails.
   */
  onCreated?: () => void,
): GuideImport {
  const { guides } = useRepositories();
  const gateway = useGuideMetadataGateway();
  const router = useRouter();
  const [phase, setPhase] = useState<ImportPhase>({ kind: 'input' });
  const targetRef = useRef<
    { readonly videoId: string; readonly sourceUrl: string } | undefined
  >(undefined);
  // Monotonic id so a stale fetch response can never overwrite a newer phase.
  const requestRef = useRef(0);

  const runFetch = useCallback(
    (videoId: string, sourceUrl: string) => {
      const requestId = (requestRef.current += 1);
      setPhase({ kind: 'fetching' });

      const stageUnavailable = (reason: GuideMetadataUnavailableReason) => {
        if (requestRef.current !== requestId) {
          return;
        }
        setPhase({
          kind: 'review',
          videoId,
          sourceUrl,
          metadata: { unavailable: reason },
          prefillTitle: '',
          prefillCreator: '',
        });
      };

      void gateway.fetchMetadata(videoId).then((result) => {
        if (requestRef.current !== requestId) {
          return;
        }
        if (result.status === 'ok') {
          setPhase({
            kind: 'review',
            videoId,
            sourceUrl,
            metadata: 'ok',
            prefillTitle: result.metadata.title ?? '',
            prefillCreator: result.metadata.creator ?? '',
            ...(result.metadata.thumbnailUrl === undefined
              ? {}
              : { thumbnailUrl: result.metadata.thumbnailUrl }),
            metadataSyncedAt: Date.now(),
          });
        } else {
          stageUnavailable(result.reason);
        }
      }, () => {
        // The gateway is contracted never to reject; guard defensively anyway.
        stageUnavailable('offline');
      });
    },
    [gateway],
  );

  const submitUrl = useCallback(
    (raw: string) => {
      const normalized = normalizeYoutubeUrl(raw);
      if (!normalized.ok) {
        // No network, no write for a rejected link (FR-YT-02).
        targetRef.current = undefined;
        setPhase({ kind: 'input', urlError: normalized.reason });

        return;
      }

      // Dedup before any network or write (FR-YT-03).
      const existing = guides.findGuideByVideoId(normalized.videoId);
      if (existing !== undefined) {
        targetRef.current = undefined;
        setPhase({
          kind: 'duplicate',
          guideId: existing.guide.id,
          title: existing.guide.title,
        });

        return;
      }

      targetRef.current = {
        videoId: normalized.videoId,
        sourceUrl: normalized.canonicalUrl,
      };
      runFetch(normalized.videoId, normalized.canonicalUrl);
    },
    [guides, runFetch],
  );

  /** The saved guide for a video, or `undefined` when there is none or the read fails. */
  const findSavedGuide = useCallback(
    (videoId: string): GuideWithSteps | undefined => {
      try {
        return guides.findGuideByVideoId(videoId);
      } catch {
        return undefined;
      }
    },
    [guides],
  );

  const retryFetch = useCallback(() => {
    const target = targetRef.current;
    if (target === undefined) {
      return;
    }
    runFetch(target.videoId, target.sourceUrl);
  }, [runFetch]);

  const createGuide = useCallback(
    (draft: GuideDraft): CreateGuideResult => {
      if (phase.kind !== 'review') {
        return 'not-staged';
      }

      const titleResult = validateGuideTitle(draft.title);
      if (!titleResult.ok) {
        return 'not-staged';
      }

      const guide: GuideInput = {
        videoId: phase.videoId,
        sourceUrl: phase.sourceUrl,
        title: titleResult.value,
        ...(draft.creator === undefined ? {} : { creator: draft.creator }),
        ...(phase.thumbnailUrl === undefined
          ? {}
          : { thumbnailUrl: phase.thumbnailUrl }),
        ...(phase.metadataSyncedAt === undefined
          ? {}
          : { metadataSyncedAt: phase.metadataSyncedAt }),
      };

      // The `try` holds only the write (issue #117): `onCreated` and the
      // navigation run after a committed write, so nothing that follows one
      // can be reported as a failed save.
      let saved: GuideWithSteps;
      try {
        saved = guides.saveImportedGuide({ guide, steps: [] });
      } catch {
        // A guide for this video may have been saved since the lookup (the
        // unique video id refuses a second), and then a retry could never
        // succeed: show the existing "already imported" notice instead. A
        // look-up that fails too counts as "not found".
        const existing = findSavedGuide(phase.videoId);
        if (existing === undefined) {
          return 'failed';
        }
        targetRef.current = undefined;
        setPhase({
          kind: 'duplicate',
          guideId: existing.guide.id,
          title: existing.guide.title,
        });

        return 'already-imported';
      }

      onCreated?.();
      router.replace({
        pathname: '/guides/[guideId]',
        params: { guideId: saved.guide.id },
      });

      return 'created';
    },
    [phase, guides, router, onCreated, findSavedGuide],
  );

  const resetToInput = useCallback(() => {
    targetRef.current = undefined;
    // Drop any in-flight fetch so its late response cannot revive a stale phase.
    requestRef.current += 1;
    setPhase({ kind: 'input' });
  }, []);

  return { phase, submitUrl, createGuide, retryFetch, resetToInput };
}
