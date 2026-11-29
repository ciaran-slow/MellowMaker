/**
 * The six sample pastes pinned **verbatim** by the issue #93 plan
 * (https://github.com/ciaran-slow/MellowMaker/issues/93#issuecomment-7248599580,
 * §6.1). They are realistic shapes written for the plan, not fetched text. Every
 * expectation about them is written literally in the suite that uses them,
 * never derived from the parser.
 */

/** F1: assistant markdown — headings, bold, bullets, emoji, rules, chatty open and close, a range, a "(make 2)" part. */
export const F1 = `Sure! Here's a cute beginner-friendly amigurumi bee pattern 🐝

# Buzzy the Bumblebee

This little bee works up in about an hour and is perfect for beginners.

## 🧶 Materials
- Worsted weight yarn in **yellow** and **black**
- 3.5 mm crochet hook
- 6 mm safety eyes
- Fiberfill stuffing
- Tapestry needle

## Abbreviations
- **MR** – magic ring
- **sc** – single crochet
- **inc** – increase (2 sc in the same stitch)
- **dec** – invisible decrease

**Finished size:** about 8 cm tall

---

### Body
1. **Rnd 1:** 6 sc in MR (6)
2. **Rnd 2:** inc in each st around (12)
3. **Rnd 3:** *sc, inc* repeat 6 times (18)
4. **Rnds 4–6:** sc around (18)
5. **Rnd 7:** sc around (18)
6. Insert safety eyes between Rnds 4 and 5, 6 sts apart.
7. **Rnd 8:** *sc, dec* repeat 6 times (12)
8. Stuff firmly.
9. **Rnd 9:** dec around (6). Fasten off and close the hole.

### Wings (make 2)
- With white, ch 6.
- **Row 1:** sc in 2nd ch from hook and across (5)
- Fasten off, leaving a long tail.

### Assembly
- Sew the wings to the top of the body.
- Embroider a smile with black yarn.

---

Let me know if you'd like a version with antennae! Happy crocheting! 🐝`;

/** F2: a plain numbered list from a notes app, no markup. */
export const F2 = `Simple Granny Square Coaster

Worsted cotton, 5 mm hook

1. Ch 4, join with sl st to form a ring.
2. Ch 3 (counts as dc), 2 dc in ring, ch 2, *3 dc in ring, ch 2* 3 times, join (12 dc)
3. Sl st to the next ch-2 space. Ch 3, (2 dc, ch 2, 3 dc) in same space, ch 1, *(3 dc, ch 2, 3 dc) in next space, ch 1* 3 times, join.
4. Fasten off and weave in ends.`;

/** F3: `R`/`Round`/`Rnd` grammar, ranges, bracketed and parenthesised counts, a separator that is not a range. */
export const F3 = `Amigurumi Ball
R1: 6 sc in magic ring [6 sts]
R2: inc x6 [12 sts]
R3: (sc, inc) x6 [18 sts]
R4-6: sc in each st around [18 sts]
Rnd 7 - 6 sc, then (sc, dec) x3 (12)
Rounds 8 to 9: sc around (12)
R10. dec x6 (6)
Fasten off.`;

/** F4: parts as bare and colon headings, "(make 2)" / "(Make 4):". */
export const F4 = `Little Frog

Head:
Rnd 1: 6 sc in MR (6)
Rnd 2: inc around (12)
Rnds 3-5: sc around (12)
Rnd 6: dec around (6)

Eyes (make 2)
Rnd 1: 6 sc in MR (6)
Rnd 2: sc around (6)
Fasten off with a long tail.

Legs (Make 4):
Ch 6, sl st back along the chain.

Assembly
Sew the eyes to the top of the head.`;

/** F5: a block with no steps (an assistant's tips answer). */
export const F5 = `Here are some tips for choosing yarn for amigurumi:

- Cotton yarn gives crisp stitch definition.
- Acrylic is soft, cheap and easy to wash.
- Use a hook one or two sizes smaller than the label suggests.

I hope this helps! Let me know if you have any other questions.`;

/** F6: bold title, `Keyword:` front matter, a generic heading, a long row range. */
export const F6 = `**Cozy Ribbed Scarf**

**Yarn:** bulky weight, about 300 yd
**Hook:** 6.5 mm (K)
**Gauge:** not critical

**Pattern**
Ch 25.
Row 1: hdc in 3rd ch from hook and in each ch across, turn. (23)
Row 2: ch 2, hdc in back loop only across, turn. (23)
Rows 3–40: repeat Row 2.
Fasten off and weave in the ends.

Want me to add a fringe or a matching hat? 😊`;
