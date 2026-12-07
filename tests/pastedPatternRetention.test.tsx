import { fireEvent, render, screen } from '@testing-library/react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import type { Repositories } from '@/data/contracts/appDatabase';
import { parsePastedPattern } from '@/domain/patterns/pastedPattern';
import { PastePatternScreen } from '@/features/patterns/presentation/PastePatternScreen';
import { RepositoriesContext } from '@/ui/database/repositoriesContext';

import { F1 } from './support/pastedPatternFixtures';
import { createTestDatabase, type TestDatabase } from './support/sqliteHarness';

/**
 * Issue #93 AC / NFR-13: the raw pasted pattern is transient input, never a
 * stored artefact. Only the text that becomes a title, notes, a section name or
 * a step reaches SQLite.
 *
 * Mirrors `pastedStepsRetention.test.tsx`: a **walk of every table in
 * `sqlite_master`**, stringifying every column of every row, so a blob stashed
 * anywhere — a draft table, a log, a column added later — is caught, and a table
 * a future migration adds joins the scan by default.
 */

jest.mock('expo-router', () => ({
  useRouter: () => ({
    push: jest.fn(),
    replace: jest.fn(),
    back: jest.fn(),
    navigate: jest.fn(),
  }),
  useFocusEffect: () => {},
}));

const safeAreaMetrics = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 47, right: 0, bottom: 34, left: 0 },
};

/**
 * The sentinel rides on a chat app's image-citation line added to F1. Since
 * owner decision 5 nothing but a citation, a table header cell, markup or the
 * title's `Pattern:` label is ever left out of a draft, and a citation line is
 * dropped whole — so a correct implementation can never carry the sentinel into
 * a title, notes, section or step, and only a stored raw blob could put it in
 * the database. (The parse is otherwise exactly F1's; the suite pins that.)
 */
const RAW_ONLY_SENTINEL = 'RAWPASTEONLYSENTINEL';
const PASTE = F1.replace(
  '### Body',
  `Buzzy pattern photo ${RAW_ONLY_SENTINEL} (https://images.openai.com/static-rsc-4/abc?purpose=inline)\n\n### Body`,
);

describe('the raw pasted pattern never reaches SQLite', () => {
  let database: TestDatabase;

  beforeEach(() => {
    database = createTestDatabase();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    database.close();
  });

  it('stores only the kept text, in no table and no column', async () => {
    const { connection } = database;
    const repositories: Repositories = database.repositories;
    // Guard-liveness for the fixture edit: the sentinel really is in the paste,
    // and the citation line changes nothing else about the parse.
    expect(PASTE).toContain(RAW_ONLY_SENTINEL);
    expect(parsePastedPattern(PASTE)).toStrictEqual(parsePastedPattern(F1));

    await render(
      <SafeAreaProvider initialMetrics={safeAreaMetrics}>
        <RepositoriesContext.Provider value={repositories}>
          <PastePatternScreen />
        </RepositoriesContext.Provider>
      </SafeAreaProvider>,
    );

    await fireEvent.changeText(screen.getByLabelText('Pasted pattern text'), PASTE);
    await fireEvent.press(screen.getByRole('button', { name: 'Review pattern' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Save pattern' }));

    const tables = connection
      .all<{ readonly name: string }>(
        "SELECT name FROM sqlite_master WHERE type = 'table'",
      )
      .map((row) => row.name)
      .filter((name) => !name.startsWith('sqlite_'));

    // Guard-liveness: the scan found real tables, including the ones this write
    // targets, so the sentinel assertion cannot pass over an unscanned database.
    expect(tables).toEqual(
      expect.arrayContaining(['pattern', 'pattern_section', 'pattern_step']),
    );

    const cells = tables.flatMap((table) =>
      connection
        .all<Record<string, unknown>>(`SELECT * FROM ${table}`)
        .flatMap((row) => Object.values(row).map((value) => String(value))),
    );

    // Non-tautology: the kept text IS stored — a title, a section, a step, notes.
    expect(cells).toContain('Buzzy the Bumblebee');
    expect(cells).toContain('Wings (make 2)');
    expect(cells).toContain('Rnd 3: *sc, inc* repeat 6 times (18)');
    expect(cells.some((cell) => cell.includes('This little bee works up'))).toBe(true);
    // …and the raw paste's dropped line is nowhere in it.
    expect(cells.some((cell) => cell.includes(RAW_ONLY_SENTINEL))).toBe(false);
  });
});
