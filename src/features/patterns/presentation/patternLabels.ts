import type { StepStatus } from '@/domain/patterns/patternProgress';

import type { PatternSummary } from '@/data/contracts/patternRepository';

/**
 * One spoken name for a whole library row, so a screen reader announces the
 * pattern and its notes as a single item instead of disconnected fragments.
 */
export function patternRowAccessibilityLabel(pattern: PatternSummary): string {
  return pattern.notes === undefined
    ? pattern.title
    : `${pattern.title}. ${pattern.notes}`;
}

/**
 * Announces an ordered step by its place in the list, so a screen reader user
 * hears "Step 2 of 5" rather than an unmoored instruction.
 */
export function stepAccessibilityLabel(
  index: number,
  total: number,
  instruction: string,
): string {
  return `Step ${index + 1} of ${total}: ${instruction}`;
}

/** Tells a maker how many patterns they have without leaning on colour or an icon. */
export function libraryCountLabel(count: number): string {
  return count === 1 ? '1 pattern' : `${count} patterns`;
}

/**
 * Announces a viewer step with its ordinal *and* its progress status in words,
 * so a screen reader user hears whether a step is done, current, or still to do
 * without relying on colour or shape alone.
 */
export function viewerStepAccessibilityLabel(
  index: number,
  total: number,
  instruction: string,
  status: StepStatus,
): string {
  const place = `Step ${index + 1} of ${total}`;
  switch (status) {
    case 'completed':
      return `${place}, completed: ${instruction}`;
    case 'current':
      return `${place}, current step: ${instruction}`;
    case 'todo':
      return `${place}, to do: ${instruction}`;
  }
}

/** Every per-section editor control whose label depends on the section count. */
export type SectionControl =
  | 'addStep'
  | 'stepField'
  | 'stepFieldTestID'
  | 'rename'
  | 'nameField'
  | 'saveName'
  | 'cancelRename'
  | 'moveUp'
  | 'moveDown'
  | 'ungroup';

/**
 * The one rule for a section control's label (issue #82). With exactly one
 * section every label is the one the editor had before sections existed — so
 * existing tests, VoiceOver habits and the Maestro `pattern-step-field`
 * selector all hold. With two or more, each carries the section's **ordinal**,
 * never its title: duplicate titles ("Arm", "Arm") are ordinary, and a label
 * must be unique on the screen.
 */
export function sectionControlLabel(
  control: SectionControl,
  index: number,
  count: number,
): string {
  const single = count === 1;
  const n = index + 1;
  switch (control) {
    case 'addStep':
      return single ? 'Add step' : `Add step to section ${n}`;
    case 'stepField':
      return single
        ? 'New step instruction'
        : `New step instruction for section ${n}`;
    case 'stepFieldTestID':
      return single ? 'pattern-step-field' : `pattern-step-field-${n}`;
    case 'rename':
      return single ? 'Rename section' : `Rename section ${n}`;
    case 'nameField':
      return single ? 'Section name' : `Section ${n} name`;
    case 'saveName':
      return single ? 'Save section name' : `Save section ${n} name`;
    case 'cancelRename':
      return single
        ? 'Cancel renaming section'
        : `Cancel renaming section ${n}`;
    case 'moveUp':
      return single ? 'Move section up' : `Move section ${n} up`;
    case 'moveDown':
      return single ? 'Move section down' : `Move section ${n} down`;
    case 'ungroup':
      return single ? 'Ungroup section' : `Ungroup section ${n}`;
  }
}

/** A section heading's spoken name: its place among the sections and its title. */
export function sectionHeadingLabel(
  index: number,
  count: number,
  title: string,
): string {
  return `Section ${index + 1} of ${count}: ${title}`;
}

/**
 * The viewer's "Now on step m" clause (issue #86). With a section title — only
 * passed when the pattern has two or more sections — it names the section the
 * maker is now in ("Now on step 4, in Body."), with no second full stop after a
 * title that already ends in `.`, `!`, `?` or `…`; without one it is the clause
 * the viewer has always spoken, word for word.
 */
export function nowOnStepLabel(
  stepNumber: number,
  sectionTitle: string | undefined,
): string {
  if (sectionTitle === undefined) {
    return `Now on step ${stepNumber}.`;
  }
  // A title that already ends a sentence ("Finish. Then rest?") is not given a
  // second full stop.
  const end = /[.!?…]$/.test(sectionTitle) ? '' : '.';

  return `Now on step ${stepNumber}, in ${sectionTitle}${end}`;
}

/** States pattern progress in words for a live region, never colour alone. */
export function progressSummaryLabel(completed: number, total: number): string {
  return `${completed} of ${total} steps done`;
}

/**
 * The line above the New pattern form's button when the create's write failed
 * (issue #117); the button then reads "Try again", as the paste review's does.
 * "Nothing was saved" holds because the write is one transaction that rolls
 * back on a throw (#117 plan §2.3); #141 (a COMMIT that throws) is the known
 * exception, recorded in the deferred-smoke entry.
 */
export const PATTERN_CREATE_FAILED =
  "We couldn't create that pattern. Nothing was saved and what you typed is still here — try again.";
