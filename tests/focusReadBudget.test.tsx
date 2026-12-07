import { act } from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';

import { createAppDatabase } from '@/platform/database/createAppDatabase';

import {
  repositoryCallCount,
  resetRepositoryCallCounts,
} from './support/countedRepositories';

jest.mock('@/data/sqlite/createRepositories', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('./support/countedRepositories').countedRepositoriesModule(),
);

const routes = 'src/app';

/**
 * Every screen here that shows persisted data re-reads it on focus:
 *
 * ```ts
 * useFocusEffect(useCallback(() => { refresh(); }, [refresh]));
 * ```
 *
 * The dependency array is load-bearing and was **unfalsified on all five
 * screens** until this suite (issue #51 retro; the #51 build's M13 mutation
 * widened it to `[refresh, state]` and every suite stayed green).
 * `expo-router`'s `useFocusEffect` re-runs the callback whenever its identity
 * changes while the screen is focused, and each read produces a fresh state
 * object — so depending on the state turns "one read per focus" into a read
 * loop that reopens SQLite for as long as the maker looks at the screen.
 *
 * The isolated screen suites cannot see it: they mock `useFocusEffect` as a
 * capture and fire the callback themselves, so no re-subscription ever happens.
 * Only the real router shows it, and only once the tree has settled — which is
 * why each case below reads once, resets the counter, lets the timers run out,
 * and asserts **no further read arrived**.
 *
 * `whileLoading === 1` is the non-vacuity half: without it a screen that never
 * read at all would pass the settle assertion trivially.
 */
async function expectOneBoundedRead(key: string): Promise<void> {
  expect(repositoryCallCount(key)).toBe(1);
  resetRepositoryCallCounts();

  // The harness runs on fake timers, so this drains everything the focused tree
  // has queued rather than waiting on the wall clock.
  await act(async () => {
    jest.advanceTimersByTime(200);
  });

  expect(repositoryCallCount(key)).toBe(0);
}

async function seedGuide(): Promise<string> {
  const database = await createAppDatabase();
  const created = database.repositories.guides.saveImportedGuide({
    guide: {
      videoId: 'dQw4w9WgXcQ',
      sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      title: 'Amigurumi Basics',
    },
    steps: [
      { instruction: 'Magic ring', origin: 'user' },
      { instruction: 'Chain 12', origin: 'user' },
    ],
  });

  return created.guide.id;
}

describe('focus read budget (issue #51 retro)', () => {
  it('reads the guide library once when the Guides screen is focused', async () => {
    await seedGuide();

    await renderRouter(routes, { initialUrl: '/guides' });
    await screen.findByLabelText('Amigurumi Basics');

    await expectOneBoundedRead('guides.listGuides');
  });

  it('reads the guide once when the working view is focused', async () => {
    const guideId = await seedGuide();

    await renderRouter(routes, { initialUrl: `/guides/${guideId}` });
    await screen.findByRole('header', { name: 'Amigurumi Basics' });

    await expectOneBoundedRead('guides.getGuideWithSteps');
  });

  it('reads the guide once when the save-as-pattern review is focused', async () => {
    const guideId = await seedGuide();

    await renderRouter(routes, {
      initialUrl: `/guides/${guideId}/save-as-pattern`,
    });
    await screen.findByText('2 steps will be copied into your new pattern');

    await expectOneBoundedRead('guides.getGuideWithSteps');
  });

  it('reads the pattern library once when the Patterns screen is focused', async () => {
    await renderRouter(routes, { initialUrl: '/patterns' });
    await screen.findByLabelText(/^Practice Swatch/);

    await expectOneBoundedRead('patterns.listPatterns');
  });

  it('reads the pattern once when the viewer is focused', async () => {
    const database = await createAppDatabase();
    const created = database.repositories.patterns.createPattern({
      title: 'Meadow Wrap',
      steps: ['Chain 20', 'Turn'],
    });

    await renderRouter(routes, {
      initialUrl: `/patterns/${created.pattern.id}`,
    });
    await screen.findByRole('header', { name: 'Meadow Wrap' });

    await expectOneBoundedRead('patterns.getPatternWithSteps');
  });
});

/**
 * Issue #91: both editors now re-read on focus (so a record deleted while the
 * editor sat hidden reads as missing on return), and every dynamic route keys
 * its screen on its param, so arriving at another record is a fresh mount. Each
 * arrival must still cost exactly one bounded read — a remount and the focus
 * re-read land in the same commit and coalesce into one.
 */
describe('focus read budget: editors and record-to-record arrivals (issue #91)', () => {
  async function seedTwoPatterns(): Promise<{ first: string; second: string }> {
    const database = await createAppDatabase();
    const first = database.repositories.patterns.createPattern({
      title: 'Meadow Wrap',
      steps: ['Chain 20', 'Turn'],
    }).pattern.id;
    const second = database.repositories.patterns.createPattern({
      title: 'Sky Scarf',
      steps: ['Chain 12'],
    }).pattern.id;

    return { first, second };
  }

  async function leaveAndArrive(
    result: ReturnType<typeof renderRouter>,
    tab: 'Patterns' | 'Guides',
    library: string,
    href: string,
  ): Promise<void> {
    await fireEvent.press(screen.getByRole('tab', { name: tab }));
    await waitFor(() => {
      expect(result.getPathname()).toBe(library);
    });
    await act(async () => {
      jest.advanceTimersByTime(200);
    });
    resetRepositoryCallCounts();
    await act(async () => {
      router.navigate(href as never);
    });
    await waitFor(() => {
      expect(result.getPathname()).toBe(href);
    });
    // A same-record return keeps the form mounted, so nothing on screen waits
    // for the focus re-read; let it land. A read loop would still show here as
    // more than one.
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
  }

  it('reads the pattern once each time the pattern editor is focused', async () => {
    const { first } = await seedTwoPatterns();
    const result = renderRouter(routes, { initialUrl: `/patterns/${first}/edit` });
    await result;
    await screen.findByRole('header', { name: 'Edit pattern' });
    await expectOneBoundedRead('patterns.getPatternWithSteps');

    await leaveAndArrive(result, 'Patterns', '/patterns', `/patterns/${first}/edit`);
    await screen.findByRole('header', { name: 'Edit pattern' });

    await expectOneBoundedRead('patterns.getPatternWithSteps');
  });

  it('reads the guide once each time the guide editor is focused', async () => {
    const guideId = await seedGuide();
    const result = renderRouter(routes, { initialUrl: `/guides/${guideId}/edit` });
    await result;
    await screen.findByRole('header', { name: 'Edit guide' });
    await expectOneBoundedRead('guides.getGuideWithSteps');

    await leaveAndArrive(result, 'Guides', '/guides', `/guides/${guideId}/edit`);
    await screen.findByRole('header', { name: 'Edit guide' });

    await expectOneBoundedRead('guides.getGuideWithSteps');
  });

  it('reads B once when the viewer arrives at B after A', async () => {
    const { first, second } = await seedTwoPatterns();
    const result = renderRouter(routes, { initialUrl: `/patterns/${first}` });
    await result;
    await screen.findByRole('header', { name: 'Meadow Wrap' });

    await leaveAndArrive(result, 'Patterns', '/patterns', `/patterns/${second}`);
    await screen.findByRole('header', { name: 'Sky Scarf' });

    await expectOneBoundedRead('patterns.getPatternWithSteps');
  });

  it('reads B once when the pattern editor arrives at B after A', async () => {
    const { first, second } = await seedTwoPatterns();
    const result = renderRouter(routes, { initialUrl: `/patterns/${first}/edit` });
    await result;
    await screen.findByRole('header', { name: 'Edit pattern' });

    await leaveAndArrive(result, 'Patterns', '/patterns', `/patterns/${second}/edit`);
    await waitFor(() => {
      expect(screen.getByLabelText('Pattern title')).toHaveDisplayValue('Sky Scarf');
    });

    await expectOneBoundedRead('patterns.getPatternWithSteps');
  });

  async function seedSecondGuide(): Promise<string> {
    const database = await createAppDatabase();

    return database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: 'M7lc1UVf-VE',
        sourceUrl: 'https://www.youtube.com/watch?v=M7lc1UVf-VE',
        title: 'Granny Square Basics',
      },
      steps: [{ instruction: 'Chain 4', origin: 'user' }],
    }).guide.id;
  }

  it('reads B once when the guide working view arrives at B after A (fix loop 1)', async () => {
    const first = await seedGuide();
    const second = await seedSecondGuide();
    const result = renderRouter(routes, { initialUrl: `/guides/${first}` });
    await result;
    await screen.findByRole('header', { name: 'Amigurumi Basics' });

    await leaveAndArrive(result, 'Guides', '/guides', `/guides/${second}`);
    await screen.findByRole('header', { name: 'Granny Square Basics' });

    await expectOneBoundedRead('guides.getGuideWithSteps');
  });

  it('reads B once when the guide editor arrives at B after A (fix loop 1)', async () => {
    const first = await seedGuide();
    const second = await seedSecondGuide();
    const result = renderRouter(routes, { initialUrl: `/guides/${first}/edit` });
    await result;
    await screen.findByRole('header', { name: 'Edit guide' });

    await leaveAndArrive(result, 'Guides', '/guides', `/guides/${second}/edit`);
    await waitFor(() => {
      expect(screen.getByLabelText('Guide title')).toHaveDisplayValue(
        'Granny Square Basics',
      );
    });

    await expectOneBoundedRead('guides.getGuideWithSteps');
  });
});
