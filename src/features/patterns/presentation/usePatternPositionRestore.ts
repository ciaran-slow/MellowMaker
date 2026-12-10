import { useCallback, useEffect, useRef } from 'react';
import type { FlatList } from 'react-native';

import type { PatternViewerListItem } from '@/features/patterns/presentation/patternViewerListItems';

/**
 * The restore stops after this many failing attempts IN A ROW that found
 * nothing further down to hop to (issue #100, plan D3). A hop resets the count,
 * so the reach is not capped; only a list that has stopped growing is.
 * `onContentSizeChange` fires for the whole life of the list — including on a
 * completion that changes a row's height — so without a stop an attempt that
 * finally succeeded long after open could yank a maker who had scrolled
 * elsewhere.
 */
export const MAX_STALLED_ATTEMPTS = 5;

/**
 * The one field of `onScrollToIndexFailed`'s payload this policy may read. The
 * handler's parameter is declared as exactly this, so the payload's average
 * row length is never in scope to be multiplied by an index.
 */
export interface ScrollToIndexFailure {
  readonly highestMeasuredFrameIndex: number;
}

export interface PatternPositionRestore {
  /**
   * Callback ref for the step list's `ref` — the `registerPlayer` convention
   * from `useGuidePlayer`. React calls it with the list's imperative handle on
   * mount and with `null` on unmount, so the policy owns a list handle without
   * handing a raw ref object out to a render (`react-hooks/refs` rejects
   * reading one there, and the object would be dead weight in JSX besides).
   */
  registerList(instance: FlatList<PatternViewerListItem> | null): void;
  /**
   * Wire to the step list's `onContentSizeChange`. It schedules the attempt one
   * task later rather than making it inline — see the ordering note below.
   */
  onContentSizeChange(): void;
  /**
   * Wire to the step list's `onScrollToIndexFailed`. It records the highest
   * MEASURED row the list reported, and scrolls nothing itself.
   */
  onScrollToIndexFailed(info: ScrollToIndexFailure): void;
  /**
   * Wire to the step list's `onTouchStart`. A finger on the list ends the
   * restore for good (issue #100, plan D4).
   */
  onTouchStart(): void;
}

/**
 * Opens the pattern viewer **at** the maker's current step (issue #63, FR-PV-05),
 * restoring the visual position that issue #56 gave up when the chrome moved
 * into the list's `ListHeaderComponent` — and, since issue #100, reaching a
 * current step anywhere in a long pattern.
 *
 * It scrolls **after layout** rather than through `initialScrollIndex`, and that
 * is the whole point: `VirtualizedList` takes `getItemLayout`'s offsets verbatim
 * and tracks the header's height separately, never adding it, whereas a cell's
 * *measured* offset comes from its own `onLayout` relative to the content
 * container — which contains the header cell — so the header is already in it
 * (`@react-native/virtualized-lists/Lists/ListMetricsAggregator.js`). With no
 * `getItemLayout` on the list, `scrollToIndex` can only reach a real scroll
 * offset for a **measured** cell; an unmeasured index calls
 * `onScrollToIndexFailed` and returns without scrolling at all.
 *
 * **Every scroll this policy makes is to a measured row** (issue #100, AC3):
 * the target's own offset when it lands, or, on the way, the offset of the last
 * row the list has measured. It never scrolls to an estimate: the failure
 * payload's average-row-length × index is the header-unaware arithmetic #56
 * removed, and `ScrollToIndexFailure` keeps it out of scope. (The source guard
 * in `PatternViewerScreen.test.tsx` pins that this file names neither that
 * field, nor an offset-scroll call, nor the list's metrics internals.)
 *
 * **Why waiting for the target is not enough: two limits (issue #100).** With
 * the list's defaults (`initialNumToRender` 10, `maxToRenderPerBatch` 10), each
 * window update renders at most ten new rows, and each update is one commit, so
 * one content-size change. And the window is computed around the scroll offset
 * — `windowSize` 21 reaches about ten screen-heights past the viewport
 * (`VirtualizeUtils.js` `computeWindowedRenderLimits`) — so while nothing
 * scrolls, rows past about eleven screen-heights from the top are never
 * rendered, never measured, and produce no further content-size change. Raising
 * an attempt cap alone could never reach them.
 *
 * **The remedy: hop to the last measured row, then retry (plan D1).** When an
 * attempt fails, the payload's `highestMeasuredFrameIndex` names row *h*, which
 * is measured by definition. If *h* is further down than any row hopped to
 * before, the policy calls `scrollToIndex({ index: h, viewPosition: 1 })`. That
 * lands, because *h* is not above the highest measured index, and its offset
 * comes from *h*'s own measured frame. `viewPosition: 1` puts that row at the
 * **bottom** of the viewport, so the offset is always inside the content (which
 * ends at the last measured row) and the hop behaves the same on iOS and
 * Android. The native scroll event the hop produces moves the render window
 * down, the next rows render and lay out, a content-size change fires, and the
 * deferred attempt tries the target again. Hops only go forward, and index 0 is
 * never a hop.
 *
 * **The stopping rule (plan D3, D4).** The restore settles, for this mount, when:
 * - an attempt lands (does not fail): the target was measured;
 * - the maker touches the list (`onTouchStart`, which bubbles from every host
 *   view, header and rows alike): any pending attempt is cleared — a hop already
 *   dispatched may still complete, but nothing further runs;
 * - `MAX_STALLED_ATTEMPTS` consecutive attempts fail with no new row to hop to:
 *   the list has stopped growing;
 * - there is nothing to restore to (no current step, or it is the first row).
 *
 * **Ordering this relies on (plan §3).**
 * - O1: the content container's `onLayout`, which is `onContentSizeChange`
 *   (`ScrollView.js` `_handleContentOnLayout`), reaches JS **before** the
 *   `onLayout` of the cells the same commit laid out. Fabric emits layout in
 *   **pre-order** — `YogaLayoutableShadowNode::layout` pushes a node onto
 *   `affectedNodes` *before* recursing into it, `ShadowTree::emitLayoutEvents`
 *   emits in that order — and `EventQueue::flushEvents` delivers the whole batch
 *   in one JS entry. So each attempt is deferred by one task: JavaScript is
 *   single-threaded, so a task scheduled from the first of those events cannot
 *   run until the last has returned, by which time the batch's cells are
 *   measured. Attempting inline would read the previous batch's metrics, and a
 *   short pattern (one content-size change in all) would never restore.
 * - O2: the rows a hop brings into the window render only after the native
 *   scroll event that hop caused has reached JS. `VirtualizedList` computes its
 *   window from the offset only `_onScroll` writes, and both platforms emit
 *   that event from the programmatic scroll itself. Only the **reach** depends
 *   on this: if the event never came, the list would rest at the last hop — a
 *   real row part-way down — and still no attempt could scroll to an estimate.
 * - O3: `onScrollToIndexFailed` is called synchronously from inside
 *   `scrollToIndex`, so the attempt reads the failure right after its own call.
 *
 * The pending task is cleared on unmount, and a fresh fire replaces a still
 * pending one, so at most one attempt is ever in flight.
 *
 * The restore is **once per mount**: a completion tap or a counter tap after it
 * has settled can never yank a maker away from what they are reading, and
 * returning to a still-mounted viewer (from the editor) keeps the native scroll
 * position rather than re-snapping. The viewer's route keys the screen on the
 * pattern id (architecture §10, #91), so opening a *different* pattern is a
 * fresh mount and restores to that pattern's current step. Opening the *same*
 * pattern again from the library is not a mount — the hidden tab route stayed
 * mounted — so it does not restore again; that half is #89.
 *
 * All state lives in refs, so the policy never causes a render of its own.
 *
 * `targetIndex` is a **list index**, not a step index: since issue #86 the list
 * holds section headings as ordinary cells beside the steps, and the screen
 * passes `restoreTargetIndex(items)` — `0` for the first step of the whole
 * pattern, else its section's heading when it is the first step of that
 * section, else the current step's row. A heading is measured by
 * its own `onLayout` like any other cell, so nothing here distinguishes them.
 */
export function usePatternPositionRestore(
  targetIndex: number | undefined,
): PatternPositionRestore {
  const listRef = useRef<FlatList<PatternViewerListItem> | null>(null);
  /** The restore is finished for this mount; nothing may scroll again. */
  const settledRef = useRef(false);
  /** Failing attempts in a row that found no new row to hop to. */
  const stalledAttemptsRef = useRef(0);
  /** The furthest row hopped to so far; 0 means none, and 0 is never a hop. */
  const highestHopRef = useRef(0);
  /**
   * The highest measured row a failure reported during the current attempt,
   * or `undefined` while the attempt has not failed.
   */
  const failedAtRef = useRef<number | undefined>(undefined);
  /** The one deferred attempt in flight, if any; cleared on unmount. */
  const pendingAttemptRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  const registerList = useCallback(
    (instance: FlatList<PatternViewerListItem> | null): void => {
      listRef.current = instance;
    },
    [],
  );

  const onScrollToIndexFailed = useCallback(
    (info: ScrollToIndexFailure): void => {
      // A measured row's INDEX, never an offset: a hop asks the list to scroll
      // to that row's own measured frame.
      failedAtRef.current = info.highestMeasuredFrameIndex;
    },
    [],
  );

  const clearPendingAttempt = useCallback((): void => {
    if (pendingAttemptRef.current !== undefined) {
      clearTimeout(pendingAttemptRef.current);
      pendingAttemptRef.current = undefined;
    }
  }, []);

  const attemptRestore = useCallback((): void => {
    if (settledRef.current) {
      return;
    }

    // One guard for all three "no work" cases: no current step at all
    // (`findIndex` → -1, i.e. an empty or fully complete pattern), and a current
    // step that is already the first row, where scrolling to index 0 would snap
    // a maker who had flicked ahead back to the top.
    if (targetIndex === undefined || targetIndex <= 0) {
      settledRef.current = true;
      return;
    }

    if (stalledAttemptsRef.current >= MAX_STALLED_ATTEMPTS) {
      settledRef.current = true;
      return;
    }

    failedAtRef.current = undefined;
    listRef.current?.scrollToIndex({
      animated: false,
      index: targetIndex,
      viewPosition: 0,
    });
    // `onScrollToIndexFailed` is invoked synchronously from inside
    // `scrollToIndex` (O3), so by here the ref already tells us whether the
    // target was measured. A non-failing attempt landed, and settles.
    const measuredUpTo = failedAtRef.current;
    if (measuredUpTo === undefined) {
      settledRef.current = true;
      return;
    }

    if (measuredUpTo > highestHopRef.current) {
      // The hop: the last measured row at the BOTTOM of the viewport, so the
      // offset stays inside the content and the render window moves down (D1).
      highestHopRef.current = measuredUpTo;
      stalledAttemptsRef.current = 0;
      listRef.current?.scrollToIndex({
        animated: false,
        index: measuredUpTo,
        viewPosition: 1,
      });
      return;
    }

    stalledAttemptsRef.current += 1;
  }, [targetIndex]);

  const onContentSizeChange = useCallback((): void => {
    if (settledRef.current) {
      return;
    }

    // The cells this commit laid out are measured only AFTER this handler
    // returns (O1), so the attempt waits one task. A fire while one is still
    // pending replaces it rather than queueing a second, so a burst of commits
    // still costs one attempt.
    clearPendingAttempt();
    pendingAttemptRef.current = setTimeout(() => {
      pendingAttemptRef.current = undefined;
      attemptRestore();
    }, 0);
  }, [attemptRestore, clearPendingAttempt]);

  const onTouchStart = useCallback((): void => {
    // The maker has taken the list: stop now and stay where their finger is.
    settledRef.current = true;
    clearPendingAttempt();
  }, [clearPendingAttempt]);

  useEffect(() => clearPendingAttempt, [clearPendingAttempt]);

  return {
    onContentSizeChange,
    onScrollToIndexFailed,
    onTouchStart,
    registerList,
  };
}
