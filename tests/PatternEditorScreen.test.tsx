import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AccessibilityInfo, PixelRatio, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Repositories } from '@/data/contracts/appDatabase';
import { PatternEditorScreen } from '@/features/patterns/presentation/PatternEditorScreen';
import { PATTERN_CREATE_FAILED } from '@/features/patterns/presentation/patternLabels';
import { RepositoriesContext } from '@/ui/database/repositoriesContext';

import { createTestDatabase, type TestDatabase } from './support/sqliteHarness';

const mockPush = jest.fn();
const mockReplace = jest.fn();
const mockBack = jest.fn();
const mockNavigate = jest.fn();

// The editor is rendered outside a navigator here, so navigation is captured
// rather than performed; the navigation suite drives the real router.
jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: mockPush,
    replace: mockReplace,
    back: mockBack,
    navigate: mockNavigate,
  }),
  useLocalSearchParams: () => ({}),
  // `useBackToParent` scopes its Android system-back listener to focus; the
  // router-level suites drive that, so here focus is never simulated.
  useFocusEffect: () => {},
}));

const safeAreaMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

function tree(repositories: Repositories, patternId?: string) {
  return (
    <SafeAreaProvider initialMetrics={safeAreaMetrics}>
      <RepositoriesContext.Provider value={repositories}>
        <PatternEditorScreen {...(patternId === undefined ? {} : { patternId })} />
      </RepositoriesContext.Provider>
    </SafeAreaProvider>
  );
}

describe('PatternEditorScreen', () => {
  let database: TestDatabase;
  let repositories: Repositories;

  beforeEach(() => {
    mockPush.mockClear();
    mockReplace.mockClear();
    mockBack.mockClear();
    mockNavigate.mockClear();
    database = createTestDatabase();
    repositories = database.repositories;
  });

  afterEach(() => {
    jest.restoreAllMocks();
    database.close();
  });

  it('creates a pattern with ordered steps and navigates into edit mode', async () => {
    await render(tree(repositories));

    await fireEvent.changeText(
      screen.getByLabelText('Pattern title'),
      'Sunrise Blanket',
    );
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'Chain 41',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'Single crochet across',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));

    expect(
      screen.getByLabelText('Step 1 of 2: Chain 41'),
    ).toBeOnTheScreen();
    expect(
      screen.getByLabelText('Step 2 of 2: Single crochet across'),
    ).toBeOnTheScreen();

    await fireEvent.press(
      screen.getByRole('button', { name: 'Create pattern' }),
    );

    expect(mockReplace).toHaveBeenCalledTimes(1);
    const target = mockReplace.mock.calls[0]?.[0] as {
      pathname: string;
      params: { patternId: string };
    };
    expect(target.pathname).toBe('/patterns/[patternId]');

    const persisted = repositories.patterns.getPatternWithSteps(
      target.params.patternId,
    );
    expect(persisted?.pattern.title).toBe('Sunrise Blanket');
    expect(persisted?.steps.map((step) => step.instruction)).toStrictEqual([
      'Chain 41',
      'Single crochet across',
    ]);
  });

  it('keeps Create pattern disabled and shows the field error for a blank title', async () => {
    await render(tree(repositories));

    expect(
      screen.getByRole('button', { name: 'Create pattern' }).props
        .accessibilityState.disabled,
    ).toBe(true);
    expect(
      screen.getByText('Give your pattern a name to save it.'),
    ).toBeOnTheScreen();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('renames a pattern and persists it offline', async () => {
    const created = repositories.patterns.createPattern({
      title: 'Draft title',
      steps: ['One'],
    });

    await render(tree(repositories, created.pattern.id));
    await screen.findByRole('header', { name: 'Edit pattern' });

    await fireEvent.changeText(
      screen.getByLabelText('Pattern title'),
      'Final title',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));

    // A fresh read from SQLite proves the rename is durable, not just in state.
    expect(
      repositories.patterns.getPatternWithSteps(created.pattern.id)?.pattern
        .title,
    ).toBe('Final title');
  });

  it('adds, edits, reorders, and deletes steps, persisting the exact order', async () => {
    const created = repositories.patterns.createPattern({
      title: 'Steps',
      steps: ['A', 'B'],
    });

    await render(tree(repositories, created.pattern.id));
    await screen.findByLabelText('Step 1 of 2: A');

    // Add a step.
    await fireEvent.changeText(
      screen.getByLabelText('New step instruction'),
      'C',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    await screen.findByLabelText('Step 3 of 3: C');

    // Move the first step down: A, B, C -> B, A, C.
    await fireEvent.press(
      screen.getByRole('button', { name: 'Move step 1 down' }),
    );
    await screen.findByLabelText('Step 1 of 3: B');
    expect(
      repositories.patterns
        .getPatternWithSteps(created.pattern.id)
        ?.steps.map((step) => step.instruction),
    ).toStrictEqual(['B', 'A', 'C']);

    // Edit the second step (A) inline.
    await fireEvent.press(screen.getByRole('button', { name: 'Edit step 2' }));
    await fireEvent.changeText(
      screen.getByLabelText('Edit step 2'),
      'A edited',
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Save step 2' }));
    await screen.findByLabelText('Step 2 of 3: A edited');

    // Delete the first step (B) -> A edited, C, renumbered.
    await fireEvent.press(
      screen.getByRole('button', { name: 'Delete step 1' }),
    );
    await screen.findByLabelText('Step 1 of 2: A edited');
    expect(
      repositories.patterns
        .getPatternWithSteps(created.pattern.id)
        ?.steps.map((step) => step.instruction),
    ).toStrictEqual(['A edited', 'C']);
  });

  it('deletes a pattern only after the progress-warning confirmation', async () => {
    const created = repositories.patterns.createPattern({
      title: 'Doomed',
      steps: ['One'],
    });

    await render(tree(repositories, created.pattern.id));
    await screen.findByRole('header', { name: 'Edit pattern' });

    await fireEvent.press(
      screen.getByRole('button', { name: 'Delete pattern' }),
    );

    expect(screen.getByRole('alert')).toBeOnTheScreen();
    expect(screen.getByText(/saved progress/i)).toBeOnTheScreen();

    await fireEvent.press(
      screen.getByRole('button', { name: 'Yes, delete pattern' }),
    );

    expect(
      repositories.patterns.getPatternWithSteps(created.pattern.id),
    ).toBeUndefined();
    // A delete lands on its library with navigate, not replace (#95).
    expect(mockNavigate).toHaveBeenCalledWith('/patterns');
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('changes nothing when a deletion is cancelled', async () => {
    const created = repositories.patterns.createPattern({
      title: 'Survivor',
      steps: ['One', 'Two'],
    });

    await render(tree(repositories, created.pattern.id));
    await screen.findByRole('header', { name: 'Edit pattern' });

    await fireEvent.press(
      screen.getByRole('button', { name: 'Delete pattern' }),
    );
    await fireEvent.press(screen.getByRole('button', { name: 'Keep pattern' }));

    expect(screen.queryByRole('alert')).not.toBeOnTheScreen();
    const survivor = repositories.patterns.getPatternWithSteps(
      created.pattern.id,
    );
    expect(survivor?.pattern.title).toBe('Survivor');
    expect(survivor?.steps.map((step) => step.instruction)).toStrictEqual([
      'One',
      'Two',
    ]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it('keeps the editor controls usable at double text size', async () => {
    jest.spyOn(PixelRatio, 'getFontScale').mockReturnValue(2);

    await render(tree(repositories));

    expect(
      screen.getByRole('header', { name: 'New pattern' }),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('Pattern title')).toBeOnTheScreen();
    expect(
      screen.getByRole('button', { name: 'Create pattern' }),
    ).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'Add step' })).toBeOnTheScreen();
  });

  describe('a repeated identical rejection on Add step (issue #66)', () => {
    // Verify's M-K deleted `AddStepField`'s `setAttempt` bump and the whole
    // suite stayed green: the contract was migrated to six surfaces and pinned
    // at two. Closed by the #66 retro.
    const BLANK_INSTRUCTION = 'Write what this step does before adding it.';
    let announce: jest.SpyInstance;

    beforeEach(() => {
      announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});
      announce.mockClear();
    });

    async function addStep() {
      await fireEvent.press(screen.getByRole('button', { name: 'Add step' }));
    }

    it('falsifier: pressing Add step twice on a blank instruction announces twice', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await render(tree(repositories));

      await addStep();
      expect(screen.getByRole('alert')).toHaveTextContent(BLANK_INSTRUCTION);
      expect(announce).toHaveBeenCalledTimes(1);

      await addStep();

      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        BLANK_INSTRUCTION,
        BLANK_INSTRUCTION,
      ]);
    });

    it('negative branch: typing the title the failed validation did not read stays silent', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await render(tree(repositories));

      await addStep();
      expect(announce).toHaveBeenCalledTimes(1);

      await fireEvent.changeText(
        screen.getByLabelText('Pattern title'),
        'Sunrise Blanket',
      );

      expect(announce).toHaveBeenCalledTimes(1);
      expect(screen.getByRole('alert')).toHaveTextContent(BLANK_INSTRUCTION);
    });

    it('Android: the announcer never fires, and the alert identity advances', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await render(tree(repositories));

      await addStep();
      const first = screen.getByRole('alert').props.nativeID;

      await addStep();

      expect(announce).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').props.nativeID).not.toBe(first);
    });
  });

  // Issue #73: a back control navigates to its route's parent (architecture
  // §10). The screen serves two routes, so it names and reaches two parents.
  // Issue #93, owner decision 4 (A): the paste entry point lives on the New
  // pattern form only, and every paste creates a new pattern.
  describe('Paste a pattern entry point (issue #93)', () => {
    it('on /patterns/new opens the paste screen, writing nothing', async () => {
      const before = repositories.patterns.listPatterns().length;
      await render(tree(repositories));

      const paste = screen.getByRole('button', { name: 'Paste a pattern' });
      expect(paste.props.accessibilityHint).toBe('Make a pattern from text you copied');
      await fireEvent.press(paste);

      expect(mockPush).toHaveBeenCalledWith('/patterns/paste');
      expect(repositories.patterns.listPatterns()).toHaveLength(before);
    });

    it('is not offered on an existing pattern\'s editor (no append path)', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Sky Scarf',
        steps: ['Chain 20'],
      });
      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Edit pattern' });

      expect(
        screen.queryByRole('button', { name: 'Paste a pattern' }),
      ).not.toBeOnTheScreen();
    });
  });

  describe('back control (issue #73)', () => {
    it('on /patterns/new is named Back to patterns and navigates to the library', async () => {
      await render(tree(repositories));
      await screen.findByRole('header', { name: 'New pattern' });

      expect(
        screen.queryByRole('button', { name: 'Back to pattern' }),
      ).not.toBeOnTheScreen();
      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to patterns' }),
      );

      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith('/patterns');
      expect(mockBack).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('on /patterns/[patternId]/edit is named Back to pattern and navigates to that viewer', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Sky Scarf',
        steps: ['Chain 20'],
      });
      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Edit pattern' });

      expect(
        screen.queryByRole('button', { name: 'Back to patterns' }),
      ).not.toBeOnTheScreen();
      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to pattern' }),
      );

      expect(mockNavigate).toHaveBeenCalledTimes(1);
      expect(mockNavigate).toHaveBeenCalledWith({
        pathname: '/patterns/[patternId]',
        params: { patternId: created.pattern.id },
      });
      expect(mockBack).not.toHaveBeenCalled();
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('names its parent from the route, not the load state: a failed read still reads Back to pattern', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Sky Scarf',
        steps: ['Chain 20'],
      });
      jest
        .spyOn(repositories.patterns, 'getPatternWithSteps')
        .mockImplementation(() => {
          throw new Error('read failed');
        });
      await render(tree(repositories, created.pattern.id));
      expect(await screen.findByRole('alert')).toBeOnTheScreen();
      expect(
        screen.queryByRole('header', { name: 'Edit pattern' }),
      ).not.toBeOnTheScreen();

      await fireEvent.press(
        screen.getByRole('button', { name: 'Back to pattern' }),
      );

      expect(mockNavigate).toHaveBeenCalledWith({
        pathname: '/patterns/[patternId]',
        params: { patternId: created.pattern.id },
      });
    });
  });

  describe('sections (issue #82)', () => {
    let announce: jest.SpyInstance;

    beforeEach(() => {
      announce = jest
        .spyOn(AccessibilityInfo, 'announceForAccessibility')
        .mockImplementation(() => {});
      announce.mockClear();
    });

    function disabledOf(name: string): boolean | undefined {
      return screen.getByRole('button', { name }).props.accessibilityState
        ?.disabled;
    }

    /** Section titles and step instructions in reading order, from SQLite. */
    function persisted(patternId: string) {
      const read = repositories.patterns.getPatternWithSteps(patternId);

      return {
        sections: read?.sections.map((section) => section.title),
        steps: read?.steps.map((step) => [
          step.instruction,
          read.sections.findIndex((section) => section.id === step.sectionId),
        ]),
      };
    }

    /** Head [A, B] and Body [C, D]. */
    function headAndBody() {
      const created = repositories.patterns.createPattern({
        title: 'Hedgehog',
        steps: ['A', 'B'],
      });
      repositories.patterns.renameSection(created.sections[0]?.id ?? '', 'Head');
      const body = repositories.patterns.addSection(created.pattern.id, 'Body');
      repositories.patterns.addStepToSection(body.id, 'C');
      repositories.patterns.addStepToSection(body.id, 'D');

      return created.pattern.id;
    }

    it('shows one "Steps" heading with every section control disabled and the pre-section labels', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: ['A', 'B'],
      });

      await render(tree(repositories, created.pattern.id));

      expect(
        await screen.findByRole('header', { name: 'Section 1 of 1: Steps' }),
      ).toBeOnTheScreen();
      expect(disabledOf('Ungroup section')).toBe(true);
      expect(disabledOf('Move section up')).toBe(true);
      expect(disabledOf('Move section down')).toBe(true);
      expect(disabledOf('Rename section')).toBeFalsy();
      expect(screen.getByLabelText('New step instruction')).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: 'Add step' })).toBeOnTheScreen();
    });

    it('pressing the disabled Ungroup on the only section writes nothing', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: ['A'],
      });

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Ungroup section' }),
      );

      expect(persisted(created.pattern.id)).toStrictEqual({
        sections: ['Steps'],
        steps: [['A', 0]],
      });
      expect(
        screen.getByRole('header', { name: 'Section 1 of 1: Steps' }),
      ).toBeOnTheScreen();
      expect(
        screen.queryByText("We couldn't save that change"),
      ).not.toBeOnTheScreen();
    });

    it('adds a section, then ungroups it back into one, disabling Ungroup again', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: ['A', 'B'],
      });

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

      await fireEvent.changeText(screen.getByLabelText('New section name'), ' Body ');
      await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));

      expect(
        await screen.findByRole('header', { name: 'Section 2 of 2: Body' }),
      ).toBeOnTheScreen();
      expect(disabledOf('Ungroup section 1')).toBe(false);
      expect(disabledOf('Ungroup section 2')).toBe(false);
      expect(screen.getByText('No steps in this section yet.')).toBeOnTheScreen();

      await fireEvent.changeText(
        screen.getByLabelText('New step instruction for section 2'),
        'C',
      );
      await fireEvent.press(
        screen.getByRole('button', { name: 'Add step to section 2' }),
      );
      await screen.findByLabelText('Step 3 of 3: C');
      expect(persisted(created.pattern.id)).toStrictEqual({
        sections: ['Steps', 'Body'],
        steps: [
          ['A', 0],
          ['B', 0],
          ['C', 1],
        ],
      });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Ungroup section 2' }),
      );

      expect(
        await screen.findByRole('header', { name: 'Section 1 of 1: Steps' }),
      ).toBeOnTheScreen();
      expect(disabledOf('Ungroup section')).toBe(true);
      expect(persisted(created.pattern.id)).toStrictEqual({
        sections: ['Steps'],
        steps: [
          ['A', 0],
          ['B', 0],
          ['C', 0],
        ],
      });
    });

    it('moves a step across a section boundary with Move up, and disables Move down only at the end', async () => {
      const patternId = headAndBody();

      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Section 2 of 2: Body' });

      // C is the first step of Body: Move up crosses into Head.
      expect(disabledOf('Move step 3 up')).toBe(false);
      expect(disabledOf('Move step 2 down')).toBe(false);
      expect(disabledOf('Move step 4 down')).toBe(true);
      expect(disabledOf('Move step 1 up')).toBe(true);

      await fireEvent.press(screen.getByRole('button', { name: 'Move step 3 up' }));

      await waitFor(() => {
        expect(persisted(patternId)).toStrictEqual({
          sections: ['Head', 'Body'],
          steps: [
            ['A', 0],
            ['B', 0],
            ['C', 0],
            ['D', 1],
          ],
        });
      });
      expect(screen.getByLabelText('Step 3 of 4: C')).toBeOnTheScreen();

      await fireEvent.press(screen.getByRole('button', { name: 'Move step 3 down' }));
      await waitFor(() => {
        expect(persisted(patternId).steps).toStrictEqual([
          ['A', 0],
          ['B', 0],
          ['C', 1],
          ['D', 1],
        ]);
      });
    });

    it('moves the last step down into an empty last section', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Doll',
        steps: ['A', 'B'],
      });
      repositories.patterns.addSection(created.pattern.id, 'Arms');

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 2 of 2: Arms' });

      expect(disabledOf('Move step 2 down')).toBe(false);
      await fireEvent.press(
        screen.getByRole('button', { name: 'Move step 2 down' }),
      );

      await waitFor(() => {
        expect(persisted(created.pattern.id).steps).toStrictEqual([
          ['A', 0],
          ['B', 1],
        ]);
      });
      expect(disabledOf('Move step 2 down')).toBe(true);
    });

    it('moves a whole section up and down', async () => {
      const patternId = headAndBody();

      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Section 2 of 2: Body' });
      expect(disabledOf('Move section 1 up')).toBe(true);
      expect(disabledOf('Move section 2 down')).toBe(true);

      await fireEvent.press(
        screen.getByRole('button', { name: 'Move section 2 up' }),
      );

      expect(
        await screen.findByRole('header', { name: 'Section 1 of 2: Body' }),
      ).toBeOnTheScreen();
      expect(persisted(patternId)).toStrictEqual({
        sections: ['Body', 'Head'],
        steps: [
          ['C', 0],
          ['D', 0],
          ['A', 1],
          ['B', 1],
        ],
      });
    });

    it('renames a section, refusing a blank name with an alert and writing nothing', async () => {
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: ['A'],
      });

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

      await fireEvent.press(screen.getByRole('button', { name: 'Rename section' }));
      await fireEvent.changeText(screen.getByLabelText('Section name'), '   ');
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save section name' }),
      );

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Give this section a name.',
      );
      expect(persisted(created.pattern.id).sections).toStrictEqual(['Steps']);

      await fireEvent.changeText(screen.getByLabelText('Section name'), ' Head ');
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save section name' }),
      );

      expect(
        await screen.findByRole('header', { name: 'Section 1 of 1: Head' }),
      ).toBeOnTheScreen();
      expect(persisted(created.pattern.id).sections).toStrictEqual(['Head']);
    });

    it('iOS: a blank section name pressed twice is announced twice', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: [],
      });
      const BLANK = 'Give this section a name before adding it.';

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

      await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));
      await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));

      expect(screen.getByRole('alert')).toHaveTextContent(BLANK);
      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        BLANK,
        BLANK,
      ]);
      expect(persisted(created.pattern.id).sections).toStrictEqual(['Steps']);
    });

    it('iOS: a blank rename saved twice is announced twice', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: [],
      });
      const BLANK = 'Give this section a name.';

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

      await fireEvent.press(screen.getByRole('button', { name: 'Rename section' }));
      await fireEvent.changeText(screen.getByLabelText('Section name'), ' ');
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save section name' }),
      );
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save section name' }),
      );

      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        BLANK,
        BLANK,
      ]);
      expect(persisted(created.pattern.id).sections).toStrictEqual(['Steps']);
    });

    it('Android: a blank section name pressed twice advances the alert identity', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: [],
      });

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

      await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));
      const first = screen.getByRole('alert').props.nativeID;
      await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));

      expect(announce).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').props.nativeID).not.toBe(first);
    });

    // #82 verify finding 5: the rename field's repeat was pinned on iOS only.
    it('Android: a blank rename saved twice advances the alert identity', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      const created = repositories.patterns.createPattern({
        title: 'Plain',
        steps: [],
      });

      await render(tree(repositories, created.pattern.id));
      await screen.findByRole('header', { name: 'Section 1 of 1: Steps' });

      await fireEvent.press(screen.getByRole('button', { name: 'Rename section' }));
      await fireEvent.changeText(screen.getByLabelText('Section name'), ' ');
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save section name' }),
      );
      const first = screen.getByRole('alert').props.nativeID;
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save section name' }),
      );

      expect(announce).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').props.nativeID).not.toBe(first);
      expect(persisted(created.pattern.id).sections).toStrictEqual(['Steps']);
    });

    /** Body [b0], Arm [x0], Arm [y0]: two sections share a title. */
    function bodyArmArm() {
      const created = repositories.patterns.createPattern({
        title: 'Octopus',
        steps: ['b0'],
      });
      repositories.patterns.renameSection(created.sections[0]?.id ?? '', 'Body');
      const first = repositories.patterns.addSection(created.pattern.id, 'Arm');
      repositories.patterns.addStepToSection(first.id, 'x0');
      const second = repositories.patterns.addSection(created.pattern.id, 'Arm');
      repositories.patterns.addStepToSection(second.id, 'y0');

      return created.pattern.id;
    }

    const UNGROUPED = 'Ungrouped Arm. Its steps joined Body.';

    it('iOS: two identical consecutive ungroup messages are both spoken, and a re-read the maker did not cause is not', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      const patternId = bodyArmArm();

      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Section 3 of 3: Arm' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Ungroup section 2' }),
      );
      await screen.findByRole('header', { name: 'Section 2 of 2: Arm' });
      await fireEvent.press(
        screen.getByRole('button', { name: 'Ungroup section 2' }),
      );
      await screen.findByRole('header', { name: 'Section 1 of 1: Body' });

      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        UNGROUPED,
        UNGROUPED,
      ]);
      expect(persisted(patternId)).toStrictEqual({
        sections: ['Body'],
        steps: [
          ['b0', 0],
          ['x0', 0],
          ['y0', 0],
        ],
      });

      // Must not break: Save details re-reads the pattern and announces nothing.
      await fireEvent.press(screen.getByRole('button', { name: 'Save details' }));
      expect(announce).toHaveBeenCalledTimes(2);
    });

    it('Android: the announcer never fires, and the status line identity advances between identical messages', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      const patternId = bodyArmArm();

      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Section 3 of 3: Arm' });

      await fireEvent.press(
        screen.getByRole('button', { name: 'Ungroup section 2' }),
      );
      await screen.findByRole('header', { name: 'Section 2 of 2: Arm' });
      const first = screen.getByText(UNGROUPED).props.nativeID;
      expect(screen.getByText(UNGROUPED).props.accessibilityLiveRegion).toBe(
        'polite',
      );

      await fireEvent.press(
        screen.getByRole('button', { name: 'Ungroup section 2' }),
      );
      await screen.findByRole('header', { name: 'Section 1 of 1: Body' });

      expect(announce).not.toHaveBeenCalled();
      expect(first).toEqual(expect.any(String));
      expect(screen.getByText(UNGROUPED).props.nativeID).not.toBe(first);
    });

    it('iOS: announces section adds, renames, moves and boundary crossings in words', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      const patternId = headAndBody();

      await render(tree(repositories, patternId));
      await screen.findByRole('header', { name: 'Section 2 of 2: Body' });

      await fireEvent.press(screen.getByRole('button', { name: 'Move step 3 up' }));
      await screen.findByText('Step 3 moved to Head.');
      // A move inside one section stays silent, as it always has.
      await fireEvent.press(screen.getByRole('button', { name: 'Move step 1 down' }));
      await waitFor(() => {
        expect(persisted(patternId).steps?.[0]).toStrictEqual(['B', 0]);
      });
      await fireEvent.press(
        screen.getByRole('button', { name: 'Move section 2 up' }),
      );
      await screen.findByText('Moved section Body up.');
      await fireEvent.press(screen.getByRole('button', { name: 'Rename section 1' }));
      await fireEvent.changeText(screen.getByLabelText('Section 1 name'), 'Torso');
      await fireEvent.press(
        screen.getByRole('button', { name: 'Save section 1 name' }),
      );
      await screen.findByText('Renamed section to Torso.');
      await fireEvent.changeText(screen.getByLabelText('New section name'), 'Ears');
      await fireEvent.press(screen.getByRole('button', { name: 'Add section' }));
      await screen.findByText('Added section Ears.');

      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        'Step 3 moved to Head.',
        'Moved section Body up.',
        'Renamed section to Torso.',
        'Added section Ears.',
      ]);
    });
  });
});

/**
 * Issue #98 on the isolated screen: the paths the router suite does not reach
 * — a failed write, the spoken errors per platform, and K1 through the row's
 * own Save — against the real harness repositories.
 */
describe('PatternEditorScreen: the main Save and open fields (issue #98)', () => {
  const STEP_BLANK = 'Write what this step does before adding it.';
  let database: TestDatabase;
  let repositories: Repositories;
  let announce: jest.SpyInstance;

  beforeEach(() => {
    mockReplace.mockClear();
    database = createTestDatabase();
    repositories = database.repositories;
    announce = jest
      .spyOn(AccessibilityInfo, 'announceForAccessibility')
      .mockImplementation(() => {});
    announce.mockClear();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    database.close();
  });

  async function press(name: string) {
    await fireEvent.press(screen.getByRole('button', { name }));
  }

  async function editStep(number: number, text: string) {
    await press(`Edit step ${number}`);
    await fireEvent.changeText(screen.getByLabelText(`Edit step ${number}`), text);
  }

  function stored(id: string) {
    const read = repositories.patterns.getPatternWithSteps(id);

    return { title: read?.pattern.title, steps: read?.steps.map((step) => step.instruction) };
  }

  it('a failed write shows the existing failed card and writes nothing; Try again reloads the stored pattern (typed text is not kept — existing behaviour)', async () => {
    const created = repositories.patterns.createPattern({ title: 'Sky Scarf', steps: ['Chain 20'] });
    jest.spyOn(repositories.patterns, 'savePatternEdits').mockImplementationOnce(() => {
      throw new Error('disk full');
    });
    await render(tree(repositories, created.pattern.id));
    await screen.findByRole('header', { name: 'Edit pattern' });

    await editStep(1, 'Chain 30');
    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Sky Scarf 2');
    await press('Save details');

    expect(screen.getByRole('header', { name: "We couldn't save that change" })).toBeOnTheScreen();
    expect(stored(created.pattern.id)).toStrictEqual({ title: 'Sky Scarf', steps: ['Chain 20'] });

    await press('Try again');

    expect(await screen.findByRole('header', { name: 'Edit pattern' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Pattern title').props.value).toBe('Sky Scarf');
    expect(screen.getByLabelText('Step 1 of 1: Chain 20')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Save step 1' })).not.toBeOnTheScreen();
  });

  it('iOS: a blocked Save details speaks the row error and the blocked line, and a repeat speaks both again', async () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    const created = repositories.patterns.createPattern({ title: 'Sky Scarf', steps: ['Chain 20'] });
    await render(tree(repositories, created.pattern.id));
    await screen.findByRole('header', { name: 'Edit pattern' });
    const BLOCKED = "Can't save yet. Fix or cancel: Edit step 1.";

    await editStep(1, '');
    await press('Save details');
    await press('Save details');

    // Two announcements per tap. On a device a later announcement can cut off
    // an earlier one on iOS; each message is complete on its own, and the
    // visible lines are the contract.
    expect([...announce.mock.calls.map(([text]) => text)].sort()).toStrictEqual(
      [BLOCKED, BLOCKED, STEP_BLANK, STEP_BLANK].sort(),
    );
    expect(screen.getAllByRole('alert').map((node) => node.props.children)).toStrictEqual([
      BLOCKED,
      STEP_BLANK,
    ]);
  });

  it('Android: a blocked Save details never calls the announcer, and both alert identities advance on a repeat', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const created = repositories.patterns.createPattern({ title: 'Sky Scarf', steps: ['Chain 20'] });
    await render(tree(repositories, created.pattern.id));
    await screen.findByRole('header', { name: 'Edit pattern' });

    await editStep(1, '');
    await press('Save details');
    const first = screen.getAllByRole('alert').map((node) => node.props.nativeID);
    await press('Save details');
    const second = screen.getAllByRole('alert').map((node) => node.props.nativeID);

    expect(announce).not.toHaveBeenCalled();
    expect(first).toHaveLength(2);
    expect(second[0]).not.toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
  });

  it('Android: a blocked Save details advances an open blank rename\'s alert identity too', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    const created = repositories.patterns.createPattern({ title: 'Sky Scarf', steps: ['Chain 20'] });
    await render(tree(repositories, created.pattern.id));
    await screen.findByRole('header', { name: 'Edit pattern' });

    await press('Rename section');
    await fireEvent.changeText(screen.getByLabelText('Section name'), ' ');
    await press('Save details');
    const first = screen.getAllByRole('alert').map((node) => node.props.nativeID);
    await press('Save details');
    const second = screen.getAllByRole('alert').map((node) => node.props.nativeID);

    expect(screen.getAllByRole('alert').map((node) => node.props.children)).toStrictEqual([
      "Can't save yet. Fix or cancel: Section name.",
      'Give this section a name.',
    ]);
    expect(second[0]).not.toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
  });

  it('Android: a blocked Create pattern advances the row and the blocked line identities on a repeat', async () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    await render(tree(repositories));
    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Meadow Wrap');
    await fireEvent.changeText(screen.getByLabelText('New step instruction'), 'Alpha');
    await press('Add step');

    await editStep(1, '');
    await press('Create pattern');
    const first = screen.getAllByRole('alert').map((node) => node.props.nativeID);
    await press('Create pattern');
    const second = screen.getAllByRole('alert').map((node) => node.props.nativeID);

    expect(screen.getAllByRole('alert').map((node) => node.props.children)).toStrictEqual([
      STEP_BLANK,
      "Can't save yet. Fix or cancel: Edit step 1.",
    ]);
    expect(second[0]).not.toBe(first[0]);
    expect(second[1]).not.toBe(first[1]);
    expect(mockReplace).not.toHaveBeenCalled();
  });

  describe('a failed Create pattern line (issue #117)', () => {
    // The router suite `tests/createFailureRecovery.test.tsx` pins the kept
    // form and the retry; this block pins what each platform is handed.
    function failEveryCreate(): void {
      jest.spyOn(repositories.patterns, 'createPattern').mockImplementation(() => {
        throw new Error('disk full');
      });
    }

    async function fillTitle(): Promise<void> {
      await render(tree(repositories));
      await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Meadow Wrap');
    }

    it('iOS: a failed create speaks the line once, and a failed Try again speaks it again', async () => {
      jest.replaceProperty(Platform, 'OS', 'ios');
      await fillTitle();
      failEveryCreate();

      await press('Create pattern');
      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        PATTERN_CREATE_FAILED,
      ]);
      expect(screen.getByRole('alert').props.children).toBe(PATTERN_CREATE_FAILED);

      await press('Try again');
      expect(announce.mock.calls.map(([text]) => text)).toStrictEqual([
        PATTERN_CREATE_FAILED,
        PATTERN_CREATE_FAILED,
      ]);
      expect(mockReplace).not.toHaveBeenCalled();
    });

    it('Android: the announcer never fires, and the alert identity advances on a failed Try again', async () => {
      jest.replaceProperty(Platform, 'OS', 'android');
      await fillTitle();
      failEveryCreate();

      await press('Create pattern');
      const first = screen.getByRole('alert').props.nativeID;
      await press('Try again');

      expect(announce).not.toHaveBeenCalled();
      expect(screen.getByRole('alert').props.children).toBe(PATTERN_CREATE_FAILED);
      expect(screen.getByRole('alert').props.nativeID).not.toBe(first);
    });

    it('a blocked tap after a failure shows the blocked line above the failure line, and creates nothing', async () => {
      await fillTitle();
      await fireEvent.changeText(screen.getByLabelText('New step instruction'), 'Alpha');
      await press('Add step');
      failEveryCreate();
      await press('Create pattern');

      await editStep(1, '');
      await press('Try again');

      expect(screen.getAllByRole('alert').map((node) => node.props.children)).toStrictEqual([
        STEP_BLANK,
        "Can't save yet. Fix or cancel: Edit step 1.",
        PATTERN_CREATE_FAILED,
      ]);
      expect(repositories.patterns.createPattern).toHaveBeenCalledTimes(1);
    });
  });

  it('K1: on the New pattern form an open edit follows its step through a move, and the row\'s own Save writes that step', async () => {
    await render(tree(repositories));
    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Meadow Wrap');
    for (const step of ['Alpha', 'Beta']) {
      await fireEvent.changeText(screen.getByLabelText('New step instruction'), step);
      await press('Add step');
    }

    await editStep(2, 'Beta edited');
    await press('Move step 1 down');

    // The open field moved with Beta to the top.
    expect(screen.getByLabelText('Edit step 1').props.value).toBe('Beta edited');
    await press('Save step 1');
    await press('Create pattern');

    const target = mockReplace.mock.calls[0]?.[0] as { params: { patternId: string } };
    expect(stored(target.params.patternId).steps).toStrictEqual(['Beta edited', 'Alpha']);
  });

  it('K1: on the New pattern form an open edit stays on its step when an earlier step is deleted', async () => {
    await render(tree(repositories));
    await fireEvent.changeText(screen.getByLabelText('Pattern title'), 'Meadow Wrap');
    for (const step of ['Alpha', 'Beta']) {
      await fireEvent.changeText(screen.getByLabelText('New step instruction'), step);
      await press('Add step');
    }

    await editStep(2, 'Beta edited');
    await press('Delete step 1');

    expect(screen.getByLabelText('Edit step 1').props.value).toBe('Beta edited');
    await press('Save step 1');
    await press('Create pattern');

    const target = mockReplace.mock.calls[0]?.[0] as { params: { patternId: string } };
    expect(stored(target.params.patternId).steps).toStrictEqual(['Beta edited']);
  });
});
