import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useState } from 'react';
import { Pressable, Text, TextInput } from 'react-native';

import {
  checkOpenDrafts,
  OpenDraftContext,
  openDraftBlockedMessage,
  openDraftKey,
  orderOpenDrafts,
  refusedLabels,
  useOpenDraft,
  useOpenDraftRegistry,
  type CheckedDraft,
  type OpenDraft,
  type OpenDraftRegistry,
} from '@/ui/components/openDrafts';

/**
 * Issue #98 §6.3: the registry primitive on its own, through a tiny host form.
 * The screen suites prove the wiring; these prove the lifetime and the
 * latest-render read the wiring relies on.
 */

const state: { registry: OpenDraftRegistry | undefined; formRenders: number } = {
  registry: undefined,
  formRenders: 0,
};

/** Called during the form's render: counts renders and captures its registry. */
function onFormRender(drafts: OpenDraftRegistry) {
  state.formRenders += 1;
  state.registry = drafts;
}

function Row({ target }: { target: string }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('first');
  const [error, setError] = useState<string | undefined>(undefined);

  useOpenDraft(
    open
      ? {
          kind: 'step',
          target,
          label: `Edit ${target}`,
          check() {
            if (text.trim() === '') {
              setError('blank');

              return undefined;
            }
            setError(undefined);

            return text.trim();
          },
          close() {
            setOpen(false);
          },
        }
      : undefined,
  );

  return (
    <>
      <Pressable accessibilityRole="button" accessibilityLabel={`Open ${target}`} onPress={() => setOpen(true)} />
      <Pressable accessibilityRole="button" accessibilityLabel={`Close ${target}`} onPress={() => setOpen(false)} />
      <TextInput accessibilityLabel={`Field ${target}`} onChangeText={setText} value={text} />
      {error === undefined ? null : <Text>{`${target}: ${error}`}</Text>}
    </>
  );
}

function Form({ rows }: { rows: readonly string[] }) {
  const drafts = useOpenDraftRegistry();
  onFormRender(drafts);

  return (
    <OpenDraftContext.Provider value={drafts.registrar}>
      {rows.map((target) => (
        <Row key={target} target={target} />
      ))}
    </OpenDraftContext.Provider>
  );
}

function open(): readonly OpenDraft[] {
  return state.registry?.openDrafts() ?? [];
}

describe('open-drafts registry (issue #98)', () => {
  beforeEach(() => {
    state.registry = undefined;
    state.formRenders = 0;
  });

  it('registers a field only while it is open', async () => {
    await render(<Form rows={['a', 'b']} />);
    expect(open()).toHaveLength(0);

    await fireEvent.press(screen.getByRole('button', { name: 'Open a' }));
    expect(open().map((draft) => draft.target)).toStrictEqual(['a']);

    await fireEvent.press(screen.getByRole('button', { name: 'Close a' }));
    expect(open()).toHaveLength(0);
  });

  it('unregisters a field when it unmounts, while the form lives on', async () => {
    const view = await render(<Form rows={['a', 'b']} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open a' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Open b' }));
    expect(open()).toHaveLength(2);

    await view.rerender(<Form rows={['b']} />);

    expect(open().map((draft) => draft.target)).toStrictEqual(['b']);
  });

  it('leaves nothing registered after the form unmounts', async () => {
    const view = await render(<Form rows={['a']} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open a' }));
    const held = state.registry;
    expect(held?.openDrafts()).toHaveLength(1);

    await view.unmount();

    expect(held?.openDrafts()).toHaveLength(0);
  });

  it('check() reads the text typed after the field opened, not the text at opening', async () => {
    await render(<Form rows={['a']} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open a' }));
    await fireEvent.changeText(screen.getByLabelText('Field a'), ' second ');

    let value: string | undefined;
    await act(async () => {
      value = open()[0]?.check();
    });

    expect(value).toBe('second');
  });

  it('close() closes the field the way its own control does, unregistering it', async () => {
    await render(<Form rows={['a']} />);
    await fireEvent.press(screen.getByRole('button', { name: 'Open a' }));

    await act(async () => {
      open()[0]?.close();
    });

    expect(open()).toHaveLength(0);
  });

  it('opening and closing a field never re-renders the form', async () => {
    await render(<Form rows={['a', 'b']} />);
    const before = state.formRenders;

    await fireEvent.press(screen.getByRole('button', { name: 'Open a' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Open b' }));
    await fireEvent.press(screen.getByRole('button', { name: 'Close a' }));

    expect(state.formRenders).toBe(before);
  });

  it('checks every open field, not stopping at the first refusal, and returns reading order', async () => {
    await render(<Form rows={['a', 'b', 'c']} />);
    for (const target of ['c', 'a', 'b']) {
      await fireEvent.press(screen.getByRole('button', { name: `Open ${target}` }));
    }
    await fireEvent.changeText(screen.getByLabelText('Field a'), '');
    await fireEvent.changeText(screen.getByLabelText('Field c'), ' ');

    let labels: string[] = [];
    await act(async () => {
      labels = refusedLabels(
        checkOpenDrafts(
          state.registry as OpenDraftRegistry,
          ['a', 'b', 'c'].map((target) => openDraftKey('step', target)),
        ),
      );
    });

    expect(labels).toStrictEqual(['Edit a', 'Edit c']);
    expect(screen.getByText('a: blank')).toBeOnTheScreen();
    expect(screen.getByText('c: blank')).toBeOnTheScreen();
    expect(screen.queryByText('b: blank')).not.toBeOnTheScreen();
  });

  it('a field outside any registry (the default context) behaves as before and registers nowhere', async () => {
    await render(<Row target="alone" />);

    await fireEvent.press(screen.getByRole('button', { name: 'Open alone' }));

    expect(screen.getByLabelText('Field alone')).toBeOnTheScreen();
  });
});

/**
 * Issue #119: an entry may carry a value of any type (a guide step is four
 * fields), with the pattern forms' `string` as the default.
 */
interface StepValue {
  readonly instruction: string;
  readonly note: string | undefined;
}

const objectState: { registry: OpenDraftRegistry<StepValue> | undefined } = {
  registry: undefined,
};

function StepRow() {
  const [instruction, setInstruction] = useState('first');
  const [note, setNote] = useState('');

  useOpenDraft<StepValue>({
    kind: 'step',
    target: 'step-a',
    label: 'Edit step a',
    check: () =>
      instruction.trim() === ''
        ? undefined
        : { instruction: instruction.trim(), note: note.trim() === '' ? undefined : note.trim() },
    close() {},
  });

  return (
    <>
      <TextInput accessibilityLabel="Instruction" onChangeText={setInstruction} value={instruction} />
      <TextInput accessibilityLabel="Note" onChangeText={setNote} value={note} />
    </>
  );
}

/** Called during the form's render: captures its registry. */
function onStepFormRender(drafts: OpenDraftRegistry<StepValue>) {
  objectState.registry = drafts;
}

function StepForm() {
  const drafts = useOpenDraftRegistry<StepValue>();
  onStepFormRender(drafts);

  return (
    <OpenDraftContext.Provider value={drafts.registrar}>
      <StepRow />
    </OpenDraftContext.Provider>
  );
}

describe('open-drafts registry with an object value (issue #119)', () => {
  beforeEach(() => {
    objectState.registry = undefined;
  });

  it('checks an entry whose value is an object, reading every field typed after registration', async () => {
    await render(<StepForm />);
    await fireEvent.changeText(screen.getByLabelText('Instruction'), ' Chain 4 ');
    await fireEvent.changeText(screen.getByLabelText('Note'), 'loose');

    let checked: readonly CheckedDraft<StepValue>[] = [];
    await act(async () => {
      checked = checkOpenDrafts(objectState.registry as OpenDraftRegistry<StepValue>, [
        openDraftKey('step', 'step-a'),
      ]);
    });

    expect(checked.map((entry) => entry.value)).toStrictEqual([
      { instruction: 'Chain 4', note: 'loose' },
    ]);
    expect(refusedLabels(checked)).toStrictEqual([]);
  });

  it('a refused object entry is named by refusedLabels', async () => {
    await render(<StepForm />);
    await fireEvent.changeText(screen.getByLabelText('Instruction'), '');

    let labels: string[] = [];
    await act(async () => {
      labels = refusedLabels(
        checkOpenDrafts(objectState.registry as OpenDraftRegistry<StepValue>, []),
      );
    });

    expect(labels).toStrictEqual(['Edit step a']);
  });
});

describe('orderOpenDrafts and the blocked line', () => {
  const draft = (kind: OpenDraft['kind'], target: string): OpenDraft => ({
    kind,
    target,
    label: `${kind} ${target}`,
    check: () => target,
    close: () => {},
  });

  it('sorts by the given reading order and keeps an unlisted field, after every listed one', () => {
    const ordered = orderOpenDrafts(
      [draft('step', 'x'), draft('step', '2'), draft('section', '1'), draft('step', '1')],
      [openDraftKey('section', '1'), openDraftKey('step', '1'), openDraftKey('step', '2')],
    );

    expect(ordered.map((each) => each.label)).toStrictEqual([
      'section 1',
      'step 1',
      'step 2',
      'step x',
    ]);
  });

  it('names the fields to fix in one sentence', () => {
    expect(openDraftBlockedMessage(['Edit step 3', 'Section 2 name'])).toBe(
      "Can't save yet. Fix or cancel: Edit step 3, Section 2 name.",
    );
  });
});
