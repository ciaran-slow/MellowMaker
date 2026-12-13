import { createRepositories } from '@/data/sqlite/createRepositories';
import { DatabaseError } from '@/data/contracts/databaseError';
import type { GuideRepository } from '@/data/contracts/guideRepository';

import { createTestDatabase, type TestDatabase } from './support/sqliteHarness';

function captureFailure(work: () => unknown): unknown {
  try {
    work();
  } catch (error) {
    return error;
  }

  throw new Error('Expected the repository call to fail.');
}

function baseGuide(videoId: string, title: string) {
  return {
    guide: {
      videoId,
      sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
      title,
    },
    steps: [],
  } as const;
}

describe('GuideRepository additions', () => {
  let database: TestDatabase;
  let guides: GuideRepository;

  beforeEach(() => {
    database = createTestDatabase();
    guides = database.repositories.guides;
  });

  afterEach(() => {
    database.close();
  });

  describe('guide-step authoring, ordering, and completion', () => {
    function newGuide(videoId = 'dQw4w9WgXcQ') {
      return guides.saveImportedGuide(baseGuide(videoId, 'Amigurumi Basics'))
        .guide.id;
    }

    it('appends a step at position = count with origin user', () => {
      const guideId = newGuide();

      const a = guides.addGuideStep(guideId, { instruction: 'A' });
      const b = guides.addGuideStep(guideId, { instruction: 'B' });

      expect([a.position, b.position]).toStrictEqual([0, 1]);
      expect(a.origin).toBe('user');
      expect(
        guides.getGuideWithSteps(guideId)?.steps.map((step) => step.instruction),
      ).toStrictEqual(['A', 'B']);
    });

    it('reorders steps to an exact new order and re-pins positions', () => {
      const guideId = newGuide();
      const a = guides.addGuideStep(guideId, { instruction: 'A' });
      const b = guides.addGuideStep(guideId, { instruction: 'B' });
      const c = guides.addGuideStep(guideId, { instruction: 'C' });

      guides.reorderGuideSteps(guideId, [c.id, a.id, b.id]);

      const steps = guides.getGuideWithSteps(guideId)?.steps ?? [];
      // Order is [C, A, B]; a no-op or naive impl leaves [A, B, C] or collides.
      expect(steps.map((step) => step.instruction)).toStrictEqual(['C', 'A', 'B']);
      // Positions are re-pinned contiguous: C=0, A=1, B=2.
      expect(steps.map((step) => step.position)).toStrictEqual([0, 1, 2]);
    });

    it('rejects a reorder that does not list the steps exactly once', () => {
      const guideId = newGuide();
      const a = guides.addGuideStep(guideId, { instruction: 'A' });
      const b = guides.addGuideStep(guideId, { instruction: 'B' });
      const c = guides.addGuideStep(guideId, { instruction: 'C' });

      // Missing C, and an unknown id, both throw; the order is left untouched.
      expect(() => guides.reorderGuideSteps(guideId, [a.id, b.id])).toThrow();
      expect(() =>
        guides.reorderGuideSteps(guideId, [a.id, b.id, 'ghost']),
      ).toThrow();

      expect(
        guides.getGuideWithSteps(guideId)?.steps.map((step) => step.id),
      ).toStrictEqual([a.id, b.id, c.id]);
    });

    it('re-compacts positions after a delete so an append cannot collide', () => {
      const guideId = newGuide();
      const a = guides.addGuideStep(guideId, { instruction: 'A' });
      const b = guides.addGuideStep(guideId, { instruction: 'B' });
      const c = guides.addGuideStep(guideId, { instruction: 'C' });

      guides.deleteGuideStep(b.id);

      const afterDelete = guides.getGuideWithSteps(guideId)?.steps ?? [];
      // Positions are pinned to 0,1 — NOT 0,2 — so the gap is closed.
      expect(
        afterDelete.map((step) => [step.instruction, step.position]),
      ).toStrictEqual([
        ['A', 0],
        ['C', 1],
      ]);
      expect([a.id, c.id]).toContain(afterDelete[0]?.id);

      // A subsequent append lands at position 2 with no UNIQUE collision.
      const d = guides.addGuideStep(guideId, { instruction: 'D' });
      expect(d.position).toBe(2);
    });

    it('treats deleting a stale step id as a no-op', () => {
      const guideId = newGuide();
      guides.addGuideStep(guideId, { instruction: 'A' });

      expect(() => guides.deleteGuideStep('ghost')).not.toThrow();
      expect(guides.getGuideWithSteps(guideId)?.steps).toHaveLength(1);
    });

    it('rewrites a step and clears optional fields it omits', () => {
      const guideId = newGuide();
      const step = guides.addGuideStep(guideId, {
        instruction: 'Old',
        videoOffsetMs: 42000,
        transcriptExcerpt: 'excerpt',
        note: 'note',
      });

      guides.updateGuideStep(step.id, { instruction: 'New' });

      const updated = guides.getGuideWithSteps(guideId)?.steps[0];
      expect(updated?.instruction).toBe('New');
      // The omitted optionals are cleared to NULL, not preserved.
      expect(updated?.videoOffsetMs).toBeUndefined();
      expect(updated?.transcriptExcerpt).toBeUndefined();
      expect(updated?.note).toBeUndefined();
      expect(updated?.userModifiedAt).toEqual(expect.any(Number));
    });

    it('writes and clears completion with a single absolute instant, durably', () => {
      const guideId = newGuide();
      const step = guides.addGuideStep(guideId, { instruction: 'A' });

      guides.setGuideStepCompleted(step.id, true);
      const completedAt = guides.getGuideWithSteps(guideId)?.steps[0]?.completedAt;
      expect(completedAt).toEqual(expect.any(Number));

      guides.setGuideStepCompleted(step.id, false);
      expect(
        guides.getGuideWithSteps(guideId)?.steps[0]?.completedAt,
      ).toBeUndefined();

      // Complete again, then reopen a fresh repository over the same DB: the
      // instant is read back from SQLite, proving durability (not in-memory).
      guides.setGuideStepCompleted(step.id, true);
      const durableAt = guides.getGuideWithSteps(guideId)?.steps[0]?.completedAt;
      const reopened = createRepositories({
        connection: database.connection,
        now: database.now,
        newId: database.newId,
      });
      expect(
        reopened.guides.getGuideWithSteps(guideId)?.steps[0]?.completedAt,
      ).toBe(durableAt);
    });

    it('is an absolute write, not a toggle: repeated same-value taps are idempotent', () => {
      const guideId = newGuide();
      const step = guides.addGuideStep(guideId, { instruction: 'A' });

      // Two identical "complete" taps must leave it completed — a
      // read-modify-write toggle would flip the second tap back to null.
      guides.setGuideStepCompleted(step.id, true);
      guides.setGuideStepCompleted(step.id, true);
      expect(
        guides.getGuideWithSteps(guideId)?.steps[0]?.completedAt,
      ).toEqual(expect.any(Number));

      // Two identical "reopen" taps must leave it incomplete — a toggle would
      // flip the second back to completed.
      guides.setGuideStepCompleted(step.id, false);
      guides.setGuideStepCompleted(step.id, false);
      expect(
        guides.getGuideWithSteps(guideId)?.steps[0]?.completedAt,
      ).toBeUndefined();
    });

    it('does not bump the guide updated_at when a step is completed', () => {
      const guideId = newGuide();
      const step = guides.addGuideStep(guideId, { instruction: 'A' });
      const before = guides.getGuideWithSteps(guideId)?.guide.updatedAt;

      guides.setGuideStepCompleted(step.id, true);

      // Completion is working state and must not churn library recency.
      expect(guides.getGuideWithSteps(guideId)?.guide.updatedAt).toBe(before);
    });

    it('persists order, timestamps, notes, transcript, and completion across a reopen', () => {
      const guideId = newGuide();
      const a = guides.addGuideStep(guideId, {
        instruction: 'A',
        videoOffsetMs: 42000,
      });
      const b = guides.addGuideStep(guideId, { instruction: 'B' });
      const c = guides.addGuideStep(guideId, {
        instruction: 'C',
        videoOffsetMs: 65000,
        transcriptExcerpt: 'chain six',
        note: 'use a stitch marker',
      });
      guides.reorderGuideSteps(guideId, [c.id, a.id, b.id]);
      guides.setGuideStepCompleted(c.id, true);

      const reopened = createRepositories({
        connection: database.connection,
        now: database.now,
        newId: database.newId,
      });
      const steps = reopened.guides.getGuideWithSteps(guideId)?.steps ?? [];

      expect(steps.map((step) => step.instruction)).toStrictEqual(['C', 'A', 'B']);
      expect(steps[0]?.videoOffsetMs).toBe(65000);
      expect(steps[0]?.transcriptExcerpt).toBe('chain six');
      expect(steps[0]?.note).toBe('use a stitch marker');
      expect(steps[0]?.completedAt).toEqual(expect.any(Number));
      expect(steps[1]?.videoOffsetMs).toBe(42000);
      expect(steps[1]?.completedAt).toBeUndefined();
    });
  });

  describe('appendImportedGuideSteps (issue #50)', () => {
    function newGuide(videoId = 'dQw4w9WgXcQ') {
      return guides.saveImportedGuide(baseGuide(videoId, 'Amigurumi Basics'))
        .guide.id;
    }

    const PARSED = [
      { instruction: 'Materials', videoOffsetMs: 0 },
      {
        instruction: 'Magic ring',
        videoOffsetMs: 72000,
        transcriptExcerpt: 'Magic ring',
      },
      { instruction: 'Round 1', videoOffsetMs: 160000 },
    ] as const;

    it('appends in order at position = count + index with origin import', () => {
      const guideId = newGuide();

      const returned = guides.appendImportedGuideSteps(guideId, PARSED);

      const steps = returned.steps;
      expect(steps.map((step) => step.instruction)).toStrictEqual([
        'Materials',
        'Magic ring',
        'Round 1',
      ]);
      expect(steps.map((step) => step.position)).toStrictEqual([0, 1, 2]);
      expect(steps.map((step) => step.origin)).toStrictEqual([
        'import',
        'import',
        'import',
      ]);
      expect(steps.map((step) => step.videoOffsetMs)).toStrictEqual([
        0, 72000, 160000,
      ]);
      expect(steps.map((step) => step.transcriptExcerpt)).toStrictEqual([
        undefined,
        'Magic ring',
        undefined,
      ]);
      // Imported steps arrive untouched and uncompleted.
      expect(steps.every((step) => step.completedAt === undefined)).toBe(true);
      expect(steps.every((step) => step.userModifiedAt === undefined)).toBe(true);
    });

    it('appends after maker-typed steps without disturbing any of them', () => {
      const guideId = newGuide();
      const a = guides.addGuideStep(guideId, {
        instruction: 'Typed A',
        videoOffsetMs: 1000,
      });
      const b = guides.addGuideStep(guideId, { instruction: 'Typed B' });
      guides.setGuideStepCompleted(a.id, true);
      guides.updateGuideStep(b.id, { instruction: 'Typed B edited' });

      const before = guides.getGuideWithSteps(guideId)?.steps ?? [];

      guides.appendImportedGuideSteps(guideId, PARSED);

      const after = guides.getGuideWithSteps(guideId)?.steps ?? [];
      expect(after.map((step) => step.position)).toStrictEqual([0, 1, 2, 3, 4]);
      // The two originals keep every field the maker owns.
      for (const original of before) {
        const kept = after.find((step) => step.id === original.id);
        expect(kept?.instruction).toBe(original.instruction);
        expect(kept?.origin).toBe('user');
        expect(kept?.userModifiedAt).toBe(original.userModifiedAt);
        expect(kept?.completedAt).toBe(original.completedAt);
      }
      expect(after.slice(0, 2).map((step) => step.instruction)).toStrictEqual([
        'Typed A',
        'Typed B edited',
      ]);
      expect(
        after.slice(2).map((step) => [step.position, step.origin]),
      ).toStrictEqual([
        [2, 'import'],
        [3, 'import'],
        [4, 'import'],
      ]);
    });

    it('appends a second copy when the same paste is applied twice', () => {
      const guideId = newGuide();

      guides.appendImportedGuideSteps(guideId, PARSED);
      guides.appendImportedGuideSteps(guideId, PARSED);

      const steps = guides.getGuideWithSteps(guideId)?.steps ?? [];
      // An append, not an absolute set: the repeat duplicates rather than
      // deduplicating (a repeated instruction is ordinary in a pattern) and the
      // positions stay contiguous, so nothing is corrupted.
      expect(steps.map((step) => step.instruction)).toStrictEqual([
        'Materials',
        'Magic ring',
        'Round 1',
        'Materials',
        'Magic ring',
        'Round 1',
      ]);
      expect(steps.map((step) => step.position)).toStrictEqual([
        0, 1, 2, 3, 4, 5,
      ]);
      expect(steps.every((step) => step.origin === 'import')).toBe(true);
    });

    it('writes nothing and does not touch the guide for an empty list', () => {
      const guideId = newGuide();
      guides.addGuideStep(guideId, { instruction: 'Typed A' });
      const before = guides.getGuideWithSteps(guideId)?.guide.updatedAt;

      const returned = guides.appendImportedGuideSteps(guideId, []);

      expect(returned.steps).toHaveLength(1);
      expect(returned.guide.updatedAt).toBe(before);
      expect(guides.getGuideWithSteps(guideId)?.guide.updatedAt).toBe(before);
    });

    it('touches the guide for a non-empty append', () => {
      const guideId = newGuide();
      const before = guides.getGuideWithSteps(guideId)?.guide.updatedAt;

      guides.appendImportedGuideSteps(guideId, PARSED);

      // Without this the empty-list case above would pass vacuously.
      expect(guides.getGuideWithSteps(guideId)?.guide.updatedAt).not.toBe(before);
    });

    it('keeps origin import when the maker later edits an imported step', () => {
      const guideId = newGuide();
      const appended = guides.appendImportedGuideSteps(guideId, [
        { instruction: 'Materials', videoOffsetMs: 0 },
      ]);
      const stepId = appended.steps[0]?.id ?? '';

      guides.updateGuideStep(stepId, { instruction: 'Materials, my way' });

      const edited = guides.getGuideWithSteps(guideId)?.steps[0];
      expect(edited?.instruction).toBe('Materials, my way');
      // Provenance survives the edit; the edit is stamped.
      expect(edited?.origin).toBe('import');
      expect(edited?.userModifiedAt).toEqual(expect.any(Number));
    });

    it('survives a reopen with order, offsets, excerpts, and origin intact', () => {
      const guideId = newGuide();
      guides.appendImportedGuideSteps(guideId, PARSED);

      const reopened = createRepositories({
        connection: database.connection,
        now: database.now,
        newId: database.newId,
      });

      const steps = reopened.guides.getGuideWithSteps(guideId)?.steps ?? [];
      expect(
        steps.map((step) => [
          step.instruction,
          step.videoOffsetMs,
          step.transcriptExcerpt,
          step.origin,
        ]),
      ).toStrictEqual([
        ['Materials', 0, undefined, 'import'],
        ['Magic ring', 72000, 'Magic ring', 'import'],
        ['Round 1', 160000, undefined, 'import'],
      ]);
    });

    it('rolls the whole batch back when one step violates a CHECK', () => {
      const guideId = newGuide();
      guides.addGuideStep(guideId, { instruction: 'Typed A' });

      expect(() =>
        guides.appendImportedGuideSteps(guideId, [
          { instruction: 'Good' },
          // The video_offset_ms CHECK forbids a negative offset.
          { instruction: 'Bad', videoOffsetMs: -1 },
        ]),
      ).toThrow();

      // No partial batch landed: the one maker-typed step is all that remains.
      const steps = guides.getGuideWithSteps(guideId)?.steps ?? [];
      expect(steps.map((step) => step.instruction)).toStrictEqual(['Typed A']);
    });

    describe('the schema instruction floor (issue #67)', () => {
      it.each([
        ['an empty string', ''],
        ['spaces', '   '],
        ['a tab', '\t'],
        ['a non-breaking space', ' '],
      ])(
        'throws empty-step-instruction and rolls the whole batch back when one entry is %s',
        (_label, empty) => {
          const guideId = newGuide();
          guides.appendImportedGuideSteps(guideId, [
            { instruction: 'Materials', videoOffsetMs: 0 },
            { instruction: 'Magic ring', videoOffsetMs: 72_000 },
          ]);
          const before = guides.getGuideWithSteps(guideId)?.guide.updatedAt;

          const failure = captureFailure(() =>
            // The empty entry sits at index 1, so the first INSERT has already
            // executed when the CHECK fires: this proves a rollback, not a
            // pre-check.
            guides.appendImportedGuideSteps(guideId, [
              { instruction: 'Round 1', videoOffsetMs: 160_000 },
              { instruction: empty, videoOffsetMs: 200_000 },
              { instruction: 'Round 2', videoOffsetMs: 240_000 },
            ]),
          );

          expect(failure).toBeInstanceOf(DatabaseError);
          expect((failure as DatabaseError).code).toBe(
            'empty-step-instruction',
          );

          const after = guides.getGuideWithSteps(guideId);
          expect(
            after?.steps.map((step) => [step.position, step.instruction]),
          ).toStrictEqual([
            [0, 'Materials'],
            [1, 'Magic ring'],
          ]);
          // The TOUCH_GUIDE inside the same transaction rolled back too.
          expect(after?.guide.updatedAt).toBe(before);
        },
      );

      it('carries no maker content in the refusal', () => {
        const guideId = newGuide();
        guides.updateGuideDetails({
          id: guideId,
          title: 'Sunrise Blanket Along',
          notes: 'Hook 5.0 mm',
        });

        const failure = captureFailure(() =>
          guides.appendImportedGuideSteps(guideId, [
            { instruction: 'A secret transcript excerpt' },
            { instruction: '   ' },
          ]),
        ) as DatabaseError;

        expect(failure.message).toBe(
          'A step must carry an instruction before it can be saved.',
        );
        expect(failure.message).not.toContain('Sunrise Blanket Along');
        expect(failure.message).not.toContain('secret transcript excerpt');
      });

      it('refuses the other single-step writers too', () => {
        const guideId = newGuide();
        const step = guides.addGuideStep(guideId, { instruction: 'Typed A' });

        expect(
          (
            captureFailure(() =>
              guides.addGuideStep(guideId, { instruction: '\n' }),
            ) as DatabaseError
          ).code,
        ).toBe('empty-step-instruction');
        expect(
          (
            captureFailure(() =>
              guides.updateGuideStep(step.id, { instruction: '  ' }),
            ) as DatabaseError
          ).code,
        ).toBe('empty-step-instruction');
        expect(
          (
            captureFailure(() =>
              guides.saveImportedGuide({
                guide: {
                  videoId: 'emptyStepVid',
                  sourceUrl:
                    'https://www.youtube.com/watch?v=emptyStepVid',
                  title: 'Empty step import',
                },
                steps: [{ instruction: '', origin: 'import' }],
              }),
            ) as DatabaseError
          ).code,
        ).toBe('empty-step-instruction');

        // Nothing partial survived any of the three.
        expect(
          guides.getGuideWithSteps(guideId)?.steps.map((s) => s.instruction),
        ).toStrictEqual(['Typed A']);
        expect(guides.findGuideByVideoId('emptyStepVid')).toBeUndefined();
      });

      // The mapper's negative branch: a *different* constraint failure must not
      // be reported to the maker as an empty instruction.
      it('leaves an unrelated constraint failure unmapped', () => {
        const guideId = newGuide();

        const failure = captureFailure(() =>
          guides.appendImportedGuideSteps(guideId, [
            { instruction: 'Good' },
            { instruction: 'Bad offset', videoOffsetMs: -1 },
          ]),
        );

        // Re-thrown untouched: the raw engine error, not a DatabaseError.
        expect(failure).not.toBeInstanceOf(DatabaseError);
        expect((failure as { code?: unknown }).code).not.toBe(
          'empty-step-instruction',
        );
        expect((failure as Error).message).toContain('CHECK constraint failed');
        expect((failure as Error).message).not.toContain(
          'instruction_not_empty',
        );
      });
    });
  });

  describe('updateGuideDetails', () => {
    it('rewrites the maker title and notes and can clear notes', () => {
      const saved = guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Old title',
          notes: 'old notes',
        },
        steps: [],
      });

      const updated = guides.updateGuideDetails({
        id: saved.guide.id,
        title: 'New title',
      });

      // Unlike a refresh, a deliberate edit rewrites the title, and an omitted
      // notes value clears the stored notes to NULL.
      expect(updated.title).toBe('New title');
      expect(updated.notes).toBeUndefined();
    });

    it('throws when no guide carries the id', () => {
      expect(() =>
        guides.updateGuideDetails({ id: 'ghost', title: 'x' }),
      ).toThrow();
    });
  });

  describe('saveGuideEdits (issue #119)', () => {
    /** Steps 1 and 3 timed, step 2 not; all imported, none maker-edited. */
    function granny(videoId = 'dQw4w9WgXcQ') {
      return guides.saveImportedGuide({
        guide: {
          videoId,
          sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
          title: 'Granny Square',
          notes: 'old notes',
        },
        steps: [
          { instruction: 'Magic ring', videoOffsetMs: 10_000, origin: 'import' },
          { instruction: 'Chain 3', origin: 'import' },
          {
            instruction: 'Sc in each',
            videoOffsetMs: 65_000,
            note: 'n3',
            origin: 'import',
          },
        ],
      });
    }

    function stepIds(guideId: string): string[] {
      return guides.getGuideWithSteps(guideId)?.steps.map((step) => step.id) ?? [];
    }

    it('(i) writes step edits, added steps, title and notes, touching each written row', () => {
      const saved = granny();
      const [, second, third] = saved.steps;

      const guide = guides.saveGuideEdits({
        id: saved.guide.id,
        title: 'Granny Square 2',
        notes: 'new notes',
        stepEdits: [
          { stepId: third?.id ?? '', input: { instruction: 'Sc twice', transcriptExcerpt: 'tx' } },
          { stepId: second?.id ?? '', input: { instruction: 'Chain 4', videoOffsetMs: 45_000 } },
        ],
        addSteps: [{ instruction: 'Fasten off', videoOffsetMs: 120_000, note: 'tight' }],
      });

      const read = guides.getGuideWithSteps(saved.guide.id);
      expect(guide).toMatchObject({ title: 'Granny Square 2', notes: 'new notes' });
      expect(read?.guide.updatedAt).toBe(guide.updatedAt);
      expect(read?.steps.map((step) => step.instruction)).toStrictEqual([
        'Magic ring',
        'Chain 4',
        'Sc twice',
        'Fasten off',
      ]);
      expect(read?.steps.map((step) => step.videoOffsetMs ?? null)).toStrictEqual([
        10_000,
        45_000,
        null,
        120_000,
      ]);
      // An omitted optional becomes NULL, as updateGuideStep writes it.
      expect(read?.steps[2]).toMatchObject({ transcriptExcerpt: 'tx', note: undefined });
      expect(read?.steps[3]).toMatchObject({
        origin: 'user',
        note: 'tight',
        position: 3,
        userModifiedAt: undefined,
      });
      // Edited steps are stamped as maker-edited; the untouched one is not.
      expect(read?.steps.map((step) => step.userModifiedAt !== undefined)).toStrictEqual([
        false,
        true,
        true,
        false,
      ]);
      expect(read?.steps[0]?.updatedAt).toBe(saved.steps[0]?.updatedAt);
      // One instant for every row the Save writes.
      expect(read?.steps[1]?.updatedAt).toBe(guide.updatedAt);
      expect(read?.steps[2]?.userModifiedAt).toBe(guide.updatedAt);
      expect(read?.steps[3]?.createdAt).toBe(guide.updatedAt);
    });

    it('(ii) is one transaction: a refused step edit after a valid one rolls the edit, the add and the title back', () => {
      const saved = granny();
      const [first, second] = saved.steps;

      const failure = captureFailure(() =>
        guides.saveGuideEdits({
          id: saved.guide.id,
          title: 'Should not land',
          stepEdits: [
            { stepId: first?.id ?? '', input: { instruction: 'Magic ring, tight' } },
            { stepId: second?.id ?? '', input: { instruction: '' } },
          ],
          addSteps: [{ instruction: 'Fasten off' }],
        }),
      );

      expect(failure).toBeInstanceOf(DatabaseError);
      expect((failure as DatabaseError).code).toBe('empty-step-instruction');
      const read = guides.getGuideWithSteps(saved.guide.id);
      expect(read?.guide).toMatchObject({ title: 'Granny Square', notes: 'old notes' });
      expect(read?.guide.updatedAt).toBe(saved.guide.updatedAt);
      expect(read?.steps.map((step) => step.instruction)).toStrictEqual([
        'Magic ring',
        'Chain 3',
        'Sc in each',
      ]);
      expect(read?.steps[0]?.userModifiedAt).toBeUndefined();
    });

    it('(ii-b) a refused added step after the edits rolls the edits and the title back', () => {
      const saved = granny();
      const [first] = saved.steps;

      expect(() =>
        guides.saveGuideEdits({
          id: saved.guide.id,
          title: 'Should not land',
          stepEdits: [{ stepId: first?.id ?? '', input: { instruction: 'Changed' } }],
          addSteps: [{ instruction: 'Fine' }, { instruction: '' }],
        }),
      ).toThrow(DatabaseError);

      const read = guides.getGuideWithSteps(saved.guide.id);
      expect(read?.guide.title).toBe('Granny Square');
      expect(read?.steps.map((step) => step.instruction)).toStrictEqual([
        'Magic ring',
        'Chain 3',
        'Sc in each',
      ]);
    });

    it('(iii) a step from another guide throws and writes nothing, to either guide', () => {
      const saved = granny();
      const other = granny('M7lc1UVf-VE');
      const [first] = saved.steps;
      const [foreign] = other.steps;

      expect(() =>
        guides.saveGuideEdits({
          id: saved.guide.id,
          title: 'Should not land',
          stepEdits: [
            { stepId: first?.id ?? '', input: { instruction: 'Changed' } },
            { stepId: foreign?.id ?? '', input: { instruction: 'Hijacked' } },
          ],
          addSteps: [],
        }),
      ).toThrow('saveGuideEdits was given a step that is not part of this guide.');

      expect(guides.getGuideWithSteps(saved.guide.id)?.guide.title).toBe('Granny Square');
      expect(guides.getGuideWithSteps(saved.guide.id)?.steps[0]?.instruction).toBe(
        'Magic ring',
      );
      expect(guides.getGuideWithSteps(other.guide.id)?.steps[0]).toMatchObject({
        instruction: 'Magic ring',
        userModifiedAt: undefined,
        updatedAt: foreign?.updatedAt,
      });
    });

    it('(iii-b) a step id that no longer exists throws and writes nothing', () => {
      const saved = granny();

      expect(() =>
        guides.saveGuideEdits({
          id: saved.guide.id,
          title: 'Should not land',
          stepEdits: [{ stepId: 'ghost-step', input: { instruction: 'Lost' } }],
          addSteps: [],
        }),
      ).toThrow('saveGuideEdits was given a step that is not part of this guide.');
      expect(guides.getGuideWithSteps(saved.guide.id)?.guide.title).toBe('Granny Square');
    });

    it('(iii-c) throws when no guide carries the id, adding nothing', () => {
      expect(() =>
        guides.saveGuideEdits({
          id: 'ghost',
          title: 'x',
          stepEdits: [],
          addSteps: [{ instruction: 'Orphan' }],
        }),
      ).toThrow('No guide carries the id passed to saveGuideEdits.');
      expect(
        database.connection.first<{ readonly total: number }>(
          'SELECT COUNT(*) AS total FROM guide_step',
        )?.total,
      ).toBe(0);
    });

    it('(iv) with no edits and no adds, writes what updateGuideDetails writes and no step row', () => {
      const saved = granny();
      const stepsBefore = guides.getGuideWithSteps(saved.guide.id)?.steps;

      const guide = guides.saveGuideEdits({
        id: saved.guide.id,
        title: 'Renamed',
        stepEdits: [],
        addSteps: [],
      });

      expect(guide).toMatchObject({ title: 'Renamed', notes: undefined });
      expect(guide.updatedAt).toBeGreaterThan(saved.guide.updatedAt);
      expect(guides.getGuideWithSteps(saved.guide.id)?.steps).toStrictEqual(stepsBefore);
    });

    it('(v) two adds land at count and count + 1, in list order', () => {
      const saved = granny();

      guides.saveGuideEdits({
        id: saved.guide.id,
        title: 'Granny Square',
        stepEdits: [],
        addSteps: [{ instruction: 'Fourth' }, { instruction: 'Fifth' }],
      });

      const read = guides.getGuideWithSteps(saved.guide.id);
      expect(read?.steps.map((step) => [step.position, step.instruction])).toStrictEqual([
        [0, 'Magic ring'],
        [1, 'Chain 3'],
        [2, 'Sc in each'],
        [3, 'Fourth'],
        [4, 'Fifth'],
      ]);
      expect(stepIds(saved.guide.id).slice(0, 3)).toStrictEqual(
        saved.steps.map((step) => step.id),
      );
    });
  });

  describe('guide counter isolation and durability', () => {
    it('keeps each guide and pattern counter independent and persistent', () => {
      const { counters, patterns } = database.repositories;
      const g1 = guides.saveImportedGuide(baseGuide('aaaaaaaaaaa', 'G1')).guide.id;
      const g2 = guides.saveImportedGuide(baseGuide('bbbbbbbbbbb', 'G2')).guide.id;
      const p1 = patterns.createPattern({ title: 'P1', steps: [] }).pattern.id;

      const g1Counter = counters.getOrCreatePrimaryCounter({
        kind: 'guide',
        id: g1,
      });
      counters.getOrCreatePrimaryCounter({ kind: 'guide', id: g2 });
      counters.getOrCreatePrimaryCounter({ kind: 'pattern', id: p1 });

      counters.adjustCounter(g1Counter.id, 3);

      // Adjusting g1 leaves g2 and p1 at zero — a leak would show a nonzero value.
      expect(
        counters.getOrCreatePrimaryCounter({ kind: 'guide', id: g1 }).value,
      ).toBe(3);
      expect(
        counters.getOrCreatePrimaryCounter({ kind: 'guide', id: g2 }).value,
      ).toBe(0);
      expect(
        counters.getOrCreatePrimaryCounter({ kind: 'pattern', id: p1 }).value,
      ).toBe(0);

      // A second get for g1 returns the same row (idempotent), and a fresh
      // repository over the same DB reads the durable value of 3.
      expect(
        counters.getOrCreatePrimaryCounter({ kind: 'guide', id: g1 }).id,
      ).toBe(g1Counter.id);
      const reopened = createRepositories({
        connection: database.connection,
        now: database.now,
        newId: database.newId,
      });
      expect(
        reopened.counters.getOrCreatePrimaryCounter({ kind: 'guide', id: g1 })
          .value,
      ).toBe(3);
    });
  });

  describe('untrusted title round-trips without local corruption (issue #13, AC1)', () => {
    it('stores and reads a SQL-injection-style title byte-identical, table intact', () => {
      // A payload that would matter to a naive string-built query. Repositories
      // parameterize SQL (NFR-15), so it must round-trip as data, never execute.
      const injection = "Robert'); DROP TABLE imported_guide;--";
      const saved = guides.saveImportedGuide(
        baseGuide('dQw4w9WgXcQ', injection),
      );

      // Byte-identical read back through both accessors.
      expect(guides.getGuideWithSteps(saved.guide.id)?.guide.title).toBe(
        injection,
      );
      expect(guides.findGuideByVideoId('dQw4w9WgXcQ')?.guide.title).toBe(
        injection,
      );

      // The table survives: a second, distinct guide still saves and lists,
      // proving `DROP TABLE` was inert data, not executed DDL.
      const second = guides.saveImportedGuide(
        baseGuide('bbbbbbbbbbb', '<script>alert(1)</script>'),
      );
      const listed = guides.listGuides();
      expect(listed.map((guide) => guide.id)).toStrictEqual([
        second.guide.id,
        saved.guide.id,
      ]);
      // The markup title also round-trips verbatim (no strip/escape at the DB).
      expect(guides.getGuideWithSteps(second.guide.id)?.guide.title).toBe(
        '<script>alert(1)</script>',
      );
    });
  });

  describe('dedup on canonical video id', () => {
    it('finds an existing guide and refuses a second create for the same video', () => {
      const saved = guides.saveImportedGuide(baseGuide('dQw4w9WgXcQ', 'First'));

      expect(guides.findGuideByVideoId('dQw4w9WgXcQ')?.guide.id).toBe(
        saved.guide.id,
      );

      // The DB `video_id UNIQUE` constraint backstops the orchestration's dedup:
      // a second create for the same identity throws rather than duplicating.
      expect(() =>
        guides.saveImportedGuide(baseGuide('dQw4w9WgXcQ', 'Second')),
      ).toThrow();
    });
  });

  describe('refreshGuideMetadata', () => {
    it('updates provider fields while preserving the maker title and every step', () => {
      const saved = guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Maker Title',
          creator: 'Old',
          thumbnailUrl: 'old.jpg',
        },
        steps: [
          { instruction: 'Row 1', origin: 'user' },
          { instruction: 'Row 2', origin: 'user' },
        ],
      });
      const stepIdsBefore = saved.steps.map((step) => step.id);

      const refreshed = guides.refreshGuideMetadata(saved.guide.id, {
        creator: 'New',
        thumbnailUrl: 'new.jpg',
        syncedAt: 999,
      });

      // Title is the maker's confirmed name and must never be overwritten.
      expect(refreshed.guide.title).toBe('Maker Title');
      expect(refreshed.guide.creator).toBe('New');
      expect(refreshed.guide.thumbnailUrl).toBe('new.jpg');
      expect(refreshed.guide.metadataSyncedAt).toBe(999);

      // Steps must be neither duplicated nor erased: same rows, same order.
      expect(refreshed.steps.map((step) => step.id)).toStrictEqual(stepIdsBefore);
      expect(refreshed.steps.map((step) => step.instruction)).toStrictEqual([
        'Row 1',
        'Row 2',
      ]);
    });

    it('preserves a stored field a refresh omits (COALESCE, no erasure)', () => {
      const saved = guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Maker Title',
          creator: 'Old',
          thumbnailUrl: 'old.jpg',
        },
        steps: [],
      });

      const refreshed = guides.refreshGuideMetadata(saved.guide.id, {
        creator: 'New',
        syncedAt: 1000,
      });

      expect(refreshed.guide.creator).toBe('New');
      // No thumbnail in the refresh input keeps the stored value, not NULL.
      expect(refreshed.guide.thumbnailUrl).toBe('old.jpg');
    });
  });

  describe('listGuides', () => {
    it('orders most-recently-updated first and honours page bounds', () => {
      // The deterministic clock advances one second per write, so update order is
      // pinned by the clock rather than by insertion-index coincidence.
      const g1 = guides.saveImportedGuide(baseGuide('aaaaaaaaaaa', 'One'));
      const g2 = guides.saveImportedGuide(baseGuide('bbbbbbbbbbb', 'Two'));
      const g3 = guides.saveImportedGuide(baseGuide('ccccccccccc', 'Three'));

      expect(guides.listGuides().map((guide) => guide.id)).toStrictEqual([
        g3.guide.id,
        g2.guide.id,
        g1.guide.id,
      ]);

      const firstPage = guides.listGuides({ limit: 2, offset: 0 });
      expect(firstPage.map((guide) => guide.id)).toStrictEqual([
        g3.guide.id,
        g2.guide.id,
      ]);
    });

    it('projects the summary fields a list row needs', () => {
      const saved = guides.saveImportedGuide({
        guide: {
          videoId: 'dQw4w9WgXcQ',
          sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'Amigurumi Basics',
          creator: 'Yarn Co',
          thumbnailUrl: 'thumb.jpg',
        },
        steps: [],
      });

      const [summary] = guides.listGuides();
      expect(summary).toStrictEqual({
        id: saved.guide.id,
        videoId: 'dQw4w9WgXcQ',
        title: 'Amigurumi Basics',
        creator: 'Yarn Co',
        thumbnailUrl: 'thumb.jpg',
        updatedAt: saved.guide.updatedAt,
      });
    });
  });
});
