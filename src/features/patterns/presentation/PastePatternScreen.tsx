import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Text, View } from 'react-native';

import { validateSectionTitle } from '@/domain/patterns/patternDraft';
import {
  canMoveDraftStep,
  type ReviewDraft,
  type ReviewSection,
} from '@/domain/patterns/pastedPatternDraft';
import { DEFAULT_SECTION_TITLE } from '@/domain/patterns/patternSections';
import { PatternStepEditorRow } from '@/features/patterns/presentation/PatternStepEditorRow';
import {
  sectionControlLabel,
  sectionHeadingLabel,
} from '@/features/patterns/presentation/patternLabels';
import {
  pasteKeepingLabel,
  patternPasteRejectionMessage,
} from '@/features/patterns/presentation/patternPasteLabels';
import {
  usePatternPaste,
  type PatternPaste,
  type PatternPasteOpenEdits,
} from '@/features/patterns/presentation/usePatternPaste';
import { CraftAnnouncement } from '@/ui/accessibility/CraftAnnouncement';
import { CraftInlineError } from '@/ui/accessibility/CraftInlineError';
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
} from '@/ui/components/openDrafts';
import { Screen } from '@/ui/components/Screen';
import { useBackToParent } from '@/ui/navigation/useBackToParent';
import tokens from '@/ui/theme/tokens.json';

/**
 * How tall the paste field may grow before it scrolls inside itself. A whole
 * pattern is far taller than a phone screen; capped, the field and the Review
 * button below it always fit, and the keyboard rule keeps the caret in view.
 */
const PASTE_FIELD_VISIBLE_LINES = 10;

/**
 * "Paste a pattern" (issue #93; architecture §9.4). A maker pastes a whole
 * written pattern — from a chat assistant, a notes app or a web page — into one
 * field, reviews what MellowMaker made of it (title, notes, sections, steps),
 * corrects anything, and saves it as a new pattern in one transaction. Reached
 * from the New pattern form only; every paste creates a new pattern.
 *
 * Nothing is written before Save, and the raw paste is never stored: it lives in
 * this screen's state, is parsed on the phone by a pure function, and only the
 * text the maker keeps becomes a title, notes, section names and steps.
 *
 * The route is a hidden `Tabs` screen and stays mounted; it reads no persisted
 * data, so its only state is the in-memory paste (see `usePatternPaste` for the
 * three lifetimes). It owns no confirmation dialog: Discard clears an in-memory
 * draft that was never saved, and Edit pasted text returns to the paste intact.
 */
export function PastePatternScreen() {
  const router = useRouter();
  const paste = usePatternPaste();
  const { phase } = paste;
  // The back control and Android system back both land on the New pattern
  // form this screen was opened from (architecture §10). Neither writes.
  const goBack = useBackToParent('/patterns/new');

  function save(openEdits: PatternPasteOpenEdits) {
    const patternId = paste.save(openEdits);
    if (patternId !== undefined) {
      router.replace({ pathname: '/patterns/[patternId]', params: { patternId } });
    }
  }

  return (
    <Screen accessibilityLabel="Paste a pattern screen">
      <CraftPressable
        accessibilityLabel="Back to new pattern"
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

      <Text accessibilityRole="header" className="text-display text-ink">
        Paste a pattern
      </Text>
      <Text className="text-label text-ink opacity-70">
        MellowMaker reads this text on your phone and doesn&apos;t send it
        anywhere. Only what you keep is saved.
      </Text>

      {/*
        Mounted at screen level in both phases: `useAnnouncement` is silent on
        first render, so a line that only appeared with the review would never
        be spoken on iOS. It reads '' in the input phase, and Review is only
        reachable from there, so every Review tap is a change and is spoken.
      */}
      <CraftAnnouncement
        className="text-label text-ink"
        message={reviewSummary(phase)}
      />

      {phase.kind === 'input' ? (
        <PasteInput paste={paste} />
      ) : (
        <PasteReview draft={phase.draft} paste={paste} onSave={save} />
      )}
    </Screen>
  );
}

/**
 * The parse outcome while the draft still holds every step and section it
 * found; once the maker removes a step, or a move empties a section, the live
 * count of what Save will keep (issue #93 verify: the line went stale).
 */
function reviewSummary(phase: PatternPaste['phase']): string {
  if (phase.kind !== 'review') {
    return '';
  }

  const kept = phase.draft.sections.filter((section) => section.steps.length > 0);
  const steps = kept.reduce((total, section) => total + section.steps.length, 0);

  return steps === phase.foundSteps && kept.length === phase.foundSections
    ? phase.found
    : pasteKeepingLabel(kept.length, steps);
}

type PasteInputProps = {
  paste: PatternPaste;
};

function PasteInput({ paste }: PasteInputProps) {
  const { phase } = paste;
  const errorMessage =
    phase.kind === 'input' && phase.error !== undefined
      ? patternPasteRejectionMessage(phase.error)
      : undefined;

  return (
    <View className="gap-3">
      <Text className="text-label text-ink">Your pattern</Text>
      <CraftTextField
        accessibilityHint="Copy the whole pattern, with its rounds or rows, and paste it here"
        accessibilityLabel="Pasted pattern text"
        autoCapitalize="none"
        autoCorrect={false}
        icon="content-paste"
        maxVisibleLines={PASTE_FIELD_VISIBLE_LINES}
        multiline
        onChangeText={paste.setRaw}
        placeholder="Paste the whole pattern here…"
        returnKeyType="default"
        testID="pattern-paste-field"
        value={paste.raw}
      />
      <CraftInlineError attempt={paste.reviewAttempt} message={errorMessage} />
      <CraftPressable
        accessibilityLabel="Review pattern"
        className="items-center bg-tealStrong px-6 py-3"
        disabled={paste.raw.trim() === ''}
        onPress={paste.review}
      >
        <Text className="text-label text-surface">Review pattern</Text>
      </CraftPressable>
    </View>
  );
}

type PasteReviewProps = {
  paste: PatternPaste;
  draft: ReviewDraft;
  onSave(openEdits: PatternPasteOpenEdits): void;
};

function PasteReview({ draft, onSave, paste }: PasteReviewProps) {
  const { phase } = paste;
  const drafts = useOpenDraftRegistry();
  const [blocked, setBlocked] = useState<string | undefined>(undefined);
  // Bumped once per Save tap, so a repeated block is spoken again (#66).
  const [blockedAttempt, setBlockedAttempt] = useState(0);
  // `usePatternPaste`'s `committedRef` already stops a second write; this also
  // stops a second check of the open fields before the first has re-rendered.
  const beginSave = useSaveOnce();

  // Save pattern also commits every open rename and step edit, or stops on it
  // (#98). Nothing is applied to the draft here: `save` applies the checked
  // values to a copy and writes once.
  function save() {
    if (!beginSave()) {
      return;
    }
    setBlockedAttempt((n) => n + 1);
    const checked = checkOpenDrafts(
      drafts,
      draft.sections.flatMap((section) => [
        openDraftKey('section', section.key),
        ...section.steps.map((step) => openDraftKey('step', step.key)),
      ]),
    );
    const refused = refusedLabels(checked);
    if (refused.length > 0) {
      setBlocked(openDraftBlockedMessage(refused));

      return;
    }
    setBlocked(undefined);

    const steps: { key: string; text: string }[] = [];
    const sections: { key: string; name: string }[] = [];
    for (const { draft: open, value } of checked) {
      if (value === undefined) {
        continue;
      }
      if (open.kind === 'step') {
        steps.push({ key: open.target, text: value });
      } else if (open.kind === 'section') {
        sections.push({ key: open.target, name: value });
      }
    }
    onSave({ steps, sections });
  }

  const saveError = phase.kind === 'review' ? phase.saveError : undefined;
  const saveFailed = phase.kind === 'review' && phase.saveFailed;
  // Rows are numbered across the whole pattern, as the editor numbers them:
  // each section's first step's place is the count of every step before it.
  const firstOrdinals = draft.sections.map((_section, index) =>
    draft.sections
      .slice(0, index)
      .reduce((total, earlier) => total + earlier.steps.length, 0),
  );
  const totalSteps = draft.sections.reduce(
    (total, section) => total + section.steps.length,
    0,
  );

  return (
    <OpenDraftContext.Provider value={drafts.registrar}>
      <View className="gap-6">
        <View className="gap-3">
          <Text className="text-label text-ink">Title</Text>
          <CraftTextField
            accessibilityLabel="Pattern title"
            autoCapitalize="sentences"
            autoCorrect
            icon="format-title"
            onChangeText={paste.setTitle}
            placeholder="Name your pattern"
            returnKeyType="done"
            testID="pattern-paste-title-field"
            value={draft.title}
          />
        </View>

        <View className="gap-3">
          <Text className="text-label text-ink">Notes (optional)</Text>
          <CraftTextField
            accessibilityLabel="Pattern notes"
            autoCapitalize="sentences"
            autoCorrect
            icon="note-text-outline"
            multiline
            onChangeText={paste.setNotes}
            placeholder="Hook size, yarn, reminders…"
            returnKeyType="default"
            testID="pattern-paste-notes-field"
            value={draft.notes}
          />
        </View>

        {draft.sections.map((section, index) => (
          <PastedSectionReview
            count={draft.sections.length}
            draft={draft}
            firstOrdinal={firstOrdinals[index] ?? 0}
            index={index}
            key={section.key}
            paste={paste}
            section={section}
            totalSteps={totalSteps}
          />
        ))}

        <CraftInlineError attempt={blockedAttempt} message={blocked} />
        <CraftInlineError attempt={paste.saveAttempt} message={saveError} />
        <CraftPressable
          accessibilityLabel={saveFailed ? 'Try again' : 'Save pattern'}
          className="items-center bg-tealStrong px-6 py-3"
          onPress={save}
        >
          <Text className="text-label text-surface">
            {saveFailed ? 'Try again' : 'Save pattern'}
          </Text>
        </CraftPressable>
        <CraftPressable
          accessibilityHint="Goes back to your pasted text, as you pasted it"
          accessibilityLabel="Edit pasted text"
          className="items-center bg-surface px-6 py-3"
          onPress={paste.editText}
        >
          <Text className="text-label text-ink">Edit pasted text</Text>
        </CraftPressable>
        <CraftPressable
          accessibilityHint="Clears the pasted text without saving anything"
          accessibilityLabel="Discard"
          className="items-center bg-surface px-6 py-3"
          onPress={paste.discard}
        >
          <Text className="text-label text-pinkStrong">Discard</Text>
        </CraftPressable>
      </View>
    </OpenDraftContext.Provider>
  );
}

type PastedSectionReviewProps = {
  paste: PatternPaste;
  draft: ReviewDraft;
  section: ReviewSection;
  index: number;
  count: number;
  /** The section's first step's 0-based place in the whole pattern. */
  firstOrdinal: number;
  totalSteps: number;
};

/**
 * One detected part of the paste: its heading, a Rename control, and its steps
 * as the editor's own `PatternStepEditorRow`, unchanged — so edit, remove and
 * move read and behave as they do once the pattern is saved.
 */
function PastedSectionReview({
  count,
  draft,
  firstOrdinal,
  index,
  paste,
  section,
  totalSteps,
}: PastedSectionReviewProps) {
  const title = section.name ?? DEFAULT_SECTION_TITLE;
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(title);
  const [error, setError] = useState<string | undefined>(undefined);
  // Bumped once per maker-initiated save, whatever the outcome (issue #66).
  const [attempt, setAttempt] = useState(0);

  const label = (control: Parameters<typeof sectionControlLabel>[0]) =>
    sectionControlLabel(control, index, count);

  function beginRename() {
    setName(title);
    setError(undefined);
    setRenaming(true);
  }

  function saveRename() {
    setAttempt((n) => n + 1);
    // The schema accepts an empty section title, so this is the guard
    // (`toCreateInput` checks again at Save).
    const result = validateSectionTitle(name);
    if (!result.ok) {
      setError(result.message);

      return;
    }

    paste.renameSection(section.key, result.value);
    setRenaming(false);
  }

  // An open rename is committed, or stops, by Save pattern (issue #98).
  useOpenDraft(
    renaming
      ? {
          kind: 'section',
          target: section.key,
          label: label('nameField'),
          check() {
            setAttempt((n) => n + 1);
            const result = validateSectionTitle(name);
            if (!result.ok) {
              setError(result.message);

              return undefined;
            }

            setError(undefined);

            return result.value;
          },
          close() {
            setRenaming(false);
          },
        }
      : undefined,
  );

  return (
    <View className="gap-3">
      <Text
        accessibilityLabel={sectionHeadingLabel(index, count, title)}
        accessibilityRole="header"
        className="text-heading text-ink"
      >
        {title}
      </Text>

      {renaming ? (
        <View className="gap-3">
          <CraftTextField
            accessibilityLabel={label('nameField')}
            autoCapitalize="sentences"
            autoCorrect
            icon="pencil"
            onChangeText={setName}
            onSubmitEditing={saveRename}
            placeholder="Head, Body, Arms…"
            returnKeyType="done"
            value={name}
          />
          <CraftInlineError attempt={attempt} message={error} />
          <View className="flex-row gap-3">
            <CraftPressable
              accessibilityLabel={label('saveName')}
              className="flex-1 items-center bg-tealStrong px-6 py-3"
              onPress={saveRename}
            >
              <Text className="text-label text-surface">Save</Text>
            </CraftPressable>
            <CraftPressable
              accessibilityLabel={label('cancelRename')}
              className="flex-1 items-center bg-surface px-6 py-3"
              onPress={() => {
                setRenaming(false);
              }}
            >
              <Text className="text-label text-ink">Cancel</Text>
            </CraftPressable>
          </View>
        </View>
      ) : (
        <CraftPressable
          accessibilityLabel={label('rename')}
          className="items-center self-start bg-surface px-4 py-2"
          onPress={beginRename}
        >
          <Text className="text-label text-ink">Rename</Text>
        </CraftPressable>
      )}

      {section.steps.length === 0 ? (
        <Text className="text-body text-ink opacity-70">
          No steps left in this section. It won&apos;t be saved.
        </Text>
      ) : (
        section.steps.map((step, position) => (
          <PatternStepEditorRow
            canMoveDown={canMoveDraftStep(draft, step.key, 'down')}
            canMoveUp={canMoveDraftStep(draft, step.key, 'up')}
            index={firstOrdinal + position}
            instruction={step.text}
            key={step.key}
            onDelete={() => {
              paste.removeStep(step.key);
            }}
            onEdit={(text) => {
              paste.editStep(step.key, text);
            }}
            onMoveDown={() => {
              paste.moveStep(step.key, 'down');
            }}
            onMoveUp={() => {
              paste.moveStep(step.key, 'up');
            }}
            stepKey={step.key}
            total={totalSteps}
          />
        ))
      )}
    </View>
  );
}
