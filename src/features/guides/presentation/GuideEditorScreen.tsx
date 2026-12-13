import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import type {
  GuideStep,
  GuideStepAuthoringInput,
  ImportedGuide,
} from '@/data/contracts/guideRepository';
import { normalizeGuideNotes, validateGuideTitle } from '@/domain/guides/guideDraft';
import {
  formatStepTimestamp,
  normalizeMakerNote,
  normalizeTranscriptExcerpt,
  parseStepTimestamp,
  validateGuideStepInstruction,
} from '@/domain/guides/guideStepDraft';
import { GuidePasteSection } from '@/features/guides/presentation/GuidePasteSection';
import { GuideStepEditorRow } from '@/features/guides/presentation/GuideStepEditorRow';
import {
  useGuideEditor,
  type GuideEditor,
  type GuideOpenEdits,
} from '@/features/guides/presentation/useGuideEditor';
import { CraftAnnouncement } from '@/ui/accessibility/CraftAnnouncement';
import { CraftInlineError } from '@/ui/accessibility/CraftInlineError';
import { useAnnouncement } from '@/ui/accessibility/useAnnouncement';
import { CraftCard } from '@/ui/components/CraftCard';
import { CraftConfirmDialog } from '@/ui/components/CraftConfirmDialog';
import { CraftPressable } from '@/ui/components/CraftPressable';
import { CraftTextField } from '@/ui/components/CraftTextField';
import {
  checkOpenDrafts,
  OpenDraftContext,
  openDraftBlockedMessage,
  openDraftKey,
  refusedLabels,
  useOpenDraft,
  useOpenDraftRegistry,
  useSaveOnce,
  type CheckedDraft,
} from '@/ui/components/openDrafts';
import { Screen } from '@/ui/components/Screen';
import { useHoldFocusedField } from '@/ui/components/screenLayout';
import { useBackToParent } from '@/ui/navigation/useBackToParent';
import tokens from '@/ui/theme/tokens.json';

const SAVE_FAILED_TITLE = "We couldn't save that change";

type GuideEditorScreenProps = {
  guideId: string;
};

export function GuideEditorScreen({ guideId }: GuideEditorScreenProps) {
  const editor = useGuideEditor(guideId);
  const { reload } = editor;
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  // Re-read on focus, so a guide deleted while this hidden editor stayed
  // mounted reads as missing rather than as an editable form (issue #91). It
  // never passes through `loading`, so the form and its drafts stay mounted.
  // Depends on the stable `reload`, never the per-render `editor`, so a focused
  // screen reads once rather than looping (architecture §10).
  useFocusEffect(
    useCallback(() => {
      reload();
    }, [reload]),
  );

  // The back control and Android system back both navigate to the route's
  // parent (architecture §10): the guide this editor belongs to, which is what
  // "Back to guide" names.
  const goBack = useBackToParent(
    useMemo(() => ({ pathname: '/guides/[guideId]', params: { guideId } }), [guideId]),
  );

  function confirmDelete() {
    setConfirmingDelete(false);
    editor.remove();
  }

  const { state } = editor;
  useAnnouncement(state.status === 'failed' ? SAVE_FAILED_TITLE : undefined);

  return (
    <View className="flex-1 bg-background">
      <Screen accessibilityLabel="Guide editor screen">
        <CraftPressable
          accessibilityLabel="Back to guide"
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

        {state.status === 'loading' ? (
          <View
            accessible
            accessibilityRole="progressbar"
            accessibilityLabel="Loading this guide"
            accessibilityState={{ busy: true }}
            accessibilityLiveRegion="polite"
          >
            <ActivityIndicator color={tokens.colors.teal} size="large" />
          </View>
        ) : null}

        {state.status === 'missing' ? (
          <CraftCard accent="teal">
            <Text accessibilityRole="header" className="text-heading text-ink">
              This guide is no longer here
            </Text>
            <Text className="text-body text-ink">
              It may have been deleted. Go back to your guides to keep making.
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
                  Your guide is saved on this device. Try again — nothing was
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
          <EditGuideForm
            editor={editor}
            guide={state.guide}
            steps={state.steps}
            onRequestDelete={() => {
              setConfirmingDelete(true);
            }}
          />
        ) : null}
      </Screen>

      <CraftConfirmDialog
        body="Delete this guide? Your saved guide details, steps, and progress will be removed from this device. This can't be undone."
        cancelLabel="Keep guide"
        confirmLabel="Yes, delete guide"
        onCancel={() => {
          setConfirmingDelete(false);
        }}
        onConfirm={confirmDelete}
        title="Delete this guide?"
        visible={confirmingDelete}
      />
    </View>
  );
}

type EditGuideFormProps = {
  editor: GuideEditor;
  guide: ImportedGuide;
  steps: readonly GuideStep[];
  onRequestDelete(): void;
};

function EditGuideForm({
  editor,
  guide,
  steps,
  onRequestDelete,
}: EditGuideFormProps) {
  // Seeded once per mount; the route keys this screen on the record id, so
  // another record is a fresh mount, while a re-read of this one (a step
  // mutation, a focus re-read, a metadata refresh) never re-seeds an
  // in-progress edit (#91).
  const [title, setTitle] = useState(guide.title);
  const [notes, setNotes] = useState(guide.notes ?? '');
  const drafts = useOpenDraftRegistry<GuideStepAuthoringInput>();
  const [blocked, setBlocked] = useState<string | undefined>(undefined);
  // Bumped once per Save details tap, so a repeated block is spoken again (#66).
  const [blockedAttempt, setBlockedAttempt] = useState(0);
  // A second activation before the first has re-rendered writes, adds and
  // closes nothing again (PR #122 verify V-D).
  const beginSave = useSaveOnce();

  const titleResult = validateGuideTitle(title);
  const { refresh } = editor;

  function saveDetails() {
    if (!titleResult.ok) {
      return;
    }

    if (!beginSave()) {
      return;
    }
    // Save details also commits every open step edit and the "Add a step" card,
    // or stops on them (#119). The bump also re-renders on every path, which
    // re-arms `beginSave`.
    setBlockedAttempt((n) => n + 1);
    const checked = checkOpenDrafts(drafts, guideReadingOrder(steps));
    const refused = refusedLabels(checked);
    if (refused.length > 0) {
      setBlocked(openDraftBlockedMessage(refused));

      return;
    }
    setBlocked(undefined);

    const saved = editor.saveDetails(
      { title: titleResult.value, notes: normalizeGuideNotes(notes) },
      guideEdits(checked, steps),
    );
    if (saved) {
      checked.forEach(({ draft }) => {
        draft.close();
      });
    }
  }

  return (
    <OpenDraftContext.Provider value={drafts.registrar}>
      <View className="gap-6">
        <Text accessibilityRole="header" className="text-display text-ink">
          Edit guide
        </Text>

        <View className="gap-3">
          <Text className="text-label text-ink">Title</Text>
          <CraftTextField
            accessibilityLabel="Guide title"
            autoCapitalize="sentences"
            autoCorrect
            icon="format-title"
            onChangeText={setTitle}
            placeholder="Name this guide"
            returnKeyType="done"
            testID="guide-title-field"
            value={title}
          />
          {titleResult.ok ? null : (
            <Text className="text-label text-pinkStrong">{titleResult.message}</Text>
          )}
        </View>

        <View className="gap-3">
          <Text className="text-label text-ink">Notes (optional)</Text>
          <CraftTextField
            accessibilityLabel="Guide notes"
            autoCapitalize="sentences"
            autoCorrect
            icon="note-text-outline"
            multiline
            onChangeText={setNotes}
            placeholder="Hook size, yarn, reminders…"
            returnKeyType="default"
            testID="guide-notes-field"
            value={notes}
          />
        </View>

        <CraftInlineError attempt={blockedAttempt} message={blocked} />
        <CraftPressable
          accessibilityLabel="Save details"
          className="items-center bg-tealStrong px-6 py-3"
          disabled={!titleResult.ok}
          onPress={saveDetails}
        >
          <Text className="text-label text-surface">Save details</Text>
        </CraftPressable>

        <GuideStepsSection editor={editor} steps={steps} />

        <CraftAnnouncement
          className="text-label text-ink"
          message={
            refresh.kind === 'updated'
              ? 'Guide details updated from YouTube.'
              : refresh.kind === 'unavailable'
                ? "Couldn't refresh — your saved guide is unchanged."
                : ''
          }
        />

        <CraftPressable
          accessibilityLabel="Refresh metadata from YouTube"
          className="flex-row items-center justify-center gap-2 bg-blueStrong px-6 py-3"
          disabled={refresh.kind === 'refreshing'}
          onPress={editor.refreshMetadata}
        >
          {refresh.kind === 'refreshing' ? (
            <ActivityIndicator color={tokens.colors.surface} />
          ) : null}
          <Text className="text-label text-surface">Refresh metadata from YouTube</Text>
        </CraftPressable>

        <CraftPressable
          accessibilityHint="Removes this guide, its steps, and its progress"
          accessibilityLabel="Delete guide"
          className="items-center bg-surface px-6 py-3"
          onPress={onRequestDelete}
        >
          <Text className="text-label text-pinkStrong">Delete guide</Text>
        </CraftPressable>
      </View>
    </OpenDraftContext.Provider>
  );
}

/** The "Add a step" card's one place in the editor's reading order. */
const ADD_STEP_TARGET = 'new-step';

/** The editor's open fields top to bottom (#119): each step's row, then the card. */
function guideReadingOrder(steps: readonly GuideStep[]): string[] {
  return [
    ...steps.map((step) => openDraftKey('step', step.id)),
    openDraftKey('add-step', ADD_STEP_TARGET),
  ];
}

/**
 * What a row hands back when its fields are left as they opened: the stored
 * step through the same parse and normalization the row applies.
 */
function asOpened(step: GuideStep): {
  readonly [Field in keyof GuideStepAuthoringInput]-?:
    | GuideStepAuthoringInput[Field]
    | undefined;
} {
  const timestamp =
    step.videoOffsetMs === undefined
      ? undefined
      : parseStepTimestamp(formatStepTimestamp(step.videoOffsetMs));

  return {
    instruction: step.instruction.trim(),
    videoOffsetMs: timestamp?.ok === true ? timestamp.value : undefined,
    transcriptExcerpt: normalizeTranscriptExcerpt(step.transcriptExcerpt ?? ''),
    note: normalizeMakerNote(step.note ?? ''),
  };
}

function unchanged(input: GuideStepAuthoringInput, step: GuideStep): boolean {
  const opened = asOpened(step);

  return (
    input.instruction === opened.instruction &&
    input.videoOffsetMs === opened.videoOffsetMs &&
    input.transcriptExcerpt === opened.transcriptExcerpt &&
    input.note === opened.note
  );
}

/**
 * The checked open fields as the one `saveGuideEdits` write, in reading order.
 * An open edit that changes nothing is left out, so opening an imported step to
 * read it does not stamp it as maker-edited (plan D3); Save details still
 * closes it. An edit whose step is not in `steps` is kept, so the write refuses
 * it loudly.
 */
function guideEdits(
  checked: readonly CheckedDraft<GuideStepAuthoringInput>[],
  steps: readonly GuideStep[],
): GuideOpenEdits {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const stepEdits: { stepId: string; input: GuideStepAuthoringInput }[] = [];
  const addSteps: GuideStepAuthoringInput[] = [];
  for (const { draft, value } of checked) {
    if (value === undefined) {
      continue;
    }
    if (draft.kind === 'add-step') {
      addSteps.push(value);
      continue;
    }
    const stored = byId.get(draft.target);
    if (stored !== undefined && unchanged(value, stored)) {
      continue;
    }
    stepEdits.push({ stepId: draft.target, input: value });
  }

  return { stepEdits, addSteps };
}

type GuideStepsSectionProps = {
  editor: GuideEditor;
  steps: readonly GuideStep[];
};

function GuideStepsSection({ editor, steps }: GuideStepsSectionProps) {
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
          <GuideStepEditorRow
            canMoveDown={index < steps.length - 1}
            canMoveUp={index > 0}
            index={index}
            instruction={step.instruction}
            key={step.id}
            stepId={step.id}
            note={step.note}
            onDelete={() => {
              editor.deleteStep(step.id);
            }}
            onEdit={(input) => {
              // As Save details does (plan D3): a row saved as it opened is
              // closed, not written, so an imported step is not stamped.
              if (!unchanged(input, step)) {
                editor.editStep(step.id, input);
              }
            }}
            onMoveDown={() => {
              editor.moveStepDown(step.id);
            }}
            onMoveUp={() => {
              editor.moveStepUp(step.id);
            }}
            total={steps.length}
            transcriptExcerpt={step.transcriptExcerpt}
            videoOffsetMs={step.videoOffsetMs}
          />
        ))
      )}
      <GuidePasteSection onAppend={editor.appendImportedSteps} />
      <AddGuideStepField onAdd={editor.addStep} />
    </View>
  );
}

type AddGuideStepFieldProps = {
  onAdd(input: GuideStepAuthoringInput): void;
};

function AddGuideStepField({ onAdd }: AddGuideStepFieldProps) {
  const [instruction, setInstruction] = useState('');
  const [timestamp, setTimestamp] = useState('');
  const [transcript, setTranscript] = useState('');
  const [note, setNote] = useState('');
  const [instructionError, setInstructionError] = useState<string | undefined>(
    undefined,
  );
  const [timestampError, setTimestampError] = useState<string | undefined>(
    undefined,
  );
  // Bumped once per maker-initiated submit, whatever the outcome, so a repeat
  // of the same rejection is spoken again (issue #66). Both errors come from
  // the same submit and share the one counter.
  const [attempt, setAttempt] = useState(0);
  const holdFocusedField = useHoldFocusedField();
  // Set when this render's text is added — by Add step, or by Save details
  // through `close` — and cleared after the next render, which shows the
  // emptied card (issue #119). Every press handler in one tick comes from the
  // same render and reads its fields, so this ref, not the fields, is what tells
  // the second one the text is gone.
  const spent = useRef(false);
  useEffect(() => {
    spent.current = false;
  });

  /**
   * The card's one check, run by Add step and by Save details (#119): a
   * maker-initiated submit either way (#66), so it bumps the attempt, shows or
   * clears both errors, and returns the step to add, or `undefined`.
   */
  function checkCard(): GuideStepAuthoringInput | undefined {
    setAttempt((n) => n + 1);
    const instructionResult = validateGuideStepInstruction(instruction);
    const timestampResult = parseStepTimestamp(timestamp);
    setInstructionError(
      instructionResult.ok ? undefined : instructionResult.message,
    );
    setTimestampError(timestampResult.ok ? undefined : timestampResult.message);
    if (!instructionResult.ok || !timestampResult.ok) {
      return undefined;
    }

    const transcriptValue = normalizeTranscriptExcerpt(transcript);
    const noteValue = normalizeMakerNote(note);

    return {
      instruction: instructionResult.value,
      ...(timestampResult.value === undefined
        ? {}
        : { videoOffsetMs: timestampResult.value }),
      ...(transcriptValue === undefined
        ? {}
        : { transcriptExcerpt: transcriptValue }),
      ...(noteValue === undefined ? {} : { note: noteValue }),
    };
  }

  function clearCard() {
    setInstruction('');
    setTimestamp('');
    setTranscript('');
    setNote('');
    setInstructionError(undefined);
    setTimestampError(undefined);
  }

  function submit() {
    // The text this render holds was already added, by this button or by Save
    // details, earlier in the same tick: a second add would store it twice.
    if (spent.current) {
      return;
    }
    const input = checkCard();
    if (input === undefined) {
      return;
    }

    // The new row lands above this card, whose focused field keeps focus and
    // the keyboard (the tap is handled — `keyboardAwareScrollProps`); see
    // `holdFocusedField`.
    holdFocusedField();
    // Both before the write, so nothing else in this tick adds the text again:
    // another Add step returns above, and Save details no longer sees the card.
    spent.current = true;
    release();
    onAdd(input);
    clearCard();
  }

  // Text in any of the four fields is added by Save details too, or stops it;
  // the card counts as empty, and is never an error, only when all four are
  // blank (owner decision Q1 (a) on #119).
  const holdsText = [instruction, timestamp, transcript, note].some(
    (value) => value.trim() !== '',
  );

  /**
   * One field's change. When it empties the card, the card's errors go with
   * its text: an empty card is unregistered, so no Save details would clear
   * them (PR #144 verify, other finding 1). An error from Add step on a card
   * that was already empty stays until the next submit, as before.
   */
  function changeField(set: (value: string) => void, others: readonly string[]) {
    return (value: string) => {
      set(value);
      if (holdsText && [value, ...others].every((text) => text.trim() === '')) {
        setInstructionError(undefined);
        setTimestampError(undefined);
      }
    };
  }
  const release = useOpenDraft<GuideStepAuthoringInput>(
    holdsText
      ? {
          kind: 'add-step',
          target: ADD_STEP_TARGET,
          // The first field the line should send the maker to.
          label:
            validateGuideStepInstruction(instruction).ok &&
            !parseStepTimestamp(timestamp).ok
              ? 'New step timestamp'
              : 'New step instruction',
          check: checkCard,
          close() {
            spent.current = true;
            clearCard();
          },
        }
      : undefined,
  );

  return (
    <View className="gap-3 rounded-large bg-surface p-4">
      <Text className="text-label text-ink">Add a step</Text>
      <CraftTextField
        accessibilityLabel="New step instruction"
        autoCapitalize="sentences"
        autoCorrect
        icon="format-list-numbered"
        multiline
        onChangeText={changeField(setInstruction, [timestamp, transcript, note])}
        placeholder="What does the next step do?"
        returnKeyType="default"
        testID="guide-step-field"
        value={instruction}
      />
      <CraftInlineError attempt={attempt} message={instructionError} />
      <CraftTextField
        accessibilityHint="Optional, like 0:45 or 1:05:20"
        accessibilityLabel="New step timestamp"
        icon="clock-outline"
        keyboardType="numbers-and-punctuation"
        onChangeText={changeField(setTimestamp, [instruction, transcript, note])}
        placeholder="Timestamp (optional)"
        returnKeyType="done"
        testID="guide-step-timestamp-field"
        value={timestamp}
      />
      <CraftInlineError attempt={attempt} message={timestampError} />
      <CraftTextField
        accessibilityLabel="New step transcript excerpt"
        autoCapitalize="sentences"
        autoCorrect
        icon="text-box-outline"
        multiline
        onChangeText={changeField(setTranscript, [instruction, timestamp, note])}
        placeholder="Transcript excerpt (optional)"
        returnKeyType="default"
        value={transcript}
      />
      <CraftTextField
        accessibilityLabel="New step note"
        autoCapitalize="sentences"
        autoCorrect
        icon="note-text-outline"
        multiline
        onChangeText={changeField(setNote, [instruction, timestamp, transcript])}
        placeholder="Maker note (optional)"
        returnKeyType="default"
        value={note}
      />
      <CraftPressable
        accessibilityLabel="Add step"
        className="items-center bg-tealStrong px-6 py-3"
        onPress={submit}
      >
        <Text className="text-label text-surface">Add step</Text>
      </CraftPressable>
    </View>
  );
}
