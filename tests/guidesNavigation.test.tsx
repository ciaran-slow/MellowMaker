import { act, within } from '@testing-library/react-native';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';

import { createAppDatabase } from '@/platform/database/createAppDatabase';

import {
  getLastYoutubeProps,
  mockSeekTo,
  resetYoutubeIframeMock,
  youtubePlayerLiveCount,
} from './support/youtubeIframeMock';

const routes = 'src/app';

describe('guides navigation', () => {
  it('opens the import screen from the empty library without growing a fourth tab', async () => {
    await renderRouter(routes, { initialUrl: '/guides' });

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Import your first guide' }),
    );

    // The import route registered as a child, not a new tab.
    expect(await screen.findByLabelText('YouTube link')).toBeOnTheScreen();
    expect(
      screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel),
    ).toStrictEqual(['Stitches', 'Patterns', 'Guides']);
  });

  it('opens the detail route for a saved guide row', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
        creator: 'Yarn Co',
      },
      steps: [],
    });

    const result = renderRouter(routes, { initialUrl: '/guides' });
    await result;

    await fireEvent.press(
      await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
    );

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
    });
    expect(
      await screen.findByRole('header', { name: 'Amigurumi Basics' }),
    ).toBeOnTheScreen();
  });

  it('renders the guide route as one scroll surface, chrome included (issue #43)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      steps: [
        { instruction: 'Make a magic ring', origin: 'user' },
        { instruction: 'Chain 12', origin: 'user' },
      ],
    });

    const result = renderRouter(routes, {
      initialUrl: `/guides/${created.guide.id}`,
    });
    await result;

    // On the REAL navigation path — which the isolated screen suite cannot see —
    // the counter and the video card scroll with the steps. A route-level
    // wrapper (a `ScrollView`, or a second pinned region above the list) would
    // put them back outside it.
    await screen.findByTestId('guide-steps');
    // The counter resolves a tick after the guide, so wait for it and re-read
    // the list each attempt rather than holding a node from an earlier render.
    await waitFor(() => {
      expect(
        within(screen.getByTestId('guide-steps')).getByLabelText(
          'Increase Rows',
        ),
      ).toBeOnTheScreen();
    });
    expect(
      within(screen.getByTestId('guide-steps')).getByRole('header', {
        name: 'Amigurumi Basics',
      }),
    ).toBeOnTheScreen();
  });

  it('opens the editor from the working view and returns after deleting', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      // A step so the working view shows only the header's "Edit guide" control,
      // not the empty-state CTA of the same name.
      steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
    });

    const result = renderRouter(routes, {
      initialUrl: `/guides/${created.guide.id}`,
    });
    await result;

    // The working view offers "Edit guide", which pushes the editor child route.
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${created.guide.id}/edit`);
    });
    expect(
      await screen.findByRole('header', { name: 'Edit guide' }),
    ).toBeOnTheScreen();

    // Deleting from the editor returns to the guides library.
    await fireEvent.press(screen.getByRole('button', { name: 'Delete guide' }));
    await fireEvent.press(
      screen.getByRole('button', { name: 'Yes, delete guide' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    expect(
      database.repositories.guides.getGuideWithSteps(created.guide.id),
    ).toBeUndefined();
  });

  // Issue #51 — the guide→pattern conversion, on the real router. The entry
  // control ("Save as pattern") and the confirm ("Save pattern") have distinct
  // accessible names on purpose: hidden tab screens stay mounted, so identical
  // names would make both queries below ambiguous.
  it('opens the save-as-pattern review and writes nothing when cancelled', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      steps: [
        { instruction: 'Make a magic ring', origin: 'user' },
        { instruction: 'Chain 12', origin: 'user' },
      ],
    });
    // The bundled starters are already seeded, so the falsifier is a delta of
    // zero rather than an empty library.
    const before = database.repositories.patterns.listPatterns().length;

    // Entered the way a maker does: library, then guide, then the review.
    const result = renderRouter(routes, { initialUrl: '/guides' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Amigurumi Basics'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
    });

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Save as pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(
        `/guides/${created.guide.id}/save-as-pattern`,
      );
    });
    expect(
      await screen.findByText('2 steps will be copied into your new pattern'),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));

    // Cancel returns to the guide it was opened from (its parent route, issue
    // #73) and writes nothing.
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
    });
    expect(
      await screen.findByRole('header', { name: 'Amigurumi Basics' }),
    ).toBeOnTheScreen();
    expect(database.repositories.patterns.listPatterns()).toHaveLength(before);
  });

  it('converts a guide into a pattern and lands in the pattern viewer', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      steps: [
        { instruction: 'Make a magic ring', origin: 'user' },
        { instruction: 'Chain 12', origin: 'import' },
        { instruction: 'Fasten off', origin: 'import' },
      ],
    });
    // One completed guide step, so "0 of 3 steps done" can only be the pattern's
    // summary: the guide's own reads "1 of 3 steps done".
    database.repositories.guides.setGuideStepCompleted(
      created.steps[0]?.id ?? '',
      true,
    );
    const before = database.repositories.patterns.listPatterns().length;

    const result = renderRouter(routes, {
      initialUrl: `/guides/${created.guide.id}`,
    });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Save as pattern' }),
    );
    await screen.findByRole('button', { name: 'Save pattern' });
    await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

    const patterns = database.repositories.patterns.listPatterns();
    expect(patterns).toHaveLength(before + 1);
    const newest = patterns[0];
    expect(newest?.notes).toContain(
      'Saved from YouTube: https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    );

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${newest?.id}`);
    });

    const list = await screen.findByTestId('pattern-steps');
    expect(
      within(list).getByRole('header', { name: 'Amigurumi Basics' }),
    ).toBeOnTheScreen();
    // All three steps converted, and no completion came with them.
    expect(within(list).getByText('0 of 3 steps done')).toBeOnTheScreen();

    // The review route registered with `href: null`, not as a fourth tab.
    expect(
      screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel),
    ).toStrictEqual(['Stitches', 'Patterns', 'Guides']);

    // G7 (issue #73): from the post-confirm `replace` landing, Back to patterns
    // reaches the pattern library — not the guide (a history-reading back) and
    // not Stitches (`firstRoute`).
    await fireEvent.press(
      screen.getByRole('button', { name: 'Back to patterns' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(
      await screen.findByRole('header', { name: 'Patterns' }),
    ).toBeOnTheScreen();
  });

  it('re-reads the guide on a second visit to the review, and converts what the guide now holds', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      steps: [
        { instruction: 'Make a magic ring', origin: 'user' },
        { instruction: 'Chain 12', origin: 'user' },
      ],
    });
    const before = database.repositories.patterns.listPatterns().length;

    const result = renderRouter(routes, {
      initialUrl: `/guides/${created.guide.id}`,
    });
    await result;

    // First visit: two steps.
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Save as pattern' }),
    );
    expect(
      await screen.findByText('2 steps will be copied into your new pattern'),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
    });

    // The maker adds a third step, exactly as the guide editor does.
    database.repositories.guides.addGuideStep(created.guide.id, {
      instruction: 'Fasten off',
    });

    // Back to the guide the way a maker returns — the Guides tab, then the row.
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await fireEvent.press(await screen.findByLabelText('Amigurumi Basics'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
    });
    // The working view re-reads on focus, so it already shows all three.
    expect(await screen.findByText('0 of 3 steps done')).toBeOnTheScreen();

    // The review route is a hidden `Tabs` screen and is still mounted from the
    // first visit. Without a focus re-read it would keep showing the two-step
    // draft and confirm would write a two-step pattern.
    await fireEvent.press(
      screen.getByRole('button', { name: 'Save as pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(
        `/guides/${created.guide.id}/save-as-pattern`,
      );
    });
    expect(
      await screen.findByText('3 steps will be copied into your new pattern'),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

    const patterns = database.repositories.patterns.listPatterns();
    expect(patterns).toHaveLength(before + 1);
    const newest = patterns[0];
    expect(
      database.repositories.patterns
        .getPatternWithSteps(newest?.id ?? '')
        ?.steps.map((step) => step.instruction),
    ).toStrictEqual(['Make a magic ring', 'Chain 12', 'Fasten off']);
  });

  it('releases the WebView player on navigating away, though the departed view stays mounted (NFR-10 / AC#4)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
    });

    // "Back to guides" navigates to `/guides`. In the flat bottom-tab navigator
    // no index change unmounts a route, so this view stays MOUNTED (only
    // blurred). This is the exact path that a purely unmount-tied release would
    // miss.
    const result = renderRouter(routes, {
      initialUrl: `/guides/${created.guide.id}`,
    });
    await result;

    await screen.findByRole('header', { name: 'Amigurumi Basics' });

    // The WebView player is live while focused; drive it ready so a stale seek
    // would fire if the release did not run.
    expect(youtubePlayerLiveCount()).toBeGreaterThan(0);
    const readyBefore = getLastYoutubeProps()?.onReady;
    await act(async () => {
      readyBefore?.();
    });

    await fireEvent.press(screen.getByLabelText('Back to guides'));

    // Navigating away releases the player: the WebView is torn down (no live
    // instance) — regardless of whether the screen itself unmounted.
    await waitFor(() => {
      expect(youtubePlayerLiveCount()).toBe(0);
    });
    expect(result.getPathname()).toBe('/guides');
  });

  it('suppresses a stale seek after navigating away (NFR-10)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
      },
      steps: [{ instruction: 'Make a magic ring', origin: 'user', videoOffsetMs: 42000 }],
    });

    const result = renderRouter(routes, {
      initialUrl: `/guides/${created.guide.id}`,
    });
    await result;

    await screen.findByRole('header', { name: 'Amigurumi Basics' });
    await act(async () => {
      getLastYoutubeProps()?.onReady?.();
    });

    await fireEvent.press(screen.getByLabelText('Back to guides'));
    await waitFor(() => {
      expect(youtubePlayerLiveCount()).toBe(0);
    });
    expect(result.getPathname()).toBe('/guides');

    // A stale player callback fired after blur is a no-op, and no seek escapes.
    expect(() => getLastYoutubeProps()?.onError?.('HTML5_error')).not.toThrow();
    expect(mockSeekTo).not.toHaveBeenCalled();
  });

  it('re-arms the player on returning to a guide after navigating away (resume, NFR-10 / AC#4)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'dQw4w9WgXcQ',
        sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
        creator: 'Yarn Co',
      },
      steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
    });

    // Land on the working view, drive ready, then navigate away with Back to
    // guides — the view stays mounted and the blur release tears the player down.
    const result = renderRouter(routes, {
      initialUrl: `/guides/${created.guide.id}`,
    });
    await result;

    await screen.findByRole('header', { name: 'Amigurumi Basics' });
    expect(youtubePlayerLiveCount()).toBeGreaterThan(0);
    await act(async () => {
      getLastYoutubeProps()?.onReady?.();
    });
    await fireEvent.press(screen.getByLabelText('Back to guides'));
    await waitFor(() => {
      expect(youtubePlayerLiveCount()).toBe(0);
    });
    expect(result.getPathname()).toBe('/guides');

    // Re-enter the SAME guide from the library. The working view stayed mounted
    // (only blurred), so refocus must fire `resume()`, re-arming a fresh live
    // player. If resume left the player inactive (never re-set `active` / bumped
    // the remount key), the count would stay 0 — the falsifier the blur→refocus
    // path needs.
    await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
    await fireEvent.press(
      await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
    });
    await waitFor(() => {
      expect(youtubePlayerLiveCount()).toBeGreaterThan(0);
    });
    expect(
      await screen.findByRole('header', { name: 'Amigurumi Basics' }),
    ).toBeOnTheScreen();
  });

  // Issue #133, Q3 (a): the 20 s ready limit is a focus-scoped timer. Leaving by
  // the tab bar must cancel it (the view stays mounted, only blurred), and
  // returning must start a fresh 20 s. Fake timers: `findBy`/`waitFor` advance
  // the clock in small steps while they poll, so the figures below keep a
  // margin of a second either side rather than counting exact milliseconds.
  describe('the player ready limit across leaving by the tab bar (issue #133)', () => {
    const LIMIT_MS = 20_000;

    beforeEach(() => {
      // The previous case's router tree is unmounted after the shared reset
      // in tests/setup.ts, which can leave the live count at -1 (seen here
      // after the resume case above).
      resetYoutubeIframeMock();
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    async function advance(ms: number): Promise<void> {
      await act(async () => {
        jest.advanceTimersByTime(ms);
      });
    }

    async function openGuide() {
      const database = await createAppDatabase();
      const created = database.repositories.guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Amigurumi Basics',
          creator: 'Yarn Co',
        },
        steps: [{ instruction: 'Make a magic ring', origin: 'user' }],
      });
      const result = renderRouter(routes, {
        initialUrl: `/guides/${created.guide.id}`,
      });
      await result;
      await screen.findByRole('header', { name: 'Amigurumi Basics' });
      expect(screen.getByText('Loading video…')).toBeOnTheScreen();

      return { result, guideId: created.guide.id };
    }

    async function leaveByTabBar(): Promise<void> {
      await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
      await waitFor(() => {
        expect(youtubePlayerLiveCount()).toBe(0);
      });
    }

    async function returnToGuide(result: { getPathname(): string }, guideId: string) {
      await fireEvent.press(screen.getByRole('tab', { name: 'Guides' }));
      await fireEvent.press(
        await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/guides/${guideId}`);
      });
      await waitFor(() => {
        expect(youtubePlayerLiveCount()).toBeGreaterThan(0);
      });
    }

    it('U5: leaving at 10 s and returning 20 s later shows Loading, then a fresh 20 s runs', async () => {
      const { result, guideId } = await openGuide();

      await advance(10_000);
      await leaveByTabBar();
      await advance(LIMIT_MS);
      await returnToGuide(result, guideId);

      expect(screen.getByText('Loading video…')).toBeOnTheScreen();
      expect(screen.queryByText('Video can’t play right now')).toBeNull();

      await advance(LIMIT_MS - 1_000);
      expect(screen.getByText('Loading video…')).toBeOnTheScreen();
      await advance(2_000);
      expect(screen.getByText('Video can’t play right now')).toBeOnTheScreen();
    });

    it('U5b: leaving at 10 s and returning 5 s later, the first visit\'s timer does not fire on the second', async () => {
      const { result, guideId } = await openGuide();

      await advance(10_000);
      await leaveByTabBar();
      await advance(5_000);
      await returnToGuide(result, guideId);

      // The first visit's timer, had it survived the blur, would fire about
      // 5 s from here.
      await advance(LIMIT_MS - 1_000);
      expect(screen.getByText('Loading video…')).toBeOnTheScreen();
      expect(screen.queryByText('Video can’t play right now')).toBeNull();
      await advance(2_000);
      expect(screen.getByText('Video can’t play right now')).toBeOnTheScreen();
    });
  });

  // Issue #73 — every back control navigates to its route's parent, from every
  // arrival (architecture §10). This navigator is one flat `Tabs` whose
  // `TabRouter` defaults to `backBehavior: 'firstRoute'`, so `router.back()`
  // resolved to the first declared tab (Stitches) from everywhere.
  describe('back controls (issue #73)', () => {
    async function seedGuide(
      steps: { instruction: string; origin: 'user' }[] = [],
    ) {
      const database = await createAppDatabase();
      return database.repositories.guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Amigurumi Basics',
          creator: 'Yarn Co',
        },
        steps,
      });
    }

    async function expectLibrary(result: { getPathname(): string }) {
      await waitFor(() => {
        expect(result.getPathname()).toBe('/guides');
      });
      // The pathname alone would pass if the route changed but the library did
      // not focus, so the library's own header must be on screen too.
      expect(
        await screen.findByRole('header', { name: 'Guides' }),
      ).toBeOnTheScreen();
    }

    it('G1: Back to guides from a guide opened from its library row lands on the library, still three tabs (G8)', async () => {
      const created = await seedGuide();

      const result = renderRouter(routes, { initialUrl: '/guides' });
      await result;

      await fireEvent.press(
        await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
      });
      await screen.findByRole('header', { name: 'Amigurumi Basics' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to guides' }),
      );

      await expectLibrary(result);
      expect(
        await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
      ).toBeOnTheScreen();
      // G8: a back press leaves the tab bar exactly as it was (AC3).
      expect(
        screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel),
      ).toStrictEqual(['Stitches', 'Patterns', 'Guides']);
    });

    it('G2: Back to guide from the editor lands on that guide, then Back to guides lands on the library', async () => {
      const created = await seedGuide([
        { instruction: 'Make a magic ring', origin: 'user' },
      ]);

      const result = renderRouter(routes, { initialUrl: '/guides' });
      await result;

      await fireEvent.press(
        await screen.findByLabelText('Amigurumi Basics. By Yarn Co'),
      );
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Edit guide' }),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/guides/${created.guide.id}/edit`);
      });
      await screen.findByRole('header', { name: 'Edit guide' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to guide' }),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
      });
      expect(
        await screen.findByRole('header', { name: 'Amigurumi Basics' }),
      ).toBeOnTheScreen();

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to guides' }),
      );
      await expectLibrary(result);
    });

    it('G3: Back to guides from a deep-linked guide with nothing behind it lands on the library', async () => {
      const created = await seedGuide();

      const result = renderRouter(routes, {
        initialUrl: `/guides/${created.guide.id}`,
      });
      await result;

      await screen.findByRole('header', { name: 'Amigurumi Basics' });
      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to guides' }),
      );

      await expectLibrary(result);
    });

    it('G4: Back to guide from a deep-linked guide editor lands on that guide, not the library', async () => {
      const created = await seedGuide([
        { instruction: 'Make a magic ring', origin: 'user' },
      ]);

      const result = renderRouter(routes, {
        initialUrl: `/guides/${created.guide.id}/edit`,
      });
      await result;

      await screen.findByRole('header', { name: 'Edit guide' });
      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to guide' }),
      );

      // Red on the old pair for two independent reasons: `back()` landed
      // `/dictionary`, and its fallback branch named `/guides`.
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/guides/${created.guide.id}`);
      });
      expect(
        await screen.findByRole('header', { name: 'Amigurumi Basics' }),
      ).toBeOnTheScreen();
    });

    it('G5: Back to guides from the import screen lands on the library', async () => {
      await seedGuide();

      const result = renderRouter(routes, { initialUrl: '/guides' });
      await result;

      await fireEvent.press(
        await screen.findByRole('button', { name: 'Import from YouTube' }),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe('/guides/import');
      });
      await screen.findByLabelText('YouTube link');

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to guides' }),
      );

      await expectLibrary(result);
    });
  });
});
