import { fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, PixelRatio, Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Repositories } from '@/data/contracts/appDatabase';
import { PatternEditorScreen } from '@/features/patterns/presentation/PatternEditorScreen';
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
    expect(mockReplace).toHaveBeenCalledWith('/patterns');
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
});
