import { readFileSync } from 'node:fs';
import path from 'node:path';
import timers from 'node:timers';

import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import {
  AccessibilityInfo,
  FlatList,
  Platform,
  VirtualizedList,
} from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Repositories } from '@/data/contracts/appDatabase';
import type { PatternProgress } from '@/data/contracts/progressRepository';
import { applyBundledPatternSeed } from '@/data/seed/patternSeed';
import { parsePastedPattern } from '@/domain/patterns/pastedPattern';
import {
  toCreateInput,
  toReviewDraft,
} from '@/domain/patterns/pastedPatternDraft';
import type { StepView } from '@/domain/patterns/patternProgress';
import { PatternViewerScreen } from '@/features/patterns/presentation/PatternViewerScreen';
import { RepositoriesContext } from '@/ui/database/repositoriesContext';

import { createTestDatabase, type TestDatabase } from './support/sqliteHarness';

// Opt-in forced yield (issue #92). Each OUTERMOST awaited RNTL `act` or
// `fireEvent` ends with React's `enqueueTask`, a `setImmediate` read from Node's
// `timers` module at React's first such `act` in this file; a nested awaited
// `act` resolves with no task hop. Under real timers a pending 0 ms timer (the
// viewer's deferred restore attempt) can run in that hop: once it has expired
// and, as a plain Node probe showed, depending on the event-loop phase the hop
// is scheduled from — so it looked like load. `FORCE_ACT_YIELD=1` turns the hop
// into a 2 ms timer, so a pending attempt runs at every outermost awaited `act`.
// That turns red, whatever the load, a case whose expectation fails when the
// attempt runs between two awaited events (main's T9 and T11 were red in each
// forced run; architecture §14 has the counts). It does
// NOT turn red a case that only passes for the wrong reason once the attempt
// has run: main's T12 ("the attempt is still queued at unmount") stayed green
// under the switch, even with the cleanup it guards removed. For a case of that
// kind, a green forced run checks nothing; mutate what the case guards and run
// it with and without the switch. Off by default, so normal runs and CI see
// neither the patch nor the canary. The default import is the module object
// React reads; `import * as` would be a copy.
const FORCE_ACT_YIELD = process.env.FORCE_ACT_YIELD === '1';

if (FORCE_ACT_YIELD) {
  const realSetImmediate = timers.setImmediate;
  const realSetTimeout = timers.setTimeout;
  // Patched in `beforeAll`, not while the file loads: Jest runs no `afterAll`
  // for a file that throws while loading, and `--runInBand` shares Node's
  // `timers` module with every later file. React reads the function at its
  // first `act`, which comes after this hook.
  beforeAll(() => {
    timers.setImmediate = ((
      callback: (...args: unknown[]) => void,
      ...args: unknown[]
    ) => realSetTimeout(callback, 2, ...args)) as unknown as typeof timers.setImmediate;
  });
  afterAll(() => {
    timers.setImmediate = realSetImmediate;
  });

  describe('FORCE_ACT_YIELD canary (issue #92)', () => {
    it('runs a 0 ms timer armed inside an act before that act resolves', async () => {
      // If React stops reading `timers.setImmediate`, the switch would silently
      // do nothing; this goes red instead.
      let fired = false;
      await act(() => {
        setTimeout(() => {
          fired = true;
        }, 0);
      });

      expect(fired).toBe(true);
    });
  });
}

// The isolated screen renders outside a navigator, so router focus and
// navigation are stubbed; the navigation suite exercises the real router.
// `useFocusEffect` is a no-op so the initial mount read is the only load.
const mockNavigate = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: mockReplace,
    back: mockBack,
    navigate: mockNavigate,
  }),
  useFocusEffect: () => {},
}));

/** Issue #100's 300-step paste, also the owner's device-check text. */
const PASTE_FIXTURE_PATH = path.join(
  __dirname,
  'fixtures/pasted/long-test-blanket-300.txt',
);

const safeAreaMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

function tree(repositories: Repositories, patternId: string, mountKey = 'first') {
  return (
    <SafeAreaProvider initialMetrics={safeAreaMetrics}>
      <RepositoriesContext.Provider value={repositories}>
        <PatternViewerScreen key={mountKey} patternId={patternId} />
      </RepositoriesContext.Provider>
    </SafeAreaProvider>
  );
}

describe('PatternViewerScreen', () => {
  let database: TestDatabase;
  let repositories: Repositories;
  let patternId: string;
  let stepIds: string[];

  beforeEach(() => {
    mockNavigate.mockClear();
    mockReplace.mockClear();
    mockBack.mockClear();
    database = createTestDatabase();
    repositories = database.repositories;
    const created = repositories.patterns.createPattern({
      title: 'Test Scarf',
      steps: ['Chain 20', 'Single crochet across', 'Fasten off'],
    });
    patternId = created.pattern.id;
    stepIds = created.steps.map((step) => step.id);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    database.close();
  });

  it('renders steps in order with the first step current and the rest to do', async () => {
    await render(tree(repositories, patternId));

    expect(
      await screen.findByRole('header', { name: 'Test Scarf' }),
    ).toBeOnTheScreen();

    // Status is stated in words, never colour alone.
    expect(screen.getByText('Current step')).toBeOnTheScreen();
    expect(screen.getAllByText('To do')).toHaveLength(2);

    // Every completion control is an unchecked checkbox.
    expect(screen.getAllByRole('checkbox', { checked: false })).toHaveLength(3);

    // The current step exposes `selected` and says so in its label.
    const current = screen.getByLabelText(
      'Step 1 of 3, current step: Chain 20',
    );
    expect(current.props.accessibilityState.selected).toBe(true);

    expect(screen.getByText('0 of 3 steps done')).toBeOnTheScreen();
  });

  it('completes the current step: persists it, advances, and announces', async () => {
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    await fireEvent.press(
      screen.getByLabelText('Mark step 1 complete'),
    );

    // Assert against SQLite, not component state.
    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).toStrictEqual([stepIds[0]]);

    expect(
      screen.getByLabelText('Step 1 of 3, completed: Chain 20'),
    ).toBeOnTheScreen();
    expect(screen.getByRole('checkbox', { checked: true })).toBeOnTheScreen();
    expect(screen.getByLabelText('Reopen step 1')).toBeOnTheScreen();

    // The current step advanced to step 2.
    const nextCurrent = screen.getByLabelText(
      'Step 2 of 3, current step: Single crochet across',
    );
    expect(nextCurrent.props.accessibilityState.selected).toBe(true);
    expect(repositories.progress.getProgress(patternId).activeStepId).toBe(
      stepIds[1],
    );

    expect(
      screen.getByText('Step 1 completed. Now on step 2.'),
    ).toBeOnTheScreen();
    expect(screen.getByText('1 of 3 steps done')).toBeOnTheScreen();
  });

  it('reopens a completed step, clearing its completion', async () => {
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    await fireEvent.press(screen.getByLabelText('Mark step 1 complete'));
    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).toStrictEqual([stepIds[0]]);

    await fireEvent.press(screen.getByLabelText('Reopen step 1'));

    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).not.toContain(stepIds[0]);
    // The step's control is back to "Mark complete" and its box is unchecked.
    expect(screen.getByLabelText('Mark step 1 complete')).toBeOnTheScreen();
  });

  it('does not double-record a step tapped twice in rapid succession', async () => {
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    const control = screen.getByLabelText('Mark step 2 complete');
    // Both taps land on the same "Mark complete" control before a re-render
    // settles, the way a rapid double-tap does; batching them in one act keeps
    // the two synchronous presses from leaking an unflushed update.
    await act(async () => {
      fireEvent.press(control);
      fireEvent.press(control);
    });

    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).toStrictEqual([stepIds[1]]);
  });

  it('ends reopened when a step is completed then reopened', async () => {
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    await fireEvent.press(screen.getByLabelText('Mark step 2 complete'));
    await fireEvent.press(screen.getByLabelText('Reopen step 2'));

    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).not.toContain(stepIds[1]);
  });

  it('restores completion and the active position after leaving and returning', async () => {
    repositories.progress.setStepCompleted(stepIds[0] ?? '', true);
    repositories.progress.setActiveStep(patternId, stepIds[2] ?? null);

    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    // The restored current step (step 3) is rendered, selected, and labelled as
    // the current step; the completed step's persistence is read from SQLite
    // (it is virtualized above the restored scroll position).
    expect(
      screen.getByLabelText('Step 3 of 3, current step: Fasten off').props
        .accessibilityState.selected,
    ).toBe(true);
    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).toStrictEqual([stepIds[0]]);

    // Remounting the screen (as returning to it does) re-reads SQLite and
    // restores the same position from scratch.
    await screen.rerender(tree(repositories, patternId, 'return'));
    await screen.findByRole('header', { name: 'Test Scarf' });

    expect(
      screen.getByLabelText('Step 3 of 3, current step: Fasten off').props
        .accessibilityState.selected,
    ).toBe(true);
    expect(
      repositories.progress.getProgress(patternId).activeStepId,
    ).toBe(stepIds[2]);
  });

  it('moves the working position without completing when Work on step is pressed', async () => {
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    await fireEvent.press(screen.getByLabelText('Work on step 3'));

    expect(repositories.progress.getProgress(patternId).activeStepId).toBe(
      stepIds[2],
    );
    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).toStrictEqual([]);
    expect(
      screen.getByLabelText('Step 3 of 3, current step: Fasten off').props
        .accessibilityState.selected,
    ).toBe(true);
  });

  it('completing an earlier, non-current step does not move the active position', async () => {
    // Mounting with step 1 current keeps every row rendered; `initialScrollIndex`
    // only applies at mount, so selecting step 3 afterwards does not virtualize
    // the earlier rows away and step 1's control stays pressable.
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    // Park the maker on step 3.
    await fireEvent.press(screen.getByLabelText('Work on step 3'));
    expect(repositories.progress.getProgress(patternId).activeStepId).toBe(
      stepIds[2],
    );

    // Complete step 1 — earlier than, and not, the current step.
    await fireEvent.press(screen.getByLabelText('Mark step 1 complete'));

    // (a) The completion is recorded.
    expect(
      repositories.progress.getProgress(patternId).completedStepIds,
    ).toContain(stepIds[0]);
    // (b) The active/current position is UNCHANGED — still step 3. The expected
    // id is pinned to step 3, not derived from the code: removing the
    // `if (stepId === currentBefore)` guard in `completeStep` would auto-advance
    // the pointer to step 2 and fail this assertion.
    expect(repositories.progress.getProgress(patternId).activeStepId).toBe(
      stepIds[2],
    );
    expect(
      screen.getByLabelText('Step 3 of 3, current step: Fasten off').props
        .accessibilityState.selected,
    ).toBe(true);
    // Step 1 now reads as completed, not current.
    expect(
      screen.getByLabelText('Step 1 of 3, completed: Chain 20'),
    ).toBeOnTheScreen();
  });

  it('tells the maker a stale pattern id is no longer here', async () => {
    await render(tree(repositories, 'not-a-pattern'));

    expect(
      await screen.findByRole('header', {
        name: 'This pattern is no longer here',
      }),
    ).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  });

  it('offers a retry when the local progress read fails, and recovers', async () => {
    const getProgress = jest
      .fn<PatternProgress, [string]>()
      .mockImplementationOnce(() => {
        throw new Error('simulated read failure');
      })
      .mockImplementation((id) => repositories.progress.getProgress(id));
    const failing: Repositories = {
      ...repositories,
      progress: { ...repositories.progress, getProgress },
    };

    await render(tree(failing, patternId));

    expect(await screen.findByRole('alert')).toBeOnTheScreen();
    expect(
      screen.getByRole('header', { name: "We couldn't read this pattern" }),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    expect(
      screen.getByRole('header', { name: 'Test Scarf' }),
    ).toBeOnTheScreen();
  });

  it('speaks step completion and the progress summary on iOS (A11Y-07)', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    announce.mockClear();
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });
    announce.mockClear();

    await fireEvent.press(screen.getByLabelText('Mark step 1 complete'));

    const spoken = announce.mock.calls.map(([text]) => text);
    expect(spoken).toContain('Step 1 completed. Now on step 2.');
    expect(spoken).toContain('1 of 3 steps done');
  });

  it('speaks the same read-failure title the alert renders, on iOS', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    announce.mockClear();
    const failing: Repositories = {
      ...repositories,
      progress: {
        ...repositories.progress,
        getProgress: jest.fn<PatternProgress, [string]>(() => {
          throw new Error('simulated read failure');
        }),
      },
    };

    await render(tree(failing, patternId));
    await screen.findByRole('alert');

    expect(announce).toHaveBeenCalledWith("We couldn't read this pattern");
  });

  it('Back to patterns navigates to the library, never replacing the route or going back (issue #73)', async () => {
    await render(tree(repositories, patternId));
    await screen.findByRole('header', { name: 'Test Scarf' });

    await fireEvent.press(screen.getByLabelText('Back to patterns'));

    // `navigate`, not `replace`: a replace collapses the flat `Tabs` history so
    // the next Android hardware back exits the app (architecture §10).
    expect(mockNavigate).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith('/patterns');
    expect(mockReplace).not.toHaveBeenCalled();
    expect(mockBack).not.toHaveBeenCalled();
  });

  // Issue #56 — the pattern viewer's chrome scrolls WITH the steps, the way the
  // guide working view's has since #43. Before this fix the title, progress row,
  // counter, and announcement were siblings ABOVE the list and the list carried
  // no `flex-1`: on the 390x844 fixture frame that chrome stood 639pt tall,
  // leaving 205pt of list — under 1.5 step rows — and it went off-screen
  // entirely on an iPhone SE at iOS accessibility text size AX1, and on this
  // frame at AX3. `flex-1` makes the list's height a function of the frame and
  // never of the header's content, so the failure mode is structurally
  // impossible rather than arithmetically unlikely.
  describe('one scroll surface (issue #56)', () => {
    it('renders the chrome inside the step list, leaving only the back control outside', async () => {
      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Test Scarf' });

      const list = screen.getByTestId('pattern-steps');

      // Every piece of chrome is INSIDE the scroll surface…
      expect(
        within(list).getByRole('header', { name: 'Test Scarf' }),
      ).toBeOnTheScreen();
      expect(within(list).getByLabelText('Edit pattern')).toBeOnTheScreen();
      expect(within(list).getByText('0 of 3 steps done')).toBeOnTheScreen();
      expect(within(list).getByLabelText('Increase Rows')).toBeOnTheScreen();
      expect(
        within(list).getByLabelText('Mark step 1 complete'),
      ).toBeOnTheScreen();

      // …and the one bounded control that legitimately stays outside it is not.
      expect(within(list).queryByLabelText('Back to patterns')).toBeNull();
      expect(screen.getByLabelText('Back to patterns')).toBeOnTheScreen();
    });

    it('keeps the chrome in order: title, progress, counter, then the steps', async () => {
      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Test Scarf' });

      const list = screen.getByTestId('pattern-steps');

      // Containment alone (the case above) cannot see order: a header whose
      // counter sits above the title, or one passed as `ListFooterComponent`,
      // satisfies every `within(list)` query. The order IS the recorded UX-06
      // trade-off — "+" is one short upward flick from the steps only because
      // the counter is the last thing before them — so it needs its own pin.
      // Walking the subtree depth-first reproduces render order, so a position
      // in that walk is a position on screen.
      const walked: unknown[] = [];
      const walk = (node: unknown): void => {
        if (typeof node !== 'object' || node === null) return;
        walked.push(node);
        for (const child of (node as { children?: unknown[] }).children ?? []) {
          walk(child);
        }
      };
      walk(list);

      const positionOf = (element: unknown): number => {
        const index = walked.indexOf(element);
        expect(index).toBeGreaterThanOrEqual(0);
        return index;
      };

      const title = within(list).getByRole('header', { name: 'Test Scarf' });
      const progress = within(list).getByText('0 of 3 steps done');
      const counter = within(list).getByLabelText('Increase Rows');
      const firstStep = within(list).getByLabelText('Mark step 1 complete');

      expect(positionOf(title)).toBeLessThan(positionOf(progress));
      expect(positionOf(progress)).toBeLessThan(positionOf(counter));
      expect(positionOf(counter)).toBeLessThan(positionOf(firstStep));
    });

    it('gives the list a height that cannot depend on its header', async () => {
      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Test Scarf' });

      // NativeWind's stylesheet is mocked under Jest (jest.config maps `.css`
      // to `styleMock`), so `className` reaches the host element unresolved and
      // `props.style` is undefined — `toHaveStyle({ flexGrow: 1 })` would pass
      // vacuously either way, so the class list is the only observable form of
      // this decision in a test. `flex-1` is `flexBasis: 0` + `flexGrow: 1`:
      // the list claims whatever the back control leaves, at any text size and
      // on any device, so a tall header can never starve it again.
      const classes = String(
        screen.getByTestId('pattern-steps').props.className,
      ).split(/\s+/);
      expect(classes).toContain('flex-1');
    });

    it('never remounts the header when a step or the counter changes', async () => {
      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Test Scarf' });

      // An open rename draft is the user-observable falsifier: an inline
      // `ListHeaderComponent={() => …}` is a NEW component type on every
      // render, so React would unmount and remount the header subtree, resetting
      // `CraftCounter`'s `editingLabel` to false and destroying the half-typed
      // name (and the keyboard focus with it) on every tap below.
      await fireEvent.press(screen.getByLabelText('Rename counter'));
      await fireEvent.changeText(
        screen.getByTestId('counter-label-field'),
        'Rounds',
      );

      await fireEvent.press(screen.getByLabelText('Mark step 1 complete'));
      await fireEvent.press(screen.getByLabelText('Increase Rows'));

      // The draft survived both re-renders, unsaved and still open…
      expect(screen.getByTestId('counter-label-field').props.value).toBe(
        'Rounds',
      );
      // …and both taps genuinely landed, so this cannot pass by doing nothing.
      expect(screen.getByLabelText('Rows: 1')).toBeOnTheScreen();
      expect(
        repositories.progress.getProgress(patternId).completedStepIds,
      ).toContain(stepIds[0]);
    });

    it('keeps the counter read-failure alert inside the step list', async () => {
      // The header took ownership of the counter's failed/retry branch in #56,
      // and nothing on this screen rendered that branch at all — so nothing
      // proved the alert lands inside the scroll surface with the rest of the
      // chrome. Only the counter read fails here; the pattern read succeeds, so
      // the steps are present and a single bad counter read must not black them
      // out (the screen-local failure rule, architecture §10).
      const failing: Repositories = {
        ...repositories,
        counters: {
          ...repositories.counters,
          getOrCreatePrimaryCounter: () => {
            throw new Error('simulated counter read failure');
          },
        },
      };

      await render(tree(failing, patternId, 'counter-failed'));
      await screen.findByRole('header', {
        name: "We couldn't load this counter",
      });

      const list = screen.getByTestId('pattern-steps');
      expect(
        within(list).getByRole('header', {
          name: "We couldn't load this counter",
        }),
      ).toBeOnTheScreen();
      expect(
        within(list).getByLabelText('Try again to load the counter'),
      ).toBeOnTheScreen();
      // The steps and the rest of the chrome are unaffected.
      expect(
        within(list).getByRole('header', { name: 'Test Scarf' }),
      ).toBeOnTheScreen();
      expect(
        within(list).getByLabelText('Mark step 1 complete'),
      ).toBeOnTheScreen();
    });

    it('renders the chrome above the empty state when the pattern has no steps', async () => {
      const empty = repositories.patterns.createPattern({
        title: 'Empty Scarf',
        steps: [],
      });

      await render(tree(repositories, empty.pattern.id, 'empty'));
      await screen.findByRole('header', { name: 'Empty Scarf' });

      const list = screen.getByTestId('pattern-steps');
      expect(
        within(list).getByRole('header', { name: 'Empty Scarf' }),
      ).toBeOnTheScreen();
      expect(within(list).getByLabelText('Increase Rows')).toBeOnTheScreen();
      // "Edit pattern" is deliberately not asserted here: the empty component
      // renders a second control of that name, so it is ambiguous in this state.
      expect(
        within(list).getByRole('header', { name: 'No steps yet' }),
      ).toBeOnTheScreen();
    });

    it('carries the list props the scroll decisions depend on', async () => {
      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Test Scarf' });

      const list = screen.getByTestId('pattern-steps');

      // Structural guards: Jest has no layout engine and cannot simulate a
      // keyboard-swallowed tap, so these pin the decisions; the behaviour behind
      // them is deferred to the device (056-issue-56.md).

      // Without this the counter's rename would need two taps: the first would
      // only dismiss the keyboard rather than press "Save name".
      expect(list.props.keyboardShouldPersistTaps).toBe('handled');

      // `VirtualizedList` takes `getItemLayout`'s offsets verbatim and tracks
      // the header's measured height separately, never adding it — so the old
      // `ESTIMATED_STEP_HEIGHT` `initialScrollIndex` would now scroll to a
      // header-unaware offset: on step 3 that is 264pt, a point INSIDE the
      // counter card, hiding the title without reaching the step.
      expect(list.props.getItemLayout).toBeUndefined();
      expect(list.props.initialScrollIndex).toBeUndefined();

      // Issue #100 (T9 [AC5]): the restore's reach rests on the default render
      // window and batch, and its bounded memory on not mounting every row up
      // to the target. Any of these set would change one or the other.
      expect(list.props.windowSize).toBeUndefined();
      expect(list.props.initialNumToRender).toBeUndefined();
      expect(list.props.maxToRenderPerBatch).toBeUndefined();
    });

    it('holds the durable current step far down a long pattern, independently of any scroll', async () => {
      // The falsifier for the removal: what FR-PV-05 actually promises is the
      // DURABLE position, held in SQLite and rendered as the selected current
      // step — not a scroll offset, which this app has never persisted. Index 19
      // is well past `initialNumToRender`'s default of 10, so this is exactly
      // the case a 3-step fixture can never reach.
      //
      // Renamed by the #63 retro. It was written when #56 gave up the mount-time
      // jump and was titled "…without the mount-time jump"; #63 put a jump back,
      // by a different mechanism, and every assertion here stayed true through
      // both, because none of them was ever about scrolling. #63's AC4 froze this
      // block byte-identical for the length of that PR, so the rename waited for
      // the retro (plan D5). That freeze is spent; this case is ordinary again.
      const long = repositories.patterns.createPattern({
        title: 'Long Blanket',
        steps: Array.from({ length: 24 }, (_, index) => `Row ${index + 1}`),
      });
      const longId = long.pattern.id;
      const longStepIds = long.steps.map((step) => step.id);
      repositories.progress.setActiveStep(longId, longStepIds[19] ?? null);

      await render(tree(repositories, longId, 'long'));
      await screen.findByRole('header', { name: 'Long Blanket' });

      const assertCurrentIsStepTwenty = (): void => {
        expect(repositories.progress.getProgress(longId).activeStepId).toBe(
          longStepIds[19],
        );
        const steps = screen.getByTestId('pattern-steps').props
          .data as readonly StepView[];
        expect(steps[19]?.status).toBe('current');
        expect(
          steps.filter((step) => step.status === 'current'),
        ).toHaveLength(1);
      };

      assertCurrentIsStepTwenty();

      // Remounting the screen (as returning to it does) re-reads SQLite and
      // restores the same position from scratch.
      await screen.rerender(tree(repositories, longId, 'long-return'));
      await screen.findByRole('header', { name: 'Long Blanket' });

      assertCurrentIsStepTwenty();
    });
  });

  // Issue #86 — section headings in the viewer. With two or more sections, each
  // section's title is a heading ITEM in the same `FlatList` data as the steps
  // (plan D1), so a heading is an ordinary cell, measured by its own `onLayout`.
  // A pattern with one section — every fixture above — is exactly as before.
  describe('section headings (issue #86)', () => {
    const HEAD_BODY = {
      title: 'Little Frog',
      sections: [
        { title: 'Head', steps: ['Row 1', 'Row 2', 'Row 3'] },
        { title: 'Body', steps: ['Row 4', 'Row 5', 'Row 6'] },
      ],
    };

    /** Head(3) + Body(3), with steps 1..`completeThrough` complete. */
    const createHeadBody = (
      completeThrough = 0,
    ): { readonly id: string; readonly stepIds: readonly string[] } => {
      const created = repositories.patterns.createPatternWithSections(HEAD_BODY);
      const ids = created.steps.map((step) => step.id);
      for (const stepId of ids.slice(0, completeThrough)) {
        repositories.progress.setStepCompleted(stepId, true);
      }

      return { id: created.pattern.id, stepIds: ids };
    };

    const openFrog = async (
      id: string,
      mountKey: string,
    ): Promise<ReturnType<typeof screen.getByTestId>> => {
      await render(tree(repositories, id, mountKey));
      await screen.findByRole('header', { name: 'Little Frog' });

      return screen.getByTestId('pattern-steps');
    };

    type Items = readonly { readonly kind: string; readonly id?: string }[];

    it('S1: shows each section title as a heading inside the step list', async () => {
      const frog = createHeadBody();
      const list = await openFrog(frog.id, 's1');

      const head = within(list).getByRole('header', {
        name: 'Section 1 of 2: Head',
      });
      const body = within(list).getByRole('header', {
        name: 'Section 2 of 2: Body',
      });
      expect(head).toHaveTextContent('Head', { exact: true });
      expect(body).toHaveTextContent('Body', { exact: true });
      // The editor's heading carriers (NativeWind is unresolved under Jest, so
      // the class list is the observable form).
      expect(String(head.props.className).split(/\s+/)).toEqual(
        expect.arrayContaining(['text-heading', 'text-ink']),
      );

      // Each heading sits directly above its own steps, in render order.
      const order = (list.props.data as Items).map((item) =>
        item.kind === 'section' ? 'H' : 's',
      );
      expect(order).toStrictEqual(['H', 's', 's', 's', 'H', 's', 's', 's']);
    });

    it('S2: a one-section pattern shows no heading and the same rows as before (AC2)', async () => {
      // The default "Steps" section (`createPattern`, as every migrated, form,
      // save-as-pattern and paste-to-steps pattern has) …
      await render(tree(repositories, patternId, 's2-steps'));
      await screen.findByRole('header', { name: 'Test Scarf' });
      const assertFlat = (stepCount: number): void => {
        const list = screen.getByTestId('pattern-steps');
        expect(
          within(list).queryAllByRole('header', { name: /^Section / }),
        ).toHaveLength(0);
        const data = list.props.data as Items;
        expect(data).toHaveLength(stepCount);
        expect(data.every((item) => item.kind === 'step')).toBe(true);
      };
      assertFlat(3);

      // … and a pasted pattern whose only heading was a real name (Q1 = A).
      const pasted = repositories.patterns.createPatternWithSections({
        title: 'Pasted Hat',
        sections: [
          { title: 'Instructions', steps: ['Ch 4', 'Join', 'Fasten off'] },
        ],
      });
      await screen.rerender(tree(repositories, pasted.pattern.id, 's2-paste'));
      await screen.findByRole('header', { name: 'Pasted Hat' });
      assertFlat(3);
      expect(screen.queryByText('Instructions')).not.toBeOnTheScreen();
    });

    it('S2: every bundled starter pattern shows no heading', async () => {
      applyBundledPatternSeed(repositories.patterns);
      const starters = repositories.patterns
        .listPatterns()
        .filter((pattern) => pattern.origin === 'bundled');
      expect(starters).toHaveLength(6);

      for (const starter of starters) {
        const loaded = repositories.patterns.getPatternWithSteps(starter.id);
        await render(tree(repositories, starter.id, starter.id));
        await screen.findByRole('header', { name: starter.title });

        const list = screen.getByTestId('pattern-steps');
        expect(
          within(list).queryAllByRole('header', { name: /^Section / }),
        ).toHaveLength(0);
        const data = list.props.data as Items;
        expect(data.map((item) => item.kind)).toStrictEqual(
          loaded?.steps.map(() => 'step'),
        );
        expect(data.map((item) => item.id)).toStrictEqual(
          loaded?.steps.map((step) => step.id),
        );
      }
    });

    it('S3: numbers steps across the whole pattern, not per section', async () => {
      const frog = createHeadBody();
      await openFrog(frog.id, 's3');

      // The first step of Body is step 4 of 6; per-section numbering would read
      // "Step 1 of 3".
      expect(
        screen.getByLabelText('Step 4 of 6, to do: Row 4'),
      ).toBeOnTheScreen();
      expect(screen.getByText('0 of 6 steps done')).toBeOnTheScreen();
    });

    it('S4: names the section in "Now on step" with two or more sections, and speaks it on iOS', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});
      const frog = createHeadBody(2);
      await openFrog(frog.id, 's4');
      announce.mockClear();

      // Step 3 is the last step of Head.
      await fireEvent.press(screen.getByLabelText('Mark step 3 complete'));

      expect(
        screen.getByText('Step 3 completed. Now on step 4, in Body.'),
      ).toBeOnTheScreen();
      expect(screen.getByText('3 of 6 steps done')).toBeOnTheScreen();
      expect(repositories.progress.getProgress(frog.id).activeStepId).toBe(
        frog.stepIds[3],
      );
      // A completion keeps the headings: the command re-uses the loaded
      // sections rather than dropping them.
      expect(
        screen.getByRole('header', { name: 'Section 2 of 2: Body' }),
      ).toBeOnTheScreen();

      await fireEvent.press(screen.getByLabelText('Work on step 5'));
      expect(screen.getByText('Now on step 5, in Body.')).toBeOnTheScreen();

      // The first section is named too, and "reopened" is unchanged.
      await fireEvent.press(screen.getByLabelText('Reopen step 2'));
      expect(screen.getByText('Step 2 reopened.')).toBeOnTheScreen();
      await fireEvent.press(screen.getByLabelText('Work on step 2'));
      expect(screen.getByText('Now on step 2, in Head.')).toBeOnTheScreen();

      const spoken = announce.mock.calls.map(([text]) => text);
      expect(spoken).toEqual(
        expect.arrayContaining([
          'Step 3 completed. Now on step 4, in Body.',
          'Now on step 5, in Body.',
          'Step 2 reopened.',
          'Now on step 2, in Head.',
        ]),
      );
    });

    it("S8: keeps the heading of an empty section, with the editor's line under it", async () => {
      const created = repositories.patterns.createPatternWithSections({
        title: 'Little Frog',
        sections: [
          { title: 'Head', steps: ['Row 1'] },
          { title: 'Eyes', steps: [] },
          { title: 'Body', steps: ['Row 2'] },
        ],
      });
      const list = await openFrog(created.pattern.id, 's8');

      expect(
        within(list).getByRole('header', { name: 'Section 2 of 3: Eyes' }),
      ).toBeOnTheScreen();
      expect(
        within(list).getByRole('header', { name: 'Section 3 of 3: Body' }),
      ).toBeOnTheScreen();
      expect(
        within(list).getByText('No steps in this section yet.'),
      ).toBeOnTheScreen();
    });

    it('S9: a pattern whose sections are all empty shows the empty state, not bare headings', async () => {
      const created = repositories.patterns.createPatternWithSections({
        title: 'Little Frog',
        sections: [
          { title: 'Head', steps: [] },
          { title: 'Body', steps: [] },
        ],
      });
      const list = await openFrog(created.pattern.id, 's9');

      expect(
        within(list).getByRole('header', { name: 'No steps yet' }),
      ).toBeOnTheScreen();
      expect(
        within(list).queryAllByRole('header', { name: /^Section / }),
      ).toHaveLength(0);
    });

    it('S7: gives every row a distinct key', async () => {
      const frog = createHeadBody();
      const list = await openFrog(frog.id, 's7');

      const data = list.props.data as Items;
      const keyOf = list.props.keyExtractor as (
        item: unknown,
        index: number,
      ) => string;
      const keys = data.map((item, index) => keyOf(item, index));
      expect(new Set(keys).size).toBe(8);
      // A step keeps the key it had before headings existed: its id.
      expect(keys[1]).toBe(frog.stepIds[0]);
    });

    it('S7b: keys each rendered heading by its section id, even when two titles match', async () => {
      const created = repositories.patterns.createPatternWithSections({
        title: 'Little Frog',
        sections: [
          { title: 'Arm', steps: ['Row 1'] },
          { title: 'Arm', steps: ['Row 2'] },
        ],
      });
      const list = await openFrog(created.pattern.id, 's7b');

      const data = list.props.data as Items;
      const keyOf = list.props.keyExtractor as (
        item: unknown,
        index: number,
      ) => string;
      const keys = data.map((item, index) => keyOf(item, index));
      expect(keys).toStrictEqual([
        `section:${created.sections[0]?.id}`,
        created.steps[0]?.id,
        `section:${created.sections[1]?.id}`,
        created.steps[1]?.id,
      ]);
      expect(new Set(keys).size).toBe(4);
    });

    it('S4b: ends the announcement once when the section title ends in punctuation', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      const announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});
      const created = repositories.patterns.createPatternWithSections({
        title: 'Little Frog',
        sections: [
          { title: 'Start', steps: ['Row 1'] },
          { title: 'Finish. Then rest?', steps: ['Row 2'] },
        ],
      });
      await openFrog(created.pattern.id, 's4b');
      announce.mockClear();

      await fireEvent.press(screen.getByLabelText('Mark step 1 complete'));

      expect(
        screen.getByText(
          'Step 1 completed. Now on step 2, in Finish. Then rest?',
        ),
      ).toBeOnTheScreen();
      expect(announce.mock.calls.map(([text]) => text)).toContain(
        'Step 1 completed. Now on step 2, in Finish. Then rest?',
      );
    });

    /**
     * One content-size change, then the deferred task flushed. The change is
     * delivered synchronously inside one `act` (plan §6.4): the async
     * `fireEvent` form can let the deferred attempt run early, the #92 flake.
     */
    const fireContentSizeChangeOnce = async (
      list: ReturnType<typeof screen.getByTestId>,
    ): Promise<void> => {
      await act(() => {
        list.props.onContentSizeChange(390, 3000);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    it("S5: asks the restore for the LIST index: a heading for a section's first step, the row otherwise", async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');

      // Current = step 4, the first step of Body: its heading is item 4.
      const first = createHeadBody(3);
      await fireContentSizeChangeOnce(await openFrog(first.id, 's5-heading'));
      expect(scrollToIndex).toHaveBeenCalledTimes(1);
      expect(scrollToIndex).toHaveBeenLastCalledWith({
        animated: false,
        index: 4,
        viewPosition: 0,
      });

      // Current = step 5: the row itself, item 6 (its step index, 4, would be
      // Body's heading).
      const middle = createHeadBody(4);
      await fireContentSizeChangeOnce(await openFrog(middle.id, 's5-row'));
      expect(scrollToIndex).toHaveBeenCalledTimes(2);
      expect(scrollToIndex).toHaveBeenLastCalledWith({
        animated: false,
        index: 6,
        viewPosition: 0,
      });

      // Current = step 1: its heading is row 0, already in view, so no call.
      const top = createHeadBody(0);
      await fireContentSizeChangeOnce(await openFrog(top.id, 's5-top'));
      expect(scrollToIndex).toHaveBeenCalledTimes(2);
    });

    describe('S6: lands on the right row with headings above it, in emitter order', () => {
      const HEADER_HEIGHT = 200;
      const HEADING_HEIGHT = 40;
      const ROW_HEIGHT = 80;

      /** `VirtualizedListCellRenderer`'s cells, found as the #63 block does. */
      const findListCells = (): ReturnType<typeof screen.getByTestId>[] => {
        const cells: ReturnType<typeof screen.getByTestId>[] = [];
        const collect = (node: ReturnType<typeof screen.getByTestId>): void => {
          if (
            node.type === 'View' &&
            typeof node.props.onLayout === 'function' &&
            typeof node.props.onFocusCapture === 'function'
          ) {
            cells.push(node);
          }
          for (const child of node.children) {
            if (typeof child !== 'string') {
              collect(child);
            }
          }
        };
        collect(screen.getByTestId('pattern-steps'));

        return cells;
      };

      /**
       * One fill batch as ONE synchronous JS entry, in Fabric's order: the
       * content container's `onLayout` (which is `onContentSizeChange`), the
       * list's own `onLayout`, then every cell's `onLayout` in index order —
       * headings included, each measured by its own layout — and only after
       * all of that the deferred task. A commit's layout events reach JS in one
       * `EventQueue::flushEvents` entry, so nothing can run between them; one
       * `act` reproduces that and cannot race (plan §6.4, #92).
       */
      const fireWholeBatch = async (
        list: ReturnType<typeof screen.getByTestId>,
      ): Promise<number> => {
        const cells = findListCells();
        const data = list.props.data as Items;
        await act(() => {
          list.props.onContentSizeChange(390, 3000);
          list.props.onLayout({
            nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } },
          });
          let y = HEADER_HEIGHT;
          for (const [index, cell] of cells.entries()) {
            const height =
              data[index]?.kind === 'section' ? HEADING_HEIGHT : ROW_HEIGHT;
            cell.props.onLayout({
              nativeEvent: { layout: { x: 0, y, width: 390, height } },
            });
            y += height;
          }
        });
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 0));
        });

        return cells.length;
      };

      it('a current step below two headings lands at its own offset', async () => {
        const scrollToOffset = jest
          .spyOn(VirtualizedList.prototype, 'scrollToOffset')
          .mockImplementation(() => {});
        // Current = step 5 (item 6): header 200 + Head 40 + three rows 240 +
        // Body 40 + one row 80. A step-index target (4) would be Body's
        // heading, at 480.
        const frog = createHeadBody(4);
        const list = await openFrog(frog.id, 's6-row');

        expect(await fireWholeBatch(list)).toBe(8);

        expect(scrollToOffset).toHaveBeenCalledTimes(1);
        expect(scrollToOffset).toHaveBeenCalledWith({
          animated: false,
          offset: 600,
        });
      });

      it("the first step of a section lands on its section's heading", async () => {
        const scrollToOffset = jest
          .spyOn(VirtualizedList.prototype, 'scrollToOffset')
          .mockImplementation(() => {});
        // Current = step 4, Body's first: Body's heading (item 4) at
        // 200 + 40 + 240.
        const frog = createHeadBody(3);
        const list = await openFrog(frog.id, 's6-heading');

        expect(await fireWholeBatch(list)).toBe(8);

        expect(scrollToOffset).toHaveBeenCalledTimes(1);
        expect(scrollToOffset).toHaveBeenCalledWith({
          animated: false,
          offset: 480,
        });
      });

      it('the first step of the pattern still does not scroll', async () => {
        const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
        const scrollToOffset = jest
          .spyOn(VirtualizedList.prototype, 'scrollToOffset')
          .mockImplementation(() => {});
        const frog = createHeadBody(0);
        const list = await openFrog(frog.id, 's6-top');

        expect(await fireWholeBatch(list)).toBe(8);

        expect(scrollToIndex).not.toHaveBeenCalled();
        expect(scrollToOffset).not.toHaveBeenCalled();
      });

      // Fix loop 1 (verify blocker 1), the verify's exact input: a pattern not
      // yet started whose first section is empty. The list is
      // [H Notes, H Body, Row 1, Row 2, Row 3]; before the fix the target was
      // Body's heading (1) and the list scrolled to 240, past the title, the
      // summary and the counter.
      it('the first step of a pattern whose first section is empty does not scroll', async () => {
        const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
        const scrollToOffset = jest
          .spyOn(VirtualizedList.prototype, 'scrollToOffset')
          .mockImplementation(() => {});
        const created = repositories.patterns.createPatternWithSections({
          title: 'Lead Empty',
          sections: [
            { title: 'Notes', steps: [] },
            { title: 'Body', steps: ['Row 1', 'Row 2', 'Row 3'] },
          ],
        });
        await render(tree(repositories, created.pattern.id, 's6-lead-empty'));
        await screen.findByRole('header', { name: 'Lead Empty' });
        const list = screen.getByTestId('pattern-steps');

        expect(await fireWholeBatch(list)).toBe(5);

        expect(scrollToIndex).not.toHaveBeenCalled();
        expect(scrollToOffset).not.toHaveBeenCalled();
      });

      // Verify V6: the target follows the CURRENT step, not the first
      // incomplete one. Step 5 is current with steps 1-4 still to do.
      it('a current step chosen ahead of earlier to-do steps lands at its own offset', async () => {
        const scrollToOffset = jest
          .spyOn(VirtualizedList.prototype, 'scrollToOffset')
          .mockImplementation(() => {});
        const frog = createHeadBody(0);
        repositories.progress.setActiveStep(frog.id, frog.stepIds[4] ?? null);
        const list = await openFrog(frog.id, 's6-chosen');
        expect(
          screen.getByLabelText('Step 1 of 6, to do: Row 1'),
        ).toBeOnTheScreen();

        expect(await fireWholeBatch(list)).toBe(8);

        expect(scrollToOffset).toHaveBeenCalledTimes(1);
        expect(scrollToOffset).toHaveBeenCalledWith({
          animated: false,
          offset: 600,
        });
      });
    });
  });

  // Issue #63 — the viewer opens AT the maker's current step again. #56 removed
  // the `initialScrollIndex`/`getItemLayout` jump because `VirtualizedList`
  // takes those offsets verbatim and tracks the header's height separately, so
  // a maker on step 3 landed at 264pt, inside the counter card. The replacement
  // scrolls AFTER layout instead: a cell's measured offset is
  // content-container-relative and so already contains the header cell.
  //
  // What these cases can and cannot prove (AC5): Jest has no layout engine, so
  // nothing measures a cell unless a case feeds the measurement in. The first
  // eight do not, so `getHighestMeasuredCellIndex()` stays 0 in them and every
  // attempt above index 0 takes `VirtualizedList`'s failure branch — they pin the
  // INTENT (the right index, at the right moment, exactly the right number of
  // times, and never at the wrong moments) and nothing about the offset. The
  // three that feed cell layouts by hand DO reach the landing branch and pin the
  // arithmetic; see the comment above them. What no case here can pin is that the
  // real layout puts the row where the fixture says — that is step 3 of the
  // owner's device script in `docs/runbooks/deferred-smokes/063-issue-63.md`.
  //
  // `jest.spyOn(FlatList.prototype, 'scrollToIndex')` records the call and CALLS
  // THROUGH, so the real `VirtualizedList` branch — including its
  // `invariant(!!onScrollToIndexFailed, …)` — runs under the spy and a missing
  // handler would throw rather than pass quietly.
  //
  describe('opens at the current step (issue #63)', () => {
    const SCROLL_TO_CURRENT = (index: number) => ({
      animated: false,
      index,
      viewPosition: 0,
    });

    /**
     * The 24-step fixture. `completeThrough` completes steps 1..n in order, so
     * the current step is the next one WITHOUT relying on `activeStepId` —
     * which matters wherever a completion tap has to advance it, because
     * `nextIncompleteStepId` walks from the start of the list.
     */
    const createLongPattern = (options?: {
      readonly activeStepIndex?: number;
      readonly completeThrough?: number;
      readonly completeAll?: boolean;
    }): { readonly id: string; readonly stepIds: readonly string[] } => {
      const long = repositories.patterns.createPattern({
        title: 'Long Blanket',
        steps: Array.from({ length: 24 }, (_, index) => `Row ${index + 1}`),
      });
      const stepIds = long.steps.map((step) => step.id);

      const completeCount = options?.completeAll
        ? stepIds.length
        : (options?.completeThrough ?? 0);
      for (const stepId of stepIds.slice(0, completeCount)) {
        repositories.progress.setStepCompleted(stepId, true);
      }
      if (options?.activeStepIndex !== undefined) {
        repositories.progress.setActiveStep(
          long.pattern.id,
          stepIds[options.activeStepIndex] ?? null,
        );
      }

      return { id: long.pattern.id, stepIds };
    };

    const openLongBlanket = async (
      id: string,
      mountKey: string,
    ): Promise<ReturnType<typeof screen.getByTestId>> => {
      await render(tree(repositories, id, mountKey));
      await screen.findByRole('header', { name: 'Long Blanket' });

      return screen.getByTestId('pattern-steps');
    };

    /** Just past `VirtualizedList`'s 50ms `updateCellsBatchingPeriod`. */
    const FILL_BATCH_PERIOD_MS = 80;
    /** The header cell's height in the fixtures below — see `fireBatchInOneAct`. */
    const HEADER_HEIGHT = 200;
    const ROW_HEIGHT = 80;

    const flushDeferredAttempt = async (waitMs: number): Promise<void> => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      });
    };

    /**
     * One content-size change, then the deferred task. The handler is called
     * inside `act` (the call `fireEvent` makes) and the flush is explicit, so
     * no case in this block relies on an awaited `fireEvent`'s yield (#92).
     */
    const fireContentSizeChange = async (
      list: ReturnType<typeof screen.getByTestId>,
    ): Promise<void> => {
      await act(() => {
        list.props.onContentSizeChange(390, 3000);
      });
      await flushDeferredAttempt(0);
    };

    /**
     * Every rendered cell's `onLayout`, in index order, with a content-container
     * relative `y` that already contains the header — which is what a real cell
     * layout carries (`ListMetricsAggregator.flowRelativeOffset` records
     * `layout.y` as-is, and the content container's children are the header cell
     * then the rows). Feeding a non-zero `HEADER_HEIGHT` is the point: the offset
     * `scrollToOffset` is then asked for can only be header-aware.
     *
     * Cells are found by the signature `VirtualizedListCellRenderer` gives them —
     * a `View` carrying both `onLayout` and `onFocusCapture` — which the header
     * cell and the content container do not share, and the render window here
     * always starts at index 0, so document order is index order.
     */
    const findCells = (): ReturnType<typeof screen.getByTestId>[] => {
      const cells: ReturnType<typeof screen.getByTestId>[] = [];
      const collect = (node: ReturnType<typeof screen.getByTestId>): void => {
        if (
          node.type === 'View' &&
          typeof node.props.onLayout === 'function' &&
          typeof node.props.onFocusCapture === 'function'
        ) {
          cells.push(node);
        }
        for (const child of node.children) {
          if (typeof child !== 'string') {
            collect(child);
          }
        }
      };
      collect(screen.getByTestId('pattern-steps'));

      return cells;
    };

    /**
     * One real fill batch, in the order the platform produces it: the content
     * container's own `onLayout` (which is what `onContentSizeChange` is), the
     * list's own `onLayout`, THEN the `onLayout` of the cells that same commit
     * laid out — Fabric emits parent before child — and only then the macrotask
     * the hook defers its attempt to. Firing these in this order is the whole
     * point of the fill-batch cases below; an implementation that attempts
     * inline sees the metrics of the PREVIOUS batch and never lands on the last
     * one. Returns how many cells it measured.
     *
     * Every handler is invoked directly, inside ONE `act`, rather than through
     * a `fireEvent` each: awaiting between them would let the queued macrotask
     * run half way through this batch (each outermost awaited `act` ends with
     * a `setImmediate` hop, and an expired 0 ms timer can run there — #92),
     * and the ordering these cases exist to pin would be untestable. One
     * `act` delivers the whole batch before anything can observe it — which is
     * what one commit does (#134's shape, hoisted here by #92).
     */
    const fireBatchInOneAct = async (): Promise<number> => {
      const listNow = screen.getByTestId('pattern-steps');
      const cells = findCells();
      await act(() => {
        listNow.props.onContentSizeChange(390, 3000);
        // The list's own `onLayout` gives `VirtualizedList` a viewport length;
        // it renders no batch beyond the initial one until it has one.
        listNow.props.onLayout({
          nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } },
        });
        for (const [index, cell] of cells.entries()) {
          cell.props.onLayout({
            nativeEvent: {
              layout: {
                x: 0,
                y: HEADER_HEIGHT + index * ROW_HEIGHT,
                width: 390,
                height: ROW_HEIGHT,
              },
            },
          });
        }
      });
      await flushDeferredAttempt(0);

      return cells.length;
    };

    /**
     * Wait for `VirtualizedList` to widen its render window to `count` rows. It
     * does that from a `Batchinator` on its own clock, so polling for it keeps
     * the fill-batch cases off a fixed sleep.
     */
    const waitForRenderedCells = async (count: number): Promise<void> => {
      await waitFor(() => {
        expect(findCells()).toHaveLength(count);
      });
    };

    const createPatternOfLength = (
      length: number,
      completeThrough: number,
    ): string => {
      const created = repositories.patterns.createPattern({
        title: 'Long Blanket',
        steps: Array.from({ length }, (_, index) => `Row ${index + 1}`),
      });
      for (const step of created.steps.slice(0, completeThrough)) {
        repositories.progress.setStepCompleted(step.id, true);
      }

      return created.pattern.id;
    };

    it('scrolls to the current step on the first content-size change', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      const long = createLongPattern({ activeStepIndex: 19 });

      const list = await openLongBlanket(long.id, 'restore-first');

      // Rendering alone must not scroll: nothing has been laid out yet, so any
      // offset at this point could only be an estimate — the class of jump #56
      // removed. The flush runs any attempt the render armed before the check,
      // so the check does not depend on whether an awaited `act` during the
      // render happened to run it (#92).
      await flushDeferredAttempt(0);
      expect(scrollToIndex).not.toHaveBeenCalled();

      await fireContentSizeChange(list);

      expect(scrollToIndex).toHaveBeenCalledWith(SCROLL_TO_CURRENT(19));
    });

    it('retries a failed attempt on the next content-size change', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      const long = createLongPattern({ activeStepIndex: 19 });

      const list = await openLongBlanket(long.id, 'restore-retry');

      // Undefined before this change, and `VirtualizedList` asserts it exists
      // whenever there is no `getItemLayout` — so without it the very first
      // attempt throws instead of failing softly.
      expect(typeof list.props.onScrollToIndexFailed).toBe('function');

      await fireContentSizeChange(list);
      await fireContentSizeChange(list);

      // Index 19 is unmeasured here, so both attempts fail: an implementation
      // that settled optimistically on the first attempt would leave the maker
      // at the top forever, having "restored" nothing.
      expect(scrollToIndex).toHaveBeenCalledTimes(2);
      expect(
        scrollToIndex.mock.calls.map(([options]) => options.index),
      ).toEqual([19, 19]);
    });

    it('gives up after five attempts instead of retrying for the life of the list', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      const long = createLongPattern({ activeStepIndex: 19 });

      const list = await openLongBlanket(long.id, 'restore-capped');

      // `onContentSizeChange` fires for the whole life of the list, including
      // on a completion that changes a row's height. Unbounded, an attempt that
      // finally succeeded long after open would yank a maker who had scrolled
      // elsewhere. The literals here are deliberate — `MAX_RESTORE_ATTEMPTS` is
      // NOT imported, so this boundary is not derived from the constant it pins.
      for (let fire = 0; fire < 6; fire += 1) {
        await fireContentSizeChange(list);
      }
      expect(scrollToIndex).toHaveBeenCalledTimes(5);

      // The seventh fire, well after the startup window, is likewise ignored.
      await fireContentSizeChange(list);
      expect(scrollToIndex).toHaveBeenCalledTimes(5);
    });

    // Added by the build stage's mutation self-check, not in the plan's list of
    // seven. Deleting the hook's `if (settledRef.current) return;` left every
    // planned case green: the cap covers the count, the `<= 0` guard is
    // idempotent, and a throw planted on that guard showed only the cap case and
    // the first-row case ever reach it. The one contract `settledRef` decides
    // alone — a NON-FAILING attempt settles the restore for this mount — was
    // named by no test, because with the spy calling through every index above 0
    // is unmeasured in Jest and the landing branch is unreachable. On device
    // that is the difference between one snap and a list that keeps re-snapping
    // for the rest of the session.
    it('settles for the mount as soon as an attempt does not fail', async () => {
      // A `mockImplementation` no-op stands in for the landing: `scrollToIndex`
      // records the call and does NOT invoke `onScrollToIndexFailed`, which is
      // exactly what a measured cell looks like to this hook.
      const scrollToIndex = jest
        .spyOn(FlatList.prototype, 'scrollToIndex')
        .mockImplementation(() => {});
      const long = createLongPattern({ activeStepIndex: 19 });

      const list = await openLongBlanket(long.id, 'restore-settles');

      await fireContentSizeChange(list);
      expect(scrollToIndex).toHaveBeenCalledTimes(1);

      // `onContentSizeChange` fires for the whole life of the list — a row whose
      // height changes on completion fires it again. Once the maker has landed,
      // none of those may move the list, and the cap cannot be what stops them:
      // only two of five attempts have been spent.
      await fireContentSizeChange(list);
      await fireContentSizeChange(list);
      expect(scrollToIndex).toHaveBeenCalledTimes(1);
    });

    it('does not scroll when the current step is already the first row', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      const long = createLongPattern();

      const list = await openLongBlanket(long.id, 'restore-at-top');

      const steps = list.props.data as readonly StepView[];
      expect(steps[0]?.status).toBe('current');

      await fireContentSizeChange(list);
      await fireContentSizeChange(list);

      // Index 0 is NOT an unmeasured index, so a missing guard would not fail
      // softly: it would really scroll to offset 0 on every content-size change
      // during the initial fill, snapping a maker who had flicked ahead in a
      // fresh pattern straight back to the top.
      expect(scrollToIndex).not.toHaveBeenCalled();
    });

    it('does not scroll when the pattern has no current step at all', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');

      // (a) A pattern with no steps. Without the guard `findIndex` returns -1
      // and `scrollToIndex` trips `invariant(getItemCount(data) >= 1, …)`.
      const empty = repositories.patterns.createPattern({
        title: 'Empty Blanket',
        steps: [],
      });
      await render(tree(repositories, empty.pattern.id, 'restore-empty'));
      await screen.findByRole('header', { name: 'Empty Blanket' });

      await fireContentSizeChange(screen.getByTestId('pattern-steps'));
      expect(scrollToIndex).not.toHaveBeenCalled();

      // (b) A pattern the maker has finished. Same -1, and without the guard
      // `invariant(index >= 0, …)` throws — the screen crashes on a state every
      // maker reaches by finishing a project.
      const done = createLongPattern({ completeAll: true });
      await screen.rerender(tree(repositories, done.id, 'restore-complete'));
      await screen.findByRole('header', { name: 'Long Blanket' });

      const list = screen.getByTestId('pattern-steps');
      const steps = list.props.data as readonly StepView[];
      expect(steps.filter((step) => step.status === 'current')).toHaveLength(0);

      await fireContentSizeChange(list);
      expect(scrollToIndex).not.toHaveBeenCalled();
    });

    it('never re-scrolls on a completion or a counter tap, but a fresh open restores again', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');

      // Deviation from the plan's fixture, forced by the harness: RNTL renders
      // `initialNumToRender` (10) rows and has no layout engine to advance the
      // window, so "Mark step 20 complete" is never in the tree and the plan's
      // index 19/20 cannot be tapped. Steps 1-9 complete makes step 10 (index 9)
      // the current step — still greater than 0, still unmeasured, and still a
      // step whose completion advances the current step by one, so both wrong
      // implementations this case exists to separate are still separated.
      const long = createLongPattern({ completeThrough: 9 });
      const list = await openLongBlanket(long.id, 'restore-tap');

      await fireContentSizeChange(list);
      expect(scrollToIndex).toHaveBeenCalledTimes(1);
      expect(scrollToIndex).toHaveBeenLastCalledWith(SCROLL_TO_CURRENT(9));

      // The maker has arrived and is reading. Completing the current step moves
      // it to index 10 — a `useEffect(…, [currentStepId])` restore would snap
      // the list away from what they are reading right here — and the counter
      // tap re-renders the whole screen, which an UNKEYED effect would answer
      // the same way. Neither may move the list.
      await fireEvent.press(screen.getByLabelText('Mark step 10 complete'));
      await fireEvent.press(screen.getByLabelText('Increase Rows'));
      // Explicit, because the attempt is deferred by a task: without this flush
      // the guard would only hold if the second press's `act` happened to run
      // long enough for a scheduled attempt to fire, which nothing here forces.
      // A tap-triggered re-scroll must have had its chance to run before the
      // count below can mean anything.
      await flushDeferredAttempt(0);

      expect(scrollToIndex).toHaveBeenCalledTimes(1);
      // Both taps genuinely landed, so this cannot pass by doing nothing.
      expect(screen.getByLabelText('Rows: 1')).toBeOnTheScreen();
      expect(
        repositories.progress.getProgress(long.id).completedStepIds,
      ).toContain(long.stepIds[9]);

      // …and the suppression is per MOUNT, not a global latch and not a stale
      // index: leaving and reopening restores again, to the step the maker has
      // actually reached.
      const reopened = await openLongBlanket(long.id, 'restore-reopen');
      await fireContentSizeChange(reopened);

      expect(scrollToIndex).toHaveBeenCalledTimes(2);
      expect(scrollToIndex).toHaveBeenLastCalledWith(SCROLL_TO_CURRENT(10));
    });

    it('never turns the scroll-to-index failure payload into an offset', async () => {
      // The only falsifiable form this contract has here. The failure payload
      // in this harness reads `{ averageItemLength: 0, … }` until a cell is
      // measured, so an offset-scroll driven by it is often behaviourally
      // IDENTICAL to not scrolling. The source can tell. Same idiom as
      // `accessibilityContrast.test.ts`'s walk.
      const source = readFileSync(
        path.join(
          __dirname,
          '..',
          'src/features/patterns/presentation/usePatternPositionRestore.ts',
        ),
        'utf8',
      );

      // The payload's average, the API that would turn a number into a scroll
      // directly, and the list's metrics internals that would let the hook
      // compute an offset itself. `averageItemLength × index` is header-unaware:
      // it is precisely the arithmetic #56 removed.
      //
      // Changed by issue #100 (plan T11): `highestMeasuredFrameIndex` left this
      // list. It is a measured row's INDEX, not an offset, and the hook hops to
      // it through `scrollToIndex`, which reads that row's own measured frame.
      // The behavioural half — every scroll lands on a measured row's offset —
      // is T6 in the issue #100 block below.
      for (const forbidden of [
        'averageItemLength',
        'scrollToOffset',
        'getAverageCellLength',
        '_listMetrics',
      ]) {
        expect(source).not.toContain(forbidden);
      }

      // The failure handler's parameter type names that one field and nothing
      // else, so the average is not even in scope to be used.
      expect(source).toContain(
        'onScrollToIndexFailed = useCallback(\n    (info: ScrollToIndexFailure): void',
      );
      const failureType = /interface ScrollToIndexFailure \{([^}]*)\}/.exec(
        source,
      );
      expect(failureType?.[1]?.trim()).toBe(
        'readonly highestMeasuredFrameIndex: number;',
      );
    });

    // The three cases below feed real cell layouts, so they reach the branch the
    // whole feature depends on — `VirtualizedList.scrollToIndex`'s LANDING half,
    // where a measured index skips `onScrollToIndexFailed` and computes an
    // offset from `getCellMetricsApprox`. The eight cases above can only reach
    // its failure half, because nothing in them measures a cell.
    //
    // They also pin the ordering fact the mechanism now turns on:
    // `onContentSizeChange` IS the content container's `onLayout`, Fabric emits
    // a parent's `onLayout` before its children's, so the cells a commit lays
    // out are measured only AFTER the content-size handler has returned. Every
    // fill batch below is therefore fired in that order — content size, then the
    // cells, then the macrotask.

    it("lands on the measured current step of a short pattern, at the row's own offset", async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      // Left as a recording no-op: letting it through would drive the mocked
      // native scroll commands, and the offset it is ASKED for is the assertion.
      const scrollToOffset = jest
        .spyOn(VirtualizedList.prototype, 'scrollToOffset')
        .mockImplementation(() => {});

      // Six steps with four complete: step 5 is current, at index 4. This is the
      // shape of every bundled starter pattern (6-7 steps), and it produces
      // exactly ONE content-size change — the whole list fits in the initial
      // render batch, so no later fire ever arrives to retry on. An attempt made
      // inline in that single fire reads zero measured cells and the maker never
      // moves.
      const short = createPatternOfLength(6, 4);
      await openLongBlanket(short, 'restore-short');

      // One `act` (#92): the content-size change and the cells' layouts reach
      // the hook with no task between them, as one commit's events do.
      expect(await fireBatchInOneAct()).toBe(6);

      expect(scrollToIndex).toHaveBeenCalledTimes(1);
      expect(scrollToIndex).toHaveBeenCalledWith(SCROLL_TO_CURRENT(4));
      // The landing offset is the target row's OWN content-container-relative
      // `y`, which already contains the 200pt header the fixture laid out above
      // it — never `averageItemLength × index`, which would be 320 here and land
      // inside the counter card. This is the arithmetic half of AC2; the device
      // check is what proves the real layout produces such a `y`.
      expect(scrollToOffset).toHaveBeenCalledTimes(1);
      expect(scrollToOffset).toHaveBeenCalledWith({
        animated: false,
        offset: HEADER_HEIGHT + 4 * ROW_HEIGHT,
      });
    });

    it('restores a current step that sits in the final fill batch', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      const scrollToOffset = jest
        .spyOn(VirtualizedList.prototype, 'scrollToOffset')
        .mockImplementation(() => {});

      // Twenty steps with fourteen complete: step 15 is current, at index 14 —
      // inside the SECOND and last fill batch (`initialNumToRender` 10 +
      // `maxToRenderPerBatch` 10). There is no third batch and so no third
      // content-size change, so an attempt that reads the previous batch's
      // metrics has no later fire to be rescued by: the maker opens at the title
      // and stays there.
      const long = createPatternOfLength(20, 14);
      await openLongBlanket(long, 'restore-final-batch');

      // Rewritten by issue #100 (plan §6), in the one-`act` shape (#92):
      // `fireBatchInOneAct` delivers the content-size change, the list's layout
      // and every cell's layout in one JS entry, then the deferred task.

      // Batch one: rows 0-9. Index 14 is genuinely unmeasured, so this attempt
      // must fail and must not settle. Since #100 it also HOPS: row 9, the last
      // measured, goes to the bottom of the viewport — 200 + 9×80 + 80 − 844.
      expect(await fireBatchInOneAct()).toBe(10);
      expect(scrollToIndex).toHaveBeenCalledTimes(2);
      expect(scrollToIndex).toHaveBeenNthCalledWith(1, SCROLL_TO_CURRENT(14));
      expect(scrollToIndex).toHaveBeenNthCalledWith(2, {
        animated: false,
        index: 9,
        viewPosition: 1,
      });
      expect(scrollToOffset).toHaveBeenCalledTimes(1);
      expect(scrollToOffset).toHaveBeenLastCalledWith({
        animated: false,
        offset: 156,
      });

      // Batch two: rows 10-19, the last one.
      await waitForRenderedCells(20);
      expect(await fireBatchInOneAct()).toBe(20);

      expect(scrollToIndex).toHaveBeenCalledTimes(3);
      expect(scrollToIndex).toHaveBeenLastCalledWith(SCROLL_TO_CURRENT(14));
      expect(scrollToOffset).toHaveBeenCalledTimes(2);
      expect(scrollToOffset).toHaveBeenLastCalledWith({
        animated: false,
        offset: HEADER_HEIGHT + 14 * ROW_HEIGHT,
      });
    });

    it('spends one attempt on a burst of content-size changes, not one each', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      const long = createLongPattern({ activeStepIndex: 19 });

      const list = await openLongBlanket(long.id, 'restore-burst');

      // Three commits before the runtime gets back to the task queue. Each fire
      // replaces the pending attempt rather than adding one; without that, a
      // burst of commits during the initial fill would spend the whole
      // five-attempt cap before the list had rendered far enough to land. The
      // three fire in ONE `act`, one JS entry as the premise says: three awaited
      // `fireEvent`s put a task between each pair, and the attempt then ran in
      // the gaps at random (#92).
      await act(() => {
        list.props.onContentSizeChange(390, 1000);
        list.props.onContentSizeChange(390, 2000);
        list.props.onContentSizeChange(390, 3000);
      });
      await flushDeferredAttempt(0);

      expect(scrollToIndex).toHaveBeenCalledTimes(1);
      expect(scrollToIndex).toHaveBeenCalledWith(SCROLL_TO_CURRENT(19));

      // …and the cap is otherwise untouched: four attempts are still available.
      for (let fire = 0; fire < 5; fire += 1) {
        await fireContentSizeChange(list);
      }
      expect(scrollToIndex).toHaveBeenCalledTimes(5);
    });

    it('makes no attempt after the maker has left the viewer', async () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      const long = createLongPattern({ activeStepIndex: 19 });

      const list = await openLongBlanket(long.id, 'restore-unmount');

      // A fire whose attempt is still queued when the screen goes away. The
      // change and the unmount share one outer `act`: the inner act is nested,
      // so React resolves it without a task hop and commits the unmount before
      // the outer act first yields. The attempt is therefore ALWAYS pending at
      // unmount. With an awaited `fireEvent` ahead of the unmount it could run
      // early, and then a missing cleanup left this case green (#92).
      await act(async () => {
        list.props.onContentSizeChange(390, 3000);
        await screen.unmount();
      });
      await flushDeferredAttempt(FILL_BATCH_PERIOD_MS);

      expect(scrollToIndex).not.toHaveBeenCalled();
    });
  });

  // Issue #100 — the restore reaches a current step anywhere in a long pattern.
  // Before it, an unmeasured target simply waited for the next content-size
  // change, five times at most, and nothing ever scrolled on the way: so the
  // window never moved past about eleven screen-heights from the top and a step
  // past roughly row 50 never restored. Now a failed attempt HOPS to the last
  // measured row (bottom of the viewport), the window follows the hop's scroll
  // event, and the next attempt tries again (plan D1).
  //
  // The harness (plan §6), used by every case here:
  // - One fill batch is ONE `act`: the content container's `onLayout` (which
  //   is `onContentSizeChange`), the list's own `onLayout`, then every rendered
  //   cell's `onLayout`, and only then the deferred task (Fabric's pre-order,
  //   O1; the deterministic shape the #86 probe found, #92).
  // - A cell's LIST index comes from its content — a step's instruction or a
  //   heading's title, unique in every fixture — never from document order:
  //   once the window slides, the first rendered cell is not index 0.
  // - Heights come from a table here, and they vary: header 200, heading 40,
  //   step 80, and every seventh step 160 (a wrapped instruction). So
  //   `averageItemLength × index` differs from the real offsets and the
  //   measured-only check cannot pass vacuously.
  // - Emitter order for a hop (O2): after a batch, if `scrollToOffset` (a
  //   recording no-op) was asked for a new offset, the list's `onScroll` is
  //   fired with that offset, then the rendered cells are polled for growth
  //   (`waitFor`, never a fixed sleep), then the next batch. A case that skipped
  //   the scroll event would plateau at the window's first reach under ANY
  //   implementation.
  // Expected offsets are computed from the height table, never from the hook
  // or from `VirtualizedList`.
  describe('reaches a current step anywhere in a long pattern (issue #100)', () => {
    const HEADER_HEIGHT = 200;
    const HEADING_HEIGHT = 40;
    const STEP_HEIGHT = 80;
    const WRAPPED_STEP_HEIGHT = 160;
    const VIEWPORT_HEIGHT = 844;
    /**
     * How long a round waits for the window to grow before calling itself idle.
     * Growth after a hop is synchronous (a high-priority window update); only a
     * low-priority update waits on `VirtualizedList`'s 50ms batching timer, so
     * this is generous headroom under CPU load, and only idle rounds spend it.
     */
    const GROWTH_TIMEOUT_MS = 1000;
    /** Far above the ~35 rounds a 330-row list needs; a runaway drive fails. */
    const MAX_ROUNDS = 120;
    /** A long drive under load: 30 s (the suite default) is not enough. */
    const LONG_CASE_MS = 120_000;

    type Node = ReturnType<typeof screen.getByTestId>;
    type Item =
      | { readonly kind: 'section'; readonly title: string }
      | { readonly kind: 'step'; readonly instruction: string };
    type IndexCall = {
      readonly animated?: boolean;
      readonly index: number;
      readonly viewPosition?: number;
    };

    interface Fixture {
      readonly data: readonly Item[];
      /** Each row's height, from the table. */
      readonly heights: readonly number[];
      /** Each row's content-container-relative `y`: the header is above row 0. */
      readonly ys: readonly number[];
      /** Instruction or title → list index. */
      readonly indexOf: ReadonlyMap<string, number>;
    }

    const flatSteps = (count: number): string[] =>
      Array.from({ length: count }, (_, index) => `Row ${index + 1}`);

    const createFlat = (title: string, currentIndex: number): string => {
      const created = repositories.patterns.createPattern({
        title,
        steps: flatSteps(300),
      });
      repositories.progress.setActiveStep(
        created.pattern.id,
        created.steps[currentIndex]?.id ?? null,
      );

      return created.pattern.id;
    };

    const createSectioned = (
      title: string,
      sections: readonly { title: string; steps: string[] }[],
      currentStepNumber: number,
    ): string => {
      const created = repositories.patterns.createPatternWithSections({
        title,
        sections,
      });
      // `created.steps` is in section order, then position: the step order.
      repositories.progress.setActiveStep(
        created.pattern.id,
        created.steps[currentStepNumber - 1]?.id ?? null,
      );

      return created.pattern.id;
    };

    /** `count` parts of ten steps each, numbered across the whole pattern. */
    const parts = (
      first: number,
      count: number,
      firstStep: number,
    ): { title: string; steps: string[] }[] =>
      Array.from({ length: count }, (_, offset) => ({
        title: `Part ${first + offset}`,
        steps: Array.from(
          { length: 10 },
          (__, step) => `Row ${firstStep + offset * 10 + step}`,
        ),
      }));

    const open = async (id: string, title: string, mountKey: string): Promise<Fixture> => {
      await render(tree(repositories, id, mountKey));
      await screen.findByRole('header', { name: title });

      const data = screen.getByTestId('pattern-steps').props
        .data as readonly Item[];
      let stepNumber = 0;
      const heights = data.map((item) => {
        if (item.kind === 'section') {
          return HEADING_HEIGHT;
        }
        stepNumber += 1;

        return stepNumber % 7 === 0 ? WRAPPED_STEP_HEIGHT : STEP_HEIGHT;
      });
      const ys: number[] = [];
      let y = HEADER_HEIGHT;
      for (const height of heights) {
        ys.push(y);
        y += height;
      }
      const indexOf = new Map<string, number>();
      for (const [index, item] of data.entries()) {
        const label = item.kind === 'section' ? item.title : item.instruction;
        expect(indexOf.has(label)).toBe(false);
        indexOf.set(label, index);
      }

      return { data, heights, ys, indexOf };
    };

    const textsIn = (node: Node, into: string[] = []): string[] => {
      for (const child of node.children) {
        if (typeof child === 'string') {
          into.push(child);
        } else {
          textsIn(child, into);
        }
      }

      return into;
    };

    /** The mounted cells, each with its list index read from its content. */
    const renderedCells = (
      fixture: Fixture,
    ): { readonly cell: Node; readonly index: number }[] => {
      const cells: { cell: Node; index: number }[] = [];
      const collect = (node: Node): void => {
        if (
          node.type === 'View' &&
          typeof node.props.onLayout === 'function' &&
          typeof node.props.onFocusCapture === 'function'
        ) {
          const index = textsIn(node)
            .map((text) => fixture.indexOf.get(text))
            .find((found) => found !== undefined);
          if (index === undefined) {
            throw new Error('A rendered cell carries no fixture label');
          }
          cells.push({ cell: node, index });

          return;
        }
        for (const child of node.children) {
          if (typeof child !== 'string') {
            collect(child);
          }
        }
      };
      collect(screen.getByTestId('pattern-steps'));

      return cells;
    };

    const highestRendered = (fixture: Fixture): number =>
      Math.max(-1, ...renderedCells(fixture).map(({ index }) => index));

    const contentLength = (fixture: Fixture): number => {
      const last = highestRendered(fixture);

      return last < 0
        ? HEADER_HEIGHT
        : (fixture.ys[last] ?? 0) + (fixture.heights[last] ?? 0);
    };

    /** One fill batch as one JS entry, then the deferred task (O1). */
    const fireBatch = async (fixture: Fixture): Promise<void> => {
      const list = screen.getByTestId('pattern-steps');
      const cells = renderedCells(fixture);
      const length = contentLength(fixture);
      await act(() => {
        list.props.onContentSizeChange(390, length);
        list.props.onLayout({
          nativeEvent: {
            layout: { x: 0, y: 0, width: 390, height: VIEWPORT_HEIGHT },
          },
        });
        for (const { cell, index } of cells) {
          cell.props.onLayout({
            nativeEvent: {
              layout: {
                x: 0,
                y: fixture.ys[index],
                width: 390,
                height: fixture.heights[index],
              },
            },
          });
        }
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    /** A content-size change with no new cell laid out: a stalled attempt. */
    const fireContentSizeOnly = async (fixture: Fixture): Promise<void> => {
      const list = screen.getByTestId('pattern-steps');
      const length = contentLength(fixture);
      await act(() => {
        list.props.onContentSizeChange(390, length);
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };

    let scrollTimeStamp = 0;

    /** The native scroll event a programmatic scroll emits (O2). */
    const fireScroll = async (fixture: Fixture, offset: number): Promise<void> => {
      const list = screen.getByTestId('pattern-steps');
      const length = contentLength(fixture);
      scrollTimeStamp += 16;
      await act(() => {
        list.props.onScroll({
          nativeEvent: {
            contentInset: { top: 0, left: 0, bottom: 0, right: 0 },
            contentOffset: { x: 0, y: offset },
            contentSize: { width: 390, height: length },
            layoutMeasurement: { width: 390, height: VIEWPORT_HEIGHT },
            zoomScale: 1,
          },
          timeStamp: scrollTimeStamp,
        });
      });
    };

    const waitForGrowth = async (
      fixture: Fixture,
      before: number,
    ): Promise<boolean> => {
      try {
        await waitFor(
          () => {
            expect(highestRendered(fixture)).toBeGreaterThan(before);
          },
          { timeout: GROWTH_TIMEOUT_MS },
        );

        return true;
      } catch {
        return false;
      }
    };

    const spyScrolls = () => {
      const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
      // The average a payload would carry at each call, read in the TEST from
      // `VirtualizedList`'s own metrics — the hook never sees it.
      const averages: number[] = [];
      const original = VirtualizedList.prototype.scrollToIndex;
      jest
        .spyOn(VirtualizedList.prototype, 'scrollToIndex')
        .mockImplementation(function (
          this: InstanceType<typeof VirtualizedList>,
          params: Parameters<typeof original>[0],
        ) {
          const metrics = (
            this as unknown as {
              readonly _listMetrics: { getAverageCellLength(): number };
            }
          )._listMetrics;
          averages.push(metrics.getAverageCellLength());
          original.call(this, params);
        });
      const scrollToOffset = jest
        .spyOn(VirtualizedList.prototype, 'scrollToOffset')
        .mockImplementation(() => {});

      return { averages, scrollToIndex, scrollToOffset };
    };

    type Spies = ReturnType<typeof spyScrolls>;

    const offsetsAskedFor = (spies: Spies): number[] =>
      spies.scrollToOffset.mock.calls.map(([params]) => params.offset ?? NaN);

    /**
     * One round: a batch; the scroll event for any new scroll it asked for;
     * then the window's growth, polled.
     */
    const round = async (fixture: Fixture, spies: Spies): Promise<boolean> => {
      const before = highestRendered(fixture);
      const scrollsBefore = spies.scrollToOffset.mock.calls.length;
      await fireBatch(fixture);
      const scrolled = spies.scrollToOffset.mock.calls.length > scrollsBefore;
      if (scrolled) {
        await fireScroll(fixture, offsetsAskedFor(spies).at(-1) ?? 0);
      }
      const grew = await waitForGrowth(fixture, before);

      return scrolled || grew;
    };

    /** Rounds until two in a row bring no new cell and no new scroll. */
    const drive = async (fixture: Fixture, spies: Spies): Promise<void> => {
      let idle = 0;
      let rounds = 0;
      while (idle < 2) {
        rounds += 1;
        expect(rounds).toBeLessThanOrEqual(MAX_ROUNDS);
        idle = (await round(fixture, spies)) ? 0 : idle + 1;
      }
    };

    const indexCalls = (spies: Spies): IndexCall[] =>
      spies.scrollToIndex.mock.calls.map(([params]) => params as IndexCall);

    /**
     * T6 [AC3]: every scroll is to a measured row. Each `scrollToIndex` is the
     * target (`viewPosition` 0) or a hop (`viewPosition` 1); hops strictly
     * increase, are above 0 and below the target; each hop's offset is
     * `y(h) + len(h) − viewport` and the landing is `y(target)`, the last
     * scroll; and at least one hop is somewhere `200 + average × h` is not.
     */
    const expectLandedMeasuredOnly = (
      fixture: Fixture,
      spies: Spies,
      target: number,
    ): void => {
      const calls = indexCalls(spies);
      const hops: number[] = [];
      for (const call of calls) {
        expect(call.animated).toBe(false);
        if (call.viewPosition === 1) {
          hops.push(call.index);
        } else {
          expect(call).toEqual({ animated: false, index: target, viewPosition: 0 });
        }
      }
      expect(hops.length).toBeGreaterThan(0);
      for (const [position, hop] of hops.entries()) {
        expect(hop).toBeGreaterThan(position === 0 ? 0 : (hops[position - 1] ?? 0));
        expect(hop).toBeLessThan(target);
      }

      const expected = [
        ...hops.map((hop) =>
          Math.max(
            0,
            (fixture.ys[hop] ?? 0) + (fixture.heights[hop] ?? 0) - VIEWPORT_HEIGHT,
          ),
        ),
        fixture.ys[target],
      ];
      expect(spies.scrollToOffset.mock.calls.map(([params]) => params)).toEqual(
        expected.map((offset) => ({ animated: false, offset })),
      );

      // Not vacuous: the estimate the failure payload offers would have put at
      // least one hop's row somewhere else.
      const estimateDiffers = calls.some(
        (call, position) =>
          call.viewPosition === 1 &&
          fixture.ys[call.index] !==
            HEADER_HEIGHT + (spies.averages[position] ?? 0) * call.index,
      );
      expect(estimateDiffers).toBe(true);
    };

    it(
      'T1: lands on step 61 of a flat 300-step pattern, past the old reach',
      async () => {
        const spies = spyScrolls();
        const fixture = await open(createFlat('Long Blanket', 60), 'Long Blanket', 't1');

        await drive(fixture, spies);

        expectLandedMeasuredOnly(fixture, spies, 60);
      },
      LONG_CASE_MS,
    );

    it(
      'T2/T10: lands on step 151 of a flat 300-step pattern, then never scrolls again',
      async () => {
        const spies = spyScrolls();
        const fixture = await open(createFlat('Long Blanket', 150), 'Long Blanket', 't2-150');

        await drive(fixture, spies);
        expectLandedMeasuredOnly(fixture, spies, 150);

        // T10 [AC6]: once per mount. Three content-size changes, as a
        // completion produces, and one more batch: nothing moves the list.
        const indexCallsAtLanding = spies.scrollToIndex.mock.calls.length;
        const offsetCallsAtLanding = spies.scrollToOffset.mock.calls.length;
        for (let fire = 0; fire < 3; fire += 1) {
          await fireContentSizeOnly(fixture);
        }
        await fireBatch(fixture);
        expect(spies.scrollToIndex).toHaveBeenCalledTimes(indexCallsAtLanding);
        expect(spies.scrollToOffset).toHaveBeenCalledTimes(offsetCallsAtLanding);
      },
      LONG_CASE_MS,
    );

    it(
      'T2/T9: lands on step 291 of a flat 300-step pattern with the mounted rows bounded',
      async () => {
        const spies = spyScrolls();
        const fixture = await open(createFlat('Long Blanket', 290), 'Long Blanket', 't2-290');

        await drive(fixture, spies);
        expectLandedMeasuredOnly(fixture, spies, 290);

        // T9 [AC5]: rows far behind the landing are virtualized away, so what
        // is mounted does not grow with the step number. Rendering every row up
        // to the target (`initialNumToRender` = target + 1) or a widened window
        // would keep row 100 and nearly all 300 mounted.
        const mounted = renderedCells(fixture).map(({ index }) => index);
        expect(mounted).toContain(290);
        expect(mounted).not.toContain(100);
        expect(mounted.length).toBeLessThan(300);
      },
      LONG_CASE_MS,
    );

    it(
      'T3: lands on the last step of a flat 300-step pattern, which has no later batch',
      async () => {
        const spies = spyScrolls();
        const fixture = await open(createFlat('Long Blanket', 299), 'Long Blanket', 't3');

        await drive(fixture, spies);

        expectLandedMeasuredOnly(fixture, spies, 299);
      },
      LONG_CASE_MS,
    );

    describe('T4: the committed 300-step paste fixture (30 parts of 10)', () => {
      const createFromPaste = (currentStepNumber: number): string => {
        const parsed = parsePastedPattern(
          readFileSync(PASTE_FIXTURE_PATH, 'utf8'),
        );
        if (!parsed.ok) {
          throw new Error(`The paste fixture did not parse: ${parsed.reason}`);
        }
        const mapped = toCreateInput(toReviewDraft(parsed.draft));
        if (!mapped.ok) {
          throw new Error(mapped.message);
        }
        const created = repositories.patterns.createPatternWithSections(
          mapped.input,
        );
        repositories.progress.setActiveStep(
          created.pattern.id,
          created.steps[currentStepNumber - 1]?.id ?? null,
        );

        return created.pattern.id;
      };

      it(
        "step 291, the first of Part 30, lands on Part 30's heading, row 319",
        async () => {
          const spies = spyScrolls();
          const fixture = await open(createFromPaste(291), 'Long Test Blanket', 't4-291');
          expect(fixture.indexOf.get('Part 30')).toBe(319);

          await drive(fixture, spies);

          expectLandedMeasuredOnly(fixture, spies, 319);
        },
        LONG_CASE_MS,
      );

      it(
        'step 300 lands on its own row, 329, the last',
        async () => {
          const spies = spyScrolls();
          const fixture = await open(createFromPaste(300), 'Long Test Blanket', 't4-300');
          expect(fixture.data).toHaveLength(330);

          await drive(fixture, spies);

          expectLandedMeasuredOnly(fixture, spies, 329);
        },
        LONG_CASE_MS,
      );

      it(
        'step 155, mid-part, lands on its own row, 170',
        async () => {
          const spies = spyScrolls();
          const fixture = await open(createFromPaste(155), 'Long Test Blanket', 't4-155');
          expect(
            fixture.indexOf.get('Row 155: sc in each st across (40)'),
          ).toBe(170);

          await drive(fixture, spies);

          expectLandedMeasuredOnly(fixture, spies, 170);
        },
        LONG_CASE_MS,
      );
    });

    // T5: every member the data allows in a position, empty sections included
    // (plan skill §6), each far past the old reach.
    describe('T5: empty sections in every position', () => {
      it(
        "(a) an empty FIRST section: step 281 lands on Part 29's heading",
        async () => {
          const spies = spyScrolls();
          const id = createSectioned(
            'Lead Empty',
            [{ title: 'Notes first', steps: [] }, ...parts(1, 29, 1)],
            281,
          );
          const fixture = await open(id, 'Lead Empty', 't5a');
          const target = fixture.indexOf.get('Part 29') ?? -1;
          expect(target).toBe(309);

          await drive(fixture, spies);

          expectLandedMeasuredOnly(fixture, spies, target);
        },
        LONG_CASE_MS,
      );

      it(
        '(b) an empty LAST section, the final row: step 290 lands on its own row',
        async () => {
          const spies = spyScrolls();
          const id = createSectioned(
            'Trail Empty',
            [...parts(1, 29, 1), { title: 'Notes last', steps: [] }],
            290,
          );
          const fixture = await open(id, 'Trail Empty', 't5b');
          const target = fixture.indexOf.get('Row 290') ?? -1;
          expect(target).toBe(318);
          expect(fixture.indexOf.get('Notes last')).toBe(319);

          await drive(fixture, spies);

          expectLandedMeasuredOnly(fixture, spies, target);
        },
        LONG_CASE_MS,
      );

      it(
        '(c) ten empty sections back to back above the current section: its first step lands on its heading',
        async () => {
          const spies = spyScrolls();
          const gaps = Array.from({ length: 10 }, (_, gap) => ({
            title: `Gap ${gap + 1}`,
            steps: [] as string[],
          }));
          const id = createSectioned(
            'Gap Blanket',
            [...parts(1, 15, 1), ...gaps, ...parts(16, 5, 151)],
            151,
          );
          const fixture = await open(id, 'Gap Blanket', 't5c');
          const target = fixture.indexOf.get('Part 16') ?? -1;
          // Ten heading rows lie between step 150 and Part 16's heading.
          expect(fixture.indexOf.get('Row 150')).toBe(164);
          expect(target).toBe(175);

          await drive(fixture, spies);

          expectLandedMeasuredOnly(fixture, spies, target);
        },
        LONG_CASE_MS,
      );

      it(
        '(d) every section but the last empty: step 150 of the last lands on its own row',
        async () => {
          const spies = spyScrolls();
          const empties = Array.from({ length: 28 }, (_, gap) => ({
            title: `Empty ${gap + 1}`,
            steps: [] as string[],
          }));
          const id = createSectioned(
            'Late Start',
            [...empties, { title: 'Main', steps: flatSteps(200) }],
            150,
          );
          const fixture = await open(id, 'Late Start', 't5d');
          const target = fixture.indexOf.get('Row 150') ?? -1;
          expect(target).toBe(178);

          await drive(fixture, spies);

          expectLandedMeasuredOnly(fixture, spies, target);
        },
        LONG_CASE_MS,
      );
    });

    describe('T7 [AC4]: a touch on the list stops the restore', () => {
      it(
        'a touch after a hop: nothing more scrolls and the target never lands',
        async () => {
          const spies = spyScrolls();
          const fixture = await open(createFlat('Long Blanket', 150), 'Long Blanket', 't7-after');

          // One round: the first attempt fails and hops.
          await round(fixture, spies);
          expect(indexCalls(spies).some((call) => call.viewPosition === 1)).toBe(
            true,
          );

          await act(() => {
            fireEvent(screen.getByTestId('pattern-steps'), 'touchStart');
          });
          const indexCallsAtTouch = spies.scrollToIndex.mock.calls.length;
          const offsetCallsAtTouch = spies.scrollToOffset.mock.calls.length;

          for (let rounds = 0; rounds < 6; rounds += 1) {
            await round(fixture, spies);
          }

          expect(spies.scrollToIndex).toHaveBeenCalledTimes(indexCallsAtTouch);
          expect(spies.scrollToOffset).toHaveBeenCalledTimes(offsetCallsAtTouch);
          expect(offsetsAskedFor(spies)).not.toContain(fixture.ys[150]);
        },
        LONG_CASE_MS,
      );

      it(
        'a touch before the first content-size change: no scroll at all',
        async () => {
          const spies = spyScrolls();
          const fixture = await open(createFlat('Long Blanket', 150), 'Long Blanket', 't7-before');

          await act(() => {
            fireEvent(screen.getByTestId('pattern-steps'), 'touchStart');
          });
          for (let rounds = 0; rounds < 3; rounds += 1) {
            await round(fixture, spies);
          }

          expect(spies.scrollToIndex).not.toHaveBeenCalled();
          expect(spies.scrollToOffset).not.toHaveBeenCalled();
        },
        LONG_CASE_MS,
      );
    });

    describe('T8 [D3]: the stop counts stalled attempts in a row, not in total', () => {
      const hopIndices = (spies: Spies): number[] =>
        indexCalls(spies)
          .filter((call) => call.viewPosition === 1)
          .map((call) => call.index);

      it(
        'four stalls, a hop, four more stalls, and it still hops: eight in total',
        async () => {
          const spies = spyScrolls();
          const fixture = await open(createFlat('Long Blanket', 150), 'Long Blanket', 't8-reset');

          await round(fixture, spies);
          expect(hopIndices(spies)).toHaveLength(1);

          for (let group = 0; group < 2; group += 1) {
            for (let stall = 0; stall < 4; stall += 1) {
              await fireContentSizeOnly(fixture);
            }
            expect(hopIndices(spies)).toHaveLength(1 + group);
            // A real batch with new rows: a further hop, and the count resets.
            await round(fixture, spies);
            expect(hopIndices(spies)).toHaveLength(2 + group);
          }

          const hops = hopIndices(spies);
          expect([...hops].sort((a, b) => a - b)).toEqual(hops);
          expect(new Set(hops).size).toBe(hops.length);
        },
        LONG_CASE_MS,
      );

      it(
        'five stalls in a row, then a real batch: nothing more',
        async () => {
          const spies = spyScrolls();
          const fixture = await open(createFlat('Long Blanket', 150), 'Long Blanket', 't8-stop');

          await round(fixture, spies);
          expect(hopIndices(spies)).toHaveLength(1);
          const indexCallsAfterHop = spies.scrollToIndex.mock.calls.length;

          for (let stall = 0; stall < 5; stall += 1) {
            await fireContentSizeOnly(fixture);
          }
          // Each stalled attempt still tried the target once.
          expect(spies.scrollToIndex).toHaveBeenCalledTimes(indexCallsAfterHop + 5);
          const offsetCalls = spies.scrollToOffset.mock.calls.length;

          await round(fixture, spies);
          await round(fixture, spies);

          expect(spies.scrollToIndex).toHaveBeenCalledTimes(indexCallsAfterHop + 5);
          expect(spies.scrollToOffset).toHaveBeenCalledTimes(offsetCalls);
        },
        LONG_CASE_MS,
      );
    });

    it('T12: the paste fixture is Long Test Blanket, 30 parts, 300 steps, and the device entry carries it byte for byte', () => {
      const text = readFileSync(PASTE_FIXTURE_PATH, 'utf8');
      const parsed = parsePastedPattern(text);
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) {
        return;
      }
      expect(parsed.draft.title).toBe('Long Test Blanket');
      expect(parsed.draft.notes).toBeUndefined();
      expect(parsed.draft.sections.map((section) => section.name)).toEqual(
        Array.from({ length: 30 }, (_, part) => `Part ${part + 1}`),
      );
      expect(
        parsed.draft.sections.reduce(
          (total, section) => total + section.steps.length,
          0,
        ),
      ).toBe(300);

      const entry = readFileSync(
        path.join(
          __dirname,
          '..',
          'docs/runbooks/deferred-smokes/100-issue-100.md',
        ),
        'utf8',
      );
      const fenced = /```text\n([\s\S]*?)```/.exec(entry);
      expect(fenced?.[1]).toBe(text);
    });
  });
});
