import { within } from '@testing-library/react-native';
import {
  act,
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';

import type { PatternSummary } from '@/data/contracts/patternRepository';
import { createAppDatabase } from '@/platform/database/createAppDatabase';

import { F2, F4 } from './support/pastedPatternFixtures';

const routes = 'src/app';

function libraryTitles(): readonly string[] {
  return (
    screen.getByTestId('pattern-results').props.data as readonly PatternSummary[]
  ).map((pattern) => pattern.title);
}

describe('patterns navigation', () => {
  it('creates a pattern, lands on the viewer, and shows it above the bundled starters', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    // The composition root seeds the bundled starters, so a fresh install is
    // never empty and "Create your first pattern" (which lives only in the
    // list's empty component) is not on screen. The always-present "New
    // pattern" action is the way in.
    expect(await screen.findByLabelText(/^Practice Swatch/)).toBeOnTheScreen();
    expect(
      screen.queryByRole('button', { name: 'Create your first pattern' }),
    ).not.toBeOnTheScreen();

    await fireEvent.press(
      await screen.findByRole('button', { name: 'New pattern' }),
    );

    await screen.findByRole('header', { name: 'New pattern' });
    await fireEvent.changeText(
      screen.getByLabelText('Pattern title'),
      'Meadow Wrap',
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Create pattern' }),
    );

    // Creating replaces the route with the working viewer (Journey B), not the
    // editor: the pattern title is the viewer header and there is no editor.
    await screen.findByRole('header', { name: 'Meadow Wrap' });
    expect(
      screen.queryByRole('header', { name: 'Edit pattern' }),
    ).not.toBeOnTheScreen();

    // Return to the library through the Patterns tab and confirm the focus
    // reload surfaces the newly created pattern.
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(await screen.findByLabelText('Meadow Wrap')).toBeOnTheScreen();
    // Recency puts the maker's brand-new pattern above every bundled starter.
    expect(libraryTitles()).toStrictEqual([
      'Meadow Wrap',
      'Practice Swatch',
      'Cotton Dishcloth',
      'Ridged Coaster',
      'Granny Square',
      'Ribbed Headband',
      'Simple Scarf',
    ]);
  });

  it('opens the viewer for a chosen library row', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPattern({
      title: 'Sky Scarf',
      steps: ['Chain 20'],
    });

    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));

    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
    });
    // The viewer, not the editor: the pattern title is the header and the step
    // renders with its viewer status label.
    expect(
      await screen.findByRole('header', { name: 'Sky Scarf' }),
    ).toBeOnTheScreen();
    expect(
      screen.getByLabelText('Step 1 of 1, current step: Chain 20'),
    ).toBeOnTheScreen();
    expect(
      screen.queryByRole('header', { name: 'Edit pattern' }),
    ).not.toBeOnTheScreen();
  });

  it('renders the pattern route as one scroll surface, chrome included (issue #56)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPattern({
      title: 'Sky Scarf',
      steps: ['Chain 20', 'Single crochet across'],
    });

    const result = renderRouter(routes, {
      initialUrl: `/patterns/${created.pattern.id}`,
    });
    await result;

    // On the REAL navigation path — which the isolated screen suite cannot see —
    // the counter and the title scroll with the steps. What this case catches is
    // chrome re-pinned ABOVE the list at the route level: that moves the title
    // and counter back out of `pattern-steps`, and the queries below fail.
    // It does NOT catch a route-level `ScrollView` wrapped around the whole
    // route — the counter and the title would still be inside `pattern-steps`,
    // so every query below would still pass. A `FlatList` nested in a
    // `ScrollView` is a separate defect (architecture §10) that no containment
    // assertion can see.
    await screen.findByTestId('pattern-steps');
    // The counter resolves a tick after the pattern, so wait for it and re-read
    // the list each attempt rather than holding a node from an earlier render.
    await waitFor(() => {
      expect(
        within(screen.getByTestId('pattern-steps')).getByLabelText(
          'Increase Rows',
        ),
      ).toBeOnTheScreen();
    });
    expect(
      within(screen.getByTestId('pattern-steps')).getByRole('header', {
        name: 'Sky Scarf',
      }),
    ).toBeOnTheScreen();
  });

  it('opens the editor from the viewer via Edit pattern', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPattern({
      title: 'Sky Scarf',
      steps: ['Chain 20'],
    });

    const result = renderRouter(routes, {
      initialUrl: `/patterns/${created.pattern.id}`,
    });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );

    await waitFor(() => {
      expect(result.getPathname()).toBe(
        `/patterns/${created.pattern.id}/edit`,
      );
    });
    expect(
      await screen.findByRole('header', { name: 'Edit pattern' }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Step 1 of 1: Chain 20')).toBeOnTheScreen();
  });

  it('shows the viewer the editor’s section order after a round trip (issue #82)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPattern({
      title: 'Sky Scarf',
      steps: ['Chain 20', 'Turn'],
    });

    const result = renderRouter(routes, {
      initialUrl: `/patterns/${created.pattern.id}`,
    });
    await result;
    expect(
      await screen.findByLabelText('Step 1 of 2, current step: Chain 20'),
    ).toBeOnTheScreen();

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

    // Add Body, give it a step, move Turn down across the boundary into
    // it, then move the whole section above Steps.
    await fireEvent.changeText(screen.getByLabelText('New section name'), 'Body');
    await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));
    await screen.findByRole('header', { name: 'Section 2 of 2: Body' });
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction for section 2'),
      'Edge',
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Add step to section 2' }),
    );
    await screen.findByLabelText('Step 3 of 3: Edge');
    await fireEvent.press(screen.getByRole('button', { name: 'Move step 2 down' }));
    await screen.findByText('Step 2 moved to Body.');
    await fireEvent.press(
      screen.getByRole('button', { name: 'Move section 2 up' }),
    );
    await screen.findByRole('header', { name: 'Section 1 of 2: Body' });

    // Back to the already-mounted viewer through the library (the editor's own
    // back control is #73's), so the viewer's focus re-read is what is tested.
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
    });

    // The viewer reads the steps in reading order, numbered across the
    // pattern, with the sections' headings above them (issue #86).
    expect(
      await screen.findByLabelText('Step 1 of 3, current step: Turn'),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Step 2 of 3, to do: Edge')).toBeOnTheScreen();
    expect(
      screen.getByLabelText('Step 3 of 3, to do: Chain 20'),
    ).toBeOnTheScreen();
    // Scoped to the viewer's list: the editor is still mounted and uses the
    // same heading labels.
    const viewerList = screen.getByTestId('pattern-steps');
    expect(
      within(viewerList).getByRole('header', { name: 'Section 1 of 2: Body' }),
    ).toBeOnTheScreen();
    expect(
      within(viewerList).getByRole('header', { name: 'Section 2 of 2: Steps' }),
    ).toBeOnTheScreen();
  });

  it('shows a section renamed in the editor as the viewer\'s heading on return (issue #86)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPatternWithSections({
      title: 'Sky Scarf',
      sections: [
        { title: 'Head', steps: ['Chain 20'] },
        { title: 'Legs (Make 4)', steps: ['Turn'] },
      ],
    });

    const result = renderRouter(routes, {
      initialUrl: `/patterns/${created.pattern.id}`,
    });
    await result;
    await screen.findByLabelText('Step 1 of 2, current step: Chain 20');

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await screen.findByRole('header', { name: 'Section 2 of 2: Legs (Make 4)' });
    await fireEvent.press(
      screen.getByRole('button', { name: 'Rename section 2' }),
    );
    await fireEvent.changeText(screen.getByLabelText('Section 2 name'), 'Legs');
    await fireEvent.press(
      screen.getByRole('button', { name: 'Save section 2 name' }),
    );
    await screen.findByRole('header', { name: 'Section 2 of 2: Legs' });

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
    });

    await waitFor(() => {
      expect(
        within(screen.getByTestId('pattern-steps')).getByRole('header', {
          name: 'Section 2 of 2: Legs',
        }),
      ).toBeOnTheScreen();
    });
    expect(
      within(screen.getByTestId('pattern-steps')).queryByRole('header', {
        name: 'Section 2 of 2: Legs (Make 4)',
      }),
    ).not.toBeOnTheScreen();
  });

  // Fix loop 1 (verify blocker 1), reached through the editor: deleting the
  // only step of the first section leaves [H Head, H Legs, Step 1, Step 2]
  // with step 1 current. The first step of the pattern must not scroll the
  // viewer on its next content-size change; before the fix it asked for index
  // 1 (Legs' heading), past the title and the counter.
  it('does not scroll to the first step of a pattern after the editor empties its first section (issue #86)', async () => {
    const { FlatList } = jest.requireActual<typeof import('react-native')>(
      'react-native',
    );
    const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPatternWithSections({
      title: 'Sky Scarf',
      sections: [
        { title: 'Head', steps: ['Chain 20'] },
        { title: 'Legs', steps: ['Turn', 'Edge'] },
      ],
    });

    const result = renderRouter(routes, {
      initialUrl: `/patterns/${created.pattern.id}`,
    });
    await result;
    await screen.findByLabelText('Step 1 of 3, current step: Chain 20');

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await screen.findByRole('header', { name: 'Section 1 of 2: Head' });
    await fireEvent.press(screen.getByRole('button', { name: 'Delete step 1' }));
    await screen.findByLabelText('Step 1 of 2: Turn');

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
    });
    expect(
      await screen.findByLabelText('Step 1 of 2, current step: Turn'),
    ).toBeOnTheScreen();
    const list = screen.getByTestId('pattern-steps');
    expect(
      within(list).getByRole('header', { name: 'Section 1 of 2: Head' }),
    ).toBeOnTheScreen();

    // One content-size change delivered synchronously, then the deferred task
    // (`renderRouter` installs Jest's fake timers, so the task is run, not
    // awaited).
    await act(() => {
      list.props.onContentSizeChange(390, 3000);
    });
    await act(() => {
      jest.runOnlyPendingTimers();
    });

    expect(scrollToIndex).not.toHaveBeenCalled();
    scrollToIndex.mockRestore();
  });

  // The build skill's leave-by-tab-bar rule: the viewer stays mounted across
  // a tab-bar leave, so its headings must follow the record it now shows —
  // another record on the same route, then the first one again.
  it('shows the headings for the record it shows after leaving by the tab bar (issue #86)', async () => {
    const database = await createAppDatabase();
    const sectioned = database.repositories.patterns.createPatternWithSections({
      title: 'Little Frog',
      sections: [
        { title: 'Head', steps: ['Rnd 1'] },
        { title: 'Body', steps: ['Rnd 2'] },
      ],
    });
    const plain = database.repositories.patterns.createPattern({
      title: 'Sky Scarf',
      steps: ['Chain 20', 'Turn'],
    });

    const result = renderRouter(routes, {
      initialUrl: `/patterns/${sectioned.pattern.id}`,
    });
    await result;
    await screen.findByLabelText('Step 1 of 2, current step: Rnd 1');
    expect(
      within(screen.getByTestId('pattern-steps')).getByRole('header', {
        name: 'Section 2 of 2: Body',
      }),
    ).toBeOnTheScreen();

    // Leave by the tab bar, open another record on the same route.
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${plain.pattern.id}`);
    });
    await screen.findByLabelText('Step 1 of 2, current step: Chain 20');
    expect(
      within(screen.getByTestId('pattern-steps')).queryAllByRole('header', {
        name: /^Section /,
      }),
    ).toHaveLength(0);

    // And back to the first record: its headings again.
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByLabelText('Little Frog'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${sectioned.pattern.id}`);
    });
    await screen.findByLabelText('Step 1 of 2, current step: Rnd 1');
    expect(
      within(screen.getByTestId('pattern-steps')).getByRole('header', {
        name: 'Section 1 of 2: Head',
      }),
    ).toBeOnTheScreen();
  });

  // Issue #100, R1 — the build skill's leave-by-tab-bar rule for state a screen
  // holds while focused: the restore's hops and its stalled count live in refs
  // for one mount. A restore part-way down one pattern must not leak into
  // another record on the same route, and the first record must restore from
  // scratch when it is opened again.
  it('restores each long pattern to its own far step across a tab-bar leave mid-restore (issue #100)', async () => {
    const { FlatList, VirtualizedList } = jest.requireActual<
      typeof import('react-native')
    >('react-native');
    const scrollToIndex = jest.spyOn(FlatList.prototype, 'scrollToIndex');
    // A recording no-op: the offset ASKED for is the assertion, and the test
    // fires the scroll event a real hop would produce.
    const scrollToOffset = jest
      .spyOn(VirtualizedList.prototype, 'scrollToOffset')
      .mockImplementation(() => {});
    const HEADER_HEIGHT = 200;
    const ROW_HEIGHT = 80;
    const VIEWPORT_HEIGHT = 844;
    const y = (index: number): number => HEADER_HEIGHT + index * ROW_HEIGHT;

    const database = await createAppDatabase();
    const createLong = (title: string, currentIndex: number): string => {
      const created = database.repositories.patterns.createPattern({
        title,
        steps: Array.from({ length: 300 }, (_, index) => `Row ${index + 1}`),
      });
      database.repositories.progress.setActiveStep(
        created.pattern.id,
        created.steps[currentIndex]?.id ?? null,
      );

      return created.pattern.id;
    };
    const first = createLong('Long Blanket A', 150);
    const second = createLong('Long Blanket B', 200);

    type Node = ReturnType<typeof screen.getByTestId>;
    /** Each mounted cell with its list index, read from its "Row N" text. */
    const renderedCells = (): { cell: Node; index: number }[] => {
      const cells: { cell: Node; index: number }[] = [];
      const textOf = (node: Node): string[] =>
        node.children.flatMap((child) =>
          typeof child === 'string' ? [child] : textOf(child),
        );
      const collect = (node: Node): void => {
        if (
          node.type === 'View' &&
          typeof node.props.onLayout === 'function' &&
          typeof node.props.onFocusCapture === 'function'
        ) {
          const row = textOf(node)
            .map((text) => /^Row (\d+)$/.exec(text))
            .find((match) => match !== null);
          if (!row) {
            throw new Error('A rendered cell carries no "Row N" text');
          }
          cells.push({ cell: node, index: Number(row[1]) - 1 });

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
    const highestRendered = (): number =>
      Math.max(-1, ...renderedCells().map(({ index }) => index));

    let timeStamp = 0;
    /**
     * One fill batch as one JS entry (content size, list layout, every cell's
     * layout), the deferred attempt and any window update run as fake timers,
     * then the scroll event for any scroll it asked for (plan O2).
     */
    const round = async (): Promise<boolean> => {
      const list = screen.getByTestId('pattern-steps');
      const before = highestRendered();
      const scrollsBefore = scrollToOffset.mock.calls.length;
      const cells = renderedCells();
      const length = y(before + 1);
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
              layout: { x: 0, y: y(index), width: 390, height: ROW_HEIGHT },
            },
          });
        }
      });
      await act(() => {
        jest.runOnlyPendingTimers();
      });
      const scrolled = scrollToOffset.mock.calls.length > scrollsBefore;
      if (scrolled) {
        timeStamp += 16;
        const offset = scrollToOffset.mock.calls.at(-1)?.[0].offset ?? 0;
        await act(() => {
          screen.getByTestId('pattern-steps').props.onScroll({
            nativeEvent: {
              contentInset: { top: 0, left: 0, bottom: 0, right: 0 },
              contentOffset: { x: 0, y: offset },
              contentSize: { width: 390, height: length },
              layoutMeasurement: { width: 390, height: VIEWPORT_HEIGHT },
              zoomScale: 1,
            },
            timeStamp,
          });
        });
        await act(() => {
          jest.runOnlyPendingTimers();
        });
      }

      return scrolled || highestRendered() > before;
    };
    const drive = async (): Promise<void> => {
      let idle = 0;
      for (let rounds = 0; idle < 2; rounds += 1) {
        expect(rounds).toBeLessThan(120);
        idle = (await round()) ? 0 : idle + 1;
      }
    };
    const openFromLibrary = async (title: string, id: string): Promise<void> => {
      await fireEvent.press(await screen.findByLabelText(title));
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/patterns/${id}`);
      });
      await screen.findByRole('header', { name: title });
    };

    const result = renderRouter(routes, { initialUrl: '/patterns' });
    await result;

    // A: one round, so the restore is part-way — the first attempt failed and
    // hopped to row 9 at the bottom of the viewport.
    await openFromLibrary('Long Blanket A', first);
    await round();
    expect(scrollToIndex.mock.calls.map(([params]) => params)).toEqual([
      { animated: false, index: 150, viewPosition: 0 },
      { animated: false, index: 9, viewPosition: 1 },
    ]);
    expect(scrollToOffset).toHaveBeenLastCalledWith({
      animated: false,
      offset: y(9) + ROW_HEIGHT - VIEWPORT_HEIGHT,
    });

    // Leave by the tab bar, open B on the same route: B lands on its own step,
    // and nothing of A's restore runs after B opened.
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await openFromLibrary('Long Blanket B', second);
    const callsAtSecond = scrollToIndex.mock.calls.length;
    await drive();
    const secondCalls = scrollToIndex.mock.calls
      .slice(callsAtSecond)
      .map(([params]) => params);
    expect(secondCalls.some((params) => params.index === 150)).toBe(false);
    expect(secondCalls.at(-1)).toEqual({
      animated: false,
      index: 200,
      viewPosition: 0,
    });
    expect(scrollToOffset).toHaveBeenLastCalledWith({
      animated: false,
      offset: y(200),
    });

    // And back to A: a fresh mount by key (#91), so it restores from scratch
    // and lands on its own step.
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await openFromLibrary('Long Blanket A', first);
    const callsAtReturn = scrollToIndex.mock.calls.length;
    await drive();
    const returnCalls = scrollToIndex.mock.calls
      .slice(callsAtReturn)
      .map(([params]) => params);
    expect(returnCalls[0]).toEqual({
      animated: false,
      index: 150,
      viewPosition: 0,
    });
    expect(returnCalls.some((params) => params.index === 200)).toBe(false);
    expect(returnCalls.at(-1)).toEqual({
      animated: false,
      index: 150,
      viewPosition: 0,
    });
    expect(scrollToOffset).toHaveBeenLastCalledWith({
      animated: false,
      offset: y(150),
    });

    scrollToIndex.mockRestore();
    scrollToOffset.mockRestore();
  }, 120_000);

  it('drops the viewer\'s headings when the editor ungroups back to one section (issue #86)', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPatternWithSections({
      title: 'Sky Scarf',
      sections: [
        { title: 'Head', steps: ['Chain 20'] },
        { title: 'Body', steps: ['Turn'] },
      ],
    });

    const result = renderRouter(routes, {
      initialUrl: `/patterns/${created.pattern.id}`,
    });
    await result;
    await screen.findByLabelText('Step 1 of 2, current step: Chain 20');
    expect(
      within(screen.getByTestId('pattern-steps')).getByRole('header', {
        name: 'Section 2 of 2: Body',
      }),
    ).toBeOnTheScreen();

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit pattern' }),
    );
    await screen.findByRole('header', { name: 'Section 2 of 2: Body' });
    await fireEvent.press(
      screen.getByRole('button', { name: 'Ungroup section 2' }),
    );
    await screen.findByRole('header', { name: 'Section 1 of 1: Head' });

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
    });

    // One section again: no heading at all, and the same two steps.
    await waitFor(() => {
      expect(
        within(screen.getByTestId('pattern-steps')).queryAllByRole('header', {
          name: /^Section /,
        }),
      ).toHaveLength(0);
    });
    expect(
      screen.getByLabelText('Step 1 of 2, current step: Chain 20'),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Step 2 of 2, to do: Turn')).toBeOnTheScreen();
  });

  it('resolves /patterns/new to create mode, not an editor for a pattern named new', async () => {
    await renderRouter(routes, { initialUrl: '/patterns/new' });

    expect(
      await screen.findByRole('header', { name: 'New pattern' }),
    ).toBeOnTheScreen();
    // A wrong route precedence would open [patternId] with patternId "new",
    // look it up, find nothing, and show the missing-pattern card instead.
    expect(
      screen.queryByRole('header', { name: 'This pattern is no longer here' }),
    ).not.toBeOnTheScreen();
    expect(
      screen.queryByRole('header', { name: 'Edit pattern' }),
    ).not.toBeOnTheScreen();
  });

  it('never grows a fourth tab for a patterns child route', async () => {
    await renderRouter(routes, { initialUrl: '/patterns/new' });

    expect(
      await screen.findByRole('header', { name: 'New pattern' }),
    ).toBeOnTheScreen();
    expect(
      screen.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel),
    ).toStrictEqual(['Stitches', 'Patterns', 'Guides']);
  });

  // Issue #73 — every back control navigates to its route's parent, from every
  // arrival. This navigator is one flat `Tabs` whose `TabRouter` defaults to
  // `backBehavior: 'firstRoute'`, so `router.back()` resolved to the first
  // declared tab (Stitches) from everywhere. Three different arrival histories —
  // a library push, a deep link with nothing behind it, and the post-create
  // `replace` landing — must all produce the same landing (architecture §10).
  describe('back controls (issue #73)', () => {
    async function expectLibrary(result: { getPathname(): string }) {
      await waitFor(() => {
        expect(result.getPathname()).toBe('/patterns');
      });
      // The pathname alone would pass if the route changed but the library did
      // not focus, so the library's own header must be on screen too.
      expect(
        await screen.findByRole('header', { name: 'Patterns' }),
      ).toBeOnTheScreen();
    }

    it('P1: Back to patterns from a viewer opened from its library row lands on the library', async () => {
      const database = await createAppDatabase();
      const created = database.repositories.patterns.createPattern({
        title: 'Sky Scarf',
        steps: ['Chain 20'],
      });

      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;

      await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
      });
      await screen.findByRole('header', { name: 'Sky Scarf' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to patterns' }),
      );

      await expectLibrary(result);
      expect(await screen.findByLabelText('Sky Scarf')).toBeOnTheScreen();
    });

    it('P2: Back to pattern from the editor lands on that viewer, then Back to patterns lands on the library', async () => {
      const database = await createAppDatabase();
      const created = database.repositories.patterns.createPattern({
        title: 'Sky Scarf',
        steps: ['Chain 20'],
      });

      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;

      await fireEvent.press(await screen.findByLabelText('Sky Scarf'));
      await fireEvent.press(
        await screen.findByRole('button', { name: 'Edit pattern' }),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe(
          `/patterns/${created.pattern.id}/edit`,
        );
      });
      await screen.findByRole('header', { name: 'Edit pattern' });

      // The editor names its parent — the pattern — not the library.
      expect(
        screen.queryByRole('button', { name: 'Back to patterns' }),
      ).not.toBeOnTheScreen();
      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to pattern' }),
      );

      await waitFor(() => {
        expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
      });
      expect(
        await screen.findByRole('header', { name: 'Sky Scarf' }),
      ).toBeOnTheScreen();

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to patterns' }),
      );
      await expectLibrary(result);
    });

    it('P3: Back to patterns from a deep-linked viewer with nothing behind it lands on the library', async () => {
      const database = await createAppDatabase();
      const created = database.repositories.patterns.createPattern({
        title: 'Sky Scarf',
        steps: ['Chain 20'],
      });

      const result = renderRouter(routes, {
        initialUrl: `/patterns/${created.pattern.id}`,
      });
      await result;

      await screen.findByRole('header', { name: 'Sky Scarf' });
      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to patterns' }),
      );

      await expectLibrary(result);
    });

    it('P4: Back to patterns after the post-create replace landing lands on the library, with the new pattern listed', async () => {
      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;

      await fireEvent.press(
        await screen.findByRole('button', { name: 'New pattern' }),
      );
      await screen.findByRole('header', { name: 'New pattern' });
      await fireEvent.changeText(
        screen.getByLabelText('Pattern title'),
        'Meadow Wrap',
      );
      await fireEvent.press(
        screen.getByRole('button', { name: 'Create pattern' }),
      );
      await screen.findByRole('header', { name: 'Meadow Wrap' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to patterns' }),
      );

      // Not `/patterns/new` (where a history-reading back would land after the
      // replace), and not `/dictionary` (where `firstRoute` lands).
      await expectLibrary(result);
      expect(await screen.findByLabelText('Meadow Wrap')).toBeOnTheScreen();
    });

    it('P5: Back to patterns from /patterns/new without creating lands on the library and writes nothing', async () => {
      const database = await createAppDatabase();
      const before = database.repositories.patterns.listPatterns().length;

      const result = renderRouter(routes, { initialUrl: '/patterns' });
      await result;

      await fireEvent.press(
        await screen.findByRole('button', { name: 'New pattern' }),
      );
      await waitFor(() => {
        expect(result.getPathname()).toBe('/patterns/new');
      });
      await screen.findByRole('header', { name: 'New pattern' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to patterns' }),
      );

      await expectLibrary(result);
      expect(database.repositories.patterns.listPatterns()).toHaveLength(before);
    });

    // The pattern editor's deep link, which G4 covers for the guide editor and
    // nothing covered here (PR #88 first verify's coverage gap, carried by the
    // #73 retro). With nothing behind it, its parent is still that pattern.
    it('P6: Back to pattern from a deep-linked pattern editor lands on that viewer, not the library', async () => {
      const database = await createAppDatabase();
      const created = database.repositories.patterns.createPattern({
        title: 'Sky Scarf',
        steps: ['Chain 20'],
      });

      const result = renderRouter(routes, {
        initialUrl: `/patterns/${created.pattern.id}/edit`,
      });
      await result;

      await screen.findByRole('header', { name: 'Edit pattern' });
      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to pattern' }),
      );

      await waitFor(() => {
        expect(result.getPathname()).toBe(`/patterns/${created.pattern.id}`);
      });
      expect(
        await screen.findByRole('header', { name: 'Sky Scarf' }),
      ).toBeOnTheScreen();
    });
  });
});

/**
 * Issue #93 on the real router. `/patterns/paste` is a hidden `Tabs` screen, so
 * it stays mounted after the first visit: these are the revisit scenarios the
 * isolated screen suite cannot see (it mounts once, with focus mocked). The
 * product call (plan §3.4, P5): a successful save leaves the screen empty for
 * the next visit; an abandoned, unsaved draft survives leaving and returning
 * within the session.
 */
describe('paste a pattern (issue #93)', () => {
  async function openPasteFromNewPattern(result: { getPathname(): string }) {
    await fireEvent.press(await screen.findByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'New pattern' }),
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Paste a pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/paste');
    });
    await screen.findByRole('header', { name: 'Paste a pattern' });
  }

  it('New pattern → Paste a pattern → review → save lands on the new pattern in the viewer', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Paste a pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/paste');
    });
    await fireEvent.changeText(
      await screen.findByLabelText('Pasted pattern text'),
      F4,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await screen.findByRole('header', { name: 'Section 2 of 4: Eyes (make 2)' });
    await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

    const database = await createAppDatabase();
    const saved = database.repositories.patterns.listPatterns()[0];
    expect(saved?.title).toBe('Little Frog');
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${saved?.id}`);
    });
    expect(
      await screen.findByLabelText('Step 1 of 9, current step: Rnd 1: 6 sc in MR (6)'),
    ).toBeOnTheScreen();
    expect(screen.getByText('0 of 9 steps done')).toBeOnTheScreen();
    // Issue #86: the viewer shows the paste's sections as headings. Items 0-9
    // are rendered on open: Head (0), 4 steps, Eyes (5), 3 steps, Legs (9).
    const viewerList = screen.getByTestId('pattern-steps');
    for (const heading of [
      'Section 1 of 4: Head',
      'Section 2 of 4: Eyes (make 2)',
      'Section 3 of 4: Legs (Make 4)',
    ]) {
      expect(
        within(viewerList).getByRole('header', { name: heading }),
      ).toBeOnTheScreen();
    }
    expect(
      database.repositories.patterns
        .getPatternWithSteps(saved?.id ?? '')
        ?.sections.map((section) => section.title),
    ).toStrictEqual(['Head', 'Eyes (make 2)', 'Legs (Make 4)', 'Assembly']);
  });

  it('after a save, the next visit is an empty paste with no review (reset on save)', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns/paste' });
    await result;

    await fireEvent.changeText(
      await screen.findByLabelText('Pasted pattern text'),
      F2,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Save pattern' }),
    );
    await screen.findByRole('header', { name: 'Simple Granny Square Coaster' });

    await openPasteFromNewPattern(result);

    expect(screen.getByLabelText('Pasted pattern text').props.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Save pattern' })).not.toBeOnTheScreen();
    expect(screen.queryByText('Found 4 steps.')).not.toBeOnTheScreen();
  });

  it('a second paste in the same session reviews and saves too (verify S1)', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns/paste' });
    await result;

    await fireEvent.changeText(await screen.findByLabelText('Pasted pattern text'), F2);
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Save pattern' }));
    await screen.findByRole('header', { name: 'Simple Granny Square Coaster' });

    await openPasteFromNewPattern(result);
    await fireEvent.changeText(screen.getByLabelText('Pasted pattern text'), F4);
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Save pattern' }));

    const database = await createAppDatabase();
    const saved = database.repositories.patterns
      .listPatterns()
      .find((pattern) => pattern.title === 'Little Frog');
    expect(saved).toBeDefined();
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${saved?.id}`);
    });
  });

  it('keeps an abandoned, edited draft across a tab switch', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns/paste' });
    await result;

    await fireEvent.changeText(
      await screen.findByLabelText('Pasted pattern text'),
      F4,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Edit step 2' }),
    );
    await fireEvent.changeText(screen.getByLabelText('Edit step 2'), 'Rnd 2: inc x6 (12)');
    await fireEvent.press(screen.getByRole('button', { name: 'Save step 2' }));
    await screen.findByLabelText('Step 2 of 9: Rnd 2: inc x6 (12)');

    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });

    await openPasteFromNewPattern(result);

    expect(
      screen.getByLabelText('Step 2 of 9: Rnd 2: inc x6 (12)'),
    ).toBeOnTheScreen();
    const database = await createAppDatabase();
    expect(
      database.repositories.patterns.listPatterns().map((pattern) => pattern.title),
    ).not.toContain('Little Frog');
  });

  it('Back to new pattern lands on the New pattern form, writing nothing', async () => {
    const database = await createAppDatabase();
    const before = database.repositories.patterns.listPatterns().length;
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;

    await fireEvent.press(
      await screen.findByRole('button', { name: 'Paste a pattern' }),
    );
    await fireEvent.changeText(
      await screen.findByLabelText('Pasted pattern text'),
      F4,
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Back to new pattern' }),
    );

    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });
    expect(
      await screen.findByRole('header', { name: 'New pattern' }),
    ).toBeOnTheScreen();
    expect(database.repositories.patterns.listPatterns()).toHaveLength(before);
  });
});
