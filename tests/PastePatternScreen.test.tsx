import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Repositories } from '@/data/contracts/appDatabase';
import { PastePatternScreen } from '@/features/patterns/presentation/PastePatternScreen';
import { RepositoriesContext } from '@/ui/database/repositoriesContext';

import { F1, F2, F5 } from './support/pastedPatternFixtures';
import { createTestDatabase, type TestDatabase } from './support/sqliteHarness';

const mockReplace = jest.fn();
const mockNavigate = jest.fn();

// Rendered outside a navigator: navigation is captured, not performed. The
// real router drives the revisit scenarios in `patternsNavigation.test.tsx`.
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: mockReplace,
    back: jest.fn(),
    navigate: mockNavigate,
  }),
  // `useBackToParent` scopes its Android system-back listener to focus; focus
  // is never simulated here.
  useFocusEffect: () => {},
}));

const safeAreaMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

const NO_STEPS =
  "We couldn't find any steps in that text. Make sure the rounds or rows are included and try again.";
const SAVE_FAILED =
  "We couldn't save that pattern. Nothing was saved and your review is still here — try again.";

/**
 * Issue #93 §6.5: the paste screen against the real harness repositories, the
 * one write wrapped in a spy. Every pinned value is text, a role, a label, a
 * prop or a call — no NativeWind class is resolved under jest-expo.
 */
describe('PastePatternScreen', () => {
  let database: TestDatabase;
  let repositories: Repositories;
  let create: jest.SpyInstance;

  function patternCount(): number {
    return (
      database.connection.first<{ readonly total: number }>(
        'SELECT COUNT(*) AS total FROM pattern',
      )?.total ?? -1
    );
  }

  async function renderScreen() {
    await render(
      <SafeAreaProvider initialMetrics={safeAreaMetrics}>
        <RepositoriesContext.Provider value={repositories}>
          <PastePatternScreen />
        </RepositoriesContext.Provider>
      </SafeAreaProvider>,
    );
  }

  async function pasteAndReview(raw: string) {
    await fireEvent.changeText(screen.getByLabelText('Pasted pattern text'), raw);
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
  }

  beforeEach(() => {
    mockReplace.mockClear();
    mockNavigate.mockClear();
    database = createTestDatabase();
    repositories = database.repositories;
    create = jest.spyOn(repositories.patterns, 'createPatternWithSections');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    database.close();
  });

  describe('nothing is written before Save (issue #93 AC)', () => {
    it('Review writes nothing', async () => {
      const before = patternCount();
      await renderScreen();
      await pasteAndReview(F1);

      expect(await screen.findByRole('header', { name: 'Section 1 of 3: Body' })).toBeOnTheScreen();
      expect(create).toHaveBeenCalledTimes(0);
      expect(patternCount()).toBe(before);
    });

    it('Discard writes nothing and clears the paste', async () => {
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Discard' }));

      expect(create).toHaveBeenCalledTimes(0);
      expect(screen.getByLabelText('Pasted pattern text').props.value).toBe('');
      expect(screen.queryByRole('button', { name: 'Save pattern' })).not.toBeOnTheScreen();
    });

    it('Edit pasted text writes nothing and keeps the paste as it was', async () => {
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Edit pasted text' }));

      expect(create).toHaveBeenCalledTimes(0);
      expect(screen.getByLabelText('Pasted pattern text').props.value).toBe(F1);
    });
  });

  it("says MellowMaker doesn't send the paste, in both phases (issue #132)", async () => {
    const privacyLine =
      "MellowMaker reads this text on your phone and doesn't send it anywhere. Only what you keep is saved.";
    await renderScreen();

    expect(screen.getByText(privacyLine)).toBeOnTheScreen();
    expect(screen.queryByText(/Nothing is sent anywhere/)).toBeNull();

    await pasteAndReview(F1);

    expect(await screen.findByRole('header', { name: 'Section 1 of 3: Body' })).toBeOnTheScreen();
    expect(screen.getByText(privacyLine)).toBeOnTheScreen();
  });

  it('saves the reviewed, edited draft as exactly the mapped input and opens it', async () => {
    await renderScreen();
    await pasteAndReview(F1);

    // Edit Body step 2.
    await fireEvent.press(screen.getByRole('button', { name: 'Edit step 2' }));
    await fireEvent.changeText(screen.getByLabelText('Edit step 2'), 'Rnd 2: inc x6 (12)');
    await fireEvent.press(screen.getByRole('button', { name: 'Save step 2' }));
    // Remove Wings step 3 (step 12 across the pattern).
    await fireEvent.press(screen.getByRole('button', { name: 'Delete step 12' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0]).toStrictEqual({
      title: 'Buzzy the Bumblebee',
      // Owner decision 5: the assistant's opener and closer are kept, in the notes.
      notes: `Sure! Here's a cute beginner-friendly amigurumi bee pattern 🐝

This little bee works up in about an hour and is perfect for beginners.

Materials
- Worsted weight yarn in yellow and black
- 3.5 mm crochet hook
- 6 mm safety eyes
- Fiberfill stuffing
- Tapestry needle

Abbreviations
- MR – magic ring
- sc – single crochet
- inc – increase (2 sc in the same stitch)
- dec – invisible decrease

Finished size: about 8 cm tall

Let me know if you'd like a version with antennae! Happy crocheting! 🐝`,
      sections: [
        {
          title: 'Body',
          steps: [
            'Rnd 1: 6 sc in MR (6)',
            'Rnd 2: inc x6 (12)',
            'Rnd 3: *sc, inc* repeat 6 times (18)',
            'Rnds 4–6: sc around (18)',
            'Rnd 7: sc around (18)',
            'Insert safety eyes between Rnds 4 and 5, 6 sts apart.',
            'Rnd 8: *sc, dec* repeat 6 times (12)',
            'Stuff firmly.',
            'Rnd 9: dec around (6). Fasten off and close the hole.',
          ],
        },
        {
          title: 'Wings (make 2)',
          steps: ['With white, ch 6.', 'Row 1: sc in 2nd ch from hook and across (5)'],
        },
        {
          title: 'Assembly',
          steps: ['Sew the wings to the top of the body.', 'Embroider a smile with black yarn.'],
        },
      ],
    });
    const savedId = repositories.patterns.listPatterns()[0]?.id;
    expect(mockReplace).toHaveBeenCalledWith({
      pathname: '/patterns/[patternId]',
      params: { patternId: savedId },
    });
    // Reset before leaving: the mounted screen is an empty paste again.
    expect(screen.getByLabelText('Pasted pattern text').props.value).toBe('');
  });

  it('writes once when Save is pressed twice before a re-render', async () => {
    await renderScreen();
    await pasteAndReview(F2);
    const save = screen.getByRole('button', { name: 'Save pattern' });

    // Both taps reach the SAME rendered handler before React re-renders, as a
    // fast double tap does: one act, two synchronous activations of the host
    // press target (Pressability's `onClick` calls the `onPress` it was given).
    await act(async () => {
      save.props.onClick({ nativeEvent: {} });
      save.props.onClick({ nativeEvent: {} });
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  it('keeps the draft after a failed save, and Try again writes it', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    announce.mockClear();
    create.mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    const before = patternCount();
    await renderScreen();
    await pasteAndReview(F2);
    await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

    expect(screen.getByRole('alert')).toHaveTextContent(SAVE_FAILED);
    expect(announce).toHaveBeenCalledWith(SAVE_FAILED);
    expect(patternCount()).toBe(before);
    expect(screen.getByLabelText('Step 1 of 4: Ch 4, join with sl st to form a ring.')).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(create).toHaveBeenCalledTimes(2);
    expect(patternCount()).toBe(before + 1);
    expect(mockReplace).toHaveBeenCalledTimes(1);
  });

  describe('rejections and the parse outcome are spoken (issue #93 §5)', () => {
    let announce: jest.SpyInstance;

    beforeEach(() => {
      announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});
      // jest-expo's announcer is already a mock, so its calls outlive a restore.
      announce.mockClear();
    });

    it('shows the no-steps message through CraftInlineError and speaks a repeat', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F5);

      expect(screen.getByRole('alert')).toHaveTextContent(NO_STEPS);
      await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));

      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([NO_STEPS, NO_STEPS]);
      expect(create).toHaveBeenCalledTimes(0);
    });

    it('Android: a repeated rejection remounts the alert', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await renderScreen();
      await pasteAndReview(F5);
      const first = screen.getByRole('alert').props.nativeID;
      await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));

      expect(announce).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').props.nativeID).not.toBe(first);
    });

    it('announces "Found 3 sections and 14 steps." for F1', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F1);

      expect(screen.getByText('Found 3 sections and 14 steps.')).toBeOnTheScreen();
      expect(announce).toHaveBeenCalledWith('Found 3 sections and 14 steps.');
    });

    it('replaces the "Found" line with the live count once a step is removed (verify finding 5)', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Delete step 12' }));

      expect(screen.queryByText('Found 3 sections and 14 steps.')).not.toBeOnTheScreen();
      expect(screen.getByText('Keeping 3 sections and 13 steps.')).toBeOnTheScreen();
      // Editing a step's text changes no count, so the line does not change.
      await fireEvent.press(screen.getByRole('button', { name: 'Edit step 1' }));
      await fireEvent.changeText(screen.getByLabelText('Edit step 1'), 'Rnd 1: 6 sc in a magic ring (6)');
      await fireEvent.press(screen.getByRole('button', { name: 'Save step 1' }));
      expect(screen.getByText('Keeping 3 sections and 13 steps.')).toBeOnTheScreen();
    });

    it('counts only sections that still hold a step once a move empties one (verify finding 7)', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F1);
      // Wings is steps 10–12. Moving Wings' first step up lands it at the end of
      // Body, so Wings' first step is then step 11, then 12: three moves empty
      // Wings without removing a step.
      for (const step of [10, 11, 12]) {
        await fireEvent.press(screen.getByRole('button', { name: `Move step ${step} up` }));
      }

      expect(screen.queryByText('Found 3 sections and 14 steps.')).not.toBeOnTheScreen();
      expect(screen.getByText('Keeping 2 sections and 14 steps.')).toBeOnTheScreen();
    });

    it('announces "Found 4 steps." for a one-section paste (F2)', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F2);

      expect(announce).toHaveBeenCalledWith('Found 4 steps.');
    });

    it('speaks a repeated Save refusal again (the save attempt, issue #66)', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.changeText(screen.getByLabelText('Pattern title'), ' ');
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

      const title = 'Give your pattern a name to save it.';
      expect(announce.mock.calls.map(([text]) => text).filter((t) => t === title)).toHaveLength(2);
    });

    it('speaks a repeated section-name refusal again (the rename attempt, issue #66)', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Rename section 1' }));
      await fireEvent.changeText(screen.getByLabelText('Section 1 name'), '');
      await fireEvent.press(screen.getByRole('button', { name: 'Save section 1 name' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Save section 1 name' }));

      const message = 'Give this section a name.';
      expect(announce.mock.calls.map(([text]) => text).filter((t) => t === message)).toHaveLength(2);
    });

    it('speaks the same outcome again on a second Review of the same text', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await renderScreen();
      await pasteAndReview(F2);
      await fireEvent.press(screen.getByRole('button', { name: 'Edit pasted text' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));

      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        'Found 4 steps.',
        'Found 4 steps.',
      ]);
    });
  });

  it('keeps Review pattern disabled, and inert, while the field is blank', async () => {
    await renderScreen();
    const review = screen.getByRole('button', { name: 'Review pattern' });

    expect(review.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(review);
    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();

    await fireEvent.changeText(screen.getByLabelText('Pasted pattern text'), '  \n ');
    expect(screen.getByRole('button', { name: 'Review pattern' }).props.accessibilityState).toMatchObject({
      disabled: true,
    });
  });

  describe('validation stops Save (issue #93 §3.2)', () => {
    it('refuses a blanked section name with "Give this section a name."', async () => {
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Rename section 2' }));
      await fireEvent.changeText(screen.getByLabelText('Section 2 name'), '   ');
      await fireEvent.press(screen.getByRole('button', { name: 'Save section 2 name' }));

      expect(screen.getByRole('alert')).toHaveTextContent('Give this section a name.');
      // Issue #98: Save pattern no longer saves past the open, blank rename —
      // before #98 it saved the old name and dropped the field silently.
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

      expect(create).toHaveBeenCalledTimes(0);
      expect(
        screen.getAllByRole('alert').map((node) => node.props.children),
      ).toStrictEqual([
        'Give this section a name.',
        "Can't save yet. Fix or cancel: Section 2 name.",
      ]);

      // Cancelling the rename lets Save pattern write the name it had.
      await fireEvent.press(screen.getByRole('button', { name: 'Cancel renaming section 2' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0]?.[0].sections[1].title).toBe('Wings (make 2)');
    });

    it('renames a section, and the rename is what is saved', async () => {
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Rename section 2' }));
      await fireEvent.changeText(screen.getByLabelText('Section 2 name'), '  Wings  ');
      await fireEvent.press(screen.getByRole('button', { name: 'Save section 2 name' }));

      expect(screen.getByRole('header', { name: 'Section 2 of 3: Wings' })).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));
      expect(create.mock.calls[0]?.[0].sections.map((s: { title: string }) => s.title)).toStrictEqual([
        'Body',
        'Wings',
        'Assembly',
      ]);
    });

    it('refuses a blank title with the title message and writes nothing', async () => {
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.changeText(screen.getByLabelText('Pattern title'), '  ');
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

      expect(screen.getByRole('alert')).toHaveTextContent('Give your pattern a name to save it.');
      expect(create).toHaveBeenCalledTimes(0);
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('asks for a title when the paste had none', async () => {
      await renderScreen();
      await pasteAndReview('Rnd 1: 6 sc in MR (6)\nRnd 2: inc around (12)');

      expect(screen.getByLabelText('Pattern title').props.value).toBe('');
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));
      expect(screen.getByRole('alert')).toHaveTextContent('Give your pattern a name to save it.');
      expect(create).toHaveBeenCalledTimes(0);
    });

    it('refuses a draft with every step removed', async () => {
      await renderScreen();
      await pasteAndReview('Little Ring\nCh 4.');
      await fireEvent.press(screen.getByRole('button', { name: 'Delete step 1' }));

      expect(screen.getByText("No steps left in this section. It won't be saved.")).toBeOnTheScreen();
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Keep at least one step to save this pattern.',
      );
      expect(create).toHaveBeenCalledTimes(0);
    });
  });

  describe('labels, numbering and moves', () => {
    it('labels section headings and numbers step rows across sections', async () => {
      await renderScreen();
      await pasteAndReview(F1);

      expect(
        screen.getByRole('header', { name: 'Section 2 of 3: Wings (make 2)' }),
      ).toBeOnTheScreen();
      expect(screen.getByLabelText('Step 10 of 14: With white, ch 6.')).toBeOnTheScreen();
      // The opener and the front matter landed in the editable notes field
      // (owner decisions 2 and 5).
      expect(screen.getByLabelText('Pattern notes').props.value).toMatch(
        /^Sure! Here's a cute beginner-friendly amigurumi bee pattern 🐝\n\nThis little bee/,
      );
      expect(screen.getByLabelText('Pattern title').props.value).toBe('Buzzy the Bumblebee');
    });

    it('disables Move up on the first step and Move down on the last, and both are inert', async () => {
      await renderScreen();
      await pasteAndReview(F1);
      const up = screen.getByRole('button', { name: 'Move step 1 up' });
      const down = screen.getByRole('button', { name: 'Move step 14 down' });

      expect(up.props.accessibilityState).toMatchObject({ disabled: true });
      expect(down.props.accessibilityState).toMatchObject({ disabled: true });
      expect(
        screen.getByRole('button', { name: 'Move step 9 down' }).props.accessibilityState,
      ).toMatchObject({ disabled: false });

      await fireEvent.press(up);
      await fireEvent.press(down);
      expect(screen.getByLabelText('Step 1 of 14: Rnd 1: 6 sc in MR (6)')).toBeOnTheScreen();
      expect(
        screen.getByLabelText('Step 14 of 14: Embroider a smile with black yarn.'),
      ).toBeOnTheScreen();
    });

    it('moves the last Body step down across the boundary to the top of Wings', async () => {
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Move step 9 down' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

      const sections = create.mock.calls[0]?.[0].sections as { title: string; steps: string[] }[];
      expect(sections[0]?.steps).toHaveLength(8);
      expect(sections[1]?.steps[0]).toBe('Rnd 9: dec around (6). Fasten off and close the hole.');
    });
  });

  describe('open fields at Save pattern (issue #98)', () => {
    const STEP_1 = 'Ch 4, join with sl st to form a ring.';

    async function editStep1(text: string) {
      await fireEvent.press(screen.getByRole('button', { name: 'Edit step 1' }));
      await fireEvent.changeText(screen.getByLabelText('Edit step 1'), text);
    }

    it('a failed write keeps the draft unchanged and the open field open with its text; Try again writes the typed text', async () => {
      create.mockImplementationOnce(() => {
        throw new Error('disk full');
      });
      const before = patternCount();
      await renderScreen();
      await pasteAndReview(F2);
      await editStep1('Ch 5, join.');
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

      expect(screen.getByRole('alert')).toHaveTextContent(SAVE_FAILED);
      expect(patternCount()).toBe(before);
      // The row still shows the draft's old text, with the typed edit open below it.
      expect(screen.getByLabelText(`Step 1 of 4: ${STEP_1}`)).toBeOnTheScreen();
      expect(screen.getByLabelText('Edit step 1').props.value).toBe('Ch 5, join.');
      expect(screen.getByRole('button', { name: 'Try again' })).toBeOnTheScreen();
      expect(create.mock.calls[0]?.[0].sections[0].steps[0]).toBe('Ch 5, join.');

      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

      expect(create).toHaveBeenCalledTimes(2);
      expect(create.mock.calls[1]?.[0].sections[0].steps[0]).toBe('Ch 5, join.');
      expect(patternCount()).toBe(before + 1);
    });

    it('Cancel after a failed save undoes the edit: the draft was never changed', async () => {
      create.mockImplementationOnce(() => {
        throw new Error('disk full');
      });
      await renderScreen();
      await pasteAndReview(F2);
      await editStep1('Ch 5, join.');
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Cancel editing step 1' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

      expect(create.mock.calls[1]?.[0].sections[0].steps[0]).toBe(STEP_1);
    });

    it('writes once, with the open edit, when Save is pressed twice before a re-render', async () => {
      await renderScreen();
      await pasteAndReview(F2);
      await editStep1('Ch 5, join.');
      const save = screen.getByRole('button', { name: 'Save pattern' });

      await act(async () => {
        save.props.onClick({ nativeEvent: {} });
        save.props.onClick({ nativeEvent: {} });
      });

      expect(create).toHaveBeenCalledTimes(1);
      expect(create.mock.calls[0]?.[0].sections[0].steps[0]).toBe('Ch 5, join.');
      expect(mockReplace).toHaveBeenCalledTimes(1);
    });

    it('Android: a blocked Save pattern advances the step row, the rename and the blocked line identities on a repeat', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await renderScreen();
      await pasteAndReview(F1);
      await fireEvent.press(screen.getByRole('button', { name: 'Rename section 1' }));
      await fireEvent.changeText(screen.getByLabelText('Section 1 name'), '');
      await editStep1(' ');
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));
      const first = screen.getAllByRole('alert').map((node) => node.props.nativeID);
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));
      const second = screen.getAllByRole('alert').map((node) => node.props.nativeID);

      expect(screen.getAllByRole('alert').map((node) => node.props.children)).toStrictEqual([
        'Give this section a name.',
        'Write what this step does before adding it.',
        "Can't save yet. Fix or cancel: Section 1 name, Edit step 1.",
      ]);
      expect(first).toHaveLength(3);
      second.forEach((id, index) => {
        expect(id).not.toBe(first[index]);
      });
      expect(create).toHaveBeenCalledTimes(0);
    });

    it('nothing is written before Save: an open edit then Discard writes nothing', async () => {
      const before = patternCount();
      await renderScreen();
      await pasteAndReview(F2);
      await editStep1('Ch 5, join.');
      await fireEvent.press(screen.getByRole('button', { name: 'Discard' }));

      expect(create).toHaveBeenCalledTimes(0);
      expect(patternCount()).toBe(before);
    });

    it('a field rule refusing Save (blank title) leaves the open edit open and the draft unchanged', async () => {
      await renderScreen();
      await pasteAndReview(F2);
      await editStep1('Ch 5, join.');
      await fireEvent.changeText(screen.getByLabelText('Pattern title'), ' ');
      await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

      expect(create).toHaveBeenCalledTimes(0);
      expect(screen.getByLabelText('Edit step 1').props.value).toBe('Ch 5, join.');
      expect(screen.getByLabelText(`Step 1 of 4: ${STEP_1}`)).toBeOnTheScreen();
    });
  });

  it('caps the paste field at ten body lines so it scrolls inside itself', async () => {
    await renderScreen();

    // 10 × 24pt of text plus the 24pt bottom line the field always keeps.
    expect(screen.getByTestId('pattern-paste-field').props.style).toMatchObject({
      maxHeight: 264,
    });
  });

  it('Back to new pattern navigates to the New pattern form, writing nothing', async () => {
    await renderScreen();
    await pasteAndReview(F1);
    await fireEvent.press(screen.getByRole('button', { name: 'Back to new pattern' }));

    expect(mockNavigate).toHaveBeenCalledWith('/patterns/new');
    expect(create).toHaveBeenCalledTimes(0);
  });
});
