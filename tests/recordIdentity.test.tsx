import { act } from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';

import { createAppDatabase } from '@/platform/database/createAppDatabase';

/**
 * Issue #91: a screen always shows the record it was opened for.
 *
 * Every route is a flat, hidden `Tabs` screen that stays mounted, and opening
 * pattern B after pattern A rewrites the *same* route's params rather than
 * mounting a new screen. Each dynamic route therefore renders its screen keyed
 * on its param (architecture §10), so B is a fresh instance with none of A's
 * drafts, open dialogs or staged reviews. A React `key` is invisible to RNTL, so
 * every case here asserts behaviour on the real router: what B shows, and what
 * Save/Add/Confirm on B writes.
 *
 * "Leave" is a tab-bar press, then a navigation to B (what a library row does).
 * "Params-only" is a navigation to B while A's screen is focused — no blur —
 * which is what an incoming `mellowmaker://` deep link does.
 *
 * Owner decision (Q1 = a, issue #91): an unsaved edit is kept while the maker is
 * away from the *same* record, and is gone once another record was opened on
 * that screen; it never appears on another record.
 */

const routes = 'src/app';

// Real-router suites pay for transforming the route tree on their first case;
// see `systemBackNavigation.test.tsx` for why one overrun reddens the file.
jest.setTimeout(30_000);

type Seeded = Awaited<ReturnType<typeof seed>>;

async function seed() {
  const database = await createAppDatabase();
  const { patterns, guides, counters } = database.repositories;
  const alpha = patterns.createPattern({
    title: 'Alpha',
    notes: 'alpha notes',
    steps: ['A1', 'A2', 'A3'],
  }).pattern.id;
  const bravo = patterns.createPattern({
    title: 'Bravo',
    notes: 'bravo notes',
    steps: ['B1', 'B2'],
  }).pattern.id;
  const guideAlpha = guides.saveImportedGuide({
    guide: {
      videoId: 'dQw4w9WgXcQ',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'Guide Alpha',
    },
    steps: [{ instruction: 'GA1', origin: 'user' }],
  }).guide.id;
  const guideBravo = guides.saveImportedGuide({
    guide: {
      videoId: 'M7lc1UVf-VE',
      sourceUrl: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
      title: 'Guide Bravo',
    },
    steps: [{ instruction: 'GB1', origin: 'user' }],
  }).guide.id;
  // B's counters start at 7, so a Reset confirmed on the wrong record shows.
  const bravoCounter = counters.getOrCreatePrimaryCounter({
    kind: 'pattern',
    id: bravo,
  });
  counters.adjustCounter(bravoCounter.id, 7);
  const guideBravoCounter = counters.getOrCreatePrimaryCounter({
    kind: 'guide',
    id: guideBravo,
  });
  counters.adjustCounter(guideBravoCounter.id, 7);

  return { database, alpha, bravo, guideAlpha, guideBravo };
}

function pattern(seeded: Seeded, id: string) {
  return seeded.database.repositories.patterns.getPatternWithSteps(id);
}

function counterLabel(seeded: Seeded, kind: 'pattern' | 'guide', id: string) {
  return seeded.database.repositories.counters.getOrCreatePrimaryCounter({
    kind,
    id,
  }).label;
}

/**
 * Lets every queued load land. Loads run in a (faked) microtask after their
 * effect, and a working view's counter only mounts once the view itself is
 * ready, so the reads cascade: one timer advance per level, each in its own
 * `act` so React commits the level before the next one is queued.
 */
async function settle(): Promise<void> {
  for (let level = 0; level < 4; level += 1) {
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
  }
}

async function navigate(
  result: ReturnType<typeof renderRouter>,
  href: string,
): Promise<void> {
  await act(async () => {
    router.navigate(href as never);
  });
  await waitFor(() => {
    expect(result.getPathname()).toBe(href);
  });
}

async function pressTab(
  result: ReturnType<typeof renderRouter>,
  name: 'Patterns' | 'Guides' | 'Stitches',
  pathname: string,
): Promise<void> {
  await fireEvent.press(screen.getByRole('tab', { name }));
  await waitFor(() => {
    expect(result.getPathname()).toBe(pathname);
  });
}

async function expectTitleField(label: string, value: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByLabelText(label)).toHaveDisplayValue(value);
  });
}

describe('pattern editor: shows the pattern it was opened for', () => {
  it("T-E1: after leaving A's editor, B's editor shows B and Save details writes B's own values", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.bravo}/edit`);

    await expectTitleField('Pattern title', 'Bravo');
    expect(screen.getByLabelText('Pattern notes')).toHaveDisplayValue(
      'bravo notes',
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));

    expect(pattern(seeded, seeded.bravo)?.pattern).toMatchObject({
      title: 'Bravo',
      notes: 'bravo notes',
    });
    expect(pattern(seeded, seeded.alpha)?.pattern).toMatchObject({
      title: 'Alpha',
      notes: 'alpha notes',
    });
  });

  it("T-E1p: a params-only navigation from A's editor to B's shows B and saves B's own values", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');

    await navigate(result, `/patterns/${seeded.bravo}/edit`);

    await expectTitleField('Pattern title', 'Bravo');
    expect(screen.getByLabelText('Pattern notes')).toHaveDisplayValue(
      'bravo notes',
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));

    expect(pattern(seeded, seeded.bravo)?.pattern).toMatchObject({
      title: 'Bravo',
      notes: 'bravo notes',
    });
    expect(pattern(seeded, seeded.alpha)?.pattern.title).toBe('Alpha');
  });

  it('T-E2: a step add, move and delete on the same pattern keep a typed, unsaved title and notes', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');

    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Alpha typed');
    await fireEvent.changeText(screen.getByLabelText('Pattern notes'), 'typed notes');

    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'A4',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    await screen.findByLabelText(/^Step 4 of 4/);
    await fireEvent.press(screen.getByRole('button', { name: 'Move step 1 down' }));
    await waitFor(() => {
      expect(
        pattern(seeded, seeded.alpha)?.steps.map((step) => step.instruction),
      ).toStrictEqual(['A2', 'A1', 'A3', 'A4']);
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Delete step 4' }));
    await waitFor(() => {
      expect(pattern(seeded, seeded.alpha)?.steps).toHaveLength(3);
    });

    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('Alpha typed');
    expect(screen.getByLabelText('Pattern notes')).toHaveDisplayValue('typed notes');

    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));

    expect(pattern(seeded, seeded.alpha)?.pattern).toMatchObject({
      title: 'Alpha typed',
      notes: 'typed notes',
    });
  });

  it("T-E3: A's section status line and New section name draft do not reach B's editor", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');

    await fireEvent.changeText(screen.getByLabelText('New section name'), 'Body');
    await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));
    expect(await screen.findByText('Added section Body.')).toBeOnTheScreen();
    await fireEvent.changeText(
      screen.getByLabelText('New section name'),
      'Arms draft',
    );
    // An open section rename is already per-section (keyed by section id), so it
    // cannot reach B; held here as a regression check alongside the falsifiers.
    await fireEvent.press(screen.getByRole('button', { name: 'Rename section 1' }));
    await fireEvent.changeText(screen.getByLabelText('Section 1 name'), 'Renamed draft');

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.bravo}/edit`);
    await settle();

    // Asserted before the title, so each carrier is red on its own account.
    expect(screen.getByLabelText('New section name')).toHaveDisplayValue('');
    expect(screen.queryByText('Added section Body.')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('Bravo');
    expect(screen.queryByLabelText('Section name')).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Section 1 name')).not.toBeOnTheScreen();
    expect(pattern(seeded, seeded.bravo)?.sections).toHaveLength(1);
  });

  it("T-E3b: A's section status line alone does not reach B's editor (issue #91 retro: verify gap 5)", async () => {
    // T-E3 asserts the New section name draft first, so with the route key
    // removed it fails there and never reaches the status line. This case arms
    // only the status line, so that carrier is red on its own account.
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');

    await fireEvent.changeText(screen.getByLabelText('New section name'), 'Body');
    await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));
    expect(await screen.findByText('Added section Body.')).toBeOnTheScreen();

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.bravo}/edit`);
    await settle();

    expect(screen.queryByText('Added section Body.')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('Bravo');
  });

  it('T-E5: an unsaved title on A is still there when the maker leaves and returns to A (owner Q1 = a)', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');
    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Alpha typed');

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.alpha}/edit`);

    // The arrival re-read has landed and still did not re-seed the draft.
    await settle();
    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('Alpha typed');
    expect(pattern(seeded, seeded.alpha)?.pattern.title).toBe('Alpha');
  });

  it("T-E6: a draft typed on A is gone after B's editor was opened in between, and never written", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');
    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Alpha typed');

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.bravo}/edit`);
    await expectTitleField('Pattern title', 'Bravo');
    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.alpha}/edit`);

    await expectTitleField('Pattern title', 'Alpha');
    expect(pattern(seeded, seeded.alpha)?.pattern.title).toBe('Alpha');
    expect(pattern(seeded, seeded.bravo)?.pattern.title).toBe('Bravo');
  });

  it('T-E7: a deleted pattern reopened on its still-mounted editor reads as no longer here', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}/edit`,
    });
    await result;
    await expectTitleField('Pattern title', 'Alpha');

    await fireEvent.press(screen.getByRole('button', { name: 'Delete pattern' }));
    await fireEvent.press(
      screen.getByRole('button', { name: 'Yes, delete pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    expect(pattern(seeded, seeded.alpha)).toBeUndefined();

    await navigate(result, `/patterns/${seeded.alpha}/edit`);

    expect(
      await screen.findByRole('header', { name: 'This pattern is no longer here' }),
    ).toBeOnTheScreen();
    expect(
      screen.queryByRole('button', { name: 'Save details' }),
    ).not.toBeOnTheScreen();
  });
});

describe('guide editor: shows the guide it was opened for', () => {
  it("T-G1: after leaving A's editor, B's editor shows B and Save details keeps B", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${seeded.guideAlpha}/edit`,
    });
    await result;
    await expectTitleField('Guide title', 'Guide Alpha');

    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${seeded.guideBravo}/edit`);

    await expectTitleField('Guide title', 'Guide Bravo');
    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));

    const guides = seeded.database.repositories.guides;
    expect(guides.getGuideWithSteps(seeded.guideBravo)?.guide.title).toBe(
      'Guide Bravo',
    );
    expect(guides.getGuideWithSteps(seeded.guideAlpha)?.guide.title).toBe(
      'Guide Alpha',
    );
  });

  it("T-G2: A's step draft and staged paste review do not reach B's editor", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${seeded.guideAlpha}/edit`,
    });
    await result;
    await expectTitleField('Guide title', 'Guide Alpha');

    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'typed for alpha',
    );
    await fireEvent.changeText(
      screen.getByLabelText('Pasted YouTube chapters or transcript'),
      '0:00 Intro\n1:10 Magic ring\n2:20 Chain twelve',
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Review pasted steps' }),
    );
    expect(
      await screen.findByRole('button', { name: 'Add 3 steps' }),
    ).toBeOnTheScreen();

    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${seeded.guideBravo}/edit`);
    await settle();

    // Asserted before the title, so each carrier is red on its own account.
    expect(
      screen.queryByRole('button', { name: 'Add 3 steps' }),
    ).not.toBeOnTheScreen();
    expect(screen.getByLabelText('New step instruction')).toHaveDisplayValue('');
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue('Guide Bravo');
    expect(
      screen.getByLabelText('Pasted YouTube chapters or transcript'),
    ).toHaveDisplayValue('');
    expect(
      screen.queryByRole('button', { name: 'Add 3 steps' }),
    ).not.toBeOnTheScreen();
    expect(
      seeded.database.repositories.guides
        .getGuideWithSteps(seeded.guideBravo)
        ?.steps.map((step) => step.instruction),
    ).toStrictEqual(['GB1']);
  });

  it('T-G3: a step add and a return to the same guide keep a typed, unsaved title and notes (fix loop 1)', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${seeded.guideAlpha}/edit`,
    });
    await result;
    await expectTitleField('Guide title', 'Guide Alpha');

    await fireEvent.changeText(screen.getByLabelText('Guide title'), 'Alpha typed');
    await fireEvent.changeText(screen.getByLabelText('Guide notes'), 'typed notes');

    // A step mutation re-reads the guide.
    await fireEvent.changeText(screen.getByLabelText('New step instruction'), 'GA2');
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    await waitFor(() => {
      expect(
        seeded.database.repositories.guides.getGuideWithSteps(seeded.guideAlpha)
          ?.steps,
      ).toHaveLength(2);
    });
    await settle();
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue('Alpha typed');
    expect(screen.getByLabelText('Guide notes')).toHaveDisplayValue('typed notes');

    // Leaving by the tab bar and returning re-reads it on focus.
    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${seeded.guideAlpha}/edit`);
    await settle();
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue('Alpha typed');
    expect(screen.getByLabelText('Guide notes')).toHaveDisplayValue('typed notes');

    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));
    expect(
      seeded.database.repositories.guides.getGuideWithSteps(seeded.guideAlpha)
        ?.guide,
    ).toMatchObject({ title: 'Alpha typed', notes: 'typed notes' });
  });

  it('T-G4: a paste review staged on A is still offered when the maker returns to A (owner Q1 = a)', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${seeded.guideAlpha}/edit`,
    });
    await result;
    await expectTitleField('Guide title', 'Guide Alpha');

    await fireEvent.changeText(
      screen.getByLabelText('Pasted YouTube chapters or transcript'),
      '0:00 Intro\n1:10 Magic ring\n2:20 Chain twelve',
    );
    await fireEvent.press(
      screen.getByRole('button', { name: 'Review pasted steps' }),
    );
    await screen.findByRole('button', { name: 'Add 3 steps' });

    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${seeded.guideAlpha}/edit`);
    await settle();

    expect(screen.getByRole('button', { name: 'Add 3 steps' })).toBeOnTheScreen();
    expect(
      seeded.database.repositories.guides.getGuideWithSteps(seeded.guideAlpha)
        ?.steps,
    ).toHaveLength(1);
  });

  it('T-G5: a deleted guide reopened on its still-mounted editor reads as no longer here', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${seeded.guideAlpha}/edit`,
    });
    await result;
    await expectTitleField('Guide title', 'Guide Alpha');

    await fireEvent.press(screen.getByRole('button', { name: 'Delete guide' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Yes, delete guide' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });

    await navigate(result, `/guides/${seeded.guideAlpha}/edit`);

    expect(
      await screen.findByRole('header', { name: 'This guide is no longer here' }),
    ).toBeOnTheScreen();
    expect(
      screen.queryByRole('button', { name: 'Save details' }),
    ).not.toBeOnTheScreen();
  });
});

describe('working views: a counter rename draft stays with its record', () => {
  it("T-V1: pattern viewer — A's open rename draft does not reach B, and B's counter keeps its name", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}`,
    });
    await result;
    await screen.findByRole('header', { name: 'Alpha' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Rename counter' }));
    await fireEvent.changeText(screen.getByLabelText('Counter name'), 'Alpha rows');

    await fireEvent.press(screen.getByRole('button', { name: 'Back to patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await navigate(result, `/patterns/${seeded.bravo}`);
    await screen.findByRole('header', { name: 'Bravo' });
    await settle();

    expect(screen.queryByTestId('counter-label-field')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Rows: 7')).toBeOnTheScreen();
    expect(counterLabel(seeded, 'pattern', seeded.bravo)).toBe('Rows');
  });

  it("T-V3: guide working view — A's open rename draft does not reach B, and B's counter keeps its name", async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${seeded.guideAlpha}`,
    });
    await result;
    await screen.findByRole('header', { name: 'Guide Alpha' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Rename counter' }));
    await fireEvent.changeText(screen.getByLabelText('Counter name'), 'Alpha rows');

    await fireEvent.press(screen.getByRole('button', { name: 'Back to guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await navigate(result, `/guides/${seeded.guideBravo}`);
    await screen.findByRole('header', { name: 'Guide Bravo' });
    await settle();

    expect(screen.queryByTestId('counter-label-field')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Rows: 7')).toBeOnTheScreen();
    expect(counterLabel(seeded, 'guide', seeded.guideBravo)).toBe('Rows');
  });

  it('T-V5: a rename draft on A is still open when the maker returns to A (owner Q1 = a)', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}`,
    });
    await result;
    await screen.findByRole('header', { name: 'Alpha' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Rename counter' }));
    await fireEvent.changeText(screen.getByLabelText('Counter name'), 'Alpha rows');

    await fireEvent.press(screen.getByRole('button', { name: 'Back to patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await navigate(result, `/patterns/${seeded.alpha}`);
    await settle();

    expect(screen.getByLabelText('Counter name')).toHaveDisplayValue('Alpha rows');
    expect(counterLabel(seeded, 'pattern', seeded.alpha)).toBe('Rows');
  });

  it('T-V6: guide working view — a rename draft is kept on returning to A by the tab bar, and gone after B (fix loop 1)', async () => {
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/guides/${seeded.guideAlpha}`,
    });
    await result;
    await screen.findByRole('header', { name: 'Guide Alpha' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Rename counter' }));
    await fireEvent.changeText(screen.getByLabelText('Counter name'), 'Alpha rows');

    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${seeded.guideAlpha}`);
    await settle();
    expect(screen.getByLabelText('Counter name')).toHaveDisplayValue('Alpha rows');

    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${seeded.guideBravo}`);
    await screen.findByRole('header', { name: 'Guide Bravo' });
    await settle();
    expect(screen.queryByTestId('counter-label-field')).not.toBeOnTheScreen();

    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${seeded.guideAlpha}`);
    await screen.findByRole('header', { name: 'Guide Alpha' });
    await settle();
    expect(screen.queryByTestId('counter-label-field')).not.toBeOnTheScreen();
    expect(counterLabel(seeded, 'guide', seeded.guideAlpha)).toBe('Rows');
    expect(counterLabel(seeded, 'guide', seeded.guideBravo)).toBe('Rows');
  });

  it('T-V7: pattern viewer — a rename draft is kept on returning to A by the tab bar, and gone after B (issue #91 retro)', async () => {
    // The #73 retro's sequence (arm, tab bar, same record, another record) on
    // the one surface PR #102 left without it: T-V5 returns by Back and T-V1
    // goes to B by Back.
    const seeded = await seed();
    const result = renderRouter(routes, {
      initialUrl: `/patterns/${seeded.alpha}`,
    });
    await result;
    await screen.findByRole('header', { name: 'Alpha' });

    await fireEvent.press(await screen.findByRole('button', { name: 'Rename counter' }));
    await fireEvent.changeText(screen.getByLabelText('Counter name'), 'Alpha rows');

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.alpha}`);
    await settle();
    expect(screen.getByLabelText('Counter name')).toHaveDisplayValue('Alpha rows');

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.bravo}`);
    await screen.findByRole('header', { name: 'Bravo' });
    await settle();
    expect(screen.queryByTestId('counter-label-field')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Rows: 7')).toBeOnTheScreen();

    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/patterns/${seeded.alpha}`);
    await screen.findByRole('header', { name: 'Alpha' });
    await settle();
    expect(screen.queryByTestId('counter-label-field')).not.toBeOnTheScreen();
    expect(counterLabel(seeded, 'pattern', seeded.alpha)).toBe('Rows');
    expect(counterLabel(seeded, 'pattern', seeded.bravo)).toBe('Rows');
  });
});

describe('New pattern starts empty after a create', () => {
  it('T-N1: after creating a pattern, New pattern shows an empty form', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;

    await fireEvent.changeText(
      await screen.findByLabelText('Pattern title'),
      'Fresh One',
    );
    await fireEvent.changeText(screen.getByLabelText('Pattern notes'), 'fresh notes');
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'Chain 4',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Create pattern' }));
    await screen.findByRole('header', { name: 'Fresh One' });

    await navigate(result, '/patterns/new');
    await screen.findByRole('header', { name: 'New pattern' });

    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('');
    expect(screen.getByLabelText('Pattern notes')).toHaveDisplayValue('');
    expect(
      screen.getByText('No steps yet. Add the first one below.'),
    ).toBeOnTheScreen();
  });

  it('T-N2: an abandoned, uncreated draft survives leaving New pattern and returning', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;

    await fireEvent.changeText(
      await screen.findByLabelText('Pattern title'),
      'Half done',
    );
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'typed, not added',
    );
    await pressTab(result, 'Stitches', '/dictionary');
    await navigate(result, '/patterns/new');

    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('Half done');
    expect(screen.getByLabelText('New step instruction')).toHaveDisplayValue(
      'typed, not added',
    );
  });

  it('T-N3: a typed, un-added step is not carried into the next New pattern after a create (fix loop 1)', async () => {
    // The verify review's reproduction of PR #102 at `2800ccd`: the step field
    // is a child with its own state, which a hand-written reset of the form's
    // own fields missed, and the next Create saved it into another pattern.
    const database = await createAppDatabase();
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;

    await fireEvent.changeText(
      await screen.findByLabelText('Pattern title'),
      'Fresh One',
    );
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'Chain 4',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'typed, not added',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Create pattern' }));
    await screen.findByRole('header', { name: 'Fresh One' });

    await navigate(result, '/patterns/new');
    await screen.findByRole('header', { name: 'New pattern' });

    expect(screen.getByLabelText('New step instruction')).toHaveDisplayValue('');
    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('');

    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Second One');
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Create pattern' }));
    await screen.findByRole('header', { name: 'Second One' });

    const second = database.repositories.patterns
      .listPatterns({ limit: 50, offset: 0 })
      .find((each) => each.title === 'Second One');
    expect(second).toBeDefined();
    expect(
      database.repositories.patterns
        .getPatternWithSteps(second?.id ?? '')
        ?.steps.map((step) => step.instruction),
    ).toStrictEqual([]);
    const first = database.repositories.patterns
      .listPatterns({ limit: 50, offset: 0 })
      .find((each) => each.title === 'Fresh One');
    // Issue #98, owner decision Q1 (b): Create pattern also adds the text left
    // in "New step instruction", so the first pattern keeps it as its last step
    // (https://github.com/ciaran-slow/MellowMaker/issues/98#issuecomment-7504505918).
    // What this case pins for #91 is unchanged: the NEXT New pattern starts with
    // an empty form, step field included (above), and the second create carries
    // nothing from the first.
    expect(
      database.repositories.patterns
        .getPatternWithSteps(first?.id ?? '')
        ?.steps.map((step) => step.instruction),
    ).toStrictEqual(['Chain 4', 'typed, not added']);

    // The second create resets too, not only the first (a capped key would
    // keep `Second One` here).
    await navigate(result, '/patterns/new');
    await screen.findByRole('header', { name: 'New pattern' });
    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('');
  });

  it('T-N4: an abandoned New pattern draft survives a visit to Paste a pattern and back (correction round)', async () => {
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;

    await fireEvent.changeText(
      await screen.findByLabelText('Pattern title'),
      'Half done',
    );
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'typed, not added',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Paste a pattern' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/paste');
    });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Back to new pattern' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });
    await settle();

    expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('Half done');
    expect(screen.getByLabelText('New step instruction')).toHaveDisplayValue(
      'typed, not added',
    );
  });
});
