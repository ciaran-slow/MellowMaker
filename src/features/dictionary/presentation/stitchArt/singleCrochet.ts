import type {
  DiagramElement,
  StitchDiagramSet,
} from '@/features/dictionary/presentation/stitchDiagram';

/**
 * Single crochet's five step diagrams, authored to
 * `docs/stitch-diagram-language.md` (issue #80).
 *
 * Original geometry drawn for this repository from the five authored
 * sentences. Nothing here is traced or copied from any diagram, photograph,
 * video frame, or the owner's style-reference image, and no third-party,
 * public-domain, commissioned or AI-generated artwork entered it.
 *
 * The shapes are built by small generators — one hook, one loop ring, one
 * chain link, one post, one arrow head — so every step draws them identically;
 * the coordinates they emit are rounded to half a unit. This file is the
 * artifact `npm run measure:art` gzips against the per-stitch budget, so the
 * generators count against it too.
 */

type Pt = readonly [number, number];

const q = (n: number) => Math.round(n * 2) / 2;
const f = ([x, y]: Pt) => `${q(x)} ${q(y)}`;
const rad = (deg: number) => (deg * Math.PI) / 180;

/* ---------------------------------------------------------------- hook --- */

/** Every hook lies on one 30° axis: tip down-left, handle up-right. */
const U: Pt = [Math.cos(rad(30)), -Math.sin(rad(30))];
const V: Pt = [Math.sin(rad(30)), Math.cos(rad(30))];

/** A point `s` along the shaft from the tip and `n` below it. */
const at = (tip: Pt, s: number, n: number): Pt => [
  tip[0] + s * U[0] + n * V[0],
  tip[1] + s * U[1] + n * V[1],
];

const local = (tip: Pt, cmds: readonly (string | Pt)[]) =>
  cmds.map((c) => (typeof c === 'string' ? c : f(at(tip, c[0], c[1])))).join(' ');

const GRIP = 70;
const HANDLE = 102;

/**
 * The hook: a rounded nose and a barb that returns toward the handle, leaving
 * an open throat; a plain shaft; a flattened thumb rest; the handle end. The
 * shaft is broken wherever a strand passes in front of it (`gaps`, as
 * distances along the shaft), which is what makes a loop read as *round* it.
 */
function hook(tip: Pt, gaps: readonly Pt[] = []): string {
  const NOSE_END = 6;
  const parts = [
    local(tip, [
      'M', [11, 9], 'C', [5.5, 11.5], [-4, 11.5], [-4.5, 5.5],
      'C', [-5, 0.5], [-1.5, -0.5], [NOSE_END, 0],
    ]),
  ];
  // The shaft runs from the nose to the thumb rest, skipping each gap; gaps
  // that overlap simply merge.
  let from = NOSE_END;
  for (const [a, b] of [...gaps, [GRIP, GRIP] as Pt]) {
    if (a > from) {
      parts.push(
        from === NOSE_END
          ? local(tip, ['L', [a, 0]])
          : local(tip, ['M', [from, 0], 'L', [a, 0]]),
      );
    }
    from = Math.max(from, b);
  }
  const g = GRIP + 4;
  const e = GRIP + 18;
  parts.push(
    local(tip, [
      'M', [g, -4], 'L', [e, -4], 'Q', [e + 4, -4], [e + 4, 0], 'Q', [e + 4, 4], [e, 4],
      'L', [g, 4], 'Q', [GRIP, 4], [GRIP, 0], 'Q', [GRIP, -4], [g, -4], 'Z',
      'M', [e + 4, 0], 'L', [HANDLE, 0],
    ]),
  );
  return parts.join(' ');
}

/* --------------------------------------------------------------- loops --- */

/** A loop's ring round the shaft: half-length along it, half-height across. */
const RING_A = 7.5;
const RING_B = 13;
/** The shaft is broken this far either side of a strand crossing in front. */
const GAP = 6.5;

/** The ring of a loop sitting on the shaft at `s`, as one closed ellipse. */
function ring(tip: Pt, s: number): string {
  const k = 0.5523;
  const p = (ds: number, dn: number) => at(tip, s + ds, dn);
  const A = RING_A;
  const B = RING_B;
  return [
    `M ${f(p(-A, 0))}`,
    `C ${f(p(-A, -k * B))} ${f(p(-k * A, -B))} ${f(p(0, -B))}`,
    `C ${f(p(k * A, -B))} ${f(p(A, -k * B))} ${f(p(A, 0))}`,
    `C ${f(p(A, k * B))} ${f(p(k * A, B))} ${f(p(0, B))}`,
    `C ${f(p(-k * A, B))} ${f(p(-A, k * B))} ${f(p(-A, 0))} Z`,
  ].join(' ');
}

/** The shaft gap for a ring at `s`: its tip-side half passes in front. */
const ringGap = (s: number): Pt => [s - RING_A - GAP, s - RING_A + GAP];

/** A strand through `pts` (Catmull-Rom, written as cubic Béziers). */
function strand(pts: readonly Pt[]): string {
  const out = [`M ${f(pts[0]!)}`];
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const p0 = pts[i - 1] ?? pts[i]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[i + 2] ?? p2;
    const c1: Pt = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2: Pt = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    out.push(`C ${f(c1)} ${f(c2)} ${f(p2)}`);
  }
  return out.join(' ');
}

/* -------------------------------------------------------------- fabric --- */

/**
 * One chain link from its pointed end `a` to its rounded end `b`, `h` either
 * side of the line between them. Every link in the fabric is this one shape.
 */
function linkAlong(a: Pt, b: Pt, h: number): string {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const u: Pt = [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  const p = (t: number, w: number): Pt => [
    a[0] + u[0] * t * len - u[1] * w,
    a[1] + u[1] * t * len + u[0] * w,
  ];
  return `M ${f(a)} C ${f(p(0.31, -h))} ${f(p(1, -h - 1))} ${f(b)} C ${f(p(1, h + 1))} ${f(p(0.31, h))} ${f(a)} Z`;
}

/** A link lying on its side along a row: pointed at the left. */
const link = (cx: number, cy: number, h = 6) =>
  linkAlong([cx - 17, cy], [cx + 15, cy], h);

/** A single-crochet post: two strands leaning from one top link to the next. */
function post(cx: number, top: number, h: number): string {
  return `M ${f([cx - 3, top + 6])} Q ${f([cx - 5, top + h * 0.55])} ${f([cx - 8, top + h - 3])} M ${f([cx + 7, top + 6])} Q ${f([cx + 5, top + h * 0.55])} ${f([cx + 2, top + h - 3])}`;
}

const COLUMNS = [50, 80, 110, 140, 170];
const BELOW = 102;
const ABOVE = 78;

/** A finished single crochet standing on the row below at `cx`. */
const stitch = (cx: number) => `${post(cx, ABOVE, BELOW - ABOVE)} ${link(cx, ABOVE)}`;

const ROW = [
  ...COLUMNS.map((cx) => post(cx, BELOW, 24)),
  ...COLUMNS.map((cx) => link(cx - 4, BELOW + 24, 5)),
  ...COLUMNS.filter((cx) => cx !== 110).map((cx) => link(cx, BELOW)),
].join(' ');

/* ------------------------------------------------------------- arrows --- */

/** A closed, filled head at `p` pointing along `dir` (degrees). */
function head(p: Pt, dir: number): string {
  const L = 8;
  const W = 4.5;
  const u: Pt = [Math.cos(rad(dir)), Math.sin(rad(dir))];
  const n: Pt = [-u[1], u[0]];
  const tip: Pt = [p[0] + u[0] * L * 0.6, p[1] + u[1] * L * 0.6];
  const back: Pt = [p[0] - u[0] * L * 0.4, p[1] - u[1] * L * 0.4];
  return `M ${f(tip)} L ${f([back[0] + n[0] * W, back[1] + n[1] * W])} L ${f([back[0] - n[0] * W, back[1] - n[1] * W])} Z`;
}

/* ----------------------------------------------------------- the steps --- */

/** The working position: the hook held above the row, throat over the next stitch. */
const TIP: Pt = [80, 59];
/** At the end of the row the hook has travelled to the leftmost stitch. */
const END: Pt = [36, 59];
/** Where each loop sits along the shaft: the newer loop nearer the throat. */
const NEW = 30;
const OLD = 54;
/** Where the yarn-over crosses the shaft, between the throat and the loops. */
const WRAP = 12;
/** At the end of the row the loop rides a little higher, above the chain. */
const LAST = 38;
const wrapGap: Pt = [WRAP - GAP, WRAP + GAP];

const ringFoot = (tip: Pt, s: number) => at(tip, s, RING_B);
const ringTop = (tip: Pt, s: number) => at(tip, s, -RING_B);
/** The cut end of the working yarn, running back to the ball. */
const BALL: Pt = [44, 22];

const elements: Record<string, DiagramElement> = {
  row: { kind: 'fabric', d: ROW },
  next: { kind: 'fabric', d: link(110, BELOW) },
  made: { kind: 'fabric', d: `${stitch(140)} ${stitch(170)}` },
  done: { kind: 'fabric', d: stitch(110) },
  rest: { kind: 'fabric', d: `${stitch(50)} ${stitch(80)}` },
  chain: { kind: 'fabric', d: linkAlong([56, 72], [72, 51], 5.5) },

  // 1. "Insert the hook front to back under both top loops of the next stitch."
  //    The working loop on the hook; the arrow goes into the next stitch, and
  //    numeral 1 marks that stitch's pair of top loops.
  hookOne: { kind: 'hook', d: hook(TIP, [ringGap(OLD)]) },
  legOld: { kind: 'yarn', d: strand([ringFoot(TIP, OLD), [131, 64]]) },
  ringOld: { kind: 'yarn', d: ring(TIP, OLD) },
  ballOld: {
    kind: 'yarn',
    d: strand([ringTop(TIP, OLD), [98, 13], [70, 16], BALL]),
    shading: 'M 92 13.5 C 84 13 76 14 70 16',
  },
  insert: {
    kind: 'arrow',
    shaft: 'M 86 72 C 90 84 98 90 104 94',
    head: head([107, 96], 35),
  },
  topLoops: { kind: 'label', text: '1', x: 17, y: 90, leader: 'M 24 87 L 70 87 L 99 101' },

  // 2. "Yarn over and draw a loop back through the stitch, leaving two loops
  //    on the hook." A second loop drawn up out of the stitch; the arrows show
  //    the wrap round the hook and the draw back up; numerals 1 and 2.
  hookTwo: { kind: 'hook', d: hook(TIP, [ringGap(NEW), ringGap(OLD)]) },
  legNew: { kind: 'yarn', d: strand([ringFoot(TIP, NEW), [112, 72], [111, 88]]) },
  ringNew: { kind: 'yarn', d: ring(TIP, NEW) },
  ballNew: {
    kind: 'yarn',
    d: strand([ringTop(TIP, NEW), [74, 22], BALL]),
    shading: 'M 84 25.5 C 76 23 66 21.5 58 21',
  },
  pullUp: { kind: 'arrow', shaft: 'M 98 96 L 98 78', head: head([98, 74], -90) },
  yarnOver: {
    kind: 'arrow',
    shaft: 'M 71 51 C 61 54 60 66 65 72',
    head: head([68, 75], 50),
  },
  newLoop: { kind: 'label', text: '1', x: 17, y: 47, leader: 'M 24 44 L 93 44' },
  oldLoop: { kind: 'label', text: '2', x: 203, y: 52, leader: 'M 196 49 L 140 34' },

  // 3. "Yarn over again and draw through both loops on the hook." The working
  //    yarn wrapped into the throat; one arrow through both loops.
  hookThree: { kind: 'hook', d: hook(TIP, [wrapGap, ringGap(NEW), ringGap(OLD)]) },
  wrap: {
    kind: 'yarn',
    d: strand([BALL, [62, 30], at(TIP, WRAP, -9), at(TIP, WRAP - 1, 4), at(TIP, 5, 9)]),
  },
  through: {
    kind: 'arrow',
    shaft: local(TIP, ['M', [16, -21], 'L', [56, -21]]),
    head: head(at(TIP, 60, -21), -30),
  },

  // 4. "One loop remains, and the finished stitch stands a single loop tall."
  //    The stitch is complete, so it is fabric now; numeral 1 on the loop left.
  hookFour: { kind: 'hook', d: hook(TIP, [ringGap(NEW)]) },
  legLast: { kind: 'yarn', d: strand([ringFoot(TIP, NEW), [117, 70]]) },
  lastLoop: { kind: 'label', text: '1', x: 17, y: 47, leader: 'M 24 44 L 93 44' },

  // 5. "At the end of a row, chain one and turn before working the next row."
  //    The row is finished, the hook has reached its end, one chain stands on
  //    the last stitch, and the arrow turns the work.
  hookEnd: { kind: 'hook', d: hook(END, [ringGap(LAST)]) },
  ringEnd: { kind: 'yarn', d: ring(END, LAST) },
  ballEnd: { kind: 'yarn', d: strand([ringTop(END, LAST), [50, 17], [40, 13]]) },
  turn: {
    kind: 'arrow',
    shaft: 'M 178 50 C 182 34 166 24 150 24 C 136 24 124 32 124 44',
    head: head([124, 48], 95),
  },
};

export const SINGLE_CROCHET: StitchDiagramSet = {
  elements,
  steps: [
    {
      carried: [],
      introduced: ['row', 'made', 'next', 'legOld', 'ringOld', 'ballOld', 'hookOne', 'insert', 'topLoops'],
    },
    {
      carried: ['row', 'made', 'next', 'legOld', 'ringOld'],
      introduced: ['legNew', 'ringNew', 'ballNew', 'hookTwo', 'yarnOver', 'pullUp', 'newLoop', 'oldLoop'],
    },
    {
      carried: ['row', 'made', 'next', 'legOld', 'ringOld', 'legNew', 'ringNew'],
      introduced: ['wrap', 'hookThree', 'through'],
    },
    {
      carried: ['row', 'made', 'next', 'ringNew'],
      introduced: ['done', 'legLast', 'ballNew', 'hookFour', 'lastLoop'],
    },
    {
      carried: ['row', 'made', 'next', 'done'],
      introduced: ['rest', 'chain', 'ringEnd', 'ballEnd', 'hookEnd', 'turn'],
    },
  ],
};
