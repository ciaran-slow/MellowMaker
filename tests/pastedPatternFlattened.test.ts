/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import {
  parsePastedPattern,
  type ParsePastedPatternResult,
  type PastedPatternDraft,
} from '@/domain/patterns/pastedPattern';

/**
 * Issue #93, owner device check (https://github.com/ciaran-slow/MellowMaker/issues/93#issuecomment-7251576532):
 * the text a phone puts on the clipboard when a chat assistant's rendered
 * answer is selected and copied. It is not markdown — headings are plain lines,
 * tables are flattened to one cell per line, bullets are indented `•`, numbered
 * items are an indented number then a run of spaces or a tab, and citation
 * lines ride along. The fixtures are files, read byte for byte, because the
 * whitespace is the shape. Every expected value is written literally.
 */

function fixture(name: string): string {
  return readFileSync(join(__dirname, 'fixtures', 'pasted', name), 'utf8');
}

function draftOf(result: ParsePastedPatternResult): PastedPatternDraft {
  if (!result.ok) {
    throw new Error(`Expected a draft, got the rejection "${result.reason}".`);
  }

  return result.draft;
}

const OWNER_PASTE = fixture('chatgpt-select-copy-pokeball.txt');

// Owner decision 5: the opening sentence is kept. Owner decision 6: `Part 1: The
// Poké Ball` and its one sentence are a section, no longer notes.
const OWNER_NOTES = `Here's a simple beginner-friendly Poké Ball pattern! We'll make it as one little stuffed ball, with a red top, white bottom, black middle band and the classic button on the front.

Beginner friendly
US crochet terminology

What you'll need
- Red yarn
- White yarn
- Black yarn
- Small amount of grey yarn (optional, for button detail)
- 3.5 mm or 4 mm crochet hook
- Polyester toy stuffing
- Yarn needle
- Stitch marker
- Scissors

Crochet abbreviations
MR — Magic ring
SC — Single crochet
INC — Increase (2 SC in one stitch)
DEC — Decrease (invisible decrease)
ST — Stitch
SL ST — Slip stitch

Finished result
You should have a cute, round Poké Ball with:
- 🔴 Red upper half
- ⚫ Black middle stripe
- ⚪ White lower half
- ⚪ White central button with black edging

My tip: Keep your stitches nice and tight so the stuffing doesn't show through. If you're new to amigurumi, use a stitch marker to keep track of the beginning of each round.
You could also make a whole little collection using this exact pattern, changing the colours to make Great Balls, Ultra Balls and Master Balls!`;

describe("the owner's real paste (a select-and-copy of a chat answer)", () => {
  it('is the committed fixture, byte for byte', () => {
    // 209 lines, 5 018 bytes, the indented `•` and spaced list numbers intact.
    expect(Buffer.byteLength(OWNER_PASTE, 'utf8')).toBe(5018);
    expect(OWNER_PASTE.split('\n')).toHaveLength(210);
    expect(OWNER_PASTE).toContain('\n    •    Red yarn\n');
    expect(OWNER_PASTE).toContain('\n    1    Round 1: 6 SC into MR (6).\n');
  });

  it('reads as the title, the notes and six sections, exactly', () => {
    expect(parsePastedPattern(OWNER_PASTE)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Poké Ball Pattern',
        notes: OWNER_NOTES,
        sections: [
          {
            name: 'Part 1: The Poké Ball',
            steps: ["We'll crochet in continuous rounds, starting at the top."],
          },
          {
            name: 'Red section',
            steps: [
              'Round 1: 6 SC into MR (6)',
              'Round 2: INC around (12)',
              'Round 3: (1 SC, INC) repeat 6 times (18)',
              'Round 4: (2 SC, INC) repeat 6 times (24)',
              'Round 5: (3 SC, INC) repeat 6 times (30)',
              'Round 6: (4 SC, INC) repeat 6 times (36)',
              'Round 7: (5 SC, INC) repeat 6 times (42)',
              'Round 8: (6 SC, INC) repeat 6 times (48)',
              'Round 9: (7 SC, INC) repeat 6 times (54)',
              'Round 10: (8 SC, INC) repeat 6 times (60)',
            ],
          },
          {
            name: 'Black middle band',
            steps: ['Change to black yarn.', 'Round 11: SC around (60)', 'Round 12: SC around (60)'],
          },
          {
            name: 'White section',
            steps: [
              'Change to white yarn.',
              'Round 13: SC around (60)',
              'Round 14: SC around (60)',
              'Round 15: (8 SC, DEC) repeat 6 times (54)',
              'Round 16: (7 SC, DEC) repeat 6 times (48)',
              'Round 17: (6 SC, DEC) repeat 6 times (42)',
              'Round 18: (5 SC, DEC) repeat 6 times (36)',
              'Round 19: (4 SC, DEC) repeat 6 times (30)',
              'Round 20: (3 SC, DEC) repeat 6 times (24)',
              'Round 21: (2 SC, DEC) repeat 6 times (18)',
              'Round 22: (1 SC, DEC) repeat 6 times (12)',
              'Stuff your Poké Ball firmly before the opening gets too small.',
              'Round 23: DEC around (6 stitches).',
              'Fasten off, thread the yarn through the remaining stitches and pull closed.',
            ],
          },
          {
            name: 'Part 2: The Poké Ball button',
            steps: [
              'This is the little circle in the middle of the Poké Ball.',
              'Using white yarn:',
              'Round 1: 6 SC into MR (6).',
              'Round 2: INC around (12).',
              'Change to black yarn.',
              'Round 3: (1 SC, INC) repeat 6 times (18).',
              'SL ST and fasten off, leaving a long tail for sewing.',
              'This creates a white button with a black border.',
            ],
          },
          {
            name: 'Part 3: Assembly',
            steps: [
              'Position the button in the centre of the black band on the front of your Poké Ball.',
              'Sew it securely into place using your yarn needle.',
              'Weave in all loose ends.',
              'Give your Poké Ball a little squeeze to shape it nicely.',
            ],
          },
        ],
      },
    });
  });

  it('loses no word of the paste but the citations, the image count and the table header cells', () => {
    // Since owner decision 5 nothing else is dropped: the opening sentence is kept.
    const draft = draftOf(parsePastedPattern(OWNER_PASTE));
    const kept = [draft.title ?? '', draft.notes ?? '', ...draft.sections.flatMap((s) => [s.name ?? '', ...s.steps])].join('\n');
    const dropped = new Set(['Round', 'Instructions', 'Stitch count', 'Abbreviation', 'Meaning', '10']);
    const missing = OWNER_PASTE.split('\n')
      .map((line) => line.trim())
      .filter((line) => line !== '' && !line.includes('(https://') && !dropped.has(line))
      .flatMap((line) => line.replace(/^(?:•|\d{1,2})\s+/, '').split(/\s+/))
      .map((word) => word.replace(/[🔴⚪⚫🧶]/gu, ''))
      .filter((word) => word !== '' && !kept.includes(word));

    expect([...new Set(missing)]).toStrictEqual([]);
  });
});

describe('flattened samples (same clipboard shape, not markdown)', () => {
  it('a beanie in rows: a two-column Row / Instructions table', () => {
    expect(parsePastedPattern(fixture('flattened-beanie-rows.txt'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Easy Beanie',
        // Owner decision 5: the opener is kept, in the notes.
        notes: "Here's a quick beanie worked in rows! It's worked flat and seamed.\n\nMaterials\n- Worsted yarn\n- 5 mm hook",
        sections: [
          {
            name: 'Body',
            steps: [
              'Row 1: Ch 41, hdc in 3rd ch from hook and across',
              'Row 2: Ch 2, turn, hdc in back loop across',
              'Row 3: Ch 2, turn, hdc in back loop across',
            ],
          },
          {
            name: 'Finishing',
            steps: ['Fold the piece in half and sew the side seam.', 'Weave in ends.'],
          },
        ],
      },
    });
  });

  it('a range in the first column is ONE step (owner decision 1)', () => {
    expect(parsePastedPattern(fixture('flattened-range-table.txt'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Little Ball',
        sections: [
          {
            steps: [
              'Round 1: 6 sc in MR (6)',
              'Round 2: Inc around (12)',
              'Round 3–5: Sc around (12)',
              'Round 6: Dec around (6)',
              'Fasten off.',
            ],
          },
        ],
      },
    });
  });

  it('a four-column table: a further column follows " — ", a dash cell is left out', () => {
    // The table's last row is composed through its count only: its Notes cell
    // could as well be the line after the table, so it is kept as its own step
    // rather than borrowed (issue #93 re-verify B3).
    expect(parsePastedPattern(fixture('flattened-four-columns.txt'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Chick',
        sections: [
          {
            name: 'Body',
            steps: [
              'Round 1: 6 sc in MR (6) — Yellow yarn',
              'Round 2: Inc around (12)',
              'Round 3: (Sc, inc) x6 (18) — Black middle band',
              'Round 4: Sc around (18)',
              'Place eyes between rounds 3 and 4',
              'Stuff firmly.',
            ],
          },
        ],
      },
    });
  });

  it('tab-separated and non-breaking-space list numbers are stripped as list markup', () => {
    const raw = fixture('flattened-tabs-nbsp.txt');
    // Guard-liveness: the fixture really carries a tab and a non-breaking space.
    expect(raw).toContain('\t1\t');
    expect(raw).toContain(' 3 ');
    expect(parsePastedPattern(raw)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Granny Square Coaster',
        notes: "What you'll need\n- Cotton yarn",
        sections: [
          {
            name: 'Square',
            steps: [
              'Ch 4, join with sl st to form a ring.',
              'Ch 3, 2 dc in ring, ch 2, (3 dc, ch 2) 3 times, join.',
              'Sl st to the next ch-2 space.',
              'Fasten off and weave in ends.',
            ],
          },
        ],
      },
    });
  });

  it('no tables: plain headings with no blank line before them, `•` bullets as steps', () => {
    expect(parsePastedPattern(fixture('flattened-bullets-headings.txt'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Tiny Whale',
        notes: 'Beginner friendly',
        sections: [
          {
            name: 'Body',
            steps: ['Rnd 1: 6 sc in MR (6)', 'Rnd 2: Inc around (12)', '(Sc, inc) x6 (18)'],
          },
          {
            name: 'Tail',
            steps: ['Ch 6, sl st back along the chain.', 'Sew to the back of the body.'],
          },
          { name: 'Finishing', steps: ['Embroider the eyes.'] },
        ],
      },
    });
  });

  it('a ragged table composes every row by its round numbers, and gives a round no count it does not have', () => {
    // Round 2 lost its count: `3` is round 3's number (the next line is not
    // another `3`), so round 2 is composed with no count and the table goes on
    // (fix loop 3, sequence-anchored rows; it was cell by cell at 4c86a7c).
    // Round 4 is the last row and has no count; `Stuff firmly.` after it is
    // not a count, so it is left to be read as a line.
    expect(parsePastedPattern(fixture('flattened-ragged-table.txt'))).toStrictEqual({
      ok: true,
      draft: {
        title: 'Mini Egg',
        sections: [
          {
            steps: [
              'Round 1: 6 sc in MR (6)',
              'Round 2: Inc around',
              'Round 3: (Sc, inc) x6 (18)',
              'Round 4: Sc around',
              'Stuff firmly.',
            ],
          },
        ],
      },
    });
  });
});

describe('flattened negatives', () => {
  const B = '    •    ';

  it('keeps a bare number that is not in a table and not after a citation, as a step', () => {
    const raw = `Coaster\nBase\n${B}Ch 4, join.\n12\n${B}Fasten off.`;
    expect(draftOf(parsePastedPattern(raw)).sections).toStrictEqual([
      { name: 'Base', steps: ['Ch 4, join.', '12', 'Fasten off.'] },
    ]);
  });

  it('reads a short capitalised "Fasten off" as a step, not a heading', () => {
    const raw = `Ball\nRound\nInstructions\n1\n6 sc in MR\nFasten off\n${B}Weave in ends`;
    expect(draftOf(parsePastedPattern(raw)).sections).toStrictEqual([
      { steps: ['Round 1: 6 sc in MR', 'Fasten off', 'Weave in ends'] },
    ]);
  });

  it('never reads a heading-like table cell as a heading', () => {
    // "Black middle band" is a section heading in the owner's paste; here it is
    // a Notes cell and must stay inside its round.
    const draft = draftOf(parsePastedPattern(fixture('flattened-four-columns.txt')));
    expect(draft.sections.map((section) => section.name)).toStrictEqual(['Body']);
    expect(draft.sections[0]?.steps[2]).toBe('Round 3: (Sc, inc) x6 (18) — Black middle band');
  });

  it('ends an abbreviation table at a `Part 1:` heading right after it', () => {
    const raw = `Ball\n${B}Hook\nAbbreviation\nMeaning\nSC\nSingle crochet\nPart 1: Body\nRnd 1: 6 sc in MR (6)`;
    expect(parsePastedPattern(raw)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Ball',
        notes: '- Hook\nSC — Single crochet',
        sections: [{ name: 'Part 1: Body', steps: ['Rnd 1: 6 sc in MR (6)'] }],
      },
    });
  });

  it('ends an abbreviation table at a heading followed by a round', () => {
    // "Head" fits an abbreviation cell; its "meaning" is a labelled round, so
    // the table ends and "Head" is a part.
    const raw = `Ball\n${B}Hook\nAbbreviation\nMeaning\nSC\nSingle crochet\nHead\nRnd 1: 6 sc in MR (6)`;
    expect(draftOf(parsePastedPattern(raw)).sections).toStrictEqual([
      { name: 'Head', steps: ['Rnd 1: 6 sc in MR (6)'] },
    ]);
  });

  it('a markdown paste with a short line after a step still needs a blank line to be a heading', () => {
    // Without a flattened signal the markdown rule holds: "Body" here is a step.
    expect(
      draftOf(parsePastedPattern('Ball\n\nRnd 1: 6 sc in MR (6)\nBody\nRnd 2: inc around (12)')).sections,
    ).toStrictEqual([{ steps: ['Rnd 1: 6 sc in MR (6)', 'Body', 'Rnd 2: inc around (12)'] }]);
  });
});

describe('citation noise: the exact rule', () => {
  // A citation is `<label> (<url>)` at the END of a line, the url holding no
  // space, on images.openai.com or carrying utm_source=chatgpt.com. The label is
  // read with list markup and bold stripped, and a trailing label word naming
  // the link's own host goes with the link.
  // - The WHOLE line is dropped when what is left of the label is empty, a bare
  //   domain, an image card's title, or a source link's page title (with a
  //   ` | ` / ` - ` separator) — and is not a round, a stitch-verb line or a
  //   sentence. A bare 1–3 digit line right after a dropped line (blank lines
  //   between allowed) is the image count and goes with it.
  // - Otherwise only the link is cut and the text before it is kept.
  // Nothing else is citation noise.
  it('drops an image line, a source line and the image count after them; a page title stays (fix loop 3)', () => {
    // At 4c86a7c a source link's label with a ` | ` separator was read as a
    // page title and dropped whole. Fix loop 3 (third review blocker 3): only
    // the link and a bare domain word before it are cut, whatever the
    // separators, so `Free ball pattern | Example Crochet` is kept (in the notes).
    const raw = [
      'Ball',
      'Ball pattern (https://images.openai.com/static-rsc-4/abc?purpose=inline)',
      '',
      '10',
      '',
      'example.com (https://example.com/ball?utm_source=chatgpt.com)',
      'Free ball pattern | Example Crochet (https://example.com/p?utm_source=chatgpt.com)',
      'Rnd 1: 6 sc in MR (6)',
    ].join('\n');
    expect(parsePastedPattern(raw)).toStrictEqual({
      ok: true,
      draft: { title: 'Ball', notes: 'Free ball pattern | Example Crochet', sections: [{ steps: ['Rnd 1: 6 sc in MR (6)'] }] },
    });
  });

  it('keeps a whole line that is a label and a link to any other site', () => {
    // Reaches the host rule: the line has the citation shape, but the url is
    // neither the chat app's image host nor carries its source marker.
    const raw = 'Ball\n\nRnd 1: 6 sc in MR (6)\nSew on the eyes (https://example.com/eyes)';
    expect(draftOf(parsePastedPattern(raw)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'Sew on the eyes (https://example.com/eyes)',
    ]);
  });

  it('cuts only the link from a round that ends with one', () => {
    const raw = 'Ball\n\nRnd 1: 6 sc in MR (6) (https://images.openai.com/x?purpose=inline)';
    expect(draftOf(parsePastedPattern(raw)).sections[0]?.steps).toStrictEqual(['Rnd 1: 6 sc in MR (6)']);
  });

  it('cuts only the link, and the host word before it, from a sentence', () => {
    const raw =
      'Ball\n\nRnd 1: 6 sc in MR (6)\nStuff firmly. ballwool.com (https://ballwool.com/x?utm_source=chatgpt.com)';
    expect(draftOf(parsePastedPattern(raw)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'Stuff firmly.',
    ]);
  });

  it('cuts only the link from an instruction with no page-title separator', () => {
    // The re-verify's permitted-but-lossy lines: a source link's label with no
    // ` | ` / ` - ` is not a page title, so its text is kept.
    const raw = [
      'Ball',
      '',
      'Rnd 1: 6 sc in MR (6)',
      'Sew the ears on as shown here (https://example.com/ears?utm_source=chatgpt.com)',
      'Close the hole as shown (https://example.com/x?utm_source=chatgpt.com)',
    ].join('\n');
    expect(draftOf(parsePastedPattern(raw)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'Sew the ears on as shown here',
      'Close the hole as shown',
    ]);
  });

  it('reads the round behind a list number, a bullet or bold before testing (re-verify B7)', () => {
    const raw = [
      'Leaf',
      'Stem',
      '    1    Rnd 1: 6 sc in MR (6) example.com (https://example.com/a?utm_source=chatgpt.com)',
      '    •    Rnd 2: sc around (12) example.com (https://example.com/b?utm_source=chatgpt.com)',
      '- Rnd 3: sc around (12) (https://example.com/b?utm_source=chatgpt.com)',
      '**Rnd 4:** sc around (12) (https://images.openai.com/c?purpose=inline)',
    ].join('\n');
    expect(draftOf(parsePastedPattern(raw)).sections).toStrictEqual([
      {
        name: 'Stem',
        steps: [
          'Rnd 1: 6 sc in MR (6)',
          'Rnd 2: sc around (12)',
          'Rnd 3: sc around (12)',
          'Rnd 4: sc around (12)',
        ],
      },
    ]);
  });

  it('keeps a url with a space in it, and a link that does not end the line', () => {
    const raw = [
      'Ball',
      '',
      'Rnd 1: 6 sc in MR (6)',
      'See photo (https://images.openai.com/a b)',
      'Photo (https://images.openai.com/a) then stuff',
    ].join('\n');
    expect(draftOf(parsePastedPattern(raw)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'See photo (https://images.openai.com/a b)',
      'Photo (https://images.openai.com/a) then stuff',
    ]);
  });

  it('matches the image host exactly, not anywhere in the url', () => {
    const raw = 'Ball\n\nRnd 1: 6 sc in MR (6)\nPhoto card (https://example.com/images.openai.com/x)';
    expect(draftOf(parsePastedPattern(raw)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'Photo card (https://example.com/images.openai.com/x)',
    ]);
  });

  it('drops only a 1–3 digit image count, and only right after a citation', () => {
    const raw = ['Ball', 'Ball photo (https://images.openai.com/a)', '1234', 'Rnd 1: 6 sc in MR (6)'].join('\n');
    expect(draftOf(parsePastedPattern(raw)).notes).toBe('1234');
  });

  it('keeps a bare number that follows a real line, not a citation', () => {
    const raw = 'Ball\n\n10\n\nRnd 1: 6 sc in MR (6)';
    expect(draftOf(parsePastedPattern(raw)).notes).toBe('10');
  });

  it('a source link after plain text with no page-title separator cuts only the link', () => {
    const raw = 'Ball\n\nRnd 1: 6 sc in MR (6)\nThe ears sit on top like this (https://site.com/e?utm_source=chatgpt.com)';
    expect(draftOf(parsePastedPattern(raw)).sections[0]?.steps).toStrictEqual([
      'Rnd 1: 6 sc in MR (6)',
      'The ears sit on top like this',
    ]);
  });
});

describe('table and abbreviation limits (fix loop 2 mutation self-check)', () => {
  const TABLE = 'Ball\nRound\nInstructions\nStitch count\n1\n6 sc in MR\n6\n2\ninc around\n12\n';

  it('a gap in the round numbers ends the table; the rest are ordinary lines', () => {
    expect(draftOf(parsePastedPattern(`${TABLE}4\nsc around\n12`)).sections[0]?.steps).toStrictEqual([
      'Round 1: 6 sc in MR (6)',
      'Round 2: inc around (12)',
      '4',
      'sc around',
      '12',
    ]);
  });

  it('a repeated round number ends the table too', () => {
    expect(draftOf(parsePastedPattern(`${TABLE}2\nsc around\n12`)).sections[0]?.steps).toStrictEqual([
      'Round 1: 6 sc in MR (6)',
      'Round 2: inc around (12)',
      '2',
      'sc around',
      '12',
    ]);
  });

  it('an abbreviation table stops at a key written as a heading, even in capitals', () => {
    const raw = 'Ball\nAbbreviation\nMeaning\nSC\nSingle crochet\n**HEAD**\nWork in rounds.\nRnd 1: 6 sc in MR (6)';
    expect(parsePastedPattern(raw)).toStrictEqual({
      ok: true,
      draft: {
        title: 'Ball',
        notes: 'SC — Single crochet',
        sections: [{ name: 'HEAD', steps: ['Work in rounds.', 'Rnd 1: 6 sc in MR (6)'] }],
      },
    });
  });
});
