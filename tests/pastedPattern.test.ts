/** @jest-environment node */

import {
  parsePastedPattern,
  type ParsePastedPatternResult,
  type PastedPatternDraft,
} from '@/domain/patterns/pastedPattern';

import { F1, F2, F3, F4, F5, F6 } from './support/pastedPatternFixtures';

/**
 * Issue #93: a whole written pattern pasted into one field becomes a reviewable
 * draft of a title, notes and named sections of steps. Every expected value is
 * written literally from the plan's §6.1 (and the owner decisions on the issue,
 * all option A), never derived from the parser.
 */

function draftOf(result: ParsePastedPatternResult): PastedPatternDraft {
  if (!result.ok) {
    throw new Error(`Expected a draft, got the rejection "${result.reason}".`);
  }

  return result.draft;
}

/** What a naive "one non-blank line per step" split would produce. */
function naiveSplit(raw: string): string[] {
  return raw.split('\n').filter((line) => line.trim() !== '');
}

function flatSteps(draft: PastedPatternDraft): string[] {
  return draft.sections.flatMap((section) => [...section.steps]);
}

/**
 * Owner decision 5 (https://github.com/ciaran-slow/MellowMaker/issues/93#issuecomment-7261605738):
 * the assistant's opener and closer are kept, in the notes, never dropped.
 */
const F1_NOTES = `Sure! Here's a cute beginner-friendly amigurumi bee pattern 🐝

This little bee works up in about an hour and is perfect for beginners.

Materials
- Worsted weight yarn in yellow and black
- 3.5 mm crochet hook
- 6 mm safety eyes
- Fiberfill stuffing
- Tapestry needle

Abbreviations
- MR – magic ring
- sc – single crochet
- inc – increase (2 sc in the same stitch)
- dec – invisible decrease

Finished size: about 8 cm tall

Let me know if you'd like a version with antennae! Happy crocheting! 🐝`;

describe('parsePastedPattern — the six pinned samples (issue #93 §6.1)', () => {
  it('F1: assistant markdown becomes a title, notes and three named sections', () => {
    expect(parsePastedPattern(F1)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Buzzy the Bumblebee',
        notes: F1_NOTES,
        sections: [
          {
            name: 'Body',
            steps: [
              'Rnd 1: 6 sc in MR (6)',
              'Rnd 2: inc in each st around (12)',
              'Rnd 3: *sc, inc* repeat 6 times (18)',
              'Rnds 4–6: sc around (18)',
              'Rnd 7: sc around (18)',
              'Insert safety eyes between Rnds 4 and 5, 6 sts apart.',
              'Rnd 8: *sc, dec* repeat 6 times (12)',
              'Stuff firmly.',
              'Rnd 9: dec around (6). Fasten off and close the hole.',
            ],
          },
          {
            name: 'Wings (make 2)',
            steps: [
              'With white, ch 6.',
              'Row 1: sc in 2nd ch from hook and across (5)',
              'Fasten off, leaving a long tail.',
            ],
          },
          {
            name: 'Assembly',
            steps: [
              'Sew the wings to the top of the body.',
              'Embroider a smile with black yarn.',
            ],
          },
        ],
      },
    });
  });

  it('F2: a plain numbered list becomes one unnamed section of four steps', () => {
    expect(parsePastedPattern(F2)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Simple Granny Square Coaster',
        notes: 'Worsted cotton, 5 mm hook',
        sections: [
          {
            steps: [
              'Ch 4, join with sl st to form a ring.',
              'Ch 3 (counts as dc), 2 dc in ring, ch 2, *3 dc in ring, ch 2* 3 times, join (12 dc)',
              'Sl st to the next ch-2 space. Ch 3, (2 dc, ch 2, 3 dc) in same space, ch 1, *(3 dc, ch 2, 3 dc) in next space, ch 1* 3 times, join.',
              'Fasten off and weave in ends.',
            ],
          },
        ],
      },
    });
  });

  it('F3: round grammar, ranges and counts are eight steps kept as written', () => {
    expect(parsePastedPattern(F3)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Amigurumi Ball',
        sections: [
          {
            steps: [
              'R1: 6 sc in magic ring [6 sts]',
              'R2: inc x6 [12 sts]',
              'R3: (sc, inc) x6 [18 sts]',
              'R4-6: sc in each st around [18 sts]',
              'Rnd 7 - 6 sc, then (sc, dec) x3 (12)',
              'Rounds 8 to 9: sc around (12)',
              'R10. dec x6 (6)',
              'Fasten off.',
            ],
          },
        ],
      },
    });
  });

  it('F4: bare and colon part headings, "(make N)" kept in the names', () => {
    expect(parsePastedPattern(F4)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Little Frog',
        sections: [
          {
            name: 'Head',
            steps: [
              'Rnd 1: 6 sc in MR (6)',
              'Rnd 2: inc around (12)',
              'Rnds 3-5: sc around (12)',
              'Rnd 6: dec around (6)',
            ],
          },
          {
            name: 'Eyes (make 2)',
            steps: [
              'Rnd 1: 6 sc in MR (6)',
              'Rnd 2: sc around (6)',
              'Fasten off with a long tail.',
            ],
          },
          { name: 'Legs (Make 4)', steps: ['Ch 6, sl st back along the chain.'] },
          { name: 'Assembly', steps: ['Sew the eyes to the top of the head.'] },
        ],
      },
    });
  });

  it('F5: a tips answer with no steps is refused as no-steps', () => {
    expect(parsePastedPattern(F5)).toStrictEqual({
      ok: false,
      reason: 'no-steps',
    });
  });

  it('F6: bold title, Keyword: front matter and a generic heading', () => {
    // Owner decision 6: every heading starts a section, so "**Pattern**" names
    // one; decision 5: the closing question is kept, in the notes.
    expect(parsePastedPattern(F6)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Cozy Ribbed Scarf',
        notes:
          'Yarn: bulky weight, about 300 yd\nHook: 6.5 mm (K)\nGauge: not critical\n\nWant me to add a fringe or a matching hat? 😊',
        sections: [
          {
            name: 'Pattern',
            steps: [
              'Ch 25.',
              'Row 1: hdc in 3rd ch from hook and in each ch across, turn. (23)',
              'Row 2: ch 2, hdc in back loop only across, turn. (23)',
              'Rows 3–40: repeat Row 2.',
              'Fasten off and weave in the ends.',
            ],
          },
        ],
      },
    });
  });
});

/**
 * The AC's falsifier: for each sample, a naive line-per-step split is wrong. The
 * naive counts are the plan's, counted from the fixture text; the parsed
 * structure is pinned literally above, so this block cannot pass by agreeing
 * with the parser.
 */
describe('a naive line-per-step split is wrong for every sample (issue #93 AC)', () => {
  it.each([
    ['F1', 35, 14, F1],
    ['F2', 6, 4, F2],
    ['F3', 9, 8, F3],
    ['F4', 14, 9, F4],
    ['F6', 11, 5, F6],
  ])('%s: naive %i lines, parsed %i steps', (_name, naive, parsed, raw) => {
    expect(naiveSplit(raw)).toHaveLength(naive);
    const steps = flatSteps(draftOf(parsePastedPattern(raw)));
    expect(steps).toHaveLength(parsed);
    expect(steps).not.toStrictEqual(naiveSplit(raw));
  });

  it('F5: naive 5 lines, parsed none (no-steps)', () => {
    expect(naiveSplit(F5)).toHaveLength(5);
    expect(parsePastedPattern(F5)).toStrictEqual({
      ok: false,
      reason: 'no-steps',
    });
  });
});

/** One pin per recorded owner answer (comment 7248825463), all option A. */
describe('owner decisions (issue #93)', () => {
  it('D1 (A): a range line is ONE step kept as written, in F3 and F6', () => {
    const f3 = flatSteps(draftOf(parsePastedPattern(F3)));
    expect(f3.filter((step) => step.startsWith('R4'))).toStrictEqual([
      'R4-6: sc in each st around [18 sts]',
    ]);
    expect(f3.some((step) => /^R(?:nd)? ?5\b/.test(step))).toBe(false);

    const f6 = flatSteps(draftOf(parsePastedPattern(F6)));
    expect(f6.filter((step) => step.startsWith('Row'))).toStrictEqual([
      'Row 1: hdc in 3rd ch from hook and in each ch across, turn. (23)',
      'Row 2: ch 2, hdc in back loop only across, turn. (23)',
      'Rows 3–40: repeat Row 2.',
    ]);
  });

  it('D2 (A): front matter becomes the notes, markdown stripped', () => {
    expect(draftOf(parsePastedPattern(F1)).notes).toBe(F1_NOTES);
    expect(draftOf(parsePastedPattern(F2)).notes).toBe('Worsted cotton, 5 mm hook');
  });

  it('D3 (A): round labels and counts kept, bare list numbers stripped', () => {
    const body = draftOf(parsePastedPattern(F1)).sections[0]?.steps ?? [];
    expect(body[0]).toBe('Rnd 1: 6 sc in MR (6)');
    expect(body[3]).toBe('Rnds 4–6: sc around (18)');
    expect(body[5]).toBe('Insert safety eyes between Rnds 4 and 5, 6 sts apart.');
    expect(flatSteps(draftOf(parsePastedPattern(F2)))[0]).toBe(
      'Ch 4, join with sl st to form a ring.',
    );
  });
});

/** Each negative fixture names the branch it reaches and the wrong output without its rule. */
describe('negative fixtures (issue #93 §6.1)', () => {
  it('keeps single asterisks: the repeat marker is not markup', () => {
    // Reaches the markup stripper: without the paired-double-only rule this
    // reads "Rnd 3: sc, inc repeat 6 times (18)".
    const body = draftOf(parsePastedPattern(F1)).sections[0]?.steps ?? [];
    expect(body[2]).toBe('Rnd 3: *sc, inc* repeat 6 times (18)');
  });

  it('treats bulleted front-zone prose with no opener or label as front matter', () => {
    // Reaches the front-zone classifier: without it F5 yields three steps.
    expect(parsePastedPattern(F5)).toStrictEqual({ ok: false, reason: 'no-steps' });
  });

  it('keeps an unlabelled instruction inside a part as a step', () => {
    // Reaches the step-zone rule: "only labelled lines are steps" drops it.
    expect(draftOf(parsePastedPattern(F1)).sections[0]?.steps).toContain(
      'Stuff firmly.',
    );
  });

  it('reads "Eyes (make 2)" as a part, its digit excused by the (make N) group', () => {
    // Reaches the bare-heading digit rule: without the exception it is a step
    // and the eye rounds join Head.
    const names = draftOf(parsePastedPattern(F4)).sections.map((s) => s.name);
    expect(names).toStrictEqual(['Head', 'Eyes (make 2)', 'Legs (Make 4)', 'Assembly']);
  });

  it('reads "Assembly" followed by an unlabelled line as a part', () => {
    const last = draftOf(parsePastedPattern(F4)).sections[3];
    expect(last).toStrictEqual({
      name: 'Assembly',
      steps: ['Sew the eyes to the top of the head.'],
    });
  });

  it('keeps a step-opener line after a blank line a step, not a section', () => {
    // Reaches the bare-heading rule's "not a step opener" condition.
    const raw = 'Little Owl\n\nHead\nRnd 1: 6 sc in MR (6)\n\nStuff the head firmly\nRnd 7: dec around (6)';
    expect(draftOf(parsePastedPattern(raw)).sections).toStrictEqual([
      {
        name: 'Head',
        steps: ['Rnd 1: 6 sc in MR (6)', 'Stuff the head firmly', 'Rnd 7: dec around (6)'],
      },
    ]);
  });

  it('gives no title when the first line is a round', () => {
    expect(draftOf(parsePastedPattern('Rnd 1: 6 sc in MR (6)\nRnd 2: inc around (12)')).title).toBeUndefined();
  });

  it('gives no title when the first line is a front-matter heading', () => {
    const draft = draftOf(
      parsePastedPattern('Materials:\nWorsted yarn\n\nInstructions\nCh 10.\nTurn.'),
    );
    expect(draft.title).toBeUndefined();
    expect(draft.notes).toBe('Materials:\nWorsted yarn');
    // Owner decision 6: "Instructions" is a heading, so it names its section.
    expect(draft.sections).toStrictEqual([{ name: 'Instructions', steps: ['Ch 10.', 'Turn.'] }]);
  });

  it('does not drop a step that mentions a chatty word mid-line', () => {
    // The chatty filter is start-anchored.
    expect(
      flatSteps(draftOf(parsePastedPattern('Rnd 4: sc around, enjoy the stripes (18)'))),
    ).toStrictEqual(['Rnd 4: sc around, enjoy the stripes (18)']);
  });

  it('reads a round bolded whole as a step, not a part heading', () => {
    // Build-stage judgment beside the plan's heading rules: a bold-only line that
    // starts with a round label is a round. Without it, each of these is an empty
    // "section" and the paste is refused as no-steps.
    expect(
      parsePastedPattern('Tiny Ball\n\n**Rnd 1: 6 sc in MR (6)**\n**Rnd 2: inc around (12)**'),
    ).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Ball',
        sections: [{ steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] }],
      },
    });
  });

  it('reads "Rnd 2 - 6 sc" as round 2 with a separator, a step', () => {
    // Reaches the range recognizer. Under owner decision 1 (A) a range changes
    // no output, so this pins classification only: the line is a step kept as
    // written, never a heading or notes.
    expect(
      flatSteps(draftOf(parsePastedPattern('Rnd 1: 6 sc in MR (6)\nRnd 2 - 6 sc in MR (6)'))),
    ).toStrictEqual(['Rnd 1: 6 sc in MR (6)', 'Rnd 2 - 6 sc in MR (6)']);
  });

  it('reads a " - " round label in the front zone as a step, not front matter', () => {
    // Reaches the label's ` - ` terminator: the lines come before any step or
    // part, where an unlabelled, opener-less line is front matter. Without the
    // terminator both would land in the notes and the paste would be refused.
    expect(
      parsePastedPattern('Tiny Ball\n\nRound 1 - 6 sc in MR (6)\nRound 2 - inc around (12)'),
    ).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Ball',
        sections: [{ steps: ['Round 1 - 6 sc in MR (6)', 'Round 2 - inc around (12)'] }],
      },
    });
  });

  it('keeps an emoji heading such as "## 🧶 Materials" out of the sections', () => {
    const draft = draftOf(parsePastedPattern(F1));
    expect(draft.sections.map((section) => section.name)).not.toContain('Materials');
    expect(draft.notes).toContain('\n\nMaterials\n- Worsted weight yarn');
  });

  it('keeps a part heading that has no steps under it, in the notes', () => {
    // Owner decision 6 (brief): a heading with nothing under it never vanishes;
    // it is not a section (there is no step to put in it), so its text is notes.
    expect(parsePastedPattern('Doll\n\nHat\n\nBody\nRnd 1: 6 sc in MR (6)')).toStrictEqual({
      ok: true,
      draft: {
        title: 'Doll',
        notes: 'Hat',
        sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)'] }],
      },
    });
  });

  it('strips a leading "Pattern:" from the title', () => {
    expect(draftOf(parsePastedPattern('Pattern: Little Bee\nCh 4.')).title).toBe('Little Bee');
  });
});

/** Each case: never throws, and a pinned result. */
describe('robustness: arbitrary input never throws (issue #93 AC)', () => {
  it('refuses empty and whitespace-only text as empty', () => {
    expect(() => parsePastedPattern('')).not.toThrow();
    expect(parsePastedPattern('')).toStrictEqual({ ok: false, reason: 'empty' });
    expect(parsePastedPattern('  \n\t\n ')).toStrictEqual({ ok: false, reason: 'empty' });
  });

  it('refuses 100 001 characters as too-long, before any scanning', () => {
    const split = jest.spyOn(String.prototype, 'split');
    try {
      // Non-vacuous: an ordinary parse does split the text into lines.
      parsePastedPattern('Ch 4.');
      expect(split).toHaveBeenCalled();
      split.mockClear();

      expect(parsePastedPattern('a'.repeat(100_001))).toStrictEqual({
        ok: false,
        reason: 'too-long',
      });
      expect(split).not.toHaveBeenCalled();
    } finally {
      split.mockRestore();
    }
  });

  it('parses exactly 100 000 characters of valid steps', () => {
    // Under the step cap, padded to the exact character limit by one long step.
    const steps = Array.from({ length: 250 }, (_unused, n) => `Rnd ${n + 1}: sc around (18)`).join('\n');
    const padded = `${steps}\nCh ${'x'.repeat(100_000 - steps.length - 4)}`;
    expect(padded).toHaveLength(100_000);

    const result = parsePastedPattern(padded);
    expect(result.ok).toBe(true);
    expect(flatSteps(draftOf(result))).toHaveLength(251);
  });

  it('refuses emoji-only text as no-steps', () => {
    expect(parsePastedPattern('🐝🧶✨\n😊')).toStrictEqual({ ok: false, reason: 'no-steps' });
  });

  it('refuses right-to-left prose as no-steps', () => {
    expect(
      parsePastedPattern('שלום, זהו טקסט בעברית.\n\nمرحبا، هذا نص عربي للتجربة.'),
    ).toStrictEqual({ ok: false, reason: 'no-steps' });
  });

  it('keeps a right-to-left instruction after a round label as written', () => {
    expect(parsePastedPattern('Rnd 1: שש עיניים בטבעת קסם (6)')).toStrictEqual({
      ok: true,
      draft: { sections: [{ steps: ['Rnd 1: שש עיניים בטבעת קסם (6)'] }] },
    });
  });

  it('reads \\r\\n and lone \\r line endings exactly like \\n', () => {
    expect(parsePastedPattern(F4.replace(/\n/g, '\r\n'))).toStrictEqual(parsePastedPattern(F4));
    expect(parsePastedPattern(F4.replace(/\n/g, '\r'))).toStrictEqual(parsePastedPattern(F4));
  });

  it('does not throw on NUL and lone surrogate characters', () => {
    const raw = 'Rnd 1: sc\u0000 around\nRnd 2: \uD800 inc \uDFFF around';
    expect(() => parsePastedPattern(raw)).not.toThrow();
    expect(flatSteps(draftOf(parsePastedPattern(raw)))).toStrictEqual([
      'Rnd 1: sc\u0000 around',
      'Rnd 2: \uD800 inc \uDFFF around',
    ]);
  });

  it('refuses 301 labelled lines as too-many-steps, never truncating', () => {
    const at = (count: number) =>
      Array.from({ length: count }, (_unused, n) => `Rnd ${n + 1}: sc around`).join('\n');
    expect(flatSteps(draftOf(parsePastedPattern(at(300))))).toHaveLength(300);
    expect(parsePastedPattern(at(301))).toStrictEqual({ ok: false, reason: 'too-many-steps' });
  });

  it('refuses 31 part headings each with one step as too-many-sections', () => {
    const at = (count: number) =>
      Array.from({ length: count }, (_unused, n) => `Part ${String.fromCharCode(65 + (n % 26))}${n >= 26 ? 'a' : ''}:\nCh 4.`).join('\n\n');
    expect(draftOf(parsePastedPattern(at(30))).sections).toHaveLength(30);
    expect(parsePastedPattern(at(31))).toStrictEqual({ ok: false, reason: 'too-many-sections' });
  });

  it('never throws over 500 seeded random strings of a mixed alphabet', () => {
    const alphabet = [
      '#', '##', '**', '__', '*', '-', '–', '—', '•', '+', ':', '.', ')', '(', '[', ']',
      '1', '2', '10', ' ', ' ', '\n', '\n\n', '\r', '\t', 'Rnd', 'R', 'Row', 'Rounds',
      'to', 'sc', 'ch', 'make', 'Materials', 'Sure!', '🐝', '🧶', '️', '‍',
      'שלום', 'مرحبا', '\u0000', '\uD800', '---', '(make 2)',
    ];
    let seed = 93;
    const next = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648;

      return seed;
    };

    for (let run = 0; run < 500; run += 1) {
      const length = next() % 80;
      let raw = '';
      for (let i = 0; i < length; i += 1) {
        raw += alphabet[next() % alphabet.length];
      }

      expect(() => parsePastedPattern(raw)).not.toThrow();
      const result = parsePastedPattern(raw);
      if (result.ok) {
        // An ok draft never has an empty section or an empty step.
        expect(result.draft.sections.length).toBeGreaterThan(0);
        for (const section of result.draft.sections) {
          expect(section.steps.length).toBeGreaterThan(0);
          for (const step of section.steps) {
            expect(step.trim()).not.toBe('');
          }
        }
      }
    }
  });
});
