import { act } from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';

import { GUIDE_CREATE_FAILED } from '@/features/guides/presentation/guideImportLabels';
import { PATTERN_CREATE_FAILED } from '@/features/patterns/presentation/patternLabels';
import { createAppDatabase } from '@/platform/database/createAppDatabase';

import {
  failRepositoryCall,
  repositoryCallCount,
  resetRepositoryCallCounts,
} from './support/countedRepositories';

/**
 * Issue #117: a create whose database write fails, on the two static routes
 * that create a record — **Import from YouTube** (`/guides/import`) and **New
 * pattern** (`/patterns/new`). The screen stays as it was, one line directly
 * above the create button says what happened, and the button tries again; a
 * second activation before the screen re-renders does nothing.
 *
 * On the real router, because both routes are hidden `Tabs` screens that stay
 * mounted, so a failed draft has to survive leaving and returning (#91 Q1 = a),
 * and because the failure has to reach the router's own repositories: a spy on
 * `createAppDatabase()`'s copy does not (the #119 plan), while this module mock
 * of the factory does (`failRepositoryCall`, `tests/support/countedRepositories.ts`).
 * The injected failure throws before the real method runs, so "nothing was
 * written" is by construction here; a failure inside the write rolls back
 * (`tests/repositories.test.ts`).
 */
jest.mock('@/data/sqlite/createRepositories', () =>
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require('./support/countedRepositories').countedRepositoriesModule(),
);

// "Look up video" reaches the network seam: answer it here. `ok` fills the
// review with the video's title; `unavailable` stages a blank review with the
// yellow "Try fetching details again" control (G-D3).
let mockMetadataUnavailable = false;
jest.mock('@/platform/network/youtubeOembedGateway', () => ({
  createYoutubeOembedGateway: () => ({
    fetchMetadata: (videoId: string) =>
      Promise.resolve(
        mockMetadataUnavailable
          ? { status: 'unavailable', reason: 'offline' }
          : {
              status: 'ok',
              metadata: {
                title: `Video ${videoId}`,
                creator: 'Yarn Co',
                creatorUrl: undefined,
                thumbnailUrl: undefined,
              },
            },
      ),
  }),
}));

const routes = 'src/app';

const FIRST = 'dQw4w9WgXcQ';
const DUPLICATE_TITLE = 'You already imported this guide';
const SAVE_FAILED_CARD = "We couldn't save that change";

beforeEach(() => {
  mockMetadataUnavailable = false;
  resetRepositoryCallCounts();
});

afterEach(() => {
  resetRepositoryCallCounts();
});

async function settle(): Promise<void> {
  for (let level = 0; level < 4; level += 1) {
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
  }
}

type Pathname = { getPathname(): string };

async function open(href: string): Promise<Pathname> {
  const result = renderRouter(routes, { initialUrl: href });
  await result;

  // Not `result` itself: it is a thenable, so an async function would unwrap it.
  return { getPathname: () => result.getPathname() };
}

async function navigate(result: Pathname, href: string): Promise<void> {
  await act(async () => {
    router.navigate(href as never);
  });
  await waitFor(() => {
    expect(result.getPathname()).toBe(href);
  });
}

async function press(name: string): Promise<void> {
  await fireEvent.press(screen.getByRole('button', { name }));
}

async function type(label: string, text: string): Promise<void> {
  await fireEvent.changeText(screen.getByLabelText(label), text);
}

/** Activations of the rendered handlers in one `act`, as one frame delivers them. */
async function sameTick(...names: string[]): Promise<void> {
  const buttons = names.map((name) => screen.getByRole('button', { name }));
  await act(async () => {
    for (const button of buttons) {
      button.props.onClick({ nativeEvent: {} });
    }
  });
}

function alertTexts(): string[] {
  return screen
    .queryAllByRole('alert')
    .map((node) => String((node.props as { children?: unknown }).children));
}

function isDisabled(name: string): boolean {
  return Boolean(
    (screen.getByRole('button', { name }).props as {
      accessibilityState?: { disabled?: boolean };
    }).accessibilityState?.disabled,
  );
}

describe('Create guide: a failed save keeps the review and can be tried again (issue #117)', () => {
  async function guides() {
    return (await createAppDatabase()).repositories.guides;
  }

  async function guidesFor(videoId: string): Promise<number> {
    return (await guides()).listGuides().filter((each) => each.videoId === videoId)
      .length;
  }

  async function lookUp(videoId: string): Promise<void> {
    await fireEvent.changeText(
      await screen.findByLabelText('YouTube link'),
      `https://www.youtube.com/watch?v=${videoId}`,
    );
    await press('Look up video');
    await settle();
    await screen.findByLabelText('Guide title');
  }

  /** Lookup, then the maker's own title and creator. */
  async function review(): Promise<Pathname> {
    const result = await open('/guides/import');
    await lookUp(FIRST);
    await type('Guide title', 'My edit');
    await type('Guide creator', 'Me');

    return result;
  }

  function expectKeptReview(): void {
    expect(screen.getByLabelText('Guide title')).toHaveDisplayValue('My edit');
    expect(screen.getByLabelText('Guide creator')).toHaveDisplayValue('Me');
    expect(alertTexts()).toStrictEqual([GUIDE_CREATE_FAILED]);
    expect(isDisabled('Create guide')).toBe(false);
  }

  async function expectCreatedAndOpened(result: Pathname): Promise<void> {
    const saved = (await guides()).findGuideByVideoId(FIRST);
    expect(saved?.guide).toMatchObject({ title: 'My edit', creator: 'Me' });
    expect(await guidesFor(FIRST)).toBe(1);
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${saved?.guide.id ?? ''}`);
    });
  }

  it('G-F1: the failing press does not throw; the review, the line and an enabled Create guide stay; the next tap creates and opens it', async () => {
    const result = await review();
    failRepositoryCall('guides.saveImportedGuide');

    await press('Create guide');
    await settle();

    expect(result.getPathname()).toBe('/guides/import');
    expectKeptReview();
    // D2: the label stays, so it is never confused with the fetch "Try again".
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeOnTheScreen();
    expect((await guides()).findGuideByVideoId(FIRST)).toBeUndefined();

    await press('Create guide');

    await expectCreatedAndOpened(result);
  });

  it('G-F2: fails twice, then the third tap, a render apart, creates one guide', async () => {
    const result = await review();
    failRepositoryCall('guides.saveImportedGuide', 2);

    await press('Create guide');
    await press('Create guide');
    expectKeptReview();
    await press('Create guide');

    expect(repositoryCallCount('guides.saveImportedGuide')).toBe(3);
    await expectCreatedAndOpened(result);
  });

  it('G-F3: after a failure, a tab-bar leave and return keeps the review and the line; the create then works and the next visit starts empty', async () => {
    const result = await review();
    failRepositoryCall('guides.saveImportedGuide');
    await press('Create guide');

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await navigate(result, '/guides/import');

    expectKeptReview();
    await press('Create guide');
    await expectCreatedAndOpened(result);

    await navigate(result, '/guides/import');
    await settle();
    expect(screen.getByLabelText('YouTube link')).toHaveDisplayValue('');
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  });

  it('G-F4: after a failure, Back to guides works, and Import from YouTube returns to the same review and line (#91 Q1 = a)', async () => {
    const result = await review();
    failRepositoryCall('guides.saveImportedGuide');
    await press('Create guide');

    await press('Back to guides');
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides');
    });
    await fireEvent.press(
      await screen.findByRole('button', { name: 'Import from YouTube' }),
    );
    await waitFor(() => {
      expect(result.getPathname()).toBe('/guides/import');
    });

    expectKeptReview();
  });

  it('G-U1: a guide for the same video saved between lookup and create shows the already-imported notice, not a throw; Open guide opens that guide', async () => {
    // Replaces staticRouteDrafts' "a create that fails keeps the review and
    // writes nothing new", which pinned this press throwing `UNIQUE`.
    const result = await review();
    const other = (await guides()).saveImportedGuide({
      guide: {
        videoId: FIRST,
        sourceUrl: `https://www.youtube.com/watch?v=${FIRST}`,
        title: 'Already here',
      },
      steps: [],
    });

    await press('Create guide');
    await settle();

    expect(result.getPathname()).toBe('/guides/import');
    expect(screen.getByRole('header', { name: DUPLICATE_TITLE })).toBeOnTheScreen();
    expect(screen.getByText(/Already here/)).toBeOnTheScreen();
    expect(alertTexts()).not.toContain(GUIDE_CREATE_FAILED);
    expect(await guidesFor(FIRST)).toBe(1);

    await press('Open guide');
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${other.guide.id}`);
    });
    expect((await guides()).findGuideByVideoId(FIRST)?.guide.title).toBe('Already here');
  });

  it('G-U2: when the look-up after a failed save fails too, the line shows, the review is kept and nothing throws', async () => {
    const result = await review();
    // The lookup's own dedup read counted once; count from the press.
    resetRepositoryCallCounts();
    failRepositoryCall('guides.saveImportedGuide');
    failRepositoryCall('guides.findGuideByVideoId');

    await press('Create guide');
    await settle();

    expect(repositoryCallCount('guides.findGuideByVideoId')).toBe(1);
    expect(result.getPathname()).toBe('/guides/import');
    expectKeptReview();
    expect(screen.queryByRole('header', { name: DUPLICATE_TITLE })).not.toBeOnTheScreen();
  });

  it('G-D1: Create guide activated twice before a re-render writes once, does not throw, and opens the guide', async () => {
    const result = await review();

    await sameTick('Create guide', 'Create guide');

    expect(repositoryCallCount('guides.saveImportedGuide')).toBe(1);
    await expectCreatedAndOpened(result);
  });

  it('G-D2: a failing activation and a second one in the same frame make one call; the line shows; a tap after the render creates', async () => {
    const result = await review();
    failRepositoryCall('guides.saveImportedGuide');

    await sameTick('Create guide', 'Create guide');

    expect(repositoryCallCount('guides.saveImportedGuide')).toBe(1);
    expectKeptReview();
    expect((await guides()).findGuideByVideoId(FIRST)).toBeUndefined();

    await press('Create guide');

    expect(repositoryCallCount('guides.saveImportedGuide')).toBe(2);
    await expectCreatedAndOpened(result);
  });

  it('G-D3: Try fetching details again and Create guide in one frame make at most one guide and do not throw (regression pin)', async () => {
    mockMetadataUnavailable = true;
    const result = await open('/guides/import');
    await lookUp(FIRST);
    await type('Guide title', 'Typed');

    await sameTick('Try fetching details again', 'Create guide');
    await settle();

    const saved = (await guides()).findGuideByVideoId(FIRST);
    expect(saved?.guide.title).toBe('Typed');
    expect(await guidesFor(FIRST)).toBe(1);
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${saved?.guide.id ?? ''}`);
    });
  });
});

describe('New pattern: a failed create keeps the form and can be tried again (issue #117)', () => {
  async function patterns() {
    return (await createAppDatabase()).repositories.patterns;
  }

  async function count(): Promise<number> {
    return (await patterns()).listPatterns().length;
  }

  async function created(title: string) {
    const repo = await patterns();
    const matches = repo.listPatterns().filter((each) => each.title === title);
    const read = matches[0] === undefined ? undefined : repo.getPatternWithSteps(matches[0].id);

    return {
      count: matches.length,
      id: read?.pattern.id,
      title: read?.pattern.title,
      notes: read?.pattern.notes,
      steps: read?.steps.map((step) => step.instruction),
    };
  }

  async function openNew(): Promise<Pathname> {
    const result = await open('/patterns/new');
    await screen.findByRole('header', { name: 'New pattern' });

    return result;
  }

  async function backToNewPattern(result: Pathname): Promise<void> {
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'New pattern' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });
  }

  /**
   * Title, notes, a step added, that step's edit left open, and text left in
   * the add field: everything the form can hold.
   */
  async function fillForm(): Promise<void> {
    await type('Pattern title', 'Meadow Wrap');
    await type('Pattern notes', 'hook 5mm');
    await type('New step instruction', 'Chain 20');
    await press('Add step');
    await press('Edit step 1');
    await type('Edit step 1', 'Chain 22');
    await type('New step instruction', 'Row 2');
  }

  function expectKeptForm(): void {
    expect(screen.queryByRole('header', { name: SAVE_FAILED_CARD })).not.toBeOnTheScreen();
    expect(alertTexts()).toStrictEqual([PATTERN_CREATE_FAILED]);
    expect(screen.getByLabelText('Pattern title').props.value).toBe('Meadow Wrap');
    expect(screen.getByLabelText('Pattern notes').props.value).toBe('hook 5mm');
    expect(screen.getByLabelText('Edit step 1').props.value).toBe('Chain 22');
    expect(screen.getByLabelText('New step instruction').props.value).toBe('Row 2');
    expect(screen.getByRole('button', { name: 'Paste a pattern' })).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
    expect(screen.getByText('Try again')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Create pattern' })).not.toBeOnTheScreen();
  }

  async function expectCreatedAndOpened(result: Pathname): Promise<void> {
    const made = await created('Meadow Wrap');
    expect(made).toMatchObject({
      count: 1,
      title: 'Meadow Wrap',
      notes: 'hook 5mm',
      steps: ['Chain 22', 'Row 2'],
    });
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${made.id ?? ''}`);
    });
  }

  it('P-F1: no card; the title, notes, open edit and add-field text stay, with one line and Try again; Try again creates it with everything', async () => {
    const before = await count();
    const result = await openNew();
    await fillForm();
    failRepositoryCall('patterns.createPattern');

    await press('Create pattern');

    expect(result.getPathname()).toBe('/patterns/new');
    expectKeptForm();
    expect(await count()).toBe(before);

    await press('Try again');

    await expectCreatedAndOpened(result);
    expect(await count()).toBe(before + 1);
  });

  it('P-F2: fails twice, then the third tap creates exactly one pattern', async () => {
    const before = await count();
    const result = await openNew();
    await fillForm();
    failRepositoryCall('patterns.createPattern', 2);

    await press('Create pattern');
    await press('Try again');
    expectKeptForm();
    await press('Try again');

    expect(repositoryCallCount('patterns.createPattern')).toBe(3);
    await expectCreatedAndOpened(result);
    expect(await count()).toBe(before + 1);
  });

  it('P-F3: a failed draft survives a tab-bar leave and Back to patterns, with its line; Try again creates; the next New pattern starts empty', async () => {
    const result = await openNew();
    await fillForm();
    failRepositoryCall('patterns.createPattern');
    await press('Create pattern');

    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    await backToNewPattern(result);
    expectKeptForm();

    await press('Back to patterns');
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns');
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'New pattern' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });
    expectKeptForm();

    await press('Try again');
    await expectCreatedAndOpened(result);

    await backToNewPattern(result);
    expect(screen.getByLabelText('Pattern title').props.value).toBe('');
    expect(screen.getByLabelText('New step instruction').props.value).toBe('');
    expect(screen.getByRole('button', { name: 'Create pattern' })).toBeOnTheScreen();
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
  });

  it('P-D1: after a failure, Try again activated twice before a re-render writes once more and makes one pattern', async () => {
    const before = await count();
    const result = await openNew();
    await fillForm();
    failRepositoryCall('patterns.createPattern');
    await press('Create pattern');

    await sameTick('Try again', 'Try again');

    expect(repositoryCallCount('patterns.createPattern')).toBe(2);
    await expectCreatedAndOpened(result);
    expect(await count()).toBe(before + 1);
  });

  it.each([
    ['Add step', 'Create pattern'],
    ['Create pattern', 'Add step'],
  ])(
    'P-D2: with the write failing, %s and %s in one frame leave X in the form once and the add field empty; Try again writes [X]',
    async (first, second) => {
      const result = await openNew();
      await type('Pattern title', 'Once Wrap');
      await type('New step instruction', 'X');
      failRepositoryCall('patterns.createPattern');

      await sameTick(first, second);

      expect(repositoryCallCount('patterns.createPattern')).toBe(1);
      expect(alertTexts()).toStrictEqual([PATTERN_CREATE_FAILED]);
      expect(screen.getByLabelText('Step 1 of 1: X')).toBeOnTheScreen();
      expect(screen.getByLabelText('New step instruction').props.value).toBe('');

      await press('Try again');

      const made = await created('Once Wrap');
      expect(made).toMatchObject({ count: 1, steps: ['X'] });
      await waitFor(() => {
        expect(result.getPathname()).toBe(`/patterns/${made.id ?? ''}`);
      });
    },
  );
});
