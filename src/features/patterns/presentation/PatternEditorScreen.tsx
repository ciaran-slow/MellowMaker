import { MaterialCommunityIcons } from '@expo/vector-icons';
import { type Href, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import type {
  CreatePatternInput,
  PatternSection,
  PatternStep,
  PatternSummary,
} from '@/data/contracts/patternRepository';
import {
  normalizePatternNotes,
  validatePatternTitle,
  validateSectionTitle,
  validateStepInstruction,
} from '@/domain/patterns/patternDraft';
import {
  groupStepsBySection,
  planStepMove,
  ungroupTarget,
} from '@/domain/patterns/patternSections';
import { PatternSectionEditor } from '@/features/patterns/presentation/PatternSectionEditor';
import { PatternStepEditorRow } from '@/features/patterns/presentation/PatternStepEditorRow';
import {
  usePatternEditor,
  type PatternEditor,
} from '@/features/patterns/presentation/usePatternEditor';
import { CraftAnnouncement } from '@/ui/accessibility/CraftAnnouncement';
import { CraftInlineError } from '@/ui/accessibility/CraftInlineError';
import { useAnnouncement } from '@/ui/accessibility/useAnnouncement';
import { CraftCard } from '@/ui/components/CraftCard';
import { CraftConfirmDialog } from '@/ui/components/CraftConfirmDialog';
import { CraftPressable } from '@/ui/components/CraftPressable';
import { CraftTextField } from '@/ui/components/CraftTextField';
import { Screen } from '@/ui/components/Screen';
import { useHoldFocusedField } from '@/ui/components/screenLayout';
import { useBackToParent } from '@/ui/navigation/useBackToParent';
import tokens from '@/ui/theme/tokens.json';

const SAVE_FAILED_TITLE = "We couldn't save that change";

type PatternEditorScreenProps = {
  patternId?: string;
};

export function PatternEditorScreen({ patternId }: PatternEditorScreenProps) {
  const router = useRouter();
  const editor = usePatternEditor(patternId);
  const { refresh } = editor;
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  // How many patterns this New pattern screen has created: the create form's
  // identity (see its `key` below).
  const [createCount, setCreateCount] = useState(0);

  // Re-read on focus, so a pattern deleted while this hidden editor stayed
  // mounted reads as missing rather than as an editable form (issue #91). It
  // never passes through `loading`, so the form and its drafts stay mounted.
  // Depends on the stable `refresh`, never the per-render `editor`, so a
  // focused screen reads once rather than looping (architecture §10).
  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  // The back control and Android system back both navigate to the route's
  // parent (architecture §10): the library for `/patterns/new`, the pattern's
  // viewer for its editor. Branch on the route-derived prop, never on load
  // state, so neither the label nor the destination can change while the
  // pattern loads.
  const backLabel = patternId === undefined ? 'Back to patterns' : 'Back to pattern';
  const parent = useMemo<Href>(
    () =>
      patternId === undefined
        ? '/patterns'
        : { pathname: '/patterns/[patternId]', params: { patternId } },
    [patternId],
  );
  const goBack = useBackToParent(parent);

  function confirmDelete() {
    editor.deletePattern();
    setConfirmingDelete(false);
    // A delete lands on a library root with `navigate`: `REPLACE` there
    // collapses the tab history, so the next system back would exit (architecture §10, #95).
    router.navigate('/patterns');
  }

  const { state } = editor;
  useAnnouncement(state.status === 'failed' ? SAVE_FAILED_TITLE : undefined);

  return (
    <View className="flex-1 bg-background">
      <Screen accessibilityLabel="Pattern editor screen">
        <CraftPressable
          accessibilityLabel={backLabel}
          className="items-center self-start bg-surface px-4"
          onPress={goBack}
        >
          <MaterialCommunityIcons
            accessibilityElementsHidden
            color={tokens.colors.ink}
            name="arrow-left"
            size={tokens.typography.heading.fontSize}
          />
        </CraftPressable>

        {state.status === 'create' ? (
          <CreatePatternForm
            // `/patterns/new` has no record id, so its identity is the create:
            // each successful create remounts the form, resetting every draft
            // it holds, its children's included (issue #91, fix loop 1). A
            // draft that was never created keeps its key and survives a visit
            // elsewhere.
            key={createCount}
            onPaste={() => {
              router.push('/patterns/paste');
            }}
            onCreate={editor.createDraftPattern}
            onCreated={(id) => {
              setCreateCount((count) => count + 1);
              router.replace({
                pathname: '/patterns/[patternId]',
                params: { patternId: id },
              });
            }}
          />
        ) : null}

        {state.status === 'loading' ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading this pattern"
            accessibilityState={{ busy: true }}
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator color={tokens.colors.teal} size="large" />
          </View>
        ) : null}

        {state.status === 'missing' ? (
          <CraftCard accent="teal">
            <Text accessibilityRole="header" className="text-heading text-ink">
              This pattern is no longer here
            </Text>
            <Text className="text-body text-ink">
              It may have been deleted. Go back to your library to keep making.
            </Text>
          </CraftCard>
        ) : null}

        {state.status === 'failed' ? (
          <>
            <View
              accessible
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
            >
              <CraftCard accent="pink">
                <View className="flex-row items-center gap-3">
                  <MaterialCommunityIcons
                    accessibilityElementsHidden
                    color={tokens.colors.pink}
                    name="alert-circle"
                    size={tokens.typography.heading.fontSize}
                  />
                  <Text
                    accessibilityRole="header"
                    className="flex-1 text-heading text-ink"
                  >
                    {SAVE_FAILED_TITLE}
                  </Text>
                </View>
                <Text className="text-body text-ink">
                  Your pattern is saved on this device. Try again — nothing was
                  lost.
                </Text>
              </CraftCard>
            </View>
            <CraftPressable
              accessibilityLabel="Try again"
              className="items-center bg-yellow px-6 py-3"
              onPress={editor.retry}
            >
              <Text className="text-label text-ink">Try again</Text>
            </CraftPressable>
          </>
        ) : null}

        {state.status === 'ready' ? (
          <EditPatternForm
            editor={editor}
            pattern={state.pattern}
            sections={state.sections}
            steps={state.steps}
            onRequestDelete={() => {
              setConfirmingDelete(true);
            }}
          />
        ) : null}
      </Screen>

      <CraftConfirmDialog
        body="Deleting this pattern permanently removes it and all of its saved progress from this device. This can't be undone."
        cancelLabel="Keep pattern"
        confirmLabel="Yes, delete pattern"
        onCancel={() => {
          setConfirmingDelete(false);
        }}
        onConfirm={confirmDelete}
        title="Delete this pattern?"
        visible={confirmingDelete}
      />
    </View>
  );
}

type CreatePatternFormProps = {
  onCreate: PatternEditor['createDraftPattern'];
  onCreated(id: string): void;
  /** Opens "Paste a pattern" (issue #93), which always creates a new pattern. */
  onPaste(): void;
};

function CreatePatternForm({
  onCreate,
  onCreated,
  onPaste,
}: CreatePatternFormProps) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [steps, setSteps] = useState<readonly string[]>([]);

  const titleResult = validatePatternTitle(title);

  function moveStep(from: number, to: number) {
    if (to < 0 || to >= steps.length) {
      return;
    }

    const reordered = [...steps];
    const moved = reordered[from];
    const displaced = reordered[to];
    if (moved === undefined || displaced === undefined) {
      return;
    }
    reordered[from] = displaced;
    reordered[to] = moved;
    setSteps(reordered);
  }

  function create() {
    if (!titleResult.ok) {
      return;
    }

    const notesValue = normalizePatternNotes(notes);
    const input: CreatePatternInput =
      notesValue === undefined
        ? { title: titleResult.value, steps }
        : { title: titleResult.value, notes: notesValue, steps };

    const id = onCreate(input);
    if (id !== undefined) {
      // The caller remounts this form only after a successful create, so the
      // next New pattern starts empty (issue #91). A failed create does not
      // reach here: `createDraftPattern` sets the editor `failed`, which
      // unmounts this form and loses the draft (tracked by #117).
      onCreated(id);
    }
  }

  return (
    <View className="gap-6">
      <Text accessibilityRole="header" className="text-display text-ink">
        New pattern
      </Text>

      <CraftPressable
        accessibilityHint="Make a pattern from text you copied"
        accessibilityLabel="Paste a pattern"
        className="flex-row items-center justify-center gap-2 bg-surface px-6 py-3"
        onPress={onPaste}
      >
        <MaterialCommunityIcons
          accessibilityElementsHidden
          color={tokens.colors.ink}
          name="content-paste"
          size={tokens.typography.body.fontSize}
        />
        <Text className="text-label text-ink">Paste a pattern</Text>
      </CraftPressable>

      <View className="gap-3">
        <Text className="text-label text-ink">Title</Text>
        <CraftTextField
          accessibilityLabel="Pattern title"
          autoCapitalize="sentences"
          autoCorrect
          icon="format-title"
          onChangeText={setTitle}
          placeholder="Name your pattern"
          returnKeyType="done"
          testID="pattern-title-field"
          value={title}
        />
        {titleResult.ok ? null : (
          <Text className="text-label text-pinkStrong">{titleResult.message}</Text>
        )}
      </View>

      <NotesField notes={notes} onChangeNotes={setNotes} />

      <StepsSection
        steps={steps.map((instruction, index) => ({
          key: `draft-${index}`,
          instruction,
        }))}
        onEdit={(index, instruction) => {
          setSteps((previous) =>
            previous.map((existing, position) =>
              position === index ? instruction : existing,
            ),
          );
        }}
        onDelete={(index) => {
          setSteps((previous) =>
            previous.filter((_unused, position) => position !== index),
          );
        }}
        onMoveUp={(index) => {
          moveStep(index, index - 1);
        }}
        onMoveDown={(index) => {
          moveStep(index, index + 1);
        }}
        onAdd={(instruction) => {
          setSteps((previous) => [...previous, instruction]);
        }}
      />

      <CraftPressable
        accessibilityLabel="Create pattern"
        className="items-center bg-pinkStrong px-6 py-3"
        disabled={!titleResult.ok}
        onPress={create}
      >
        <Text className="text-label text-surface">Create pattern</Text>
      </CraftPressable>
    </View>
  );
}

type EditPatternFormProps = {
  editor: PatternEditor;
  pattern: PatternSummary;
  sections: readonly PatternSection[];
  /** Reading order: section order, then step order. */
  steps: readonly PatternStep[];
  onRequestDelete(): void;
};

function EditPatternForm({
  editor,
  pattern,
  sections,
  steps,
  onRequestDelete,
}: EditPatternFormProps) {
  // Seeded once per mount; the route keys this screen on the record id, so
  // another record is a fresh mount, while a re-read of this one (a step
  // mutation, a focus re-read) never re-seeds an in-progress edit (#91).
  const [title, setTitle] = useState(pattern.title);
  const [notes, setNotes] = useState(pattern.notes ?? '');

  const titleResult = validatePatternTitle(title);

  function saveDetails() {
    if (!titleResult.ok) {
      return;
    }

    editor.saveDetails({
      title: titleResult.value,
      notes: normalizePatternNotes(notes),
    });
  }

  return (
    <View className="gap-6">
      <Text accessibilityRole="header" className="text-display text-ink">
        Edit pattern
      </Text>

      <View className="gap-3">
        <Text className="text-label text-ink">Title</Text>
        <CraftTextField
          accessibilityLabel="Pattern title"
          autoCapitalize="sentences"
          autoCorrect
          icon="format-title"
          onChangeText={setTitle}
          placeholder="Name your pattern"
          returnKeyType="done"
          testID="pattern-title-field"
          value={title}
        />
        {titleResult.ok ? null : (
          <Text className="text-label text-pinkStrong">{titleResult.message}</Text>
        )}
      </View>

      <NotesField notes={notes} onChangeNotes={setNotes} />

      <CraftPressable
        accessibilityLabel="Save details"
        className="items-center bg-tealStrong px-6 py-3"
        disabled={!titleResult.ok}
        onPress={saveDetails}
      >
        <Text className="text-label text-surface">Save details</Text>
      </CraftPressable>

      <SectionsEditor editor={editor} sections={sections} steps={steps} />

      <CraftPressable
        accessibilityHint="Removes this pattern and its progress"
        accessibilityLabel="Delete pattern"
        className="items-center bg-surface px-6 py-3"
        onPress={onRequestDelete}
      >
        <Text className="text-label text-pinkStrong">Delete pattern</Text>
      </CraftPressable>
    </View>
  );
}

type NotesFieldProps = {
  notes: string;
  onChangeNotes(value: string): void;
};

function NotesField({ notes, onChangeNotes }: NotesFieldProps) {
  return (
    <View className="gap-3">
      <Text className="text-label text-ink">Notes (optional)</Text>
      <CraftTextField
        accessibilityLabel="Pattern notes"
        autoCapitalize="sentences"
        autoCorrect
        icon="note-text-outline"
        multiline
        onChangeText={onChangeNotes}
        placeholder="Hook size, yarn, reminders…"
        returnKeyType="default"
        testID="pattern-notes-field"
        value={notes}
      />
    </View>
  );
}

type SectionsEditorProps = {
  editor: PatternEditor;
  sections: readonly PatternSection[];
  steps: readonly PatternStep[];
};

/**
 * The edit form's steps, organised into named sections (issue #82): one
 * `PatternSectionEditor` per section, then the "Add section" field, then the
 * status line that speaks structural changes. Step rows are numbered across
 * the whole pattern, so the editor and the flat viewer agree on "Step 4".
 */
function SectionsEditor({ editor, sections, steps }: SectionsEditorProps) {
  const groups = groupStepsBySection(sections, steps);
  const ordinals = new Map(steps.map((step, ordinal) => [step.id, ordinal]));

  return (
    <View className="gap-6">
      {groups.map((group, index) => {
        const target = ungroupTarget(sections, group.section.id);

        return (
          <PatternSectionEditor
            count={groups.length}
            index={index}
            key={group.section.id}
            onAddStep={(instruction) => {
              editor.addStepToSection(group.section.id, instruction);
            }}
            onDeleteStep={editor.deleteStep}
            onEditStep={editor.editStep}
            onMoveDown={() => {
              editor.moveSectionDown(group.section.id);
            }}
            onMoveStepDown={editor.moveStepDown}
            onMoveStepUp={editor.moveStepUp}
            onMoveUp={() => {
              editor.moveSectionUp(group.section.id);
            }}
            onRename={(title) => {
              editor.renameSection(group.section.id, title);
            }}
            onUngroup={() => {
              editor.ungroupSection(group.section.id);
            }}
            renderAddStep={(props) => <AddStepField {...props} />}
            section={group.section}
            steps={group.steps.map((step) => ({
              step,
              ordinal: ordinals.get(step.id) ?? 0,
              canMoveUp: planStepMove(groups, step.id, 'up') !== undefined,
              canMoveDown: planStepMove(groups, step.id, 'down') !== undefined,
            }))}
            totalSteps={steps.length}
            ungroupInto={
              target === undefined
                ? undefined
                : target.placement === 'append'
                  ? 'above'
                  : 'below'
            }
          />
        );
      })}

      <AddSectionField onAdd={editor.addSection} />

      <CraftAnnouncement
        attempt={editor.announcement.attempt}
        className="text-label text-ink"
        message={editor.announcement.message}
      />
    </View>
  );
}

type AddSectionFieldProps = {
  onAdd(title: string): void;
};

function AddSectionField({ onAdd }: AddSectionFieldProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  // Bumped once per maker-initiated submit, whatever the outcome, so a repeat
  // of the same rejection is spoken again (issue #66).
  const [attempt, setAttempt] = useState(0);

  function submit() {
    setAttempt((n) => n + 1);
    const result = validateSectionTitle(value);
    if (!result.ok) {
      setError('Give this section a name before adding it.');

      return;
    }

    onAdd(result.value);
    setValue('');
    setError(undefined);
  }

  return (
    <View className="gap-3">
      <Text className="text-label text-ink">New section</Text>
      <CraftTextField
        accessibilityLabel="New section name"
        autoCapitalize="sentences"
        autoCorrect
        icon="format-list-group"
        onChangeText={setValue}
        onSubmitEditing={submit}
        placeholder="Head, Body, Arms…"
        returnKeyType="done"
        testID="pattern-section-field"
        value={value}
      />
      <CraftInlineError attempt={attempt} message={error} />
      <CraftPressable
        accessibilityLabel="Add section"
        className="items-center bg-tealStrong px-6 py-3"
        onPress={submit}
      >
        <Text className="text-label text-surface">Add section</Text>
      </CraftPressable>
    </View>
  );
}

type StepsSectionProps = {
  steps: readonly { readonly key: string; readonly instruction: string }[];
  onEdit(index: number, instruction: string): void;
  onDelete(index: number): void;
  onMoveUp(index: number): void;
  onMoveDown(index: number): void;
  onAdd(instruction: string): void;
};

function StepsSection({
  onAdd,
  onDelete,
  onEdit,
  onMoveDown,
  onMoveUp,
  steps,
}: StepsSectionProps) {
  return (
    <View className="gap-3">
      <Text accessibilityRole="header" className="text-heading text-ink">
        Steps
      </Text>
      {steps.length === 0 ? (
        <Text className="text-body text-ink opacity-70">
          No steps yet. Add the first one below.
        </Text>
      ) : (
        steps.map((step, index) => (
          <PatternStepEditorRow
            canMoveDown={index < steps.length - 1}
            canMoveUp={index > 0}
            index={index}
            instruction={step.instruction}
            key={step.key}
            onDelete={() => {
              onDelete(index);
            }}
            onEdit={(instruction) => {
              onEdit(index, instruction);
            }}
            onMoveDown={() => {
              onMoveDown(index);
            }}
            onMoveUp={() => {
              onMoveUp(index);
            }}
            total={steps.length}
          />
        ))
      )}
      <AddStepField
        buttonLabel="Add step"
        fieldLabel="New step instruction"
        onAdd={onAdd}
        testID="pattern-step-field"
      />
    </View>
  );
}

type AddStepFieldProps = {
  fieldLabel: string;
  buttonLabel: string;
  testID: string;
  onAdd(instruction: string): void;
};

function AddStepField({
  buttonLabel,
  fieldLabel,
  onAdd,
  testID,
}: AddStepFieldProps) {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  // Bumped once per maker-initiated submit, whatever the outcome, so a repeat
  // of the same rejection is spoken again (issue #66). Both `onPress` and
  // `onSubmitEditing` reach this handler; both are maker-initiated, both count.
  const [attempt, setAttempt] = useState(0);
  const holdFocusedField = useHoldFocusedField();

  function submit() {
    setAttempt((n) => n + 1);
    const result = validateStepInstruction(value);
    if (!result.ok) {
      setError(result.message);

      return;
    }

    // The new row lands above this field, which keeps focus and the keyboard
    // (the tap is handled, so the keyboard stays up — `keyboardAwareScrollProps`),
    // so a maker typing step after step would otherwise be typing into a field
    // pushed under the keyboard.
    holdFocusedField();
    onAdd(result.value);
    setValue('');
    setError(undefined);
  }

  return (
    <View className="gap-3">
      <CraftTextField
        accessibilityLabel={fieldLabel}
        autoCapitalize="sentences"
        autoCorrect
        icon="format-list-numbered"
        multiline
        onChangeText={setValue}
        onSubmitEditing={submit}
        placeholder="What does the next step do?"
        returnKeyType="done"
        testID={testID}
        value={value}
      />
      <CraftInlineError attempt={attempt} message={error} />
      <CraftPressable
        accessibilityLabel={buttonLabel}
        className="items-center bg-tealStrong px-6 py-3"
        onPress={submit}
      >
        <Text className="text-label text-surface">Add step</Text>
      </CraftPressable>
    </View>
  );
}
