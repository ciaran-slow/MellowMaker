/** @jest-environment node */

import {
  parsePastedPattern,
  type ParsePastedPatternResult,
  type PastedPatternDraft,
} from '@/domain/patterns/pastedPattern';

import {
  V_BEE_COLOUR_LEADINS,
  V_BODY_YELLOW,
  V_BOLD_CLOSER,
  V_BUNNY,
  V_BUNNY_EARS,
  V_COASTER_TABLE,
  V_COWL,
  V_DOILY,
  V_DOUBLE_SPACED_UNKNOWN,
  V_EGG,
  V_EMPTY_NAME,
  V_HAT_DOUBLE_SPACED,
  V_MINI_BALL,
  V_MOUSE_NOTES,
  V_OCTOPUS,
  V_SCARF_FOR_SAM,
  V_SCRUNCHIE,
  V_SHAWL_NOTES,
  V_SIZE_PARTS,
  V_TEDDY_NUMBERED_PARTS,
  V_UK_ROWS,
  V_YARN_PARTS,
} from './support/pastedPatternVerifyPastes';

/**
 * Issue #93, the verify of PR #96 at `cd6e9e8`
 * (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6101687824):
 * pasted text was lost without trace (B1, B2), labelled rounds were filed as
 * notes (B3), and one within-cap input took 15.7 s (B4). The governing rule:
 * **never lose pasted text silently; an ambiguous line stays visible as a step**.
 * Every expected value is written literally.
 */

function draftOf(result: ParsePastedPatternResult): PastedPatternDraft {
  if (!result.ok) {
    throw new Error(`Expected a draft, got the rejection "${result.reason}".`);
  }

  return result.draft;
}

describe('B1: a pleasantry phrase never drops a line (owner decision 5)', () => {
  it('keeps every pleasantry-led instruction between and after steps, a numbered one too', () => {
    expect(draftOf(parsePastedPattern(V_SCRUNCHIE)).sections).toStrictEqual([
      {
        steps: [
          'Rnd 1: Sc 40 around the hair tie, join.',
          'Rnd 2: Ch 3, 4 dc in each st around.',
          "If you'd like a fuller scrunchie, repeat Rnd 2 once more.",
          'Feel free to switch colour here.',
          'Here is the tricky bit: sl st loosely in each st around.',
          'Enjoy the ruffles as they form, then fasten off.',
          'Sure up the join with a knot.',
          "Here's where you change to pink: sc around (40)",
        ],
      },
    ]);
  });

  it('keeps pleasantry-led lines under a notes heading', () => {
    expect(draftOf(parsePastedPattern(V_SHAWL_NOTES)).notes).toBe(
      'Notes\nHere is the gauge I used: 16 sts to 10 cm.\nFeel free to use any yarn weight.',
    );
  });

  it('keeps a pleasantry-led line between two rows', () => {
    expect(draftOf(parsePastedPattern(V_COWL)).sections[0]?.steps).toStrictEqual([
      'Row 1: ch 60, join.',
      'Let me know when the ring is not twisted, then carry on.',
      'Row 2: dc around.',
    ]);
  });

  it('keeps the opener before the pattern and the closers after its last step, in the notes', () => {
    const raw = 'Sure! Here is your pattern.\n\nBall\n\nRnd 1: 6 sc in MR (6)\n\nHappy crocheting!\nLet me know if you want more.';
    expect(parsePastedPattern(raw)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Ball',
        notes: 'Sure! Here is your pattern.\n\nHappy crocheting!\nLet me know if you want more.',
        sections: [{ steps: ['Rnd 1: 6 sc in MR (6)'] }],
      },
    });
  });

  it('keeps a whole leading pleasantry line, sentence and all', () => {
    const raw = "Ball\n\nHere's a tiny ball! It takes ten minutes.\n\nRnd 1: 6 sc in MR (6)";
    expect(draftOf(parsePastedPattern(raw)).notes).toBe("Here's a tiny ball! It takes ten minutes.");
  });
});

describe('B2: no heading-shaped line loses its text', () => {
  it('a colour lead-in ending in ":" does not displace the part heading above it', () => {
    expect(draftOf(parsePastedPattern(V_BEE_COLOUR_LEADINS)).sections).toStrictEqual([
      {
        name: 'Body',
        steps: ['Using yellow yarn:', 'Round 1: 6 sc in MR (6)', 'Round 2: inc in each st (12)'],
      },
      {
        name: 'Wings (Make 2)',
        steps: ['With white yarn:', 'Round 1: 6 sc in MR (6)', 'Fasten off, leaving a long tail for sewing.'],
      },
    ]);
  });

  it('a lead-in with no stitch verb also stays under its part, as a step', () => {
    expect(draftOf(parsePastedPattern(V_BODY_YELLOW)).sections).toStrictEqual([
      { name: 'Body', steps: ['Yellow yarn:', 'Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] },
    ]);
  });

  it('double-spaced bare instructions are steps', () => {
    expect(draftOf(parsePastedPattern(V_HAT_DOUBLE_SPACED)).sections).toStrictEqual([
      {
        steps: [
          'Rnd 1: 6 sc in MR (6)',
          'Rnd 2: inc around (12)',
          'Change to blue',
          'Rnd 3: sc around (12)',
          'Add safety eyes',
          'Close the hole',
        ],
      },
    ]);
  });

  it('a heading-shaped line left with no steps stays a step at the end of the part before', () => {
    // "Mark the centre front" is still read as a part (a bare line after a blank,
    // markdown rule); "Hide the tail inside" has nothing under it and is kept
    // where it was read — the build's call for a heading with nothing under it
    // after the first step (before any step, it is notes).
    expect(draftOf(parsePastedPattern(V_DOUBLE_SPACED_UNKNOWN)).sections).toStrictEqual([
      { steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] },
      { name: 'Mark the centre front', steps: ['Rnd 3: sc around (12)', 'Hide the tail inside'] },
    ]);
  });

  it('a lead-in that opens with a stitch verb is a step between steps, not a part', () => {
    expect(
      draftOf(parsePastedPattern('Ball\n\nRnd 1: 6 sc in MR (6)\nUsing white yarn:\nRnd 2: inc around (12)')).sections,
    ).toStrictEqual([{ steps: ['Rnd 1: 6 sc in MR (6)', 'Using white yarn:', 'Rnd 2: inc around (12)'] }]);
  });

  it('a sentence bolded whole between steps is a step, not a part', () => {
    expect(
      draftOf(parsePastedPattern('Ball\n\nRnd 1: 6 sc in MR (6)\n**Keep it loose.**\nRnd 2: inc around (12)')).sections,
    ).toStrictEqual([{ steps: ['Rnd 1: 6 sc in MR (6)', 'Keep it loose.', 'Rnd 2: inc around (12)'] }]);
  });

  it('a closing sentence bolded whole is a step', () => {
    expect(draftOf(parsePastedPattern(V_BOLD_CLOSER)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'Rnd 2: inc around (12)',
      'Fasten off and weave in ends.',
    ]);
  });

  it('the first `#` heading is the title after an opener sentence', () => {
    // "Great choice!" is an assistant opener: passed over for the title, kept in the notes.
    expect(parsePastedPattern(V_OCTOPUS)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Octopus',
        notes:
          'Great choice! Below is a simple pattern for a small amigurumi octopus.\n\nSkill level: Beginner\nTerms: US crochet terms\n\nMaterials\n- Cotton yarn (DK), pink\n- 3 mm hook',
        sections: [
          {
            name: 'Head',
            steps: [
              'Round 1: 6 sc in magic ring (6)',
              'Round 2: Inc in each st (12)',
              'Rounds 3-5: Sc around (12)',
              'Change to white yarn.',
              'Round 6: (Sc, dec) x4 (8)',
            ],
          },
          { name: 'Tentacles (make 8)', steps: ['Ch 12.', '2 sc in each ch across.', 'Fasten off.'] },
        ],
      },
    });
  });

  it('a heading-shaped line with no steps before the first step goes to the notes', () => {
    expect(parsePastedPattern('Doll\n\nHat\n\nBody\nRnd 1: 6 sc in MR (6)')).toStrictEqual({
      ok: true,
      draft: { title: 'Doll', notes: 'Hat', sections: [{ name: 'Body', steps: ['Rnd 1: 6 sc in MR (6)'] }] },
    });
  });

  it('never names a section "" (a line that is only ":" or an emoji and ":")', () => {
    // A line with no letter or digit is markup only: dropped, never a name.
    expect(parsePastedPattern(V_EMPTY_NAME)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Bee',
        sections: [{ steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] }],
      },
    });
  });
});

describe('B3: a labelled round is always a step and ends a notes block', () => {
  it('a materials list then a blank then rounds is a pattern, not "no steps"', () => {
    expect(parsePastedPattern(V_BUNNY)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Bunny',
        notes: 'Materials:\n- DK yarn\n- 3 mm hook',
        sections: [
          { steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnd 3: sc around (12)', 'Fasten off.'] },
        ],
      },
    });
  });

  it('a blank line after a materials list ends it, so unlabelled steps after it are steps', () => {
    expect(parsePastedPattern('Scarf\n\nMaterials\n- Aran yarn\n\nCh 20.\nTurn.')).toStrictEqual({
      ok: true,
      draft: { title: 'Scarf', notes: 'Materials\n- Aran yarn', sections: [{ steps: ['Ch 20.', 'Turn.'] }] },
    });
  });

  it('with a later part, the body rounds are steps, not notes', () => {
    expect(draftOf(parsePastedPattern(V_BUNNY_EARS)).sections).toStrictEqual([
      { steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)', 'Rnd 3: sc around (12)', 'Fasten off.'] },
      { name: 'Ears (make 2)', steps: ['Rnd 1: 6 sc in MR (6)', 'Fasten off.'] },
    ]);
  });

  it('rows after a "You’ll need:" list (CRLF, non-breaking space, smart quote)', () => {
    expect(parsePastedPattern(V_UK_ROWS)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Garter Scarf',
        notes: 'You’ll need:\n- Aran yarn\n- 5 mm hook',
        sections: [
          {
            steps: [
              'Row 1: ch 21, dc in 2nd ch from hook and across (20)',
              'Row 2: ch 1, dc across (20)',
              'Rows 3–60: repeat row 2.',
              'Fasten off.',
            ],
          },
        ],
      },
    });
  });

  it('a mid-pattern Notes heading does not swallow the rounds after it', () => {
    expect(parsePastedPattern(V_MOUSE_NOTES)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Mouse',
        notes: 'Notes\nStuff as you go.',
        sections: [
          {
            name: 'Body',
            steps: [
              'Rnd 1: 6 sc in MR (6)',
              'Rnd 2: inc around (12)',
              'Rnd 3: sc around (12)',
              'Rnd 4: dec around (6)',
              'Fasten off.',
            ],
          },
        ],
      },
    });
  });

  it('"Yarn A" / "Yarn B" over rounds are parts', () => {
    expect(draftOf(parsePastedPattern(V_YARN_PARTS)).sections).toStrictEqual([
      { name: 'Yarn A', steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc around (12)'] },
      { name: 'Yarn B', steps: ['Rnd 3: sc around (12)', 'Rnd 4: dec around (6)'] },
    ]);
  });

  it('"Size small" / "Size large" over rounds are parts', () => {
    expect(draftOf(parsePastedPattern(V_SIZE_PARTS)).sections).toStrictEqual([
      { name: 'Size small', steps: ['Rnd 1: 8 dc in MR (8)', 'Rnd 2: 2 dc in each st (16)'] },
      { name: 'Size large', steps: ['Rnd 1: 10 dc in MR (10)', 'Rnd 2: 2 dc in each st (20)'] },
    ]);
  });
});

describe('front-zone lines that are plainly steps', () => {
  it('a numbered list with no stitch-verb opener is steps, list numbers stripped', () => {
    expect(draftOf(parsePastedPattern(V_MINI_BALL)).sections).toStrictEqual([
      {
        steps: [
          '6 sc in magic ring (6)',
          'Inc in each stitch around (12)',
          '(Sc, inc) x6 (18)',
          'Sc in each st around (18)',
          '(Sc, dec) x6 (12)',
          'Stuff, then dec x6 (6)',
          'Fasten off.',
        ],
      },
    ]);
  });

  it('a label with the count before the colon is a round', () => {
    expect(draftOf(parsePastedPattern(V_EGG)).sections[0]?.steps).toStrictEqual([
      'Rnd 1 (6 sts): 6 sc in MR',
      'Rnd 2 (12 sts): inc around',
      'Rounds 4 to 6 (18 sts): sc around',
      'Fasten off.',
    ]);
  });

  it('a markdown table of rounds becomes one step per row', () => {
    expect(parsePastedPattern(V_COASTER_TABLE)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Coaster',
        sections: [
          {
            steps: ['Round 1: 6 sc in MR (6)', 'Round 2: inc around (12)', 'Round 3: (sc, inc) x6 (18)', 'Fasten off.'],
          },
        ],
      },
    });
  });

  it('a markdown table that is not of rounds is left as written', () => {
    const raw = 'Ball\n\n| Colour | Amount |\n|---|---|\n| Red | 20 g |\n\nRnd 1: 6 sc in MR (6)';
    // The `|---|---|` rule is markup only, so it is the one line dropped.
    expect(draftOf(parsePastedPattern(raw)).notes).toBe('| Colour | Amount |\n| Red | 20 g |');
  });

  it('parts numbered outside the bold are parts', () => {
    expect(draftOf(parsePastedPattern(V_TEDDY_NUMBERED_PARTS)).sections).toStrictEqual([
      { name: 'Head', steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: inc x6 (12)'] },
      { name: 'Ears (make 2)', steps: ['Rnd 1: 6 sc in MR (6)', 'Fasten off.'] },
      { name: 'Assembly', steps: ['Sew ears to head.'] },
    ]);
  });

  it('a bulleted tips answer is still refused as no-steps (F5 shape)', () => {
    const raw = 'Yarn choice\n\n- Cotton gives crisp stitches.\n- Acrylic is soft.';
    expect(parsePastedPattern(raw)).toStrictEqual({ ok: false, reason: 'no-steps' });
  });
});

describe('repeat markers are kept as written', () => {
  it('keeps an inner `** … **` repeat bracket and a leading `* ` repeat star', () => {
    expect(draftOf(parsePastedPattern(V_DOILY)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: Ch 4, 11 dc in ring, join (12)',
      'Rnd 2: *Ch 3, sk 1, ** sc in next st, ch 1; rep from ** once, rep from * around.',
      '* Sc in next 2 sts, inc; repeat from * around (16)',
      'Fasten off.',
    ]);
  });

  it('still strips markdown bold and a `* ` bullet that has no star after it', () => {
    expect(draftOf(parsePastedPattern('Ball\n\n* **Rnd 1:** 6 sc in MR (6)')).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
    ]);
  });
});

/** The verify's survivor table (V5, V7–V17): each rule pinned by a fixture that reaches it. */
describe('parser rules pinned from the verify survivor table', () => {
  it('V5: a "Keyword: value" line goes to the notes before the steps, and is a step among them', () => {
    // Owner decision 6: every line under a heading (or among steps) is a step.
    expect(parsePastedPattern('Ball\n\nHook: 4 mm\n\nRnd 1: 6 sc in MR (6)\nHook: 5 mm\nRnd 2: inc around (12)')).toStrictEqual({
      ok: true,
      draft: {
        title: 'Ball',
        notes: 'Hook: 4 mm',
        sections: [{ steps: ['Rnd 1: 6 sc in MR (6)', 'Hook: 5 mm', 'Rnd 2: inc around (12)'] }],
      },
    });
  });

  it('V7: a bare line of five words is not a heading', () => {
    expect(
      draftOf(parsePastedPattern('Hat\n\nRnd 1: 6 sc in MR (6)\n\nThe top of the hat\nRnd 2: inc around (12)')).sections,
    ).toStrictEqual([{ steps: ['Rnd 1: 6 sc in MR (6)', 'The top of the hat', 'Rnd 2: inc around (12)'] }]);
  });

  it('V8: a colon line of six words is not a heading', () => {
    expect(
      draftOf(parsePastedPattern('Hat\n\nRnd 1: 6 sc in MR (6)\nNow for the brim we do:\nRnd 2: inc around (12)')).sections,
    ).toStrictEqual([{ steps: ['Rnd 1: 6 sc in MR (6)', 'Now for the brim we do:', 'Rnd 2: inc around (12)'] }]);
  });

  it('V9: a bare line ending in "." is not a heading', () => {
    expect(
      draftOf(parsePastedPattern('Hat\n\nRnd 1: 6 sc in MR (6)\n\nGo slowly.\nRnd 2: inc around (12)')).sections,
    ).toStrictEqual([{ steps: ['Rnd 1: 6 sc in MR (6)', 'Go slowly.', 'Rnd 2: inc around (12)'] }]);
  });

  it('V10: a front-matter heading after the steps opens notes again', () => {
    expect(parsePastedPattern('Ball\n\nRnd 1: 6 sc in MR (6)\n\nNotes\nCotton gives crisp stitches.')).toStrictEqual({
      ok: true,
      draft: { title: 'Ball', notes: 'Notes\nCotton gives crisp stitches.', sections: [{ steps: ['Rnd 1: 6 sc in MR (6)'] }] },
    });
  });

  it('V11: a list item is never the title', () => {
    expect(draftOf(parsePastedPattern('- Little Bee\nRnd 1: 6 sc in MR (6)')).title).toBeUndefined();
  });

  it('V12: a bare first line of nine words is not the title', () => {
    expect(
      draftOf(parsePastedPattern('A small round ball that a beginner can make\nRnd 1: 6 sc in MR (6)')).title,
    ).toBeUndefined();
  });

  it('V13: runs of blank lines in the notes collapse to one', () => {
    expect(
      draftOf(parsePastedPattern('Ball\n\nMaterials\n- Yarn\n\n\n\nGauge: loose\n\nRnd 1: 6 sc in MR (6)')).notes,
    ).toBe('Materials\n- Yarn\n\nGauge: loose');
  });

  it('V14: a smart apostrophe reads like a straight one', () => {
    expect(
      parsePastedPattern('Ball\n\nYou’ll need:\nWorsted yarn\n\nRnd 1: 6 sc in MR (6)'),
    ).toStrictEqual({
      ok: true,
      draft: { title: 'Ball', notes: 'You’ll need:\nWorsted yarn', sections: [{ steps: ['Rnd 1: 6 sc in MR (6)'] }] },
    });
  });

  it('V15: a phrase matches at a word boundary only ("sc" is not "Scarf")', () => {
    expect(parsePastedPattern(V_SCARF_FOR_SAM)).toStrictEqual({
      ok: true,
      draft: { title: 'Scarf for Sam', sections: [{ steps: ['Row 1: ch 20.'] }] },
    });
  });

  it('V16: an `__…__` pair is stripped', () => {
    expect(draftOf(parsePastedPattern('__Little Bee__\n\nRnd 1: 6 sc in MR (6)')).title).toBe('Little Bee');
  });

  it('V17: a numbered line in the notes keeps its number', () => {
    expect(
      draftOf(parsePastedPattern('Ball\n\nMaterials\n1. Yarn\n2. Hook\n\nRnd 1: 6 sc in MR (6)')).notes,
    ).toBe('Materials\n1. Yarn\n2. Hook');
  });
});

describe('B4: no within-cap input is slow', () => {
  // A generous bound: every shape the verify timed finished in under 40 ms
  // except the four quadratic ones (15.0–15.8 s). The bound catches a return
  // of any quadratic scan without flaking on a slow machine.
  const BOUND_MS = 1500;
  const fill = (unit: string, prefix = '', suffix = '') =>
    prefix + unit.repeat(Math.floor((100_000 - prefix.length - suffix.length) / unit.length)) + suffix;

  it.each([
    ['# then a run of "!" that does not end the line', fill('!', '# ', 'a')],
    ['a bold-only run of "!"', fill('!', '**', 'a**')],
    ['a bare first line of "!"', fill('!', '', 'a')],
    ['a colon heading of "."', fill('.', '', 'a:')],
    ['a run of spaces then a letter', fill(' ', 'a', 'b')],
    ['a run of spaces then ":"', fill(' ', 'a', ':')],
    ['"Sure. " repeated on one line', fill('Sure. ')],
    ['table headers repeated', fill('Round\nInstructions\n')],
    ['a table of one-number rows', fill('1\n', 'Round\nInstructions\nStitch count\n')],
    ['citation-shaped lines', fill('a (https://images.openai.com/x)\n')],
    ['a label then "(http" repeated', fill(' (http', 'a', ')')],
    ['pipe rows', fill('| 1 | a |\n', '| Round | Instructions |\n|---|---|\n')],
    ['"**a" with no closing pair', fill('a', '**')],
    ['"** " repeated', fill('** ')],
    ['headings each followed by a blank', fill('Head\n\n')],
    ['indented bullets', fill('    •    a\n')],
    ['"Rnd 1 (" with no closing parenthesis', fill('(', 'Rnd 1 ', ':')],
  ])('%s parses in under the bound', (_name, raw) => {
    expect(raw.length).toBeLessThanOrEqual(100_000);
    const started = performance.now();
    parsePastedPattern(raw);
    expect(performance.now() - started).toBeLessThan(BOUND_MS);
  });
});
