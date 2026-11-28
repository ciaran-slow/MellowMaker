import {
  DEFAULT_SECTION_TITLE,
  groupStepsBySection,
  planStepMove,
  ungroupTarget,
} from '@/domain/patterns/patternSections';

/**
 * Issue #82: the pure section rules the repository and the editor share.
 * Fixtures are written out literally; nothing is derived from the functions
 * under test.
 */

const HEAD = { id: 'head' };
const BODY = { id: 'body' };
const ARMS = { id: 'arms' };

const h0 = { id: 'h0', sectionId: 'head' };
const h1 = { id: 'h1', sectionId: 'head' };
const b0 = { id: 'b0', sectionId: 'body' };
const b1 = { id: 'b1', sectionId: 'body' };

describe('pattern sections (issue #82)', () => {
  it('names the default section "Steps"', () => {
    expect(DEFAULT_SECTION_TITLE).toBe('Steps');
  });

  describe('groupStepsBySection', () => {
    it('groups reading-ordered steps under their sections and keeps empty sections', () => {
      expect(
        groupStepsBySection([HEAD, ARMS, BODY], [h0, h1, b0, b1]),
      ).toStrictEqual([
        { section: HEAD, steps: [h0, h1] },
        { section: ARMS, steps: [] },
        { section: BODY, steps: [b0, b1] },
      ]);
    });
  });

  describe('ungroupTarget', () => {
    it('hands a later section to the previous one, appending', () => {
      expect(ungroupTarget([HEAD, BODY, ARMS], 'arms')).toStrictEqual({
        sectionId: 'body',
        placement: 'append',
      });
    });

    it('hands the first section to the next one, prepending', () => {
      expect(ungroupTarget([HEAD, BODY], 'head')).toStrictEqual({
        sectionId: 'body',
        placement: 'prepend',
      });
    });

    it('has no target for the only section or an unknown id', () => {
      expect(ungroupTarget([HEAD], 'head')).toBeUndefined();
      expect(ungroupTarget([HEAD, BODY], 'missing')).toBeUndefined();
    });
  });

  describe('planStepMove', () => {
    const groups = groupStepsBySection([HEAD, BODY], [h0, h1, b0, b1]);

    it('swaps within a section', () => {
      expect(planStepMove(groups, 'h0', 'down')).toStrictEqual({
        kind: 'reorder',
        sectionId: 'head',
        orderedStepIds: ['h1', 'h0'],
      });
      expect(planStepMove(groups, 'b1', 'up')).toStrictEqual({
        kind: 'reorder',
        sectionId: 'body',
        orderedStepIds: ['b1', 'b0'],
      });
    });

    it('moves up from the top of a section to the end of the previous section', () => {
      expect(planStepMove(groups, 'b0', 'up')).toStrictEqual({
        kind: 'cross',
        stepId: 'b0',
        targetSectionId: 'head',
        targetIndex: 2,
      });
    });

    it('moves down from the bottom of a section to index 0 of the next section', () => {
      expect(planStepMove(groups, 'h1', 'down')).toStrictEqual({
        kind: 'cross',
        stepId: 'h1',
        targetSectionId: 'body',
        targetIndex: 0,
      });
    });

    it('crosses into an empty last section from the pattern’s last step', () => {
      // A rule based on the step's index in the whole pattern would call this
      // the last step and disable Move down.
      const withEmptyTail = groupStepsBySection(
        [HEAD, BODY, ARMS],
        [h0, h1, b0, b1],
      );

      expect(planStepMove(withEmptyTail, 'b1', 'down')).toStrictEqual({
        kind: 'cross',
        stepId: 'b1',
        targetSectionId: 'arms',
        targetIndex: 0,
      });
    });

    it('crosses up into an empty first section', () => {
      const withEmptyHead = groupStepsBySection([ARMS, BODY], [b0, b1]);

      expect(planStepMove(withEmptyHead, 'b0', 'up')).toStrictEqual({
        kind: 'cross',
        stepId: 'b0',
        targetSectionId: 'arms',
        targetIndex: 0,
      });
    });

    it('has no move only at the pattern’s two ends', () => {
      expect(planStepMove(groups, 'h0', 'up')).toBeUndefined();
      expect(planStepMove(groups, 'b1', 'down')).toBeUndefined();
      expect(planStepMove(groups, 'missing', 'down')).toBeUndefined();
    });
  });
});
