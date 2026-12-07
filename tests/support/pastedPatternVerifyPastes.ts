/**
 * Pastes from the independent verify of PR #96 at `cd6e9e8` (review
 * https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6101687824).
 * The verify saved its outputs but not its inputs, so these are rebuilt from the
 * review's quoted pastes and from the outputs it recorded, one per shape it
 * named. Every expectation about them is written literally in the suite.
 */

/** B1: real instructions that open with a pleasantry phrase, a numbered one with a count. */
export const V_SCRUNCHIE = `Scrunchie

Rnd 1: Sc 40 around the hair tie, join.
Rnd 2: Ch 3, 4 dc in each st around.
If you'd like a fuller scrunchie, repeat Rnd 2 once more.
Feel free to switch colour here.
Here is the tricky bit: sl st loosely in each st around.
Enjoy the ruffles as they form, then fasten off.
Sure up the join with a knot.
3. Here's where you change to pink: sc around (40)`;

/** B1: pleasantry-led lines under a notes heading. */
export const V_SHAWL_NOTES = `Shawl

Notes
Here is the gauge I used: 16 sts to 10 cm.
Feel free to use any yarn weight.

Row 1: ch 4, 2 dc in first ch, turn.`;

/** B1: a pleasantry-led line between two rows. */
export const V_COWL = `Cowl

Row 1: ch 60, join.
Let me know when the ring is not twisted, then carry on.
Row 2: dc around.`;

/** B2: colour lead-ins ending in `:` under each part heading. */
export const V_BEE_COLOUR_LEADINS = `# Bumble Bee

## Materials
- Yellow, black and white yarn (worsted)
- 3.5 mm hook

## Body
Using yellow yarn:

**Round 1:** 6 sc in MR (6)
**Round 2:** inc in each st (12)

## Wings (Make 2)
With white yarn:

**Round 1:** 6 sc in MR (6)
Fasten off, leaving a long tail for sewing.`;

/** B2: a lead-in with no stitch-verb opener under a part heading. */
export const V_BODY_YELLOW = `Bee

## Body
Yellow yarn:
Rnd 1: 6 sc in MR (6)
Rnd 2: inc around (12)`;

/** B2: double-spaced bare instructions. */
export const V_HAT_DOUBLE_SPACED = `Hat

Rnd 1: 6 sc in MR (6)

Rnd 2: inc around (12)

Change to blue

Rnd 3: sc around (12)

Add safety eyes

Close the hole`;

/** B2: double-spaced bare lines no opener list knows. */
export const V_DOUBLE_SPACED_UNKNOWN = `Hat

Rnd 1: 6 sc in MR (6)

Rnd 2: inc around (12)

Mark the centre front

Rnd 3: sc around (12)

Hide the tail inside`;

/** B2: a closing line bolded whole. */
export const V_BOLD_CLOSER = `Ball

Rnd 1: 6 sc in MR (6)
Rnd 2: inc around (12)

**Fasten off and weave in ends.**`;

/** B2: an opener sentence the phrase list does not know, then a `#` title. */
export const V_OCTOPUS = `Great choice! Below is a simple pattern for a small amigurumi octopus.

# 🐙 Tiny Octopus

Skill level: Beginner
Terms: US crochet terms

## Materials
- Cotton yarn (DK), pink
- 3 mm hook

## Head
Round 1: 6 sc in magic ring (6)
Round 2: Inc in each st (12)
Rounds 3-5: Sc around (12)
Change to white yarn.
Round 6: (Sc, dec) x4 (8)

## Tentacles (make 8)
Ch 12.
2 sc in each ch across.
Fasten off.`;

/** B2: a line that is only `:` or an emoji then `:`. */
export const V_EMPTY_NAME = `Bee

🐝:
Rnd 1: 6 sc in MR (6)
:
Rnd 2: inc around (12)`;

/** B3: a materials block, a blank, then labelled rounds and no part heading. */
export const V_BUNNY = `Bunny

Materials:
- DK yarn
- 3 mm hook

Rnd 1: 6 sc in MR (6)
Rnd 2: inc around (12)
Rnd 3: sc around (12)
Fasten off.`;

/** B3: the same with a later part. */
export const V_BUNNY_EARS = `${V_BUNNY}

Ears (make 2)
Rnd 1: 6 sc in MR (6)
Fasten off.`;

/** B3: rows in UK terms after a "You'll need:" list, CRLF, non-breaking spaces, smart quotes. */
export const V_UK_ROWS =
  'Garter Scarf\r\n\r\nYou’ll need:\r\n- Aran yarn\r\n- 5 mm hook\r\n\r\nRow 1: ch 21, dc in 2nd ch from hook and across (20)\r\nRow 2: ch 1, dc across (20)\r\nRows 3–60: repeat row 2.\r\nFasten off.';

/** B3: a mid-pattern notes heading, then unheaded rounds. */
export const V_MOUSE_NOTES = `Mouse

Body
Rnd 1: 6 sc in MR (6)
Rnd 2: inc around (12)

Notes
Stuff as you go.

Rnd 3: sc around (12)
Rnd 4: dec around (6)
Fasten off.`;

/** B3: part headings that start with a front-matter keyword. */
export const V_YARN_PARTS = `Striped Ball

Yarn A
Rnd 1: 6 sc in MR (6)
Rnd 2: inc around (12)

Yarn B
Rnd 3: sc around (12)
Rnd 4: dec around (6)`;

export const V_SIZE_PARTS = `Beanie

Size small
Rnd 1: 8 dc in MR (8)
Rnd 2: 2 dc in each st (16)

Size large
Rnd 1: 10 dc in MR (10)
Rnd 2: 2 dc in each st (20)`;

/** Front zone: a numbered list with no stitch-verb opener. */
export const V_MINI_BALL = `Mini Ball

1. 6 sc in magic ring (6)
2. Inc in each stitch around (12)
3. (Sc, inc) x6 (18)
4. Sc in each st around (18)
5. (Sc, dec) x6 (12)
6. Stuff, then dec x6 (6)
7. Fasten off.`;

/** Front zone: a count before the label's colon. */
export const V_EGG = `Egg

Rnd 1 (6 sts): 6 sc in MR
Rnd 2 (12 sts): inc around
Rounds 4 to 6 (18 sts): sc around
Fasten off.`;

/** A markdown table of rounds. */
export const V_COASTER_TABLE = `Coaster

| Round | Instructions | Stitches |
|-------|--------------|----------|
| 1 | 6 sc in MR | 6 |
| 2 | inc around | 12 |
| 3 | (sc, inc) x6 | 18 |

Fasten off.`;

/** Parts numbered outside the bold, with indented bullets. */
export const V_TEDDY_NUMBERED_PARTS = `Teddy Bear Amigurumi

Materials:
- Brown yarn
- 3.5mm hook

1. **Head**
   - Rnd 1: 6 sc in MR (6)
   - Rnd 2: inc x6 (12)

2. **Ears (make 2)**
   - Rnd 1: 6 sc in MR (6)
   - Fasten off.

Assembly
Sew ears to head.`;

/** Repeat markers: an inner `** … **` bracket and a leading `* `. */
export const V_DOILY = `Doily

Rnd 1: Ch 4, 11 dc in ring, join (12)
Rnd 2: *Ch 3, sk 1, ** sc in next st, ch 1; rep from ** once, rep from * around.
* Sc in next 2 sts, inc; repeat from * around (16)
Fasten off.`;

/** The word-boundary paste for Hermes: `sc` must not match `Scarf`. */
export const V_SCARF_FOR_SAM = `Scarf for Sam

Row 1: ch 20.`;
