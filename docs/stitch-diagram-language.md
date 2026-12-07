# Stitch diagram language

The written contract every stitch step diagram in the dictionary is authored to.
Section 12's constants table is machine-compared against the exported constants
in `src/features/dictionary/presentation/stitchDiagram.ts` by
`tests/stitchDiagramLanguage.test.ts`, with literal expected values in the test
as well, so code drift, doc drift, or both drifting together are each red.

## 1. Purpose and status

Issue #80. The stitch detail screen shows one **still** line diagram under each
instruction sentence, in the visual language of a printed stitch guide: the row
below for orientation, a consistently drawn hook, yarn as an outlined
double-edged strand, numbered loops, and motion arrows for the yarn-over and the
pull-through.

This supersedes the issue #46 motion convention. The owner's device result on
2026-09-06 ([#46](https://github.com/ciaran-slow/MellowMaker/issues/46#issuecomment-5557126046))
found that the `strokeDashoffset` animation never ran in Expo Go and that its
geometry fell short of the bar; the owner decided on static, high-clarity
diagrams authored in-house to this document. Nothing in the language animates,
fades, or is scheduled.

The diagrams are **decorative to assistive technology** — the sentence above
each one carries the content — and sit **below** the sentence so a large system
text size never squeezes the instruction.

Status: prototype. Only Single crochet is authored, and the owner judges it on
the phone before any other stitch is drawn
(`docs/runbooks/deferred-smokes/080-issue-80.md`).

## 2. Canvas

Every diagram is drawn in `viewBox="0 0 220 140"` and rendered at
`width: 100%`, `maxWidth: 320`, aspect ratio 220:140. What one unit is worth
comes from committed constants, not from a remembered device:

| Contributor | Value | Source |
|---|---|---|
| Frame width | 390 | `tests/StitchDetailScreen.test.tsx` (the fixture `SafeAreaProvider` frame) |
| Screen horizontal padding | 16 + 16 | `src/ui/components/screenLayout.ts` → `tokens.spacing["4"]` |
| `max-w-screen-sm` on the content column | 640 | Tailwind default; never binds at 390 |
| Step card `p-4` | 16 + 16 | `StitchDetailScreen.tsx` |
| Diagram `maxWidth` | 320 | `DIAGRAM_MAX_WIDTH` |

`390 − 32 − 32 = 326 → min(326, 320) = 320pt`, so one unit renders at
`320 / 220 = 1.4545pt` and the diagram is **203.6pt** tall. On a 375-wide
SE-class frame, `375 − 64 = 311pt`, one unit is `1.4136pt`, and the diagram is
197.9pt tall. Every width in §4 is quoted at both scales.

**Safe area.** Nothing is painted within `DIAGRAM_SAFE_INSET = 6` units of the
viewBox edge. (Jest enforces the 6 units for centre-lines and the viewBox for paint;
Single crochet's paint comes no nearer than 6.125 units, measured by PR #87's
verify.) Inside it the canvas is split into three columns:

- the **drawing region**, `x ∈ [28, 192]`, `y ∈ [6, 134]` — fabric, hook, yarn
  and arrows, and nothing else;
- two **label gutters**, `x ∈ [6, 28]` and `x ∈ [192, 214]` — numerals only.

The gutters are card-white, which is what lets a numeral be held to the 4.5:1
text threshold against `#FFFFFF` with nothing behind it. A leader line runs from
the numeral into the drawing region to say what it names.

## 3. Roles and palette

Six roles, all token colours, measured with the repository's own
`contrastRatio`:

| Role | Token | vs `#FFFFFF` | vs `#F9F8F6` | Threshold |
|---|---|---|---|---|
| `fabric` (the row below, finished stitches) | `ink` `#26547C` | 7.95:1 | 7.49:1 | ≥3:1 non-text |
| `yarn` (strand casing and shading) | `pinkStrong` `#C15169` | 4.52:1 | 4.26:1 | ≥3:1 non-text |
| `hook` | `blueStrong` `#1080A6` | 4.51:1 | 4.25:1 | ≥3:1 non-text |
| `arrow` (shaft and filled head) | `tealStrong` `#048765` | 4.51:1 | 4.25:1 | ≥3:1 non-text |
| `label` (numeral and leader) | `ink` `#26547C` | 7.95:1 | 7.49:1 | **≥4.5:1 text** |
| `yarnCore` (the strand's knockout channel) | `surface` `#FFFFFF` | exempt | exempt | ≥3:1 **against its casing**: 4.52:1 |

`yarnCore` is the one deliberate, enumerated exemption from the card rule: it
only ever paints *inside* the `yarn` casing, on the identical centre-line, so it
is measured against that casing. The tempting alternative — a bright-pink core
inside a `pinkStrong` casing — is rejected on a measured number: `#FF6B8B`
against `#C15169` is **1.66:1**, at which the two 2.91pt strand edges smear into
the fill and the double-strand reading is lost. A bright-blue core inside the
hook (`#118AB2` against `#1080A6`, **1.14:1**) is rejected the same way.

**No bright accent enters the diagram.** On the white card the bright pink is
2.72:1, the bright teal 1.89:1 and the yellow 1.44:1 — all under the 3:1
non-text threshold, so none of them may draw a line a maker has to read.

## 4. Stroke weights

| Constant | Units | @390 frame | @375 frame |
|---|---|---|---|
| `FABRIC_STROKE_WIDTH` | 2.75 | 4.00pt | 3.89pt |
| `HOOK_STROKE_WIDTH` | 3.75 | 5.45pt | 5.30pt |
| `YARN_CASING_WIDTH` | 9.5 | 13.82pt | 13.43pt |
| `YARN_CORE_WIDTH` | 5.5 | 8.00pt | 7.78pt |
| *(visible casing edge)* | 2.0 | 2.91pt | 2.83pt |
| `YARN_SHADING_WIDTH` | 1.5 | 2.18pt | 2.12pt |
| `ARROW_STROKE_WIDTH` | 2.75 | 4.00pt | 3.89pt |
| `LABEL_LEADER_WIDTH` | 1.5 | 2.18pt | 2.12pt |
| `LABEL_FONT_SIZE` | 11 | 16.00pt | 15.55pt |

The thinnest line in the language renders at 2.18pt — roughly 6.5 physical
pixels at 3× — and the numeral at 16.00pt, matching `tokens.typography.body`.
Every stroke has round caps and round joins.

SVG text does not follow Dynamic Type: `fontSize` is in user units, so the
numeral scales with the diagram, not with the system text size. That is
acceptable because the numeral is not essential text — the sentence carries the
content, scales, and is what assistive technology reads — and it is checked by
the owner at the maximum Larger Text size.

## 5. The hook

One drawing of the hook, used in every step of every stitch:

- **Axis.** The shaft lies on a 30° axis: the **tip down and to the left**, the
  **handle up and to the right**, entering from the upper right. Every hook in
  every step uses the same angle and the same length, so a hook that moves
  between two steps visibly *slides* rather than changing shape.
- **Head.** A rounded nose at the tip, and a barb that curls round underneath
  and returns toward the handle, leaving an **open throat** between the barb and
  the shaft. The throat faces down and toward the handle — the side a yarn-over
  is caught on.
- **Shaft, thumb rest, handle.** A plain shaft; a flattened thumb rest drawn as
  a rounded rectangle on the shaft; then the handle end, which stays inside the
  drawing region.
- **Solid, never a ribbon.** The hook is one solid `blueStrong` line. The
  solid-tool / outlined-strand contrast is itself a legibility cue: a maker can
  tell tool from yarn at a glance.
- **Broken where a strand passes in front.** The shaft is drawn with a gap
  exactly where a strand crosses in front of it (the front of a loop, a
  yarn-over). Where a strand passes *behind* the shaft, the shaft is unbroken
  and is painted over the strand. That pairing — break in front, overpaint
  behind — is what makes a loop read as going *round* the hook.
- **Exactly one hook per step.**

Jest can check the hook's count, colour, width and bounds. It cannot check that
it looks like a hook: that is the owner's gate.

## 6. The yarn

- **One authored centre-line per strand**, painted three times on the identical
  `d`: the `pinkStrong` casing at 9.5 units, the `surface` knockout at 5.5 units,
  then the optional shading stroke. What the maker sees is two 2-unit (2.91pt)
  pink edges with a white channel between them.
- **Shading is optional**, is a separate short path painted *last* (so the
  knockout cannot erase it), runs inside the channel along one side of the
  strand to suggest its twist, and must lie within the strand's own bounding box
  expanded by `YARN_CASING_WIDTH / 2`.
- **A loop on the hook** is a closed ring — one ellipse round the shaft, 7.5
  units along it and 13 across — with the shaft broken where the ring's
  tip-side half passes in front. A loop's leg is a separate strand painted
  *before* its ring, ending on the ring's centre-line, so the ring covers the
  join cleanly.
- **Over and under.** A strand painted later crosses *over* an earlier one: its
  casing edges run unbroken across the earlier strand's channel. A strand that
  passes behind fabric or another strand **stops short with a small gap** — its
  round end says it continues out of sight.
- **The working yarn** runs from the newest loop back toward the upper left —
  toward the hand that holds it — and ends in a cut, rounded end.
- **A finished stitch becomes fabric.** Pink is the strand being worked right
  now. The moment a stitch is complete it is drawn in `fabric` ink, like the row
  below it.

## 7. Arrows

- A `shaft` (open path) and a `head` (closed path ending in `Z`, filled
  `tealStrong`, no stroke). The head is authored, never an SVG marker: marker
  support varies across `react-native-svg` platforms, and a closed triangle is
  plain data the conformance walk can check.
- The head is about three arrow-stroke widths long.
- Arrow uses: **insert** (where the hook goes in), **yarn-over** (the wrap round
  the hook), **pull-through** (through a stitch or through loops), and **turn**
  (the work turning at the end of a row).
- **At most 2 arrows per step.** Jest can count arrows; it cannot tell a
  yarn-over from a squiggle.

## 8. Labels

- Numerals **`1`–`9` only** — never words. A digit needs no translation; a word
  such as `yo` would open a localisation question the app has no layer for.
- `textAnchor="middle"`, `fontWeight="700"`, in a **gutter**, with an optional
  leader whose far end lands inside the drawing region.
- **At most 3 labels per step.** Numbering restarts at `1` each step and counts
  loops in the order the sentence names them, reading left to right.

## 9. The fabric / row-below convention

Every diagram shows the worked row below across the drawing region: each stitch
is a chain link lying on its side along the top (pointed at the left, rounded
at the right — the stitch's two top loops), with a two-strand post leaning down
to the row before it, whose links run along the bottom edge. The stitch being
worked is centred horizontally. Stitches already made in the current row stand
on the row below to the right of it, because the work travels right to left.

**Every step carries or introduces at least one `fabric` element** — a diagram
with no fabric has no orientation.

## 10. Continuity

A stitch exports one `elements` record (id → element) and, per step,
`{ carried, introduced }` lists of ids, painted in that order:

- every id in step *N*'s `carried` must have been on screen at step *N − 1*
  (in its `carried` or `introduced`) — so nothing materialises between two
  diagrams a maker reads as consecutive;
- **arrows and labels are step-local** — never carried — so step 3 cannot still
  show step 2's arrow and send the maker through the move twice; the strands,
  hook and fabric that an arrow acted on are carried;
- every element is referenced by at least one step: no dead art;
- each step continues from the previous step's result. Where the hook stays put
  it is drawn in the same place; where the work moves on (the end of a row) the
  same hook appears where the work now is.

## 11. What is machine-checked and what is not

| Checked by Jest | Not checked by Jest |
|---|---|
| canvas, bounds, region and gutter separation | whether the drawing is clear |
| the palette, roles, contrast and the knockout exemption | whether the hook looks like a hook |
| stroke widths and the constants in §12 | whether a loop reads as sitting on the hook |
| arrow, label and hook counts; numerals only | whether an arrow reads as the right move |
| path syntax, closed arrow heads, shading inside its strand | whether the set reads as a stitch |
| continuity, step-local arrows and labels, every step oriented | whether it matches a printed guide's clarity |

Every suite would stay green over five clear diagrams and five unintelligible
ones alike. The only test of quality is the owner's on-device gate.

The left column is checked **as constants and as art data, not as rendered**.
PR #87's verify changed `StitchStepDiagram` to hard-code another `viewBox`,
drop the container's `aspectRatio`, paint the hook at the fabric width and swap
the fabric and hook colours, and every suite stayed green. Pinning the renderer
to this document is #104's first item (`docs/runbooks/test-debt.md`).

## 12. Constants (machine-checked)

| Constant | Value |
|---|---|
| `DIAGRAM_VIEWBOX.width` | 220 |
| `DIAGRAM_VIEWBOX.height` | 140 |
| `DIAGRAM_MAX_WIDTH` | 320 |
| `DIAGRAM_SAFE_INSET` | 6 |
| `DRAWING_REGION.minX` | 28 |
| `DRAWING_REGION.maxX` | 192 |
| `DRAWING_REGION.minY` | 6 |
| `DRAWING_REGION.maxY` | 134 |
| `LABEL_GUTTERS[0].minX` | 6 |
| `LABEL_GUTTERS[0].maxX` | 28 |
| `LABEL_GUTTERS[1].minX` | 192 |
| `LABEL_GUTTERS[1].maxX` | 214 |
| `FABRIC_STROKE_WIDTH` | 2.75 |
| `HOOK_STROKE_WIDTH` | 3.75 |
| `YARN_CASING_WIDTH` | 9.5 |
| `YARN_CORE_WIDTH` | 5.5 |
| `YARN_SHADING_WIDTH` | 1.5 |
| `ARROW_STROKE_WIDTH` | 2.75 |
| `LABEL_LEADER_WIDTH` | 1.5 |
| `LABEL_FONT_SIZE` | 11 |
| `MAX_ARROWS_PER_STEP` | 2 |
| `MAX_LABELS_PER_STEP` | 3 |
