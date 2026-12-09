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
 * Issue #91, fix loop 1: a route with **no** record id that holds a draft or a
 * multi-step flow. It is a hidden `Tabs` screen that stays mounted, so nothing
 * resets it unless it resets itself: after a successful commit the next visit
 * starts fresh, an abandoned draft survives a visit elsewhere, and a commit that
 * fails keeps what the maker had. `/patterns/new` and `/patterns/paste` are
 * pinned in `recordIdentity.test.tsx` (T-N1…T-N3) and `patternsNavigation.test.tsx`;
 * this suite holds `/guides/import`. `tests/recordIdentityConvention.test.ts`
 * holds every committing static route to a pair of cases like these.
 */

// The real router reaches the network seam for "Look up video"; answer it here,
// so the lookup resolves to a review with the video's title filled in.
jest.mock('@/platform/network/youtubeOembedGateway', () => ({
  createYoutubeOembedGateway: () => ({
    fetchMetadata: (videoId: string) =>
      Promise.resolve({
        status: 'ok',
        metadata: {
          title: `Video ${videoId}`,
          creator: 'Yarn Co',
          creatorUrl: undefined,
          thumbnailUrl: undefined,
        },
      }),
  }),
}));

const routes = 'src/app';

const FIRST = 'dQw4w9WgXcQ';
const SECOND = 'M7lc1UVf-VE';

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

async function lookUp(videoId: string): Promise<void> {
  await fireEvent.changeText(
    await screen.findByLabelText('YouTube link'),
    `https://www.youtube.com/watch?v=${videoId}`,
  );
  await fireEvent.press(screen.getByRole('button', { name: 'Look up video' }));
  await settle();
  await waitFor(() => {
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue(
      `Video ${videoId}`,
    );
  });
}

describe('guide import: a static route that commits (issue #91, fix loop 1)', () => {
  it('import: after a create, the next import starts at an empty link field and imports another guide', async () => {
    const database = await createAppDatabase();
    const result = renderRouter(routes, { initialUrl: '/guides/import' });
    await result;

    await lookUp(FIRST);
    await fireEvent.press(screen.getByRole('button', { name: 'Create guide' }));
    await screen.findByRole('header', { name: `Video ${FIRST}` });

    await fireEvent.press(screen.getByRole('button', { name: 'Back to guides' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Import from YouTube' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides/import');
    });

    expect(screen.getByLabelText('YouTube link')).toHaveDisplayValue('');
    expect(
      screen.queryByRole('button', { name: 'Create guide' }),
    ).not.toBeOnTheScreen();

    await lookUp(SECOND);
    await fireEvent.press(screen.getByRole('button', { name: 'Create guide' }));
    await screen.findByRole('header', { name: `Video ${SECOND}` });

    const guides = database.repositories.guides;
    expect(guides.findGuideByVideoId(FIRST)?.guide.title).toBe(`Video ${FIRST}`);
    expect(guides.findGuideByVideoId(SECOND)?.guide.title).toBe(`Video ${SECOND}`);

    // The second create resets too, not only the first (a capped key would
    // keep the second guide's review here).
    await navigate(result, '/guides/import');
    await settle();
    expect(screen.getByLabelText('YouTube link')).toHaveDisplayValue('');
    expect(
      screen.queryByRole('button', { name: 'Create guide' }),
    ).not.toBeOnTheScreen();
  });

  it('import: an abandoned link and an abandoned review survive a visit elsewhere', async () => {
    const database = await createAppDatabase();
    const result = renderRouter(routes, { initialUrl: '/guides/import' });
    await result;

    // An abandoned link, typed and not looked up.
    await fireEvent.changeText(
      await screen.findByLabelText('YouTube link'),
      'https://youtu.be/half-typed',
    );
    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    await navigate(result, '/guides/import');
    expect(screen.getByLabelText('YouTube link')).toHaveDisplayValue(
      'https://youtu.be/half-typed',
    );

    // An abandoned review, with an edited title.
    await lookUp(FIRST);
    await fireEvent.changeText(screen.getByLabelText('Guide title'), 'My edit');
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await navigate(result, '/guides/import');

    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue('My edit');
    expect(database.repositories.guides.findGuideByVideoId(FIRST)).toBeUndefined();
  });

  it('import: a create that fails keeps the review and writes nothing new', async () => {
    const database = await createAppDatabase();
    const result = renderRouter(routes, { initialUrl: '/guides/import' });
    await result;

    await lookUp(FIRST);
    await fireEvent.changeText(screen.getByLabelText('Guide title'), 'My edit');
    // Someone else's row for the same video lands between the lookup's dedup
    // and the create, so the save fails on the unique video id.
    database.repositories.guides.saveImportedGuide({
      guide: {
        videoId: FIRST,
        sourceUrl: `https://www.youtube.com/watch?v=${FIRST}`,
        title: 'Already here',
      },
      steps: [],
    });

    await expect(
      fireEvent.press(screen.getByRole('button', { name: 'Create guide' })),
    ).rejects.toThrow(/UNIQUE/);
    await settle();

    expect(result.getPathname()).toBe('/guides/import');
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue('My edit');
    expect(screen.getByRole('button', { name: 'Create guide' })).toBeOnTheScreen();
    expect(database.repositories.guides.findGuideByVideoId(FIRST)?.guide.title).toBe(
      'Already here',
    );

    // Still kept after a visit elsewhere: the failed create did not count as a
    // commit.
    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    await navigate(result, '/guides/import');
    await settle();
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue('My edit');
  });
});
