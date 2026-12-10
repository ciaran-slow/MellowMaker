import { act } from '@testing-library/react-native';
import {
  fireEvent,
  renderRouter,
  screen,
  waitFor,
} from 'expo-router/testing-library';

import { createAppDatabase } from '@/platform/database/createAppDatabase';

import { F4 } from './support/pastedPatternFixtures';

/**
 * Issue #98: a screen's main Save — Save details in the pattern editor, Create
 * pattern on the New pattern form, Save pattern on the paste review — commits
 * every open step edit and section rename, and (owner decision Q1 (b)) the text
 * in every "Add step" / "New section" field, or, when an open field is blank,
 * stops with that row's own error and a line above the Save naming the fields
 * to fix. Nothing typed is dropped silently.
 *
 * On the real router, because the routes are hidden `Tabs` screens that stay
 * mounted: the tab-bar leave-and-return cases (R5, R9 revisit, R12) are only
 * visible here. The database is the app's own, seeded through
 * `createAppDatabase()` exactly as `patternsNavigation.test.tsx` does.
 */
const routes = 'src/app';

const STEP_BLANK = 'Write what this step does before adding it.';
const SECTION_BLANK = 'Give this section a name.';

async function patterns() {
  return (await createAppDatabase()).repositories.patterns;
}

async function seed(title: string, steps: readonly string[]): Promise<string> {
  return (await patterns()).createPattern({ title, steps }).pattern.id;
}

async function stored(id: string) {
  const read = (await patterns()).getPatternWithSteps(id);

  return {
    title: read?.pattern.title,
    sections: read?.sections.map((section) => section.title),
    steps: read?.steps.map((step) => step.instruction),
    /** Each step's section, by section position. */
    stepSections: read?.steps.map((step) =>
      read.sections.findIndex((section) => section.id === step.sectionId),
    ),
  };
}

async function openEditor(id: string) {
  const result = renderRouter(routes, { initialUrl: `/patterns/${id}/edit` });
  await result;
  await screen.findByRole('header', { name: 'Edit pattern' });

  // Not `result` itself: it is a thenable, so an async function would unwrap it.
  return { getPathname: () => result.getPathname() };
}

async function press(name: string) {
  await fireEvent.press(screen.getByRole('button', { name }));
}

async function type(label: string, text: string) {
  await fireEvent.changeText(screen.getByLabelText(label), text);
}

/** Opens a step's edit field and types into it, without its own Save. */
async function editStep(number: number, text: string) {
  await press(`Edit step ${number}`);
  await type(`Edit step ${number}`, text);
}

/** From anywhere: Patterns tab → the library row → the viewer → Edit pattern. */
async function goToEditorOf(title: string, result: { getPathname(): string }, id: string) {
  await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
  await fireEvent.press(await screen.findByLabelText(title));
  await fireEvent.press(await screen.findByRole('button', { name: 'Edit pattern' }));
  await waitFor(() => {
    expect(result.getPathname()).toBe(`/patterns/${id}/edit`);
  });
  await screen.findByRole('header', { name: 'Edit pattern' });
}

function blockedLine(...labels: string[]): string {
  return `Can't save yet. Fix or cancel: ${labels.join(', ')}.`;
}

function alertTexts(): string[] {
  return screen
    .queryAllByRole('alert')
    .map((node) => String((node.props as { children?: unknown }).children));
}

describe('pattern editor: Save details commits open fields (issue #98)', () => {
  it('R1: commits an open step edit with the title, and closes the field', async () => {
    const id = await seed('Sky Scarf', ['Chain 20', 'Single crochet across']);
    await openEditor(id);

    await editStep(1, 'Chain 30');
    await type('Pattern title', 'Sky Scarf 2');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Sky Scarf 2',
      steps: ['Chain 30', 'Single crochet across'],
    });
    expect(screen.queryByRole('button', { name: 'Save step 1' })).not.toBeOnTheScreen();
    expect(screen.getByLabelText('Step 1 of 2: Chain 30')).toBeOnTheScreen();
  });

  it('R2: commits an open section rename, and closes the field', async () => {
    const id = await seed('Sky Scarf', ['Chain 20']);
    await openEditor(id);

    await press('Rename section');
    await type('Section name', 'Body');
    await press('Save details');

    expect((await stored(id)).sections).toStrictEqual(['Body']);
    expect(screen.queryByLabelText('Section name')).not.toBeOnTheScreen();
    expect(
      screen.getByRole('header', { name: 'Section 1 of 1: Body' }),
    ).toBeOnTheScreen();
  });

  it('R3: a blank open step edit stops Save details, writing nothing, with the row error and the blocked line', async () => {
    const id = await seed('Sky Scarf', ['Chain 20']);
    const result = await openEditor(id);

    await editStep(1, '   ');
    await type('Pattern title', 'New name');
    await press('Save details');

    expect(await stored(id)).toMatchObject({ title: 'Sky Scarf', steps: ['Chain 20'] });
    expect(alertTexts()).toStrictEqual([blockedLine('Edit step 1'), STEP_BLANK]);
    // Still open with what was typed, so the maker can fix it.
    expect(screen.getByLabelText('Edit step 1').props.value).toBe('   ');
    expect(result.getPathname()).toBe(`/patterns/${id}/edit`);
  });

  it('R4: with three fields open, checks every one, writes nothing while one is blank, then writes all three', async () => {
    const id = await seed('Sky Scarf', ['Chain 20', 'Turn']);
    await openEditor(id);

    await editStep(1, 'Chain 30');
    await editStep(2, '');
    await press('Rename section');
    await type('Section name', 'Body');
    await type('Pattern title', 'Sky Scarf 2');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Sky Scarf',
      sections: ['Steps'],
      steps: ['Chain 20', 'Turn'],
    });
    // Only step 2 is refused; the valid fields show no error.
    expect(alertTexts()).toStrictEqual([blockedLine('Edit step 2'), STEP_BLANK]);

    await type('Edit step 2', 'Turn twice');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'Sky Scarf 2',
      sections: ['Body'],
      steps: ['Chain 30', 'Turn twice'],
    });
    expect(screen.queryByRole('button', { name: 'Save step 1' })).not.toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Save step 2' })).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Section name')).not.toBeOnTheScreen();
    expect(alertTexts()).toStrictEqual([]);
  });

  it('R4b: several blank fields each show their own error, and the line names them in reading order', async () => {
    const id = await seed('Sky Scarf', ['Chain 20', 'Turn']);
    await openEditor(id);

    await editStep(2, '');
    await press('Rename section');
    await type('Section name', ' ');
    await editStep(1, '');
    await press('Save details');

    expect(alertTexts()).toStrictEqual([
      blockedLine('Section name', 'Edit step 1', 'Edit step 2'),
      SECTION_BLANK,
      STEP_BLANK,
      STEP_BLANK,
    ]);
    expect(await stored(id)).toMatchObject({ sections: ['Steps'], steps: ['Chain 20', 'Turn'] });
  });

  it('R5: an open edit survives a tab-bar leave and return to the same pattern, and Save details commits it', async () => {
    const id = await seed('Sky Scarf', ['Chain 20']);
    const result = await openEditor(id);

    await editStep(1, 'Chain 30');
    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });

    await goToEditorOf('Sky Scarf', result, id);

    expect(screen.getByLabelText('Edit step 1').props.value).toBe('Chain 30');
    await press('Save details');

    expect((await stored(id)).steps).toStrictEqual(['Chain 30']);
  });

  it('R5b: an open edit on one pattern is never committed into another pattern opened after a tab-bar leave', async () => {
    const a = await seed('Sky Scarf', ['Chain 20']);
    const b = await seed('Moss Cowl', ['Chain 40']);
    const result = await openEditor(a);

    await editStep(1, 'Chain 30');
    await press('Rename section');
    await type('Section name', 'Body');
    await type('New section name', 'Edging');
    await type('New step instruction', 'Fasten off');
    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });

    await goToEditorOf('Moss Cowl', result, b);
    await screen.findByLabelText('Step 1 of 1: Chain 40');
    // Nothing of A's is open over B.
    expect(screen.queryByRole('button', { name: 'Save step 1' })).not.toBeOnTheScreen();
    expect(screen.queryByLabelText('Section name')).not.toBeOnTheScreen();
    expect(screen.getByLabelText('New section name').props.value).toBe('');
    await press('Save details');

    expect(await stored(b)).toMatchObject({ sections: ['Steps'], steps: ['Chain 40'] });
    expect(await stored(a)).toMatchObject({ sections: ['Steps'], steps: ['Chain 20'] });
    expect(alertTexts()).toStrictEqual([]);
  });

  it('R6: a field closed by Cancel no longer blocks Save details', async () => {
    const id = await seed('Sky Scarf', ['Chain 20']);
    await openEditor(id);

    await editStep(1, '');
    await press('Cancel editing step 1');
    await type('Pattern title', 'X');
    await press('Save details');

    expect(await stored(id)).toMatchObject({ title: 'X', steps: ['Chain 20'] });
    expect(alertTexts()).toStrictEqual([]);
  });

  it('R7: a field unmounted by Ungroup no longer blocks Save details', async () => {
    const id = await seed('Sky Scarf', ['Chain 20', 'Turn']);
    const section = (await patterns()).addSection(id, 'Edge');
    (await patterns()).addStepToSection(section.id, 'Sc around');
    await openEditor(id);

    await editStep(3, '');
    await press('Ungroup section 2');
    await type('Pattern title', 'X');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      title: 'X',
      steps: ['Chain 20', 'Turn', 'Sc around'],
    });
    expect(alertTexts()).toStrictEqual([]);
  });
});

describe('pattern editor: Save details adds text left in add fields (#98, owner Q1 (b))', () => {
  it('A1: an "Add step" field with text becomes the new last step of its section, after an open edit in the same section', async () => {
    const id = await seed('Sky Scarf', ['Chain 20', 'Turn']);
    await openEditor(id);

    await editStep(1, 'Chain 30');
    await type('New step instruction', 'Fasten off');
    await press('Save details');

    expect((await stored(id)).steps).toStrictEqual(['Chain 30', 'Turn', 'Fasten off']);
    expect(screen.getByLabelText('New step instruction').props.value).toBe('');
    expect(screen.queryByRole('button', { name: 'Save step 1' })).not.toBeOnTheScreen();
  });

  it('A2: with "New section" and an "Add step" field both holding text, the step joins its own section and the new section is added empty, last', async () => {
    const id = await seed('Sky Scarf', ['Chain 20']);
    const edge = (await patterns()).addSection(id, 'Edge');
    (await patterns()).addStepToSection(edge.id, 'Sc around');
    await openEditor(id);

    await type('New step instruction for section 1', 'Turn');
    await type('New section name', 'Tassels');
    await press('Save details');

    expect(await stored(id)).toMatchObject({
      sections: ['Steps', 'Edge', 'Tassels'],
      steps: ['Chain 20', 'Turn', 'Sc around'],
      stepSections: [0, 0, 1],
    });
    expect(screen.getByLabelText('New section name').props.value).toBe('');
    expect(screen.getByLabelText('New step instruction for section 1').props.value).toBe('');
  });

  it('A3: empty and whitespace-only add fields are ignored, never an error', async () => {
    const id = await seed('Sky Scarf', ['Chain 20']);
    await openEditor(id);

    await type('New step instruction', '   ');
    await type('Pattern title', 'X');
    await press('Save details');

    expect(await stored(id)).toMatchObject({ title: 'X', sections: ['Steps'], steps: ['Chain 20'] });
    expect(alertTexts()).toStrictEqual([]);
  });

  it('A4: a blank open edit stops the add too: the add field keeps its text and nothing is written', async () => {
    const id = await seed('Sky Scarf', ['Chain 20']);
    await openEditor(id);

    await editStep(1, '');
    await type('New step instruction', 'Fasten off');
    await press('Save details');

    expect((await stored(id)).steps).toStrictEqual(['Chain 20']);
    expect(screen.getByLabelText('New step instruction').props.value).toBe('Fasten off');
    expect(alertTexts()).toStrictEqual([blockedLine('Edit step 1'), STEP_BLANK]);
  });
});

describe('New pattern: Create pattern commits open fields (issue #98)', () => {
  async function openNew() {
    const result = renderRouter(routes, { initialUrl: '/patterns/new' });
    await result;
    await screen.findByRole('header', { name: 'New pattern' });

    return { getPathname: () => result.getPathname() };
  }

  async function addStep(text: string) {
    await type('New step instruction', text);
    await press('Add step');
  }

  async function created(title: string) {
    const summary = (await patterns()).listPatterns().find((each) => each.title === title);

    return summary === undefined ? undefined : stored(summary.id);
  }

  it('R9: commits an open step edit into the created pattern', async () => {
    await openNew();
    await type('Pattern title', 'Meadow Wrap');
    await addStep('Chain 10');
    await editStep(1, 'Chain 12');
    await press('Create pattern');

    expect((await created('Meadow Wrap'))?.steps).toStrictEqual(['Chain 12']);
  });

  it('R9 blank: a blank open edit stops Create pattern, creating nothing and staying on the form', async () => {
    const before = (await patterns()).listPatterns().length;
    const result = await openNew();
    await type('Pattern title', 'Meadow Wrap');
    await addStep('Chain 10');
    await editStep(1, ' ');
    await press('Create pattern');

    expect((await patterns()).listPatterns()).toHaveLength(before);
    expect(result.getPathname()).toBe('/patterns/new');
    expect(alertTexts()).toStrictEqual([STEP_BLANK, blockedLine('Edit step 1')]);
  });

  it('R9 add (C1): text left in "New step instruction" becomes the last step, after an open edit', async () => {
    await openNew();
    await type('Pattern title', 'Meadow Wrap');
    await addStep('Alpha');
    await addStep('Beta');
    await editStep(2, 'Beta edited');
    await type('New step instruction', 'Gamma');
    await press('Create pattern');

    expect((await created('Meadow Wrap'))?.steps).toStrictEqual([
      'Alpha',
      'Beta edited',
      'Gamma',
    ]);
  });

  it('R9k (K1): an open edit follows its step through a move, and Create pattern writes it to that step', async () => {
    await openNew();
    await type('Pattern title', 'Meadow Wrap');
    await addStep('Alpha');
    await addStep('Beta');
    await editStep(2, 'Beta edited');
    await press('Move step 1 down');
    await press('Create pattern');

    expect((await created('Meadow Wrap'))?.steps).toStrictEqual(['Beta edited', 'Alpha']);
  });

  it('R9 after create: back on New pattern, no field is left open and the add field is empty', async () => {
    const result = await openNew();
    await type('Pattern title', 'Meadow Wrap');
    await addStep('Chain 10');
    await editStep(1, 'Chain 12');
    await type('New step instruction', 'Turn');
    await press('Create pattern');
    await screen.findByRole('header', { name: 'Meadow Wrap' });

    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'New pattern' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });

    expect(screen.queryByRole('button', { name: 'Save step 1' })).not.toBeOnTheScreen();
    expect(screen.getByLabelText('New step instruction').props.value).toBe('');
  });

  it('R9 revisit: an open edit survives a tab-bar leave and return, and Create pattern commits it', async () => {
    const result = await openNew();
    await type('Pattern title', 'Meadow Wrap');
    await addStep('Chain 10');
    await editStep(1, 'Chain 12');
    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'New pattern' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/new');
    });

    expect(screen.getByLabelText('Edit step 1').props.value).toBe('Chain 12');
    await press('Create pattern');

    expect((await created('Meadow Wrap'))?.steps).toStrictEqual(['Chain 12']);
  });
});

describe('paste review: Save pattern commits open fields (issue #98)', () => {
  async function openReview() {
    const result = renderRouter(routes, { initialUrl: '/patterns/paste' });
    await result;
    await fireEvent.changeText(await screen.findByLabelText('Pasted pattern text'), F4);
    await press('Review pattern');
    await screen.findByRole('header', { name: 'Section 1 of 4: Head' });

    return { getPathname: () => result.getPathname() };
  }

  it('R10 (the issue repro): an open rename and an open step edit are what is saved', async () => {
    const result = await openReview();

    await press('Rename section 1');
    await type('Section 1 name', 'Frog head');
    await editStep(1, 'Rnd 1: 8 sc in MR (8)');
    await press('Save pattern');

    const saved = (await patterns()).listPatterns()[0];
    expect(saved?.title).toBe('Little Frog');
    await waitFor(() => {
      expect(result.getPathname()).toBe(`/patterns/${saved?.id}`);
    });
    const read = await stored(saved?.id ?? '');
    expect(read.sections?.[0]).toBe('Frog head');
    expect(read.steps?.[0]).toBe('Rnd 1: 8 sc in MR (8)');
  });

  it('R11: a blank open step edit stops Save pattern, writing nothing and staying on the review', async () => {
    const before = (await patterns()).listPatterns().length;
    const result = await openReview();

    await editStep(1, '');
    await press('Save pattern');

    expect((await patterns()).listPatterns()).toHaveLength(before);
    expect(result.getPathname()).toBe('/patterns/paste');
    expect(alertTexts()).toStrictEqual([STEP_BLANK, blockedLine('Edit step 1')]);
  });

  it('R12: an open edit survives a tab-bar leave and return, and Save pattern commits it', async () => {
    const result = await openReview();

    await editStep(1, 'Rnd 1: 8 sc in MR (8)');
    await fireEvent.press(screen.getByRole('tab', { name: 'Stitches' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/dictionary');
    });
    await fireEvent.press(screen.getByRole('tab', { name: 'Patterns' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'New pattern' }));
    await fireEvent.press(await screen.findByRole('button', { name: 'Paste a pattern' }));
    await waitFor(() => {
      expect(result.getPathname()).toBe('/patterns/paste');
    });

    expect(screen.getByLabelText('Edit step 1').props.value).toBe('Rnd 1: 8 sc in MR (8)');
    await press('Save pattern');

    const saved = (await patterns()).listPatterns()[0];
    expect(saved?.title).toBe('Little Frog');
    expect((await stored(saved?.id ?? '')).steps?.[0]).toBe('Rnd 1: 8 sc in MR (8)');
  });
});

/**
 * PR #122 verify (fix loop 1): https://github.com/ciaran-slow/MellowMaker/pull/122#pullrequestreview-6234226019
 * V-D and its siblings pin the double-activation guard on every main Save;
 * V-E1, V-E2, V-P4 and V-C3 pin the wrong-target and several-open-field
 * contracts the earlier cases left open (they edited step 1, section 1 and the
 * first section's add field only).
 */
describe('fix loop 1: the main Saves and the verify\'s cases (PR #122 review)', () => {
  /** The stored pattern as [{ title, steps }] per section, in order. */
  async function grouped(id: string) {
    const read = (await patterns()).getPatternWithSteps(id);

    return read?.sections.map((section) => ({
      title: section.title,
      steps: read.steps
        .filter((step) => step.sectionId === section.id)
        .map((step) => step.instruction),
    }));
  }

  /** Head [A, B] + Body [C, D] + Tail [E]. */
  async function seedThree() {
    const repo = await patterns();
    const id = repo.createPattern({ title: 'Probe', steps: ['A', 'B'] }).pattern.id;
    repo.renameSection(repo.getPatternWithSteps(id)?.sections[0]?.id ?? '', 'Head');
    const body = repo.addSection(id, 'Body');
    repo.addStepToSection(body.id, 'C');
    repo.addStepToSection(body.id, 'D');
    const tail = repo.addSection(id, 'Tail');
    repo.addStepToSection(tail.id, 'E');

    return id;
  }

  /** Two activations of the same rendered handler in one act, as a fast double tap delivers them. */
  async function doubleTap(name: string) {
    const button = screen.getByRole('button', { name });
    await act(async () => {
      button.props.onClick({ nativeEvent: {} });
      button.props.onClick({ nativeEvent: {} });
    });
  }

  it('V-D: Save details activated twice before a re-render adds the add-field text once', async () => {
    const id = await seed('Sky', ['Chain 20']);
    await openEditor(id);

    await type('New step instruction', 'twice?');
    await type('New section name', 'Edge');
    await doubleTap('Save details');

    expect(await grouped(id)).toStrictEqual([
      { title: 'Steps', steps: ['Chain 20', 'twice?'] },
      { title: 'Edge', steps: [] },
    ]);
  });

  it('V-D re-arms: a second Save details after the first has settled adds again', async () => {
    const id = await seed('Sky', ['Chain 20']);
    await openEditor(id);

    await type('New step instruction', 'first');
    await press('Save details');
    await type('New step instruction', 'second');
    await press('Save details');

    expect(await grouped(id)).toStrictEqual([
      { title: 'Steps', steps: ['Chain 20', 'first', 'second'] },
    ]);
  });

  it('V-D (Create pattern): activated twice before a re-render creates one pattern (narrows #72)', async () => {
    const before = (await patterns()).listPatterns().length;
    await renderRouter(routes, { initialUrl: '/patterns/new' });
    await screen.findByRole('header', { name: 'New pattern' });
    await type('Pattern title', 'Once Only');
    await type('New step instruction', 'Chain 4');

    await doubleTap('Create pattern');

    const made = (await patterns()).listPatterns();
    expect(made).toHaveLength(before + 1);
    const once = made.find((each) => each.title === 'Once Only');
    expect(await grouped(once?.id ?? '')).toStrictEqual([{ title: 'Steps', steps: ['Chain 4'] }]);
  });

  it('V-D (Save pattern): activated twice before a re-render writes once with the open edit', async () => {
    const before = (await patterns()).listPatterns().length;
    await renderRouter(routes, { initialUrl: '/patterns/paste' });
    await fireEvent.changeText(await screen.findByLabelText('Pasted pattern text'), F4);
    await press('Review pattern');
    await screen.findByRole('header', { name: 'Section 1 of 4: Head' });
    await editStep(1, 'Rnd 1: 8 sc in MR (8)');

    await doubleTap('Save pattern');

    const all = (await patterns()).listPatterns();
    expect(all).toHaveLength(before + 1);
    expect((await stored(all[0]?.id ?? '')).steps?.[0]).toBe('Rnd 1: 8 sc in MR (8)');
  });

  it('V-E1: edits in two sections, a rename, add-step text in two sections that are not the first, and New section, at once', async () => {
    const id = await seedThree();
    await openEditor(id);

    await editStep(1, 'A2');
    await editStep(4, 'D2');
    await press('Rename section 2');
    await type('Section 2 name', 'Torso');
    await type('New step instruction for section 2', 'D-next');
    await type('New step instruction for section 3', 'E-next');
    await type('New section name', 'Extras');
    await press('Save details');

    expect(await grouped(id)).toStrictEqual([
      { title: 'Head', steps: ['A2', 'B'] },
      { title: 'Torso', steps: ['C', 'D2', 'D-next'] },
      { title: 'Tail', steps: ['E', 'E-next'] },
      { title: 'Extras', steps: [] },
    ]);
  });

  it('V-E2: in the editor an open edit stays on its step while other steps are deleted and moved around and across it', async () => {
    const id = await seedThree();
    await openEditor(id);

    await editStep(3, 'C2'); // C, first of Body
    await press('Delete step 1'); // A goes; C is step 2
    await press('Move step 1 down'); // B crosses into Body, before C
    await press('Move step 4 up'); // E crosses into Body, at its end
    await press('Move step 3 up'); // D swaps with C: B, D, C, E
    expect(screen.getByLabelText('Edit step 3').props.value).toBe('C2');
    await press('Save details');

    expect(await grouped(id)).toStrictEqual([
      { title: 'Head', steps: [] },
      { title: 'Body', steps: ['B', 'D', 'C2', 'E'] },
      { title: 'Tail', steps: [] },
    ]);
  });

  it('V-P4: in the paste review, open edits on steps that are not first in their section and renames of sections that are not the first land on their own items', async () => {
    await renderRouter(routes, { initialUrl: '/patterns/paste' });
    await fireEvent.changeText(await screen.findByLabelText('Pasted pattern text'), F4);
    await press('Review pattern');
    await screen.findByRole('header', { name: 'Section 1 of 4: Head' });

    await editStep(3, 'HEAD-3 edited');
    await editStep(7, 'EYES-3 edited');
    await editStep(9, 'ASSEMBLY-1 edited');
    await press('Rename section 2');
    await type('Section 2 name', 'Eyes renamed');
    await press('Rename section 4');
    await type('Section 4 name', 'Assembly renamed');
    await press('Save pattern');

    const saved = (await patterns()).listPatterns().find((each) => each.title === 'Little Frog');
    expect(await grouped(saved?.id ?? '')).toStrictEqual([
      {
        title: 'Head',
        steps: [
          'Rnd 1: 6 sc in MR (6)',
          'Rnd 2: inc around (12)',
          'HEAD-3 edited',
          'Rnd 6: dec around (6)',
        ],
      },
      {
        title: 'Eyes renamed',
        steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: sc around (6)', 'EYES-3 edited'],
      },
      { title: 'Legs (Make 4)', steps: ['Ch 6, sl st back along the chain.'] },
      { title: 'Assembly renamed', steps: ['ASSEMBLY-1 edited'] },
    ]);
  });

  it('V-C3: on the New pattern form a blocked Create keeps the other open fields and their text', async () => {
    const before = (await patterns()).listPatterns().length;
    await renderRouter(routes, { initialUrl: '/patterns/new' });
    await screen.findByRole('header', { name: 'New pattern' });
    await type('Pattern title', 'Keys3');
    for (const text of ['A', 'B']) {
      await type('New step instruction', text);
      await press('Add step');
    }
    await editStep(1, '  ');
    await editStep(2, 'B2');
    await type('New step instruction', 'C');
    await press('Create pattern');

    expect((await patterns()).listPatterns()).toHaveLength(before);
    expect(alertTexts()).toStrictEqual([STEP_BLANK, blockedLine('Edit step 1')]);
    expect(screen.getByLabelText('Edit step 2').props.value).toBe('B2');
    expect(screen.getByLabelText('New step instruction').props.value).toBe('C');

    await type('Edit step 1', 'A2');
    await press('Create pattern');
    const made = (await patterns()).listPatterns().find((each) => each.title === 'Keys3');
    expect(await grouped(made?.id ?? '')).toStrictEqual([{ title: 'Steps', steps: ['A2', 'B2', 'C'] }]);
  });
});
