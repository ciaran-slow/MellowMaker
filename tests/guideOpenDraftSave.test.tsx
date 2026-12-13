import { act } from '@testing-library/react-native';
import { router } from 'expo-router';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';
import { BackHandler } from 'react-native';

import type { FetchGuideMetadataResult } from '@/data/contracts/guideMetadataGateway';
import type { GuideStepInput } from '@/data/contracts/guideRepository';
import { createAppDatabase } from '@/platform/database/createAppDatabase';

/**
 * Issue #119: the guide editor's Save details commits every open step edit and
 * the text in the "Add a step" card (owner decision Q1 (a): the card counts when
 * any of its four fields holds text), or, when one is invalid, writes nothing
 * and shows the row's own error and a line above Save details naming the fields
 * to fix. A paste waiting on its own review is left alone (Q2 (a)).
 *
 * On the real router, because the guide routes are hidden `Tabs` screens that
 * stay mounted: the leave-and-return cases (G-R5a–c, G-R6) are only visible
 * here. The database is the app's own, seeded through `createAppDatabase()` as
 * `openDraftSave.test.tsx` does; the metadata gateway answers with a promise
 * each case resolves itself.
 *
 * Jest resolves `react-native` for iOS, whose `BackHandler` is a no-op, so the
 * Android implementation is swapped in for G-R5b, as
 * `systemBackNavigation.test.tsx` does.
 */
jest.mock('react-native/Libraries/Utilities/BackHandler', () =>
  jest.requireActual('react-native/Libraries/Utilities/BackHandler.android.js'),
);

const mockFetchMetadata = jest.fn<Promise<FetchGuideMetadataResult>, [string]>();

jest.mock('@/platform/network/youtubeOembedGateway', () => ({
  createYoutubeOembedGateway: () => ({
    fetchMetadata: (videoId: string) => mockFetchMetadata(videoId),
  }),
}));

const routes = 'src/app';

jest.setTimeout(30_000);

const INSTRUCTION_ERROR = 'Add an instruction for this step.';
const TIMESTAMP_ERROR = 'Enter a time like 0:45 or 1:05:20.';

let videoCounter = 0;

/** A fresh 11-character video id per seed, so each guide is its own row. */
function nextVideoId(): string {
  videoCounter += 1;

  return `vid${String(videoCounter).padStart(8, '0')}`;
}

async function guides() {
  return (await createAppDatabase()).repositories.guides;
}

/** Steps 1 and 3 timed, step 2 not (and imported); step 3 has a note. */
const GRANNY: readonly GuideStepInput[] = [
  { instruction: 'Magic ring', videoOffsetMs: 10_000, origin: 'import' },
  { instruction: 'Chain 3', origin: 'import' },
  {
    instruction: 'Sc in each',
    videoOffsetMs: 65_000,
    note: 'n3',
    origin: 'import',
  },
];

async function seed(
  title = 'Granny Square',
  steps: readonly GuideStepInput[] = GRANNY,
): Promise<string> {
  const videoId = nextVideoId();

  return (await guides()).saveImportedGuide({
    guide: {
      videoId,
      sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
      title,
      notes: 'old notes',
    },
    steps,
  }).guide.id;
}

async function stored(id: string) {
  const read = (await guides()).getGuideWithSteps(id);

  return {
    title: read?.guide.title,
    notes: read?.guide.notes,
    creator: read?.guide.creator,
    instructions: read?.steps.map((step) => step.instruction),
    offsets: read?.steps.map((step) => step.videoOffsetMs ?? null),
    excerpts: read?.steps.map((step) => step.transcriptExcerpt ?? null),
    notesPerStep: read?.steps.map((step) => step.note ?? null),
    origins: read?.steps.map((step) => step.origin),
    steps: read?.steps ?? [],
  };
}

async function openEditor(id: string) {
  const result = renderRouter(routes, { initialUrl: `/guides/${id}/edit` });
  await result;
  await screen.findByRole('header', { name: 'Edit guide' });

  // Not `result` itself: it is a thenable, so an async function would unwrap it.
  return { getPathname: () => result.getPathname() };
}

async function press(name: string) {
  await fireEvent.press(screen.getByRole('button', { name }));
}

async function type(label: string, text: string) {
  await fireEvent.changeText(screen.getByLabelText(label), text);
}

/** Opens step N's edit fields, without its own Save. */
async function openStep(number: number) {
  await press(`Edit step ${number}`);
}

function blockedLine(...labels: string[]): string {
  return `Can't save yet. Fix or cancel: ${labels.join(', ')}.`;
}

function alertTexts(): string[] {
  return screen
    .queryAllByRole('alert')
    .map((node) => String((node.props as { children?: unknown }).children));
}

function stepOpen(number: number): boolean {
  return screen.queryByRole('button', { name: `Save step ${number}` }) !== null;
}

async function settle(): Promise<void> {
  for (let level = 0; level < 4; level += 1) {
    await act(async () => {
      jest.advanceTimersByTime(100);
    });
  }
}

async function navigate(
  result: { getPathname(): string },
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
  result: { getPathname(): string },
  name: 'Patterns' | 'Guides',
  pathname: string,
): Promise<void> {
  await fireEvent.press(screen.getByRole('tab', { name }));
  await waitFor(() => {
    expect(result.getPathname()).toBe(pathname);
  });
}

/**
 * Activations of the rendered handlers in one act, in the order given, as a
 * fast double tap or two fingers deliver them: every handler is read from the
 * same render, before React re-renders. A name is a button's; `{ tab }` is a
 * tab bar item's.
 */
async function sameTick(...names: (string | { tab: string })[]) {
  const controls = names.map((name) =>
    typeof name === 'string'
      ? screen.getByRole('button', { name })
      : screen.getByRole('tab', { name: name.tab }),
  );
  await act(async () => {
    controls.forEach((control) => {
      control.props.onClick({ nativeEvent: {} });
    });
  });
}

/** A metadata answer the case resolves when it chooses. */
function deferredMetadata() {
  let resolve: (result: FetchGuideMetadataResult) => void = () => {};
  mockFetchMetadata.mockImplementationOnce(
    () =>
      new Promise<FetchGuideMetadataResult>((settleWith) => {
        resolve = settleWith;
      }),
  );

  return {
    async resolveOk() {
      await act(async () => {
        resolve({
          status: 'ok',
          metadata: {
            title: 'Provider title',
            creator: 'Yarn Co',
            creatorUrl: undefined,
            thumbnailUrl: undefined,
          },
        });
      });
    },
  };
}

beforeEach(() => {
  mockFetchMetadata.mockReset();
  mockFetchMetadata.mockResolvedValue({ status: 'unavailable', reason: 'offline' });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('guide editor: Save details commits open step edits (issue #119)', () => {
  it('G-R1: commits an open instruction edit on step 2 with the title, and closes the row', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await type('Guide title', 'Granny Square 2');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Granny Square 2',
      instructions: ['Magic ring', 'Chain 4', 'Sc in each'],
    });
    expect(stepOpen(2)).toBe(false);
    expect(screen.getByLabelText('Step 2 of 3: Chain 4')).toBeOnTheScreen();
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-R2: adds a timestamp to step 2 and clears step 1’s, both open at once', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 timestamp', '0:45');
    await openStep(1);
    await type('Edit step 1 timestamp', '');
    await press('Save details');

    expect((await stored(id)).offsets).toStrictEqual([null, 45_000, 65_000]);
    expect(stepOpen(1)).toBe(false);
    expect(stepOpen(2)).toBe(false);
  });

  it('G-R3: commits step 3’s new transcript excerpt and its cleared note', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(3);
    await type('Edit step 3 transcript excerpt', 'tx');
    await type('Edit step 3 note', '');
    await press('Save details');

    const after = await stored(id);
    expect(after.excerpts).toStrictEqual([null, null, 'tx']);
    expect(after.notesPerStep).toStrictEqual([null, null, null]);
    expect(stepOpen(3)).toBe(false);
  });

  it('G-R4: an invalid timestamp stops Save details: nothing written, the row error and the blocked line shown, the text kept', async () => {
    const id = await seed();
    const result = await openEditor(id);

    await openStep(2);
    await type('Edit step 2 timestamp', '1:75');
    await type('Guide title', 'T4');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Granny Square',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
      offsets: [10_000, null, 65_000],
    });
    expect(alertTexts()).toStrictEqual([
      blockedLine('Edit step 2 timestamp'),
      TIMESTAMP_ERROR,
    ]);
    expect(screen.getByLabelText('Edit step 2 timestamp').props.value).toBe('1:75');
    expect(result.getPathname()).toBe(`/guides/${id}/edit`);
  });

  it('G-R4b: a blank instruction stops Save details with the instruction error, naming the instruction field', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', '   ');
    await type('Guide title', 'T5');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Granny Square',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect(alertTexts()).toStrictEqual([
      blockedLine('Edit step 2 instruction'),
      INSTRUCTION_ERROR,
    ]);
    expect(stepOpen(2)).toBe(true);
  });

  it('G-R4c: step 2 valid and step 3 refused — nothing written, only step 3 errs; fixed, both edits and the title are written', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await openStep(3);
    await type('Edit step 3 timestamp', '9:99');
    await type('Guide title', 'Granny Square 2');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Granny Square',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
      offsets: [10_000, null, 65_000],
    });
    expect(alertTexts()).toStrictEqual([
      blockedLine('Edit step 3 timestamp'),
      TIMESTAMP_ERROR,
    ]);

    await type('Edit step 3 timestamp', '1:30');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Granny Square 2',
      instructions: ['Magic ring', 'Chain 4', 'Sc in each'],
      offsets: [10_000, null, 90_000],
    });
    expect(stepOpen(2)).toBe(false);
    expect(stepOpen(3)).toBe(false);
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-R4d: the reverse — step 2 refused and step 3 valid; then two refused rows each err and the line names both in step order', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(3);
    await type('Edit step 3 instruction', 'Sc twice');
    await openStep(2);
    await type('Edit step 2 instruction', '');
    await press('Save details');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 3',
      'Sc in each',
    ]);
    expect(alertTexts()).toStrictEqual([
      blockedLine('Edit step 2 instruction'),
      INSTRUCTION_ERROR,
    ]);

    await type('Edit step 3 timestamp', 'soon');
    await press('Save details');

    expect(alertTexts()).toStrictEqual([
      blockedLine('Edit step 2 instruction', 'Edit step 3 timestamp'),
      INSTRUCTION_ERROR,
      TIMESTAMP_ERROR,
    ]);
    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 3',
      'Sc in each',
    ]);
  });

  it('G-R4e: a refused row and a refused card together: nothing written, the line names the step before the card', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step note', 'remember to block');
    await openStep(2);
    await type('Edit step 2 timestamp', '1:75');
    await type('Guide title', 'Not yet');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Granny Square',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
      offsets: [10_000, null, 65_000],
    });
    expect(alertTexts()).toStrictEqual([
      blockedLine('Edit step 2 timestamp', 'New step instruction'),
      TIMESTAMP_ERROR,
      INSTRUCTION_ERROR,
    ]);
  });

  it.each([
    [
      'first',
      [
        { instruction: 'A', origin: 'import' },
        { instruction: 'B', videoOffsetMs: 20_000, origin: 'import' },
        { instruction: 'C', videoOffsetMs: 30_000, origin: 'import' },
      ],
      [5_000, 20_000, 33_000],
    ],
    [
      'last',
      [
        { instruction: 'A', videoOffsetMs: 10_000, origin: 'import' },
        { instruction: 'B', videoOffsetMs: 20_000, origin: 'import' },
        { instruction: 'C', origin: 'import' },
      ],
      [5_000, 20_000, 33_000],
    ],
    [
      'every',
      [
        { instruction: 'A', origin: 'import' },
        { instruction: 'B', origin: 'import' },
        { instruction: 'C', origin: 'import' },
      ],
      [5_000, null, 33_000],
    ],
  ] as const)(
    'G-R10 (%s step without a timestamp): timestamps typed on steps 1 and 3 land on those steps',
    async (_where, steps, expected) => {
      const id = await seed('Fixture', steps);
      await openEditor(id);

      await openStep(3);
      await type('Edit step 3 timestamp', '0:33');
      await openStep(1);
      await type('Edit step 1 timestamp', '5');
      await press('Save details');

      expect((await stored(id)).offsets).toStrictEqual(expected);
      expect(stepOpen(1)).toBe(false);
      expect(stepOpen(3)).toBe(false);
    },
  );
});

describe('guide editor: Save details adds the "Add a step" card (issue #119, owner Q1 (a))', () => {
  it('G-A1: an instruction and timestamp in the card become the new last step, origin user, and the card empties', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step instruction', 'Fasten off');
    await type('New step timestamp', '2:00');
    await press('Save details');

    const after = await stored(id);
    expect(after.instructions).toStrictEqual([
      'Magic ring',
      'Chain 3',
      'Sc in each',
      'Fasten off',
    ]);
    expect(after.offsets?.[3]).toBe(120_000);
    expect(after.origins?.[3]).toBe('user');
    expect(screen.getByLabelText('New step instruction')).toHaveDisplayValue('');
    expect(screen.getByLabelText('New step timestamp')).toHaveDisplayValue('');
  });

  it('G-A2: a note alone in the card stops Save details with the card’s instruction error, naming New step instruction', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step note', 'remember to block');
    await type('Guide title', 'Not yet');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Granny Square',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect(alertTexts()).toStrictEqual([
      blockedLine('New step instruction'),
      INSTRUCTION_ERROR,
    ]);
    expect(screen.getByLabelText('New step note')).toHaveDisplayValue(
      'remember to block',
    );
  });

  it('G-A2b: an instruction with an invalid timestamp in the card names New step timestamp', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step instruction', 'Fasten off');
    await type('New step timestamp', '1:75');
    await press('Save details');

    expect((await stored(id)).instructions).toHaveLength(3);
    expect(alertTexts()).toStrictEqual([
      blockedLine('New step timestamp'),
      TIMESTAMP_ERROR,
    ]);
  });

  it('G-A3: an empty card is not an error: the title saves with no line', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step instruction', '   ');
    await type('Guide title', 'Renamed');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Renamed',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-A4: on a guide with no steps, the card is added as step 1', async () => {
    const id = await seed('Empty guide', []);
    await openEditor(id);

    await type('New step instruction', 'Magic ring');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      instructions: ['Magic ring'],
      origins: ['user'],
    });
    expect(screen.getByLabelText('Step 1 of 1: Magic ring')).toBeOnTheScreen();
  });

  it('G-A5: an open edit and the card together: the edit lands on its step and the card after it', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(3);
    await type('Edit step 3 instruction', 'Sc twice');
    await type('New step instruction', 'Fasten off');
    await type('New step transcript excerpt', 'pull tight');
    await press('Save details');

    const after = await stored(id);
    expect(after.instructions).toStrictEqual([
      'Magic ring',
      'Chain 3',
      'Sc twice',
      'Fasten off',
    ]);
    expect(after.excerpts).toStrictEqual([null, null, null, 'pull tight']);
  });

  it.each([
    ['a transcript excerpt', 'New step transcript excerpt', 'pull tight'],
    ['a timestamp', 'New step timestamp', '0:30'],
  ])(
    'G-A2c: %s alone in the card stops Save details with the card’s instruction error',
    async (_what, field, text) => {
      const id = await seed();
      await openEditor(id);

      await type(field, text);
      await type('Guide title', 'Not yet');
      await press('Save details');

      expect(await stored(id)).toMatchObject({
        title: 'Granny Square',
        instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
      });
      expect(alertTexts()).toStrictEqual([
        blockedLine('New step instruction'),
        INSTRUCTION_ERROR,
      ]);
      expect(screen.getByLabelText(field)).toHaveDisplayValue(text);
    },
  );

  it('G-A1b: a card with all four fields filled is added with all four, every field empties, and the next Save details is not blocked', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step instruction', 'Fasten off');
    await type('New step timestamp', '2:00');
    await type('New step transcript excerpt', 'pull tight');
    await type('New step note', 'weave in');
    await press('Save details');

    const after = await stored(id);
    expect(after.instructions?.[3]).toBe('Fasten off');
    expect(after.offsets?.[3]).toBe(120_000);
    expect(after.excerpts?.[3]).toBe('pull tight');
    expect(after.notesPerStep?.[3]).toBe('weave in');
    for (const field of [
      'New step instruction',
      'New step timestamp',
      'New step transcript excerpt',
      'New step note',
    ]) {
      expect(screen.getByLabelText(field)).toHaveDisplayValue('');
    }

    await type('Guide title', 'Second save');
    await press('Save details');

    expect((await stored(id)).title).toBe('Second save');
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-A6: emptying a refused card clears its error, and the next Save details saves with no error left on screen', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step note', 'remember to block');
    await press('Save details');
    expect(alertTexts()).toStrictEqual([
      blockedLine('New step instruction'),
      INSTRUCTION_ERROR,
    ]);

    await type('New step note', '');
    expect(alertTexts()).not.toContain(INSTRUCTION_ERROR);

    await type('Guide title', 'Saved');
    await press('Save details');

    expect((await stored(id)).title).toBe('Saved');
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-A6b: Add step on an empty card still shows the instruction error, and it stays while the card stays blank or gains text, until the next submit', async () => {
    const id = await seed();
    await openEditor(id);

    await press('Add step');
    expect(alertTexts()).toStrictEqual([INSTRUCTION_ERROR]);

    await type('New step note', '  ');
    expect(alertTexts()).toStrictEqual([INSTRUCTION_ERROR]);

    await type('New step note', 'n');
    expect(alertTexts()).toStrictEqual([INSTRUCTION_ERROR]);
  });
});

describe('guide editor: open edits across leaving, other records and other controls (issue #119)', () => {
  it('G-R5a: an open edit survives Back to guide and a return, and Save details commits it', async () => {
    const id = await seed();
    const result = await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await press('Back to guide');
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${id}`);
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit guide' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${id}/edit`);
    });
    await settle();

    expect(screen.getByLabelText('Edit step 2 instruction')).toHaveDisplayValue(
      'Chain 4',
    );
    await press('Save details');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 4',
      'Sc in each',
    ]);
    expect(stepOpen(2)).toBe(false);
  });

  it('G-R5b: an open edit survives Android system back and a return, and Save details commits it', async () => {
    jest.spyOn(BackHandler, 'exitApp').mockImplementation(() => {});
    const id = await seed();
    const result = await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const emitter = require('react-native/Libraries/EventEmitter/RCTDeviceEventEmitter')
      .default as { emit(event: string, payload: object): void };
    await act(async () => {
      emitter.emit('hardwareBackPress', {});
    });
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${id}`);
    });
    await fireEvent.press(await screen.findByRole('button', { name: 'Edit guide' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/guides/${id}/edit`);
    });
    await settle();

    await press('Save details');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 4',
      'Sc in each',
    ]);
  });

  it('G-R5c: an open edit survives a Patterns-tab leave and a return, and Save details commits it', async () => {
    const id = await seed();
    const result = await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await pressTab(result, 'Patterns', '/patterns');
    await navigate(result, `/guides/${id}/edit`);
    await settle();

    await press('Save details');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 4',
      'Sc in each',
    ]);
  });

  it('G-R6: an open edit on guide A is never written by guide B’s Save details', async () => {
    const alpha = await seed('Alpha');
    const bravo = await seed('Bravo');
    const result = await openEditor(alpha);

    await openStep(2);
    await type('Edit step 2 instruction', 'typed on alpha');
    await pressTab(result, 'Guides', '/guides');
    await navigate(result, `/guides/${bravo}/edit`);
    await settle();
    await type('Guide title', 'Bravo 2');
    await press('Save details');

    expect(await stored(bravo)).toMatchObject({
      title: 'Bravo 2',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect((await stored(alpha)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 3',
      'Sc in each',
    ]);
  });

  it('G-R7: a row closed by Cancel no longer blocks Save details', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', '');
    await press('Cancel editing step 2');
    await type('Guide title', 'Cancelled');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Cancelled',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-R8: an open edit on step 3 follows its step past a delete above it: the line uses its new number and the text lands on that step', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(3);
    await type('Edit step 3 instruction', 'Sc twice');
    await type('Edit step 3 timestamp', 'later');
    await press('Delete step 1');

    // Now step 2 of 2, still open with its text.
    expect(screen.getByLabelText('Edit step 2 instruction')).toHaveDisplayValue(
      'Sc twice',
    );
    await press('Save details');
    expect(alertTexts()).toStrictEqual([
      blockedLine('Edit step 2 timestamp'),
      TIMESTAMP_ERROR,
    ]);

    await type('Edit step 2 timestamp', '1:10');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      instructions: ['Chain 3', 'Sc twice'],
      offsets: [null, 70_000],
      notesPerStep: [null, 'n3'],
    });
  });

  it('G-R8b: an open edit on step 1 follows its step down a move, and lands on it', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(1);
    await type('Edit step 1 instruction', 'Magic ring, tight');
    await press('Move step 2 up');

    expect(screen.getByLabelText('Edit step 2 instruction')).toHaveDisplayValue(
      'Magic ring, tight',
    );
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      instructions: ['Chain 3', 'Magic ring, tight', 'Sc in each'],
      offsets: [null, 10_000, 65_000],
    });
  });

  it('G-R9: Save details while a refresh is in flight writes the edit; the refresh then adds the creator and keeps the edit', async () => {
    const id = await seed();
    await openEditor(id);
    const metadata = deferredMetadata();

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await type('Guide title', 'Typed title');
    await press('Refresh metadata from YouTube');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Typed title',
      instructions: ['Magic ring', 'Chain 4', 'Sc in each'],
    });

    await metadata.resolveOk();

    expect(await stored(id)).toMatchObject({
      title: 'Typed title',
      creator: 'Yarn Co',
      instructions: ['Magic ring', 'Chain 4', 'Sc in each'],
    });
    expect(stepOpen(2)).toBe(false);
  });

  it('G-R9b: a refresh that resolves while a row is open leaves it open with its text, and Save details then writes it', async () => {
    const id = await seed();
    await openEditor(id);
    const metadata = deferredMetadata();

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await press('Refresh metadata from YouTube');
    await metadata.resolveOk();

    expect((await stored(id)).creator).toBe('Yarn Co');
    expect(screen.getByLabelText('Edit step 2 instruction')).toHaveDisplayValue(
      'Chain 4',
    );
    await press('Save details');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 4',
      'Sc in each',
    ]);
  });

  it('G-P1: a paste waiting on its own review is left alone by Save details (owner Q2 (a))', async () => {
    const id = await seed();
    await openEditor(id);

    await type('Pasted YouTube chapters or transcript', '0:00 Intro\n1:10 Magic ring');
    await press('Review pasted steps');
    await screen.findByRole('button', { name: 'Add 2 steps' });
    await type('Guide title', 'Pasted later');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Pasted later',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect(screen.getByRole('button', { name: 'Add 2 steps' })).toBeOnTheScreen();
  });

  it('G-P1b: pasted text not yet reviewed is left alone by Save details: the title saves, no step is added, the text stays (owner Q2 (a))', async () => {
    const id = await seed();
    await openEditor(id);

    const pasted = '0:00 Intro\n1:10 Magic ring';
    await type('Pasted YouTube chapters or transcript', pasted);
    await type('Guide title', 'Pasted later');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Pasted later',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect(alertTexts()).toStrictEqual([]);
    expect(screen.getByLabelText('Pasted YouTube chapters or transcript')).toHaveDisplayValue(
      pasted,
    );
  });

  it('G-U1: an open edit that changes nothing is closed but not written, so an imported step is not stamped as maker-edited', async () => {
    const id = await seed();
    await openEditor(id);
    const before = (await stored(id)).steps[1];

    await openStep(2);
    await type('Guide title', 'X');
    await press('Save details');

    const after = (await stored(id)).steps[1];
    expect((await stored(id)).title).toBe('X');
    expect(after?.userModifiedAt).toBeUndefined();
    expect(after?.updatedAt).toBe(before?.updatedAt);
    expect(stepOpen(2)).toBe(false);
  });

  it('G-U1b: an open edit with a changed instruction is written and stamped', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await press('Save details');

    expect((await stored(id)).steps[1]?.userModifiedAt).toEqual(expect.any(Number));
  });

  it('G-U1c: an open edit that changes only the timestamp is written and stamped', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 timestamp', '0:45');
    await press('Save details');

    const after = (await stored(id)).steps[1];
    expect(after?.videoOffsetMs).toBe(45_000);
    expect(after?.userModifiedAt).toEqual(expect.any(Number));
  });

  it('G-U1d: an open edit that changes only the note is written and stamped', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(3);
    await type('Edit step 3 note', 'n3 changed');
    await press('Save details');

    const after = (await stored(id)).steps[2];
    expect(after?.note).toBe('n3 changed');
    expect(after?.userModifiedAt).toEqual(expect.any(Number));
  });

  it('G-U1e: an open edit that changes only the transcript excerpt is written and stamped', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 transcript excerpt', 'chain three loosely');
    await press('Save details');

    const after = (await stored(id)).steps[1];
    expect(after?.transcriptExcerpt).toBe('chain three loosely');
    expect(after?.userModifiedAt).toEqual(expect.any(Number));
  });

  it('G-U2: the row’s own Save on an edit that changes nothing closes the row without writing, as Save details does', async () => {
    const id = await seed();
    await openEditor(id);
    const before = (await stored(id)).steps[1];

    await openStep(2);
    await press('Save step 2');

    const after = (await stored(id)).steps[1];
    expect(after?.userModifiedAt).toBeUndefined();
    expect(after?.updatedAt).toBe(before?.updatedAt);
    expect(stepOpen(2)).toBe(false);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await press('Save step 2');

    expect((await stored(id)).steps[1]).toMatchObject({
      instruction: 'Chain 4',
      userModifiedAt: expect.any(Number),
    });
  });
});

describe('guide editor: activations in one tick (issue #119)', () => {
  it('G-D1: Save details activated twice before a re-render adds the card once and writes the edit', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await type('New step instruction', 'X');
    await sameTick('Save details', 'Save details');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 4',
      'Sc in each',
      'X',
    ]);
  });

  it('G-D2: a second Save details after the first has settled runs again, finding nothing open', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step instruction', 'X');
    await press('Save details');
    await type('Guide title', 'Second');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Second',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each', 'X'],
    });
  });

  // Owner decision https://github.com/ciaran-slow/MellowMaker/issues/119#issuecomment-7680743597:
  // two controls activated in one tick behave no worse than `main`. Each case
  // pins the result of the same two taps one after the other, in that order.
  it.each([
    ['Add step', 'Save details'],
    ['Save details', 'Add step'],
  ])(
    'G-D3: %s then %s in one tick add the card’s step once and empty the card',
    async (first, second) => {
      const id = await seed();
      await openEditor(id);

      await type('New step instruction', 'X');
      await type('Guide title', 'Renamed');
      await sameTick(first, second);

      expect(await stored(id)).toMatchObject({
        title: 'Renamed',
        instructions: ['Magic ring', 'Chain 3', 'Sc in each', 'X'],
      });
      expect(screen.getByLabelText('New step instruction')).toHaveDisplayValue('');
      expect(alertTexts()).toStrictEqual([]);
    },
  );

  it('G-D3b: Add step twice in one tick adds the step once (S-1g on the guide card, #72)', async () => {
    const id = await seed();
    await openEditor(id);

    await type('New step instruction', 'X');
    await sameTick('Add step', 'Add step');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 3',
      'Sc in each',
      'X',
    ]);
  });

  it('G-D3c: Add step and Save details in one tick, with an open edit too: the edit is written once and the card added once', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await type('New step instruction', 'X');
    await sameTick('Add step', 'Save details');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Chain 4',
      'Sc in each',
      'X',
    ]);
    expect(stepOpen(2)).toBe(false);
  });

  it('G-D5: Cancel on an open step then Save details in one tick: the cancelled text is not written or stamped; the title is', async () => {
    const id = await seed();
    await openEditor(id);
    const before = (await stored(id)).steps[1];

    await openStep(2);
    await type('Edit step 2 instruction', 'Cancelled text');
    await type('Guide title', 'Renamed');
    await sameTick('Cancel editing step 2', 'Save details');

    const after = await stored(id);
    expect(after).toMatchObject({
      title: 'Renamed',
      instructions: ['Magic ring', 'Chain 3', 'Sc in each'],
    });
    expect(after.steps[1]?.userModifiedAt).toBeUndefined();
    expect(after.steps[1]?.updatedAt).toBe(before?.updatedAt);
    expect(stepOpen(2)).toBe(false);
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-D5b: Cancel on a refused open step then Save details in one tick: the cancelled row does not block the save', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 timestamp', '1:75');
    await type('Guide title', 'Renamed');
    await sameTick('Cancel editing step 2', 'Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Renamed',
      offsets: [10_000, null, 65_000],
    });
    expect(alertTexts()).toStrictEqual([]);
  });

  it('G-D5c: Save details then Cancel in one tick: Save details came first, so it writes the open edit, as the two taps one after the other do', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Saved first');
    await sameTick('Save details', 'Cancel editing step 2');

    expect((await stored(id)).instructions).toStrictEqual([
      'Magic ring',
      'Saved first',
      'Sc in each',
    ]);
    expect(stepOpen(2)).toBe(false);
  });

  it('G-D4b: Save details then Save step 2 in one tick leave step 2 with the typed text', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await type('Edit step 2 timestamp', '0:20');
    await sameTick('Save details', 'Save step 2');

    expect(await stored(id)).toMatchObject({
      instructions: ['Magic ring', 'Chain 4', 'Sc in each'],
      offsets: [10_000, 20_000, 65_000],
    });
    expect(stepOpen(2)).toBe(false);
  });

  it('G-D4: Save step 2 and Save details in one tick leave step 2 with the typed text', async () => {
    const id = await seed();
    await openEditor(id);

    await openStep(2);
    await type('Edit step 2 instruction', 'Chain 4');
    await type('Edit step 2 timestamp', '0:20');
    await sameTick('Save step 2', 'Save details');

    expect(await stored(id)).toMatchObject({
      instructions: ['Magic ring', 'Chain 4', 'Sc in each'],
      offsets: [10_000, 20_000, 65_000],
    });
  });

  it.each([
    ['Back to guide first', ['Back to guide', 'Save details'], (id: string) => `/guides/${id}`],
    ['Save details first', ['Save details', 'Back to guide'], (id: string) => `/guides/${id}`],
    ['the Patterns tab first', [{ tab: 'Patterns' }, 'Save details'], () => '/patterns'],
    ['Save details first, then the Patterns tab', ['Save details', { tab: 'Patterns' }], () => '/patterns'],
  ] as const)(
    'G-D6 (%s): leaving and Save details in one tick write the title and the open edit once, and leave',
    async (_order, controls, landing) => {
      const id = await seed();
      const result = await openEditor(id);

      await openStep(2);
      await type('Edit step 2 instruction', 'Chain 4');
      await type('New step instruction', 'X');
      await type('Guide title', 'Renamed');
      await sameTick(...controls);
      await waitFor(() => {
        expect(result.getPathname()).toBe(landing(id));
      });

      expect(await stored(id)).toMatchObject({
        title: 'Renamed',
        instructions: ['Magic ring', 'Chain 4', 'Sc in each', 'X'],
      });
    },
  );
});
