import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import type {
  PatternSection,
  PatternStep,
} from '@/data/contracts/patternRepository';
import { validateSectionTitle } from '@/domain/patterns/patternDraft';
import { PatternStepEditorRow } from '@/features/patterns/presentation/PatternStepEditorRow';
import {
  sectionControlLabel,
  sectionHeadingLabel,
} from '@/features/patterns/presentation/patternLabels';
import { CraftInlineError } from '@/ui/accessibility/CraftInlineError';
import { CraftPressable } from '@/ui/components/CraftPressable';
import { CraftTextField } from '@/ui/components/CraftTextField';
import { useOpenDraft } from '@/ui/components/openDrafts';
import tokens from '@/ui/theme/tokens.json';

export interface SectionEditorStep {
  readonly step: PatternStep;
  /** 0-based place in the whole pattern's reading order. */
  readonly ordinal: number;
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
}

type PatternSectionEditorProps = {
  section: PatternSection;
  index: number;
  count: number;
  steps: readonly SectionEditorStep[];
  /** Steps in the whole pattern, so rows read "Step 4 of 9" across sections. */
  totalSteps: number;
  /** Which neighbour "Ungroup section" hands this section's steps to. */
  ungroupInto: 'above' | 'below' | undefined;
  onRename(title: string): void;
  onMoveUp(): void;
  onMoveDown(): void;
  onUngroup(): void;
  onEditStep(stepId: string, instruction: string): void;
  onDeleteStep(stepId: string): void;
  onMoveStepUp(stepId: string): void;
  onMoveStepDown(stepId: string): void;
  onAddStep(instruction: string): void;
  renderAddStep(props: {
    fieldLabel: string;
    buttonLabel: string;
    testID: string;
    /** The section the add field's text joins when the main Save commits it (#98). */
    draftTarget: string;
    onAdd(instruction: string): void;
  }): ReactNode;
};

/**
 * One named section in the pattern editor (issue #82): its heading, its
 * rename / move / ungroup controls, its steps, and its own "Add step" field.
 * Every control label comes from `sectionControlLabel`, so a pattern with one
 * section keeps exactly the labels the editor had before sections existed.
 */
export function PatternSectionEditor({
  count,
  index,
  onAddStep,
  onDeleteStep,
  onEditStep,
  onMoveDown,
  onMoveStepDown,
  onMoveStepUp,
  onMoveUp,
  onRename,
  onUngroup,
  renderAddStep,
  section,
  steps,
  totalSteps,
  ungroupInto,
}: PatternSectionEditorProps) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(section.title);
  const [error, setError] = useState<string | undefined>(undefined);
  // Bumped once per maker-initiated save, whatever the outcome, so a repeat of
  // the same rejection is spoken again (issue #66).
  const [attempt, setAttempt] = useState(0);

  const label = (control: Parameters<typeof sectionControlLabel>[0]) =>
    sectionControlLabel(control, index, count);

  function beginRename() {
    setDraft(section.title);
    setError(undefined);
    setRenaming(true);
  }

  function saveRename() {
    setAttempt((n) => n + 1);
    const result = validateSectionTitle(draft);
    if (!result.ok) {
      setError(result.message);

      return;
    }

    onRename(result.value);
    setRenaming(false);
  }

  // An open rename is committed, or stops, by Save details (issue #98).
  useOpenDraft(
    renaming
      ? {
          kind: 'section',
          target: section.id,
          label: label('nameField'),
          check() {
            setAttempt((n) => n + 1);
            const result = validateSectionTitle(draft);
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
    <View className="gap-3 rounded-large bg-background">
      <Text
        accessibilityLabel={sectionHeadingLabel(index, count, section.title)}
        accessibilityRole="header"
        className="text-heading text-ink"
      >
        {section.title}
      </Text>

      {renaming ? (
        <View className="gap-3">
          <CraftTextField
            accessibilityLabel={label('nameField')}
            autoCapitalize="sentences"
            autoCorrect
            icon="pencil"
            onChangeText={setDraft}
            onSubmitEditing={saveRename}
            placeholder="Head, Body, Arms…"
            returnKeyType="done"
            value={draft}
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
        <View className="flex-row flex-wrap gap-2">
          <CraftPressable
            accessibilityLabel={label('rename')}
            className="items-center bg-surface px-4 py-2"
            onPress={beginRename}
          >
            <Text className="text-label text-ink">Rename</Text>
          </CraftPressable>
          <CraftPressable
            accessibilityLabel={label('moveUp')}
            className="items-center bg-surface px-4 py-2"
            disabled={index === 0}
            onPress={onMoveUp}
          >
            <MaterialCommunityIcons
              accessibilityElementsHidden
              color={tokens.colors.ink}
              name="arrow-up"
              size={tokens.typography.body.fontSize}
            />
          </CraftPressable>
          <CraftPressable
            accessibilityLabel={label('moveDown')}
            className="items-center bg-surface px-4 py-2"
            disabled={index === count - 1}
            onPress={onMoveDown}
          >
            <MaterialCommunityIcons
              accessibilityElementsHidden
              color={tokens.colors.ink}
              name="arrow-down"
              size={tokens.typography.body.fontSize}
            />
          </CraftPressable>
          <CraftPressable
            accessibilityHint={
              ungroupInto === undefined
                ? 'A pattern keeps at least one section'
                : `Moves this section's steps into the section ${ungroupInto}`
            }
            accessibilityLabel={label('ungroup')}
            className="items-center bg-surface px-4 py-2"
            disabled={ungroupInto === undefined}
            onPress={onUngroup}
          >
            <Text className="text-label text-ink">Ungroup section</Text>
          </CraftPressable>
        </View>
      )}

      {steps.length === 0 ? (
        <Text className="text-body text-ink opacity-70">
          No steps in this section yet.
        </Text>
      ) : (
        steps.map(({ canMoveDown, canMoveUp, ordinal, step }) => (
          <PatternStepEditorRow
            canMoveDown={canMoveDown}
            canMoveUp={canMoveUp}
            index={ordinal}
            instruction={step.instruction}
            key={step.id}
            onDelete={() => {
              onDeleteStep(step.id);
            }}
            onEdit={(instruction) => {
              onEditStep(step.id, instruction);
            }}
            onMoveDown={() => {
              onMoveStepDown(step.id);
            }}
            onMoveUp={() => {
              onMoveStepUp(step.id);
            }}
            stepKey={step.id}
            total={totalSteps}
          />
        ))
      )}

      {renderAddStep({
        fieldLabel: label('stepField'),
        buttonLabel: label('addStep'),
        testID: label('stepFieldTestID'),
        draftTarget: section.id,
        onAdd: onAddStep,
      })}
    </View>
  );
}
