# Build record — issue #93 / PR #96

The per-loop history of the build stage of [PR #96](https://github.com/ciaran-slow/MellowMaker/pull/96),
moved out of the PR body in fix loop 4 because the body had reached GitHub's
65 536-character limit. The PR body keeps what the PR does, its current
guarantees and limits, the acceptance criteria, the device scripts and every
`Stage-Provenance` block. Each section below is as it was written at the end of
its loop (fix loops 1–3 and the original build verbatim from the PR body at
`8b4293d`), so a figure in an older section describes that loop's head, not
the current one; `docs/architecture.md` §9.4 is the current contract.

## Fix loop 6 (commits `2681d39` …): a marked line is never a table cell; a labelled table kept as written over its whole extent; no timing ratio

**Why.** The sixth verify of `d7e3868` (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6215588198) confirmed the fifth review's blocker closed and found two items: (1) a list item, bullet, heading, bold line or citation directly under a table header was taken as a "label row" (the cell reader answers `null` for it, and `null` is "not a row number") and its text was dropped as `markup-only`; (2) "every cell its own step, in order" held only up to the label row's count, after which a note such as `Blue` became a section name and `Rnd 2` was joined to its next cell. Plus the load-sensitive timing ratio.

**Changes.**
1. A header whose next line is not a cell is not a table: its lines are read one by one, as at `2511a36` for the review's paste A. One guard where the parser's units are made (`guardDrops`): `markup-only` only for a line with no letter or digit once markup is stripped (`classify(...).blank`), `table-header-cell` only for a line a header scan matches (`isHeaderLine`); a unit that fails it is read as an ordinary line. The guard and the first change each keep the lossless property green alone (double-defended: with both removed, the interrupted-table property test and every blocker-1 pin go red; with either one, the property test stays green).
2. A labelled table has an extent (`labelledTableEnd`), which never composes anything: from every row number within one row's width of the label, chains of consecutive numbers are followed breadth first (each within one row's width, blank lines and dash cells not counted, every line reading the next number tried, each line visited once); the table ends after the furthest number reached and that row's cells (at most one line per remaining column, stopped by a blank line, a non-cell, another table's header or the end). Every line inside is its own step, verbatim, in order; dash cells are dropped as markup. **Deviation from the brief:** the brief named the anchor as "the first number whose next number follows, else the first"; the generator showed that this stops early whenever a count equal to the next number sits closer than the row number (row 9 with count 10), so every start in the label's room and every line reading the next number is tried and the furthest reach wins. That only moves where "kept as written" ends.
3. The linear-time test keeps its absolute bound only (each shape under 1 s at the cap); an injected quadratic (`lines.slice(0, index).join('')` per line) turns six shapes red (6.7–63 s). A labelled-table shape with counts equal to the next row was added (18 shapes).

**Before → after.** Paste A: `Magic ring` lost → title `Step`, notes `Instructions` / `Stitches`, steps `Magic ring`, `6 sc in MR`, … (as at `2511a36`). B: `**Foundation**` lost → section `Foundation`, header lines in the notes. C: the bullet lost → step `Work in a spiral, do not join`, then `Round 1: 6 sc in MR (6)`, `Round 2: Inc around (12)`. `## Head` and a tab-bullet line: lost → a section name. `Striped Scarf`: three cells as section names → one section, every cell a step in order; the last row's note `Blue` is inside the extent (row 3's cells) and `Fasten off.` after it is an ordinary step. `Rnd n` rows: `Rnd 2: Inc in every st` → `Rnd 2`, `Inc in every st`.

**Measured (local).** 120 000 generated labelled tables (40 000 each with 0, 1, 2 cells missing; 2–4 columns; plain notes; a third with `Rnd n` / `Round n` / `Rn` row numbers): every cell its own step, verbatim, consecutive and in order, no cell a section name, nothing lost — 120 000 of 120 000, in every label-row bucket. Against `d7e3868`, whole `explainPastedPattern` results compared: 30 000 unlabelled tables identical; 10 000 generated non-table pastes identical; 13 879 numbered tables with a marked line between rows identical; every one of the 3 714 numbered tables with a marked line directly under the header differs (the aimed change: no longer a table), and 669 labelled tables with a marked line differ (aimed); none loses a line. The owner's fixture is 6 sections, 40 steps.

**Mutations.** M6 (the label's search ignores a following header): red on its pin. Following the first start only: 6 red (both blocker-2 pins and the four guarantee-2 runs). Removing the not-a-cell check alone: 6 red (the blocker-1 pins; the property test stays green, the guard keeping the text); removing the guard alone: green (double-defended, above); removing both: 7 red, the property test among them.

**Found, not fixed (numbered tables, out of scope).** In a numbered table with an instruction missing just before a marked line, the row walk reads the next row's number as that row's cell (`10` / `11` / `- bullet` gives `Row 10: 11`): its "last line of the text" rule takes the marked line for the end. Same at `d7e3868`; the interrupted property test checks pairing only with every cell present. For #99.

## Fix loop 5 (commits `41ed2df` …): a flattened table that starts with a labelled row is kept as written

**Why.** The fifth verify of `2511a36` (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6108842164) found one blocker: in a four-column table whose `Foundation` row has neither count nor note, the first row's own number was taken as that row's count, and with counts rising by one every row was composed one cell out of step (`Triangle Bunting`; 174 of 3 080 generated tables of that shape). Two replacement rules were tried in this loop and stopped before commit, each because it made pinned or generated tables read wrongly: "the first row number is 1, else 2, else 0" (it took `MR`'s count `1` as round 1, and a label count equal to the first row number with counts rising by one as round 2), and "compose only when exactly one reading is fully regular" (with a cell missing, a shifted reading can be the only regular one: 2 of 5 002 labelled tables with one cell missing and 79 of 4 963 with two were composed wrongly, against 0 at `2511a36`).

**Rule (the orchestrator's decision).** A flattened table whose first line after the header is not a row number or range is never composed: every cell is its own step, in order, its numbers as pasted; only the header cells are dropped. *(Corrected in fix loop 6: at `d7e3868` this held only up to the first number after the label, which could be the label row's own count; the walk then stopped after one row and the rest was read by ordinary line rules, so a note such as `Blue` could become a section name. The exact statement since fix loop 6: every line inside the table's extent is its own step, verbatim, in order, except dash cells, dropped as markup; the header cells are dropped.)* `firstNumberedRow` now only finds the first row number within one row's width, to anchor the walk that keeps the table (none there: not a table, as before). The label-row composition, the count-versus-row-number selection and fix loop 4's doubt rule are deleted (parser 1 957 → 1 902 lines). Tables whose first row is numbered, and pipe tables, are read exactly as at `2511a36`.

**Changed pins (composed → kept as written, every cell kept):** fourth review item 1 — `Shawl`, `Shawl` with a second row, both `Bunting` pastes, the three `Foundation` / `Ch 21` strips, `Foundation` then a range row, `Setup` / `Ch 10` / `10` / `5–7` …, `Setup` / `22` / `12` …; third review A29 (`Textured Scarf`, `Tiny Ball` `MR`); re-verify B1 (`probe-T2` `Start` / `Magic ring`, `new-F09` `Setup` / `Make a magic ring`, whose `—` cell is dropped as markup). Already kept as written and still so: `MR` with a count of one, the three "first row numbered …" cases, the one-row table not starting at 1.

**New pins.** The fifth review's `Triangle Bunting` paste, the same with blank lines in the empty cells, and the bare `Foundation` strip with counts 20, 21, 22, each kept as written cell by cell (red at `2511a36`, which composed them out of step); a markdown pipe table with a labelled first row, read as before (green at `2511a36`: a guard that pipe tables are unaffected). The generator's labelled tables now have a bare label row, one with its count only, its note only, or both, and half have counts rising by one from the first row's number or above; the property tests require each labelled table to be kept as written, every cell in order, with no composed step.

**Measured.** 120 000 generated labelled tables (40 000 each with 0, 1 and 2 cells missing; 2–4 columns): 0 wrong, 100 % kept as written by this loop's check (every cell a step somewhere, in order; it did not catch a cell read as a section name, because every generated note carried a digit), in every label-row bucket (bare, count only, note only, count and note). 45 000 unlabelled tables: 0 wrong, and their output is byte-identical to `2511a36` (one digest over every draft).

**Mutation.** Re-enabling composition for a labelled table (`doubtful ||= labelled` → `doubtful ||= false`) turns 16 tests red: the exact-composition run, the three property runs, re-verify B1, and 11 of the 17 kept-as-written item-1 pins (the Triangle Bunting paste, its blank-cell variant and the 20/21/22 strip among them; the other six stay as written under the mutation because the row walk's own rules keep their rows).

## Fix loop 4 (commits `1ccffc9` … `2fccb15`): a labelled first row closed by its own cells, and the fourth review's small items

**Why.** The fourth verify of `8b4293d` (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6107170459) found one blocker (a word-labelled first table row read one row out of step), false or too-strong statements in §9.4, the runbook and the PR body, and a list of smaller findings. This loop takes exactly the eight items the orchestrator listed from that review; nothing else from #99.

### Item by item (red at `8b4293d` → green)

| # | What | Red at `8b4293d` | Green at |
|---|---|---|---|
| 1 | A word-labelled first row (`Foundation`, `MR`) is closed by its own cells: at most one per column, its count being its first count-shaped cell. The first numbered row is the lowest number in that span (other than the count) that the next row's number confirms, else one reading 1, else the count itself when it reads 1 or is confirmed, else the lowest. When the count could as well be the first row's number (taken row numbered as the count or one more, or the count chosen by confirmation alone over another number), the whole table is kept as written, numbers as pasted. `Shawl` now gives `Foundation: Ch 10 (10) — Loose chain`, `Row 1: Sc in each ch, 2 sc in last (11)`, `Turn`, `Fasten off.`; `Bunting` gives `Foundation: Ch 2 (2)`, `Row 1: 3 sc (3)`, `Row 2: 4 sc (4)`. The table generator gains labelled first rows (1 in 8, their counts colliding with the first row number or the next) and range rows (1 in 4); the property check now also flags any row number shown that the table does not have, and checks the label row's composition. | Shawl ×2, Bunting ×2, MR-count-1, three "kept as written" doubt cases, one-row non-1 table, range first row not at 1 (10 cases) and all three guarantee-2 property tests | `1ccffc9`, `a361895`, `61c587f` |
| 2 | False or too-strong statements: §9.4's guarantee sentence, runbook D-1's "Either way every row is one step" and its guarantee sentence, §9.4's "a labelled round (**always** a step)", "an image caption reads at most eight lines either side", and this body's guarantee sentence — each rewritten to what the code does or removed (below). | docs | `2fccb15`, this body |
| 3 | End-of-table count collision: when the table has a count column, every earlier row was composed with its count, the first repeated number falls where this row's count goes and only blank lines or dashes lie between the two, the first is the count and both rows compose. The row it leaves may be the table's last, followed by text (its cells up to its count must compose), and a range after the count is looked up by its own end. An earlier row without its count keeps the old verbatim fallback. | twelve-round ball, with text after it, four columns with a dash, a count then a range (4 cases) | `c65976c` |
| 4 | `Step N: <text>` is a step kept as written (also `**Step 1:** …`); a short `Step N: <title>` (≤ 6 words after the label, no sentence end) directly over list items is a section heading; a `Step N:` line ends a notes block. | Flower Bookmark ×2, flattened tutorial, short step line, long step over bullets, ends a materials block (6 cases) | `93667a3`, `aef7b43`, `a361895` |
| 5 | `### Round 1: 6 sc in MR (6)` is a step kept as `Round 1: 6 sc in MR (6)` (the round label is read before heading markup). | 2 cases | `45a770c` |
| 6 | After a blank line inside a notes block, a line ending in a parenthesised stitch count or starting with a number and a stitch abbreviation ends the block and is a step. `Mini Ball` gives four steps; the owner's `My tip:` paragraph stays in the notes; F5 is still refused. | Mini Ball, count-end line (2 cases) | `c2ce24d` |
| 7 | V4-12: the word before a source link is cut only when it is a real domain (last label ≥ 2 letters, no label a stitch abbreviation), so `Hook 3.5`, `U.S`, `ch-sp.rep`, `sc2tog.dec` are kept. V4-20: the sentence-shaped image caption is pinned. | `U.S`, `ch-sp.rep`, `sc2tog.dec` (3 cases); `Hook 3.5` and the caption are guards (V4-12 / V4-20 turn them red) | `d86e45b` |
| 8 | This body: per-loop history moved to `docs/runbooks/deferred-smokes/093-issue-93-build-record.md`; the stale "Fix loops 1 and 2 above address it" line removed. | — | this edit |

**Item 1, a deliberate difference from the brief's expected output.** The brief expected `Row 1: Sc in each ch, 2 sc in last (11) — Turn` for `Shawl`. In `Shawl` row 1 is the table's **last** row, and the last row stops at its count by design (§9.4; the last row's note is #99), so `Turn` is its own step. A second-row variant of `Shawl` is pinned to show row 1 taking its note once a row follows it.

### Item 3, measured

A realistic generator in the build's scratch run (amigurumi balls of 3–8 increase rounds, even rounds sometimes as a range, an optional `Stuff firmly` row, decreases to 6; 30 % four-column with notes or dashes; row pieces with an optional `Foundation` row and ranges; four kinds of text after the table; every cell present), 20 000 tables, the same seed against both parsers:

| | `8b4293d` | now |
|---|---|---|
| regular tables not fully composed (last row's note aside) | 1 405 (7.03 %) | **252 (1.26 %)** |

What is left: a last row whose count is its number plus one, followed by text (`… / 5 / DEC around / 6 / Fasten off…`), and a real note between two equal numbers in a Notes-column table; both keep the rows verbatim and lose nothing.

The two-cells-missing property test stays green; the reviewer's "always compose the tail" mutation (F4-12 below) turns it red. Over 180 000 more generated tables (3 seeds × 0/1/2 cells missing × 20 000, the repo generator), no step held another row's cell or count and no row number shown was one the table does not have: 0 at every seed and deletion count (at `8b4293d`, with the new generator: 110–155 tables per 20 000).

### Changed expectations

None in existing suites: the owner's fixture (6 sections, 40 steps), its three count variants and every earlier pinned sample are unchanged. Within this loop, the first draft of the `MR`-with-a-count-of-one case expected composed rows; it now expects the table as written, because the 2-cells-missing property run showed that composing after an uncertain label row can pair rows one out of step.

### Mutation self-check (after committing; restored with `git checkout --`; tree clean)

41 mutations of this loop's code, each against the eight `tests/pastedPattern*` suites. **39 red, 2 green single-point, both double-defended** (red together).

| # | Mutation | Red |
|---|---|---|
| F4-01 | no "reads 1" step | Shawl |
| F4-02 | the label count never set aside | 9 (Shawl, MR, doubt cases, 3 property tests) |
| F4-03 | the label count set aside by position only | label row with no instruction; 2-cells property |
| F4-04 | never doubtful | 5 (doubt cases, 2-cells property) |
| F4-05 | doubt keeps only the label row as written | 3 |
| F4-06 | a doubtful table labels its numbers as rows | 4 |
| F4-07 | "confirmed count" ordered before "reads 1" | Shawl |
| F4-08 | tie-break off | 4 (item 3) |
| F4-09 | tie-break ignores an earlier row without its count | same tail after a lost count |
| F4-10 | tie-break on the first row too | repeated number on the first row |
| F4-11 | tie-break with real cells between | note between; 2-cells property |
| F4-12 | always compose the tail (the reviewer's V4-04 shape) | 2-cells property, 2 item-3 guards, a fix-loop-3 pin |
| F4-13 | a range after the count looked up as a single row | **green** — double-defended by the last-row check; with F4-14 (F4-33): 2 red |
| F4-14 | the last row after text never placeable | text after the table |
| F4-15 | the A/B verbatim branch does not clear "every row counted" | **green** — double-defended by the doubtful next row's emit; with F4-16 (F4-34): red |
| F4-16 | emit does not record a missing count | same tail after a lost count |
| F4-17 | step titles never headings | tutorial |
| F4-18 | a step label not step-like | 4 |
| F4-19 | a step title a heading with no list under it | short step line |
| F4-20 | a step label does not end a notes block | ends a materials block |
| F4-21 | step-title word bound removed | long step over bullets |
| F4-22 | markdown heading read before the round label | 2 (item 5) |
| F4-23 | stitch shape never leaves a block | 2 (item 6) |
| F4-24 | stitch shape leaves without a blank line | no-blank case |
| F4-25 / F4-26 | count-end / number-then-stitch signal off | count-end case / Mini Ball |
| F4-27 | any line after a blank leaves the block | 12 (prose paragraph, F1, D2, D3, V13…) |
| F4-28 | V4-12: any dotted word before a source link is cut | 4 (`Hook 3.5`, `U.S`, `ch-sp.rep`, `sc2tog.dec`) |
| F4-29 / F4-30 | abbreviation labels allowed / one-letter last label | 2 / `U.S` |
| F4-31 | V4-20: a sentence-shaped image caption dropped whole | the caption case |
| F4-32 | a guessed first row not doubtful | one-row non-1 table |
| F4-35 | the count never the first row | 5 (without count ×2, one-row table, B1, 2-cells property) |
| F4-36 | the highest candidate, not the lowest | 2-cells property |
| F4-37 | range confirmed by its start | range first row not at 1 |
| F4-38 | a markdown heading never a round | 40, incl. `###` part heading |
| F4-39 | no domain word ever cut | 16, incl. `ballwool.com`, `co.uk` |
| F4-40 | the label row span one line short | 18, incl. full composition and the label-row guards |
| F4-41 | a label row never composed | 12, incl. full composition and the label-row guards |

### Base classification (new and changed cases against `8b4293d`'s parser)

- **Falsifiers, red on base (30):** in `tests/pastedPatternFourthReview.test.ts` 27 of 42 — Shawl ×2, Bunting ×2, MR-count-1, three doubt cases, one-row non-1 table, range first row not at 1; item 3's four; item 4's six; item 5's two; item 6's Mini Ball and count-end line; item 7's `U.S`, `ch-sp.rep`, `sc2tog.dec` — and the three guarantee-2 property tests with the widened generator (0, 1, 2 cells missing).
- **Regression guards, green on base (16), each with the mutation that turns it red:** labelled first row without its note (F4-40, F4-41), without its count (F4-35, F4-40, F4-41), without count or note (F4-35, F4-41), followed by a range (F4-40, F4-41); label row with no instruction (F4-03); note between two equal numbers (F4-11); same tail after a lost count (F4-09, F4-16); repeated number on the first row (F4-10); `###` part heading (F4-38); prose paragraph stays in the notes (F4-27); no blank line (F4-24); `Hook 3.5` (F4-28 = V4-12); `ballwool.com` and `co.uk` (F4-39); the sentence image caption (F4-31 = V4-20); and the guarantee-2 full-composition test, now with labelled rows and ranges (F4-40, F4-41).

## Fix loop 3 (commits `128da28` … `8b4293d`): tables read by their row numbers, notes blocks that end, citations that cut only the link

**Why.** The third verify of `4c86a7c` (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6104863576) found five blockers; each is below, red at `4c86a7c` and green now, on the reviewer's paste. A session restart cleared the scratchpad with the reviewer's inputs: pastes were rebuilt from the review text, the checker and ragged fuzz line for line from copies read before; the marker fuzz and the A-pastes not in the review text could not be.

### Blocker 1 and 4: tables (red at `4c86a7c` → green)

The chunking, rival-reading and stitch-verb logic is deleted (`isInstructionCell`, chains, `isTrusted`, `isCutShort`, `keepRemainderVerbatim`); rows are read by the prescribed algorithm (anchored on the next row number, cells up to the next one, blank lines skipped, count by position or as the only digit-led cell after the instruction, unplaceable rows verbatim with re-anchoring, a labelled first row, the last row up to its count, widened header words, no stitch vocabulary). §9.4 states it in full.

| Paste (review id) | `4c86a7c` | now |
|---|---|---|
| owner's paste, round 3's count **removed** | `Round 3: … (4)`, then 20 loose cells, 53 steps | `Round 3: (1 SC, INC) repeat 6 times`, every other round exact, 40 steps, the same 6 sections |
| owner's paste, round 3's count **emptied** | 25 steps in `Red section` | the same 40 steps |
| B3 with `Dec` → `Decrease` (blocker 1) | `Round 3: Stuff firmly (4)` | `Round 3: Stuff firmly`, `4`, `Decrease around and fasten off` (no wrong count; see "your calls") |
| A29 `Foundation` (and `MR`) first row | `Row 21` (`Round 6`) | `Foundation: Ch 21 (21)`, `Row 1: … (20)` … (`MR: 6 sc in magic ring (6)`) |
| A39 / A40, sparse Notes column, omitted or empty line (blocker 4) | a section named `Green yarn`, 13 cells | 5 composed rows, notes on rows 1 and 4 |
| A28b, missing count, next instruction digit-led | cell by cell | every round composed, round 3 with no count |

**The reviewer's ragged fuzz** (rebuilt line for line, 20 000 tables per mode):

| mode | `4c86a7c` misattributed | now misattributed | rows composed now |
|---|---|---|---|
| regular | 0 | 0 | 93.2% |
| one count missing | **24.4%** | **0.0%** | 94.6% |
| many cells missing | 21.8% | **0.0%** | 93.0% |

Also 0 over 600 000 tables (seeds 7, 12345).

**Pastes the prescribed walk alone reads wrong** (each pinned in `tests/pastedPatternThirdReview.test.ts`):
1. `3 / sc around / 4 / Red / 4 / …` (four columns, round 3's count is `4`): the adjacent-only exception shifted every later cell (10.1% of the fuzz's *regular* tables). Added: the repeat may come anywhere within the row's room.
2. `6 / Work even / 7 / 7 / 8` (round 6 lost its count, round 7 its instruction): the walk gave round 6 `(7)`. Added: the repeat is the count only when the row it leaves can be placed **and** the other reading cannot fit in one row's width; otherwise both rows stay verbatim. This is what keeps the fuzz at 0% with 0–2 cells missing; it costs ~7% of rows in the fuzz's collision-heavy tables, none in the owner's paste.
3. `3 / Stuff firmly / 4 / Dec around` at the end: `4` may be round 3's count, so the last row stays as written.
4. `7 / dec around / 8` as the text's last line: `8` is a count, not an empty row.

**Known limit:** a last row whose instruction cell is empty reads the line after the table as its instruction. Line for line this is indistinguishable from a table followed by text. The property generator therefore never empties the last row's instruction, and §9.4 says so.

**The property test** (guarantee 2) draws instructions that mostly do not start with a stitch verb, counts colliding with the round or next round 60% of the time, and 0, 1 or 2 cells deleted (3 000 tables each; a local probe ran 40 000 each): no composed step holds another row's cell or count, and the independent checker finds nothing lost.

The false statements are corrected: §9.4 "nothing after an irregular row is composed…", the parser comment "No cell is ever … attached to another round", and runbook D-1. They now say what is guaranteed: a composed step holds only cells between its own row's number and the next row's number.

### Blocker 2: notes block (red → green)

A notes heading claims only its list items and prose paragraphs. The block ends at the next heading-shaped line, which starts a section whatever its first line says. It also ends at a change of block:
- a labelled round;
- a numbered list after lines that were not one, or one that restarts at 1 after a blank;
- a stitch-verb line after a blank.

The `4c86a7c` rule that kept a bare heading inside a notes block is deleted.

`Mini Ball / Materials / - Scrap yarn / - 3 mm hook / Instructions / 1. 6 sc…` was refused `no-steps` and is now a section `Instructions` of 4 steps; the same with `Body` over `6 sc in…` / `Create a…` / `Form a…` / `Foundation: ch 21.` / `Crochet 6 sc…`; with no heading (A32) one unnamed section of 5 steps; the flattened octopus gives `Head` (3) and `Tentacles (make 8)`; flattened `Head / The head is worked in a spiral. / <table>` gives `Head` with the sentence and both rounds; `Tips` then `Eyes / Two French knots…` gives the one-step section `Eyes` (decision 6). Plan sample F5 is still refused `no-steps` (pinned).

**One deviation from the prescribed rule.** The prescription says a blank line followed by anything but more of the same list ends the block. Read that way, the owner's own fixture changes: `Finished result` / bullets / blank / `My tip: Keep your stitches…` would turn the `My tip` paragraph into a step of `Part 3: Assembly`. So a prose paragraph after a blank stays in the block, and the fixture is unchanged.

### Blocker 3: citations (red → green)

A source link cuts only the link and a bare domain word before it; the line goes only when nothing but markup is left (the page-title separator rule is deleted). An image card's line goes whole only when it is nothing but a caption (no list marker, round, stitch verb or sentence, not between list items). Markdown citations `([site](…utm_source=chatgpt.com))` are cut from kept text. The image count is dropped only right after a dropped caption and before a blank line (pins V05). The reviewer's lost lines are kept: `Cotton DK yarn – about 20 g`, `Eyes - two French knots between rounds 3 and 4`, the heading `Part 2 - Wings`.

**Independent checker.** `tests/support/pastedPatternLosslessCheck.ts` is now a port of `93-verify3-check.mjs` that reads only the paste and the draft (from `explainPastedPattern` only that every non-blank line has *a* disposition). At `4c86a7c` it flags losses the old checker passed (`new-F02`, `new-F15`, the generated pastes). It found two more parser faults, fixed in `8ca23a7`: a markdown list or heading line taken as a flattened table cell, and a second pipe-table header row read as a row of the first table. The reviewer's checker on the owner's paste and the three variants: no unexplained line (its `10x1` token deficit is its own ordering — the image count `10` matches `Round 10` first — as in the review).

### Blocker 5: scaling test (red on CI → green locally, 20 of 20)

`expect(ratio).toBeLessThan(10)` on millisecond timings is gone. Each shape must parse at the cap (≤ 100 000 characters) in under 1 s, because every quadratic found so far took 15–38 s there. The growth ratio is asserted only when the small input's best time is at least 20 ms.

Five shapes added (17 in all). The file run 20 times in a row: **20 of 20 passed** (147 tests each).

### Also taken

Abbreviation headings (`Abbreviations (US terms)`, `Abbreviations Used`, `Stitches & Abbreviations`, `Stitch abbreviations`, `Stitch key`) keep their list in the notes, yielding only to a round. Added notes headings: `Variations`, `Care instructions`, `Final thoughts`, `Summary`, `Customization ideas`/`Customisation`, `Troubleshooting`, `Optional additions`, `Overview`, `Time`, `Before you start` (`Tips of the ears (make 2)` over rounds is still a section). Title: opener sentences, any line ending `.!?:` or over eight words (not a round or stitch-verb line), and an unpunctuated pleasantry over a `#`/bold heading are passed over to the notes; after intro prose that is not an opener only a `#`/bold heading is the title. The final sweep is deleted (V01; the checker's structural half fails any unplaced line); V05, V11, V16, V17, V21, V22 each have a case and each mutation is red.

### Changed expectations (every one, and why)

| Test | Was | Now | Why |
|---|---|---|---|
| B1 `probe-T2`, `new-F09` | `Start`, `Magic ring` / `Setup`, `Make a magic ring` | `Start: Magic ring` / `Setup: Make a magic ring` | labelled first row |
| B3 R1, R2 | `Round 3`, `Stuff firmly`, `4`… | `Round 3: Stuff firmly`, `4`… | the countless row is certain; only the last row is doubtful |
| guarantees finding 2 F14 (empty Notes cell as a blank line) | 10 loose cells | 3 composed rows | blocker 4 |
| flattened "a ragged table…" | cell by cell from round 2 | `Round 2: Inc around`, `Round 3: (Sc, inc) x6 (18)`, `Round 4: Sc around` | blocker 1 |
| flattened "drops an image line…"; "reports a disposition…" | a page-title source line dropped whole; `10`/`7` dropped with text right under | the label kept (notes); a blank line added after `10`/`7` | blocker 3 |
| guarantees 2 and 3 | replaced as described above | | |

Unchanged: the owner's fixture (6 sections, 40 steps, notes byte for byte, every count), plan samples F1–F6, every markdown sample.

### Your calls

1. The last row after a countless row stays verbatim (`Round 3: Stuff firmly`, `4`, `Decrease around and fasten off`); the prescribed walk would compose `Round 4: …`, but `4` may be round 3's count.
2. A repeated number with two readings keeps both rows verbatim: composition traded for never misattributing.
3. Prose after a blank stays in a notes block (the owner's `My tip:` paragraph).
4. An image caption that is a stitch-verb line or a sentence is kept, link cut (stricter than prescribed, lossless direction).
5. After intro prose that is not an opener, only a `#` or bold heading is the title.
6. A count cell must read as a count (`6`, `(6)`, `12 (+6)`, `60 (66, 72)`, `6 sc`, `60 sts`), not merely start with a digit; `12 (+6)` composes as `(12 (+6))`.

### Mutation self-check (after committing; restored by rewriting the committed file; tree clean)

29 mutations of the new guards, each against the five `tests/pastedPattern*` suites: **24 red, 5 survived** on the first pass — M08 (a one-number short row composed), M09 (any digit-led cell as a short row's count), M11 (a list/heading line as a table cell), M12 (a repeated pipe header row), M17 (a caption between list items dropped). Each got a case (`dba97f5`); re-run, **all 5 red**. The reviewer's survivors V11, V16, V17, V21, V22 as mutations: **all red**; V05 (= M19) red; V01 is deleted code, covered by the structural check. M02 (always take reading A) and M03 (B must compose as written) are red only on the two-deletion property and the pinned `7 / 7` paste.

### Base classification of the new tests (`tests/pastedPatternThirdReview.test.ts`, 71 cases, run against `4c86a7c`'s parser)

- **Falsifiers, red at `4c86a7c`: 53.** These cover every blocker 1–4 case except the two named below, the findings 1–3 and 7 cases, and the five guard pins.
- **Regression guards, green at `4c86a7c`: 18.** Each is listed with the mutation that turns it red:
  - **run and red:**
    - the last-line count (M05);
    - `This bee is quick!` (M21);
    - V01, V11, V16, V17, V21, V22 (their own mutations).
  - **named, not run separately:**
    - the owner's paste with a **dash** (the dash cell read as a count);
    - the pipe table with an empty count (an empty pipe cell kept as a cell);
    - `Skill level`, `Difficulty`, `Finished size`, `Gauge`, `Tension`, `Notes`, `Tips` (dropping the keyword from `NOTES_KEYWORDS`);
    - `Tips of the ears (make 2)` (removing the `of` / `(make N)` exclusion).
- **In `tests/pastedPatternGuarantees.test.ts`, 9 red at `4c86a7c`:**
  - three lossless walks: `new-F02`, `new-F15` and the generated pastes, now under the independent checker;
  - three guarantee-2 property tests;
  - B1, B3 and F14, changed as above.
  - The guarantee-2 "0 cells missing" case is green on base; M01 and M04 turn it red.

### Size

`pastedPattern.ts`: 1 669 lines at `4c86a7c`, **1 773 now** (+104): the table section is rewritten (its two-readings guard is what keeps the fuzz at 0%), plus the citation, title and notes-block rules.

### Gates on the final head

Gates on head `8b4293d`:
- `npm run typecheck`: pass.
- `npm run lint` (ESLint and architecture boundaries): pass.
- `npx jest --ci --runInBand`: **83 suites, 1 389 tests, all pass**. The #92 `PatternViewerScreen` flake did not fire.
- CI: see `gh pr checks 96`.

(Its `Stage-Provenance` block is in the PR body, where `scripts/check-stage-provenance.js` reads it.)
(A context dispatched for fix loop 3; it ran no plan or verify of #93. `unverifiable`: the session restarted mid-loop.)

Device checks: **awaiting the owner's device check** (iPhone and Android, `preview` channel; Android not deferred). No device result is claimed.


## Fix loop 2 (commits `61125ef`, `3d9cb59`, `4c86a7c`): the parser restructured so nothing is lost by construction

**Why.** The re-verify of `b75f4f6` (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6101857806) found seven blockers. The verify before it had found four. Patching rule by rule was not converging, and owner decisions 5 and 6 (https://github.com/ciaran-slow/MellowMaker/issues/93#issuecomment-7261605738) removed two whole rule families. This loop restructures the parser so its guarantees hold by construction. Heuristics now decide only **where** a line goes, never **whether** it survives.

**The structure.** `explainPastedPattern(raw)` returns the draft plus **one disposition per input line**: title, notes, section name, step (alone, or as one cell of a composed table row), or dropped. A dropped line always carries one of four named reasons, and that is the closed list:

1. `citation-link`: a chat citation, and the image count after it.
2. `table-header-cell`.
3. `markup-only`: the line has no letter or digit.
4. `title-label`: the `Pattern:` in `Pattern: Little Bee`.

The same reasons name the only text that may be cut from a kept line: a citation link at a line's end, or the title label.

The parser runs five linear passes: citations, table segmentation, classify every line once with the next content unit precomputed, place, assemble. A line that no rule claims falls through to a step or the notes, and a final sweep is a second net. `parsePastedPattern` returns `explainPastedPattern(raw).result`.

**Deleted:**
- the pleasantry-dropping phrase use, the "pattern started" zones and sentence stripping;
- held prose, with its retire-to-notes and retire-to-previous rules;
- the generic-heading list;
- the blank-line peek (B6);
- the `fullRowAt` count look-ahead (B3).

**The owner's paste now reads** (pinned exactly in `tests/pastedPatternFlattened.test.ts`):
- Title `Poké Ball Pattern`.
- **6 sections, 40 steps:** `Part 1: The Poké Ball` (1 step: `We'll crochet in continuous rounds, starting at the top.`), `Red section` (10), `Black middle band` (3), `White section` (14), `Part 2: The Poké Ball button` (8), `Part 3: Assembly` (4).
- The notes now **begin with the opening sentence** `Here's a simple beginner-friendly Poké Ball pattern! We'll make it as one little stuffed ball…`. They no longer hold `Part 1` or its sentence. Everything else is as before.
- Dropped: only the citation lines, the `10`, and the table header cells. The word-level test now expects nothing else missing.

**Rules, as they stand** (architecture §9.4 rewritten to match the code exactly):

- **Decision 5.** A closed phrase list only *routes* a line, it never drops one:
  - an opener *sentence* before the title (punctuated, e.g. `Sure! Here's…`) is passed over for the title and goes to the notes;
  - a trailing run of closers goes to the notes;
  - neither is ever a bare or colon heading.
- **Title.** The first content line after any opener sentences, if it reads as one: a heading, or eight words or fewer. Never a sentence ending `.!?:`, a list item, a round, a step or front matter. `Good Luck Clover Keychain` is a title.
- **Decision 6.** Every heading starts a section and every line under it is a step. The exception is a notes heading:
  - **exact** (a keyword alone: materials, what you'll need, notes, finished result…): its lines are notes unless a round comes straight under it;
  - **led** (a short heading starting or ending with a keyword: `Yarn tail`, `Crochet abbreviations`): its lines are notes unless any step comes straight under it.
  - `Tips of the ears (make 2)` is never a notes heading.
  - A notes block ends at a heading, a labelled round, or an unbulleted stitch-verb line after a blank (so `Materials:` … blank … `Ch 31.` makes `Ch 31.` a step).
- **A heading with nothing under it** is kept: as notes before the first step, or as a step at the end of the section before after one.
- **A round label on its own line** (`### Round 1`, `**Round 1:**`, `Round 1`) is joined to the next line as one step: `Round 1: 6 sc in magic ring (6)`.
- **Tables: strict chunking only.**
  - The header width comes from a `Round`/`Rnd`/`Row`/`Step` label plus header cells from a closed vocabulary. Lines between the header and the first numbered row (`Start` / `Magic ring`) are steps.
  - A row is composed only if it is full, the next round in sequence, and every cell fits its column (a count column holds a count; no other column holds a number).
  - If a cell could instead be the next round's number, there is a rival reading. The row is then composed only if the rows as written run to the end of the text, or explain the table where the rival meets a number it cannot place, or run on longer. If both readings explain every cell and the rival's row reads as an instruction (B3's `Stuff firmly` / `4` / `Dec around…`), nothing is composed.
  - The **last row** is composed through its count column only. A notes cell after it is read as its own line.
  - After an **irregular** row, that row's round becomes `Round n`, and the rest of the table is kept **cell by cell, verbatim**, blank lines included. Nothing after it is composed.
  - A gap or repeat in the numbering ends the table.
- **Abbreviation table hard end:** the first key not written like an abbreviation (all capitals, all lower case, or a common mixed-case one such as `Ch`), a list item or heading, a blank line, or a meaning that is a round.
- **Citations.** The label is tested *after* list markup and bold are stripped. The whole line is dropped only when the label is empty, a bare domain, an image card's title, or a source page title with a ` | `/` - ` separator, and is not a round, a stitch-verb line or a sentence. Otherwise only the link is cut, along with a trailing word naming its own host.
- **Code fences, `|---|`, `:` and emoji-only lines** are `markup-only`.
- **Screen.** "Keeping …" now also replaces "Found …" when a move empties a section (re-verify finding 7).

**The seven blockers, red at `b75f4f6`, green now** (each pinned literally on its paste in `tests/pastedPatternGuarantees.test.ts` › `re-verify blockers B1–B7`; all 73 re-verify pastes are committed as `tests/fixtures/pasted/reverify-pastes.json`):

| | Pastes | At `b75f4f6` | Now |
|---|---|---|---|
| B1 | `probe-T2-start-row-2col`, `new-F09-unnumbered-first-row` | `Start`, `Magic ring` / `Setup`, `Make a magic ring` lost | steps |
| B2 | `probe-P1-title-then-chatty-step`, `probe-P2-message-first-line`, `probe-P3-numbered-first-item-chatty`, `new-M04-chatty-shaped-pattern-text`, `new-M12-inline-first-line`, `new-M13-numbered-chatty-first` | lines and the title `Good Luck Clover Keychain` dropped | notes, or steps when numbered; title kept |
| B3 | `probe-R1-two-trailing-countless-rows`, `probe-R2-countless-rows-then-heading`, `probe-R3-count-equals-next-round-with-notes`, `probe-T1-notes-col-then-heading` | `Round 3: Stuff firmly (4)`, `Round 6: Change to white (6) — sc around`, `— Tail` | R1/R2 cell by cell; R3 rounds 4–6 composed exactly; `Tail` a section |
| B4 | `probe-G1-glossary-heading-numbered`, `probe-G2-glossary-heading-leadin-table`, `probe-G4-glossary-heading-sentence`, `new-F12-glossary-then-heading` | `Head — 1 Round 1…` in notes, a `Stitch count` section | `Head` a section, its rounds/table its steps |
| B5 | `probe-H1-heading-per-round-digits`, `probe-H2-parts-with-prose-only`, `prev-N4-round-headings`, `new-M09-round-on-own-line` | rounds 1–6 in notes; `Eyes`/`Nose` steps of `Head` | `Round 1: 6 sc in magic ring (6)`…; `Eyes`/`Nose` one-step sections |
| B6 | the 99 998-char blank-run paste | 37.6 s (596 ms at 12.5k, 2 346 ms at 25k on this machine) | ~20 ms at 100k |
| B7 | `probe-C1-citation-guard-markers`, `probe-C2-citation-guard-markdown`, `new-F07-headings-other-citations` | whole rounds dropped | link cut, round kept |

The re-verify's own tools, run against the new head: the lossless checker finds no unpermitted loss on 73 pastes (the only lines it reports are the cuts this rule allows: table header cells, a fence tag, a link cut from a round). Fuzz mode A and mode B, 20 000 runs each: 0 losses. The adversarial timing set: 67 shapes, none over 250 ms. The ragged fuzz, 50 000 tables: 0 misaligned rows except 21 whose cells are, cell for cell, a complete regular table ending the paste (see the limits below).

**Changed expectations in existing tests, and why.**
- `tests/pastedPattern.test.ts` (only where decisions 5/6 require it):
  - F1 notes gain the opener and closer (decision 5). This affects F1 and the D2 pin, which share `F1_NOTES`.
  - F6 is a section named `Pattern` (decision 6: every heading starts a section; the generic-heading list is gone) and its notes gain the closing question (decision 5).
  - "no title when the first line is a front-matter heading": its section is named `Instructions` (decision 6).
  - "emoji heading out of the sections": notes now *contain* `\n\nMaterials\n- Worsted…`, because they no longer start with `This little bee` (decision 5).
  - "drops a part heading that has no steps" became "keeps … in the notes" (`notes: 'Hat'`, the brief's decision-6 rule).
  - All other expectations are untouched. The naive-split counts are unchanged.
- `tests/pastedPatternFlattened.test.ts`:
  - the owner's paste (6 sections, opener in notes); the word check now expects `[]`;
  - beanie notes gain the opener (decision 5);
  - the four-column fixture's last row is `Round 4: Sc around (18)`, then `Place eyes between rounds 3 and 4` as its own step (guarantee 2: the last row's free cell is not borrowed);
  - the ragged fixture is kept cell by cell after round 2 (guarantee 2);
  - two citation cases now cut only the link (guarantee 3).
- `tests/pastedPatternLossless.test.ts`:
  - openers and closers are kept in notes (decision 5, two cases);
  - `:` lines are `markup-only` (guarantee 1);
  - a pipe `|---|` rule is `markup-only`;
  - V5: a `Hook:` line among steps is a step (decision 6);
  - two comments updated.
- `tests/PastePatternScreen.test.tsx`: F1's saved notes and notes field (decision 5).
- `tests/pastedPatternRetention.test.tsx`: the sentinel moved from the dropped closer, which is no longer dropped, to a chat image-citation line. The test also asserts that the parse is otherwise exactly F1's.

**New tests and generators.**
- `tests/support/pastedPatternLosslessCheck.ts`, ported from the re-verify checker. Every dropped line must satisfy an *independent* predicate for its reason. Every kept line's tokens must appear contiguously in the field its disposition names. Globally, every kept token must appear at least as often in the output as in the paste.
- `tests/support/pastedPatternGenerators.ts`, a seeded LCG generator with no dependency. It covers mixed markdown and flattened lines, tables, glossaries, pipe tables, openers and closers, citations on list items, round-only lines, fences and blank runs, plus regular and ragged round tables whose counts collide with round numbers.
- `tests/pastedPatternGuarantees.test.ts` (141 cases, about 4 s):
  - the lossless check over 6 plan samples, the verify pastes, 8 fixture files, the 73 re-verify pastes, and 3 000 generated pastes;
  - exact composition of 1 000 regular tables;
  - no misaligned row, plus lossless, over 3 000 ragged tables;
  - 13 scaling shapes: a quarter of the cap against the cap, ratio under 10× (quadratic is about 16×), each under 1 s;
  - B1–B7 pins;
  - the closed findings (1, 2/D-1, 4, 5, 6) and the title and F5 pins.
- Four new cases in `pastedPatternFlattened` close mutation survivors: the sequence gap, a repeated number, an abbreviation key written as a heading, and a plain source-link label. One new screen case: "Keeping" after a move empties a section.

**Base-branch classification** (new tests run with `src/domain/patterns/pastedPattern.ts` checked out at `b75f4f6`):

- **Falsifiers, red at `b75f4f6`:**
  - `pastedPatternGuarantees` 125 of 127 (the scaling cases are red there through B6). Honest caveat: the lossless and property cases also call the new `explainPastedPattern`, so at base they are red because that API is missing. The substantive red evidence for losslessness is the re-verify's checker and fuzzers against `b75f4f6`: 13 lossy pastes, and 1 205 / 6 000 misaligned ragged tables. The B1–B7 and finding pins use `parsePastedPattern` only, and are red on their literal outputs.
  - `pastedPatternFlattened` 9 (the changed owner, beanie, four-column, ragged and citation cases, and new limits).
  - `pastedPattern` 4 (F1, D2, F6, front-matter-heading).
  - `pastedPatternLossless` 5.
  - The screen "move empties a section" case: red under M25, the old `PastePatternScreen` line.
- **Regression guards, green at `b75f4f6`, each with the mutation that turns it red:**
  - "has every input the suite names": liveness only. It is red if a fixture is removed.
  - finding 5 (`new-M08`, empty headings): M24, every empty heading goes to notes (2 red).
  - the retention walk: raw paste passed as notes (1 red).

**Mutation self-check** (each on the committed tree, then restored and the tree confirmed clean):

| # | Mutation | Red |
|---|---|---|
| M1 | closers dropped instead of notes | 6 |
| M2 | a notes-block line dropped | 7 |
| M3 | front-zone prose dropped | 10 |
| M4 | an empty heading left unplaced | 3 — **double-defended** by the final sweep, which puts the line in notes. Lossless still holds, but the output changes. |
| M4b | M4 and no final sweep | 16 |
| M5 | any short cell is an abbreviation key | 1 |
| M6 | a heading-written line may be an abbreviation key | 1 (green on the first pass; closed by the `**HEAD**` case) |
| M7 | no sequence rule | 2 (green on the first pass; closed by the gap and repeat cases) |
| M8 | a rival reading never stops a row | 4 |
| M9 | the last row composed through every column | 4 |
| M10 | resync after an irregular row | 1 |
| M11 / M12 / M13 | url may hold a space / image host matched anywhere / image count up to 5 digits | 1 / 1 / 1 |
| M14 | the citation instruction test reads the raw label (B7) | 1 |
| M15 / M15b | a citation drops a whole line after real text / any source-link label drops it | 2 / 1 (M15b green on the first pass; closed) |
| M16 | no round-label join | 1 |
| M17 / M18 | opener sentences not passed over / an unpunctuated pleasantry-led line is an opener | 10 / 2 |
| M19b | every blank line scans ahead (the B6 class) | 3 |
| M21 / M22 / M23b | any short cell is a header cell / a keyword-led heading is notes over steps / no notes headings | 1 / 3 / 28 |
| M25 | the "Keeping" line ignores emptied sections | 1 |
| retention | raw paste stored as notes | 1 |

The re-verify's text-losing survivors (MU18, MU21, MU22: held prose and held notes dropped) target machinery this loop deleted. Their equivalents in the new structure are M1–M4b, all red.

**Not red, disclosed:**
- **M19**: the next-content look-ahead scanning instead of reading the precomputed index. This is an *equivalent* mutation: each scan only skips the non-content run after one unit, and those runs are disjoint, so the scan stays linear. M19b, the real B6 class, is red.
- **M20**: table chains not memoised. The mutant costs 330–355 ms against 12–37 ms live on the rival-chain shape, but it stays bounded, because a table cannot exceed 999 rows (round numbers are 1–3 digits). No asymptotic test can see it, and an absolute-time assertion would be flaky. It is recorded here as a constant-factor defence.

**Parser size:** `src/domain/patterns/pastedPattern.ts` went from 1 453 lines at `b75f4f6` to 1 669 now. Code lines (not comment or blank) went from 1 075 to 1 160. The keyword lists are now wrapped, several per line. Growth comes from the disposition API, the citation cut, and the table's strict chunking with its memoised rival chains. The deleted machinery is listed above.

**Your calls, for the owner** (each pinned):
1. A heading with nothing under it becomes notes before the first step, and a step at the end of the section before it after that (`Part 2: Spots` over sub-parts, `Hide the tail inside`).
2. `### Round 1` over one line becomes the one step `Round 1: <line>`.
3. A table's last row is composed through its count only. Its notes cell becomes its own line (a step, or a heading if it looks like one).
4. After an irregular table row, the rest of the table is kept cell by cell, never resynced.
5. A table whose cells are, cell for cell, a complete regular table is read as one, even when the truth had missing cells. No rule can tell the two apart.
6. The `Pattern:` / `Title:` label before the title is dropped as a fourth named reason, `title-label`. The brief named three reasons; keeping the label would have changed a pinned markdown expectation outside decisions 5 and 6.
7. A generic heading (`Instructions`, `Pattern`) is now a section name (decision 6). The generic list is gone.
8. Title choice: only *punctuated* pleasantry-led lines are skipped as openers, so `Here's your bee pattern` (unpunctuated) would be taken as the title.
9. `Keyword: value` lines are notes before the first section and steps inside one (decision 6).
10. Owner decision 5 expanded the opener list with `great`, `okay`, `ok`, `below is/are`, `no problem`, `here you go`, `I've`, `I'll` (routing only).

**Known limits.**
- A pleasantry-led *first* line that carries real text (`Sure! Here's the pattern: Rnd 1: 6 sc…`) goes to the notes whole. It is not lost, but it is not a step.
- A table's last notes cell that looks like a heading becomes a section when steps follow it.
- A count-first table (`Round / Sts / Instructions`) is kept cell by cell.
- The ragged ambiguity in limit 5 above.
- A flattened paste with no signal still uses the markdown blank-line rule.
- How real clipboards emit empty cells, pills on list items, and 300-step pastes are device questions D-1 to D-3.

## Fix loop 1 (commits `012c3a9`, `35617dd`, `a78eb9d`, `c2ae4b2`): the owner's real paste, and the verify of `cd6e9e8`

> Superseded in part by fix loop 2 above: the pleasantry drops (rule 7), held prose (rule 6), the ` | ` ragged rows (rule 1) and the five-section expectation no longer hold.

**Why.** The owner's iPhone check at `cd6e9e8` failed: a real ChatGPT answer, selected and copied, "didnt read it well at all" (https://github.com/ciaran-slow/MellowMaker/issues/93#issuecomment-7251576532). That clipboard shape is not markdown, and no fixture had it. In parallel the verify of `cd6e9e8` (https://github.com/ciaran-slow/MellowMaker/pull/96#pullrequestreview-6101687824) found four parser blockers. Both are fixed here, under one rule: **never lose pasted text silently; an ambiguous line stays visible as a step or in the notes.**

**The owner's paste now reads as** (pinned exactly in `tests/pastedPatternFlattened.test.ts`; the paste is committed byte for byte as `tests/fixtures/pasted/chatgpt-select-copy-pokeball.txt`):

- Title `Poké Ball Pattern`.
- Sections: `Red section` (Rounds 1–10 from the table), `Black middle band` (`Change to black yarn.` + Rounds 11–12), `White section` (`Change to white yarn.`, Rounds 13–22, the stuffing line, Round 23, fasten off), `Part 2: The Poké Ball button` (8 steps, list numbers stripped), `Part 3: Assembly` (4 steps).
- Notes: the intro (after its pleasantry sentence), `Beginner friendly`, `US crochet terminology`, what you'll need, the abbreviations as `MR — Magic ring` lines, `Part 1: The Poké Ball` with its intro sentence, and the closing matter.
- Dropped: only the citation lines, the stray image count `10`, the table header cells, and the sentence `Here's a simple beginner-friendly Poké Ball pattern!`. A word-level test proves nothing else is missing.

**Rules added** (all in `src/domain/patterns/pastedPattern.ts`, still pure, never throws, caps unchanged; architecture §9.4 updated):

1. **Flattened tables.** A `Round`/`Row` header then one cell per line: each row is ONE step, `<header> <n>: <instruction> (<count>)`, extra columns after ` — `, a range kept as one step. A row must be the next round in sequence. A row whose cells do not fit (missing count, table cut short) keeps every cell joined by ` | ` and never borrows the next line. Markdown `| Round | … |` tables use the same composition. `Abbreviation`/`Meaning` tables go to notes.
2. **Flattened mode.** Only when the paste carries a signal (citation line, flattened table, indented `•`, spaced/tabbed list number) may a short bare line be a heading without a blank line before it. Markdown keeps its blank-line rule.
3. **Citation noise**, exactly: a whole line `<label> (<url>)`, url without spaces, host `images.openai.com` or carrying `utm_source=chatgpt.com`, label with no round label and no sentence break; plus a bare 1–3 digit line right after one.
4. **List numbers**: `1<tab>`, and an indented `1` + two or more spaces, are list markup; non-breaking spaces read as spaces.
5. **`Part N: …` / `Section N: …`** is a part with or without a blank line before it.
6. **A part with no steps of its own is never dropped** (B2). Its prose is held until its first step. If another heading comes first: before any step, it becomes the title if there is none, otherwise it and its prose go to notes; after a step, both stay as steps at the end of the part before.
7. **Pleasantries** (B1): dropped only before the pattern starts (leading sentences only, the rest of the line kept) and after the last step; never a list item, never between steps, never under a notes heading.
8. **Notes blocks** (B3): a labelled round is always a step and ends the block; a blank after a list ends it unless the list goes on; a keyword heading directly over a round (`Yarn A`, `Size small`) is a part; `Finished result` opens closing notes.
9. **Colon lead-ins**: a colon line that opens with a stitch verb (`Using white yarn:`), or comes straight under a part with no step yet (`## Body` / `Yellow yarn:`), is a step. A bold-whole sentence ending `.!?` is a step. A line that names nothing (`:`, `🐝:`) is never a heading.
10. **Front zone**: a numbered list is steps (a bulleted one stays notes, so F5 is still `no-steps`); `Rnd 1 (6 sts):` is a label; `1. **Head**` is a part.
11. **Repeat markers kept**: `** … **` brackets (spaces inside) and a leading `* ` with another `*` later in the line.
12. **Openers added**: inc, dec, change, switch, add, close, fill, leave, skip, sk, pull, tie, continue, position, secure, thread, pin, glue. **Front-matter keywords added**: what you'll need, tip/my tip/pro tip/top tip, terms, terminology.
13. **B4**: the trailing `[!.]+$` strip is a character loop. Every other end-anchored pattern was checked; `withoutTrailingColon` was rewritten the same way. No new unbounded backtracking.

**Screen** (`usePatternPaste.ts`, `PastePatternScreen.tsx`, `patternPasteLabels.ts`): the "Found …" line now changes to a live "Keeping 3 sections and 13 steps." once a step is removed (verify finding 5). The announcement is unchanged. Not taken, and why:
- *Unconfirmed step edit or rename discarded by Save* (finding 6): the row is the editor's shared `PatternStepEditorRow`, and the pattern editor behaves the same way. Lifting its draft state is a cross-screen change, out of scope for a parser fix loop. Recommend a follow-up issue covering both screens.
- *Double tap on a failing save writes twice* (finding 7): each attempt is one transaction that rolls back, and the error shows once. Left as is.
- *Quadratic `canMoveDraftStep` per render* (finding 8): bounded by the 300-step cap and unmeasured on a device. Left as is; the 300-step typing check is a device question.

**New tests, base-branch classification** (new source reverted to `cd6e9e8` over the new tests):

- **Falsifiers, red at `cd6e9e8`, green now (49):** 14 in `pastedPatternFlattened.test.ts` (the owner paste's exact output and its word-level loss check, the six flattened samples, five flattened negatives, the citation drop); 33 in `pastedPatternLossless.test.ts` (B1 ×4, B2 ×10, B3 ×8, front zone ×4, the repeat-marker case, V13, V14, V17, the four quadratic timing shapes); the "Keeping" screen line; the `pasteKeepingLabel` copy.
- **Regression guards, green at `cd6e9e8` (35), each with the mutation that turns it red:**

| Guard | Mutation (red count) |
|---|---|
| S1: a second paste in one session saves (`patternsNavigation`) | M1 `review()` stops re-arming the double-tap ref (1) |
| D1 blank step refused / D2 section name trimmed (`pastedPatternDraft`) | M2 skip step validation (1) / M3 save the untrimmed name (1) |
| V5 | M4 `Keyword: value` never recognised (1) |
| V7 / V8 / V9 | M5 bare heading ≤40 words (3) / M6 colon heading ≤50 words (3) / M7 bare heading may end in punctuation (2) |
| V10 | M8 keyword heading never opens notes (25) |
| V11 / V12 | M9 title from a list item (1) / M10 title ≤80 words (1) |
| V15 (`Scarf for Sam`) | M11 the phrase match loses its word boundary (8) |
| V16 | M12 `__…__` not stripped (1) |
| citation: a whole line linking any other site kept / a round with a link / a sentence with a link / a number after a real line | M13 any url is a citation (1) / M14 (1) / M15 (1) / M16 any bare number dropped (2) |
| a markdown paste still needs a blank before a heading | M17 the flattened relaxation applies to markdown (4) |
| the leading opener and trailing closers still drop | M18 closers kept (5) / M19 openers kept (8) |
| F5-shape tips stay no-steps | M21 front-zone bullets become steps (4) |
| bold still stripped / a non-round markdown table left as written | M22 (10) / M23 (1) |
| 13 timing shapes that were already fast at `cd6e9e8` | **none of mine** — M46 (restore the quadratic strip) reds the other 4 shapes. These 13 guard the new scans (table, citation, pleasantry, pipe, bullet paths) against a future quadratic one; they are unfalsified by any mutation run here, disclosed as such |
| the fixture is byte for byte | M45 re-space the bullets in the fixture (1) |

Mutations of the new code's own guards, all red: M20 pleasantries dropped everywhere (3), M24 missing-count anchor check (1), M25 count column accepts anything (1), M27 closing block ends like front matter (1), M28 empty step-zone heading dropped (1), M29 no title promotion (1), M30 colon lead-in displaces the part (1), M31 opener colon line is a heading (1), M32 blank after a list keeps the block (1), M33 labelled round keeps the block (3), M34 keyword over rounds not a part (2), M35 empty name allowed (1), M36 bold sentence is a heading (1), M37 numbered bold part not a heading (1), M38 count before colon not a label (1), M39 leading `* ` read as a bullet (1), M40 front-zone numbered list stays notes (1), M41 spaced list number needs no indent (2), M42 tab number not read (1), M43 wide spaces not normalised (2), M44 the screen always shows the parse line (1), M47 a glossary meaning may be a labelled round (1).

**Survivors found and closed during the self-check.** M13, M31 and M36 were green on the first pass. M13's fixture never reached the host rule (its link was not `(http…` at the line's end), so a reaching fixture was added. M31 and M36 were **double-defended**: the colon lead-in under a fresh part and the retire-to-previous rule each produce the same output. Fixtures between steps were added, where only the mutated rule decides. A guard on the glossary meaning cell (`!isPartHeading`) stayed green because the abbreviation cell's colon and length check always fires first. It was removed as redundant, and the round-label meaning guard is pinned instead (M47).

**Verify pastes.** The verify saved its outputs but not its inputs. Its pastes are rebuilt from the review's quoted text and recorded outputs in `tests/support/pastedPatternVerifyPastes.ts`. B1: `V_SCRUNCHIE` kept 2 of 8 steps at `cd6e9e8`, now 8 of 8. `V_SHAWL_NOTES` notes went from `Notes` to the full three lines. B2: `V_BEE_COLOUR_LEADINS` lost `Body` and `Wings (Make 2)`; both are now section names. `V_OCTOPUS` had no title; it is now `Tiny Octopus`. B3: `V_BUNNY` was `no-steps`; it now has 4 steps. `V_YARN_PARTS`, `V_SIZE_PARTS` and `V_UK_ROWS` were `no-steps` and now parse. B4: `'# ' + '!'.repeat(99_997) + 'a'` took 15.7 s and now completes under the 1.5 s bound, as do three sibling shapes.

**Your call, for the owner to confirm** (pinned; each is lossless):

1. A flattened table row reads `Round 1: 6 SC into MR (6)`: the header cell, the number, the instruction, then the count in brackets. This is the build's reading of decision 3, since a table has no written label to keep.
2. The button part is named `Part 2: The Poké Ball button` as written; the assembly part is `Part 3: Assembly`.
3. `Using white yarn:` is a step, kept as written with its colon.
4. The button part's two commentary sentences (`This is the little circle…`, `This creates a white button…`) are steps.
5. `Part 1: The Poké Ball` and its intro sentence go to the notes, because it has no steps of its own.
6. The intro line's first sentence (`Here's a simple beginner-friendly Poké Ball pattern!`) is dropped as a pleasantry. The rest of the line is kept in the notes.
7. A further table column follows ` — ` (`… (6) — Yellow yarn`), and a `—` cell is left out.
8. A ragged row reads `Round 2 | Inc around`.
9. A heading left with no steps after the first step becomes a step at the end of the part before it, not of the part after it.
10. `1. **Head**` is named `Head`, with the list number stripped. `**1. Head**` stays `1. Head`, as written.
11. The "Found" line becomes "Keeping N steps." after a removal.

**Known limits, not fixed.**
- A flattened paste with no signal (no table, citation, indented `•` or spaced number) is read by the markdown rules. In that case a heading needs a blank line before it.
- In markdown, a bare double-spaced line no opener knows (`Mark the centre front`) is still read as a part heading. It is visible and can be renamed, but the following round lands under it.
- An abbreviation table followed by a short heading and then a non-round line (`Body` / `6 sc in MR`) would read that pair as an abbreviation.


## Original build (at `cd6e9e8`): keyboard, tests and gates

### Keyboard, and a paste taller than the viewport

The screen renders inside `Screen`, so #84's one rule applies with no second copy. The new problem is that a whole pattern is far taller than a phone screen. An uncapped multiline field would grow to thousands of points. The growth report would then scroll the screen after the caret, the field's top and the **Review pattern** button would be off-screen, and the button would sit under the keyboard. So the paste field passes `maxVisibleLines={10}`:

- The field's box stops at 10 body lines plus its bottom line (`maxHeight` 264), and the text scrolls inside the field.
- `CraftTextField` clamps its growth report at the cap. Past the cap the caret no longer moves down the screen, so the screen must not follow. A paste that jumps past the cap in one event reports only the box's growth up to the cap.
- Every other field is unchanged: no cap, and a regression guard pins that.
- Known bound: whether iOS's `contentSize` includes the bottom padding is unknowable here (the #81 note), so the last report before the cap can be off by at most one 24pt line.
- On Android it is **unknown** whether a capped `EditText` inside a `ScrollView` scrolls itself before the outer view takes the gesture. Android script step 12 settles it.

### Tests and gates

Run on this machine after the last edit, against `67d1803`:

- `npm run typecheck`: pass.
- `npm run lint` (ESLint and the architecture boundary script): pass.
- `npx jest --ci --runInBand`: **79 suites, 1077 tests, all pass.** The known `PatternViewerScreen` flake (#92) did not fire.

No simulator, emulator or device exists here, and no device result is claimed. The device checks are below.

**Samples (plan §6.1), pinned literally.** All six samples match the plan's expected output exactly: title, notes, sections, and every step string. Naive line-per-step split against parsed result:

| Sample | Naive lines | Parsed steps |
|---|---|---|
| F1 | 35 | 14 |
| F2 | 6 | 4 |
| F3 | 9 | 8 |
| F4 | 14 | 9 |
| F5 | 5 | 0 (`no-steps`) |
| F6 | 11 | 5 |

Every plan negative fixture has a test:

- single `*` kept;
- F5 front-zone prose stays front matter;
- `Stuff firmly.` stays a step;
- `Eyes (make 2)` is a part;
- `Assembly` is a part;
- a step-opener line after a blank stays a step;
- no title for a round first line or a `Materials:` first line;
- `enjoy` mid-line is kept;
- the robustness block: empty and whitespace; 100 001 chars refused with a `String.prototype.split` spy proving no scan; exactly 100 000 chars parses; emoji-only; RTL prose; an RTL instruction; `\r\n` and `\r`; NUL and lone surrogates; 301 steps; 31 sections; 500 seeded random strings.

**Base-branch classification** (the new tests run over `67d1803`'s `src/`, with the new modules removed):

- **Falsifiers, red on base:** every case in the five new files: `pastedPattern.test.ts` (41), `pastedPatternDraft.test.ts` (15), `PastePatternScreen.test.tsx` (24), `pastedPatternRetention.test.tsx` (1), `patternPasteLabels.test.ts` (2). They are red because the modules are missing; the mutation table below is the substantive falsification. Also red on base:
  - `repositories.test.ts` › `createPatternWithSections (issue #93)`: 6 of 7;
  - `keyboardAvoidance.test.tsx`: "covers the pattern paste screen", the three cap cases, and the existing multiline-set case, which this diff extends;
  - `backControlConvention.test.ts`: two existing "list is live" cases, red until the screen exists;
  - `systemBackNavigation.test.tsx` › "paste a pattern → the New pattern form";
  - `offlineColdStart.test.tsx` › "creates a pattern from a paste with no network";
  - `PatternEditorScreen.test.tsx` › "on /patterns/new opens the paste screen";
  - `patternsNavigation.test.tsx` › `paste a pattern (issue #93)`: all 4.
- **Regression guards, green on base**, each with the mutation that turns it red (all run, all red):
  - `repositories` › "leaves createPattern writing one 'Steps' section through the same path": M32, the delegate's section title changed.
  - `keyboardAvoidance` › "leaves an uncapped field growing without limit": M33, a cap applied by default.
  - `PatternEditorScreen` › "is not offered on an existing pattern's editor": M34, a Paste button added to the edit form.

**Owner-decision pins:** D1 (F3 `R4-6` and F6 `Rows 3–40` are one step each), D2 (F1 notes literal, F2 notes), D3 (F1 Body steps 1, 4 and 6, F2 step 1), D4 (entry on create mode only, absent in edit mode).

**Mutation self-check.** Every mutation was run on the committed tree, and every one went red for the named reason. The tree was restored and confirmed clean.

| # | Mutation | Red test(s) |
|---|---|---|
| M1 | drop the double-tap guard | writes once when Save is pressed twice |
| M2 | no reset on save | happy path "empty paste again"; router "next visit is empty" |
| M3 | raw paste passed as `notes` | retention walk (sentinel found) |
| M4 / M5 | Discard keeps raw / Edit pasted text clears raw | their screen cases |
| M6 / M6b / M6c | rename-time section validation off / `toCreateInput` section validation off / both | screen blank-name case / draft blank-name case / screen case |
| M7 | keep emptied sections | drops a section; every step removed |
| M8 | strip single `*` | F1; single-asterisk fixture |
| M9 | no ` - ` label terminator | front-zone ` - ` round fixture |
| M10 | front-zone prose becomes steps | F5 ×2; D2; front-matter fixture |
| M11 | no `(make N)` digit exception | F4 ×2; Eyes fixture |
| M12 | step opener may be a bare heading | "Stuff the head firmly" fixture |
| M13 | chatty not start-anchored | `enjoy` mid-line |
| M14 | too-long checked after scanning | split-spy case |
| M15 / M16 | step / section cap not refused | 301 steps / 31 sections |
| M17 | keep empty parts | drops an empty part; random-input invariant |
| M18 | a bold whole round is a heading | bold-round fixture |
| M19 / M20 | no empty-sections refusal / no transaction | refusal case / all three rollback cases |
| M21 | growth report not clamped | two cap cases |
| M22 | back goes to `/patterns` | screen, system-back and router back cases |
| M25 / M26 / M26b | review / save / rename attempt not bumped | repeat-announcement cases (iOS, and Android remount for review) |
| M27 | ordinals restart per section | "Step 10 of 14" label |
| M28 | move controls always enabled | boundary disabled-and-inert case |
| M30 | failed save drops the draft | failed-save case |
| M31 | reset on focus (an added mechanism) | router abandoned-draft case |
| M32–M36 | the three guards above, D2 notes off, D3 list numbers kept | their cases |

**Double defence, disclosed.** "A blank section name is never saved" is upheld by two mechanisms: rename-time `validateSectionTitle` in the screen, and `toCreateInput`'s check at Save. Each single-point mutation (M6, M6b) is red on its own surface's test. With both off (M6c), the screen test is red because the rename alert is missing (a structural pin). The outcome "nothing with an empty title is written" is pinned at the `toCreateInput` level only. The schema has no floor here (plan probe rows D and E).
