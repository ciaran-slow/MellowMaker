import { useCallback, useEffect, useRef, useState } from 'react';
import type { YoutubeIframeRef } from 'react-native-youtube-iframe';

import {
  playbackErrorMessage,
  videoOffsetMsToSeconds,
  type GuidePlaybackStatus,
} from '@/features/guides/presentation/guidePlayback';

/**
 * How long the player may stay `loading` before the card falls through to the
 * error card with Try again and Open in YouTube (issue #133, owner decision
 * Q3 a). Offline, nothing else ends the wait (read; not observed on a phone).
 */
export const PLAYER_READY_TIMEOUT_MS = 20_000;

export interface GuidePlayer {
  /** `loading` | `ready` | `error` — the text status machine (FR-GU-06). */
  readonly status: GuidePlaybackStatus;
  /** Display text for the current error; defined only when `status === 'error'`. */
  readonly errorMessage: string | undefined;
  /**
   * Whether the owning view is focused. `false` after `release()` (view blurred),
   * so the component unmounts the WebView instead of keeping it alive off-screen.
   */
  readonly active: boolean;
  /** Remount key for the `<YoutubePlayer>`; bumped by `retry()`/`resume()` for a fresh load. */
  readonly attempt: number;
  /**
   * Callback ref for the `<YoutubePlayer ref>`. React calls it with the player's
   * imperative handle on mount and with `null` on unmount, so the seek target is
   * always released on teardown (NFR-10) without exposing a raw ref object.
   */
  registerPlayer(instance: YoutubeIframeRef | null): void;
  /** The player finished loading → `ready`. */
  onReady(): void;
  /** The player reported an error → `error`, with `errorMessage` mapped from the reason. */
  onError(reason: string): void;
  /** Seek the loaded video to a stored ms offset — a guarded no-op unless active + ready. */
  seekToMs(ms: number): void;
  /** Return to `loading` and remount the player; touches no repository. */
  retry(): void;
  /**
   * Release the player on blur (NFR-10): mark inactive so the WebView unmounts,
   * null the seek target, and suppress any in-flight callback. Idempotent. This
   * fires on losing focus even when the view is not unmounted (hidden tab
   * screens stay mounted, so leaving for the guide library keeps it mounted).
   */
  release(): void;
  /** Re-activate on focus: reset to `loading` and remount the player for a fresh load. */
  resume(): void;
}

/**
 * Owns the compliant YouTube IFrame player's imperative ref, its text status
 * machine, and the mounted-flag lifecycle guard (NFR-10). All WebView-touching
 * logic lives here so the working view and its tests drive playback through a
 * plain interface with `react-native-youtube-iframe` mocked.
 *
 * - `seekToMs` is guarded: it seeks only when the component is still mounted, the
 *   status is `ready`, and the player ref is attached. Seeking before ready,
 *   after an error, or after unmount is a safe no-op, so the saved instructions,
 *   completion, counter, and progress are never gated by playback (FR-GU-06).
 * - The seek is **absolute**: `videoOffsetMsToSeconds(ms)` is a pure function of
 *   its argument, so the same step badge always seeks to the same second and a
 *   repeated tap never advances (no read-modify-write).
 * - On unmount the mounted flag is cleared and the player ref nulled, so a late
 *   `onReady`/`onError`/`seekToMs` callback is suppressed — no state update on an
 *   unmounted component and no stale seek (NFR-10).
 * - A new `videoId` resets the machine to `loading` via the documented
 *   "adjust state during render" pattern, so switching guides in place never
 *   shows the previous video's ready/error state.
 * - `retry()` returns the machine to `loading` and bumps the remount key only; it
 *   reads and writes **no** repository, so recovery can never duplicate or mutate
 *   local guide data (AC #3).
 * - While focused and `loading`, a timer moves the machine to `error` after
 *   `PLAYER_READY_TIMEOUT_MS` with the connectivity message (issue #133); it is
 *   cleared on ready, error, blur, unmount and each new attempt.
 */
export function useGuidePlayer(videoId: string): GuidePlayer {
  const [status, setStatus] = useState<GuidePlaybackStatus>('loading');
  const [errorMessage, setErrorMessage] = useState<string | undefined>(
    undefined,
  );
  const [attempt, setAttempt] = useState(0);
  const [active, setActive] = useState(true);
  const [trackedVideoId, setTrackedVideoId] = useState(videoId);

  // `live` gates every callback synchronously: false once the view unmounts OR
  // loses focus, so no stale callback survives teardown or blur (NFR-10).
  const live = useRef(true);
  const playerRef = useRef<YoutubeIframeRef | null>(null);

  const registerPlayer = useCallback((instance: YoutubeIframeRef | null) => {
    playerRef.current = instance;
  }, []);

  // Reset to loading on a genuine videoId change — adjusting state during render
  // (React's documented pattern for deriving state from a changed prop). Guarded
  // by the tracked id so it runs once per change, never on every render.
  if (trackedVideoId !== videoId) {
    setTrackedVideoId(videoId);
    setStatus('loading');
    setErrorMessage(undefined);
  }

  useEffect(() => {
    live.current = true;

    return () => {
      live.current = false;
      playerRef.current = null;
    };
  }, []);

  const onReady = useCallback(() => {
    if (!live.current) {
      return;
    }
    setStatus('ready');
    setErrorMessage(undefined);
  }, []);

  const onError = useCallback((reason: string | undefined) => {
    if (!live.current) {
      return;
    }
    setStatus('error');
    setErrorMessage(playbackErrorMessage(reason));
  }, []);

  // The ready limit (issue #133, owner decision Q3 a). Offline, the in-app page
  // loads but YouTube's script does not, and no player event ever arrives (read;
  // not observed on a phone). One
  // timer per loading attempt while the view is focused; the cleanup clears it
  // on ready, error, blur (`release`), unmount and retry/resume (a new
  // `attempt`), so each of those cancels it and retry/resume start a full 20 s.
  // Firing goes through `onError(undefined)`, which keeps the `live` guard and
  // shows the existing connectivity message.
  useEffect(() => {
    if (!active || status !== 'loading') {
      return undefined;
    }
    const timer = setTimeout(() => {
      onError(undefined);
    }, PLAYER_READY_TIMEOUT_MS);

    return () => {
      clearTimeout(timer);
    };
  }, [active, status, attempt, onError]);

  const seekToMs = useCallback(
    (ms: number) => {
      if (!live.current || status !== 'ready' || playerRef.current === null) {
        return;
      }
      // The library injects `player.seekTo(<seconds>, true)` into the page, so
      // the step's time reaches YouTube's player; what the player sends on after
      // a seek is not established (architecture §12's seek row).
      playerRef.current.seekTo(videoOffsetMsToSeconds(ms), true);
    },
    [status],
  );

  const retry = useCallback(() => {
    if (!live.current) {
      return;
    }
    setStatus('loading');
    setErrorMessage(undefined);
    setAttempt((previous) => previous + 1);
  }, []);

  const release = useCallback(() => {
    if (!live.current) {
      return;
    }
    // Suppress in-flight callbacks and drop the seek target immediately, then
    // mark inactive so the component unmounts the WebView (real native release).
    live.current = false;
    playerRef.current = null;
    setActive(false);
  }, []);

  const resume = useCallback(() => {
    if (live.current) {
      return;
    }
    // Re-arm on focus and remount the player for a fresh load.
    live.current = true;
    setActive(true);
    setStatus('loading');
    setErrorMessage(undefined);
    setAttempt((previous) => previous + 1);
  }, []);

  return {
    status,
    errorMessage,
    active,
    attempt,
    registerPlayer,
    onReady,
    onError,
    seekToMs,
    retry,
    release,
    resume,
  };
}
