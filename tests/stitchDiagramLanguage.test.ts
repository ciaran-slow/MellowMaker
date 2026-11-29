/** @jest-environment node */

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import rawSeed from '@/data/seed/stitchSeed.json';
import { parseStitchSeedDocument } from '@/data/seed/stitchSeedDocument';
import { STITCH_DIAGRAMS } from '@/features/dictionary/presentation/stitchArt';
import {
  ARROW_STROKE_WIDTH,
  CARD_STROKE_ROLES,
  DIAGRAM_MAX_WIDTH,
  DIAGRAM_SAFE_INSET,
  DIAGRAM_VIEWBOX,
  DRAWING_REGION,
  FABRIC_STROKE_WIDTH,
  HOOK_STROKE_WIDTH,
  KNOCKOUT_ROLES,
  LABEL_FONT_SIZE,
  LABEL_GUTTERS,
  LABEL_LEADER_WIDTH,
  MAX_ARROWS_PER_STEP,
  MAX_LABELS_PER_STEP,
  ROLE_STROKE_WIDTH,
  STROKE_COLOR,
  TEXT_ROLES,
  YARN_CASING_WIDTH,
  YARN_CORE_WIDTH,
  YARN_SHADING_WIDTH,
  stitchStepDiagram,
  type DiagramElement,
  type StitchDiagramSet,
} from '@/features/dictionary/presentation/stitchDiagram';

/**
 * Issue #80: spec conformance for the static stitch diagrams, checked as data.
 * No renderer is involved, so a fault in the geometry is reported as a fault in
 * the geometry rather than as a component failure.
 *
 * Walk-based: every stitch in `STITCH_DIAGRAMS` and every element in each, so a
 * stitch added later cannot escape it — and every **carrier** of geometry (`d`,
 * `shading`, `shaft`, `head`, `leader`, and a label's `x`/`y`), so a coordinate
 * hidden in a second field is not exempt.
 *
 * What none of this can see is whether a drawing is clear. That is the owner's
 * on-device gate (`docs/runbooks/deferred-smokes/080-issue-80.md`).
 */

const REPO_ROOT = path.resolve(__dirname, '..');
const SPEC_PATH = path.join(REPO_ROOT, 'docs', 'stitch-diagram-language.md');

/** `A` is excluded: its flag arguments would break the pair-wise coordinate parse. */
const PATH_SYNTAX = /^M[\sMLCQZ0-9.,-]*$/i;
const FORBIDDEN = ['url(', 'http', 'data:'];

type Pt = readonly [number, number];

function coordinates(d: string): readonly Pt[] {
  const numbers = (d.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
  const pairs: Pt[] = [];
  for (let index = 0; index + 1 < numbers.length; index += 2) {
    pairs.push([numbers[index]!, numbers[index + 1]!]);
  }

  return pairs;
}

/** Every geometry string an element carries, with the width it paints at. */
function carriers(element: DiagramElement): readonly { d: string; width: number }[] {
  switch (element.kind) {
    case 'fabric':
      return [{ d: element.d, width: FABRIC_STROKE_WIDTH }];
    case 'hook':
      return [{ d: element.d, width: HOOK_STROKE_WIDTH }];
    case 'yarn':
      return [
        { d: element.d, width: YARN_CASING_WIDTH },
        ...(element.shading === undefined
          ? []
          : [{ d: element.shading, width: YARN_SHADING_WIDTH }]),
      ];
    case 'arrow':
      return [
        { d: element.shaft, width: ARROW_STROKE_WIDTH },
        { d: element.head, width: ARROW_STROKE_WIDTH },
      ];
    case 'label':
      return element.leader === undefined
        ? []
        : [{ d: element.leader, width: LABEL_LEADER_WIDTH }];
  }
}

const stitches = Object.entries(STITCH_DIAGRAMS);
const allElements = stitches.flatMap(([slug, set]) =>
  Object.entries(set.elements).map(([id, element]) => ({ slug, id, element })),
);

/** One step's elements in paint order, resolved against its own stitch. */
function resolve(set: StitchDiagramSet, step: number): readonly DiagramElement[] {
  const { carried, introduced } = set.steps[step]!;

  return [...carried, ...introduced].map((id) => set.elements[id]!);
}

/** Ids carried into step N that were not on screen at step N − 1. */
function continuityViolations(set: StitchDiagramSet): string[] {
  const out: string[] = [];
  set.steps.forEach((step, index) => {
    if (index === 0) {
      return;
    }
    const before = set.steps[index - 1]!;
    const onScreen = new Set([...before.carried, ...before.introduced]);
    for (const id of step.carried) {
      if (!onScreen.has(id)) {
        out.push(`step ${index + 1} carries ${id}`);
      }
    }
  });

  return out;
}

/** Steps whose arrow, label or hook count breaks the language's caps. */
function countViolations(elements: readonly DiagramElement[]): string[] {
  const count = (kind: DiagramElement['kind']) =>
    elements.filter((element) => element.kind === kind).length;
  const out: string[] = [];
  if (count('arrow') > MAX_ARROWS_PER_STEP) out.push(`${count('arrow')} arrows`);
  if (count('label') > MAX_LABELS_PER_STEP) out.push(`${count('label')} labels`);
  if (count('hook') > 1) out.push(`${count('hook')} hooks`);

  return out;
}

const NUMERAL = /^[1-9]$/;

const inRegion = ([x, y]: Pt) =>
  x >= DRAWING_REGION.minX &&
  x <= DRAWING_REGION.maxX &&
  y >= DRAWING_REGION.minY &&
  y <= DRAWING_REGION.maxY;

const inGutter = (x: number) =>
  LABEL_GUTTERS.some((gutter) => x >= gutter.minX && x <= gutter.maxX);

function walkSource(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return walkSource(full);
    }

    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

const ANIMATION_TOKENS = /\b(?:useStrokeDraw|useAnimatedProps|strokeDashoffset|strokeDasharray)\b/;
const IMPORTS_REANIMATED = /from\s+['"]react-native-reanimated['"]/;
const IMPORTS_SVG = /from\s+['"]react-native-svg['"]/;

function animationOffence(source: string): boolean {
  return (
    ANIMATION_TOKENS.test(source) ||
    (IMPORTS_REANIMATED.test(source) && IMPORTS_SVG.test(source))
  );
}

describe('stitch diagram language (spec conformance)', () => {
  it('walks a non-trivial set: every kind of element, at least five steps', () => {
    const steps = stitches.reduce((total, [, set]) => total + set.steps.length, 0);

    expect(stitches.length).toBeGreaterThanOrEqual(1);
    expect(steps).toBeGreaterThanOrEqual(5);
    expect(allElements.length).toBeGreaterThanOrEqual(15);
    expect(new Set(allElements.map(({ element }) => element.kind))).toStrictEqual(
      new Set(['fabric', 'hook', 'yarn', 'arrow', 'label']),
    );
  });

  it('prototype gate: single crochet is the only stitch authored', () => {
    // The owner judges Single crochet on the phone before any other stitch is
    // drawn. Authoring a second one before that verdict is a red suite, not a
    // judgement call; the follow-up issue widens this list deliberately.
    expect(Object.keys(STITCH_DIAGRAMS)).toStrictEqual(['single-crochet']);
  });

  it('authors exactly one diagram per seeded single-crochet sentence', () => {
    const seed = parseStitchSeedDocument(rawSeed);
    if (!seed.ok) {
      throw new Error('The bundled stitch seed no longer parses.');
    }
    const seeded = seed.document.stitches.find(
      (stitch) => stitch.slug === 'single-crochet',
    );
    const steps = STITCH_DIAGRAMS['single-crochet']?.steps ?? [];

    expect(steps).toHaveLength(5);
    expect(steps).toHaveLength(seeded?.instructions.length ?? 0);
  });

  it('resolves every carried and introduced id, never lists one twice, and starts from nothing', () => {
    for (const [slug, set] of stitches) {
      set.steps.forEach((step, index) => {
        for (const id of [...step.carried, ...step.introduced]) {
          expect(`${slug}:${id}:${id in set.elements}`).toBe(`${slug}:${id}:true`);
        }
        expect(step.carried.filter((id) => step.introduced.includes(id))).toStrictEqual([]);
        if (index === 0) {
          expect(step.carried).toStrictEqual([]);
        }
      });
    }
  });

  it('continuity: everything a step carries was on screen in the step before', () => {
    for (const [, set] of stitches) {
      expect(continuityViolations(set)).toStrictEqual([]);
    }

    // Falsifier: a hook that first appears at step 2 cannot be "carried" there.
    const broken: StitchDiagramSet = {
      elements: {
        row: { kind: 'fabric', d: 'M 30 100 L 190 100' },
        hook: { kind: 'hook', d: 'M 100 60 L 180 20' },
      },
      steps: [
        { carried: [], introduced: ['row'] },
        { carried: ['row', 'hook'], introduced: [] },
      ],
    };
    expect(continuityViolations(broken)).toStrictEqual(['step 2 carries hook']);
  });

  it('holds no dead art: every element is drawn in at least one step', () => {
    for (const [slug, set] of stitches) {
      const used = new Set(set.steps.flatMap((step) => [...step.carried, ...step.introduced]));
      expect(Object.keys(set.elements).filter((id) => !used.has(id)).map((id) => `${slug}:${id}`)).toStrictEqual([]);
    }
  });

  it('arrows and labels are step-local, while the strands, hook and fabric they act on carry over', () => {
    for (const [slug, set] of stitches) {
      for (const step of set.steps) {
        const local = step.carried.filter((id) => {
          const kind = set.elements[id]?.kind;
          return kind === 'arrow' || kind === 'label';
        });
        expect(local.map((id) => `${slug}:${id}`)).toStrictEqual([]);
      }
    }

    // Must not break: step 2's pull-up arrow acted on the new loop, and step 3
    // still shows that loop, both loops' legs, and the row — so the rule cannot
    // be satisfied by carrying nothing at all.
    const sc = STITCH_DIAGRAMS['single-crochet']!;
    const stepTwo = new Set([...sc.steps[1]!.carried, ...sc.steps[1]!.introduced]);
    const carriedIntoThree = sc.steps[2]!.carried;
    const yarnCarried = carriedIntoThree.filter((id) => sc.elements[id]?.kind === 'yarn');
    expect(yarnCarried.length).toBeGreaterThanOrEqual(2);
    expect(yarnCarried.every((id) => stepTwo.has(id))).toBe(true);
    expect(carriedIntoThree.some((id) => sc.elements[id]?.kind === 'fabric')).toBe(true);

    // The hook is redrawn per step (its shaft is broken where a different set of
    // strands passes in front), so continuity for it is positional: steps 2 and 3
    // draw the same head at the same place — the hook did not move.
    const headOf = (step: number) => {
      const hook = resolve(sc, step).find((element) => element.kind === 'hook');
      // The head is the hook's first subpath: everything before the next M or L.
      return hook?.kind === 'hook' ? /^M[^ML]*/.exec(hook.d)?.[0].trim() : undefined;
    };
    expect(headOf(2)).toBeDefined();
    expect(headOf(2)).toBe(headOf(1));
  });

  it('orients every step with at least one fabric element', () => {
    for (const [slug, set] of stitches) {
      set.steps.forEach((_, index) => {
        expect(`${slug}:${index}:${resolve(set, index).some((element) => element.kind === 'fabric')}`).toBe(
          `${slug}:${index}:true`,
        );
      });
    }
  });

  it('caps each step at two arrows, three labels and one hook', () => {
    for (const [slug, set] of stitches) {
      set.steps.forEach((_, index) => {
        expect(countViolations(resolve(set, index)).map((v) => `${slug}:${index}:${v}`)).toStrictEqual([]);
      });
    }

    const arrow: DiagramElement = { kind: 'arrow', shaft: 'M 40 40 L 60 40', head: 'M 64 40 L 58 36 L 58 44 Z' };
    const label: DiagramElement = { kind: 'label', text: '1', x: 17, y: 40 };
    expect(countViolations([arrow, arrow, arrow])).toStrictEqual(['3 arrows']);
    expect(countViolations([arrow, arrow])).toStrictEqual([]);
    expect(countViolations([label, label, label, label])).toStrictEqual(['4 labels']);
    expect(countViolations([label, label, label])).toStrictEqual([]);
  });

  it('writes every path in M/L/C/Q/Z only, with nothing fetched or embedded', () => {
    const offenders = allElements.flatMap(({ slug, id, element }) =>
      carriers(element)
        .filter(({ d }) => !PATH_SYNTAX.test(d) || FORBIDDEN.some((bad) => d.includes(bad)))
        .map(({ d }) => `${slug}:${id}: ${d.slice(0, 40)}`),
    );

    expect(offenders).toStrictEqual([]);
    expect(PATH_SYNTAX.test('M 1 2 A 3 3 0 0 1 4 4')).toBe(false);
  });

  it('closes every arrow head and leaves every arrow shaft open', () => {
    for (const { slug, id, element } of allElements) {
      if (element.kind === 'arrow') {
        expect(`${slug}:${id}:${/z\s*$/i.test(element.head)}`).toBe(`${slug}:${id}:true`);
        expect(`${slug}:${id}:${/z\s*$/i.test(element.shaft)}`).toBe(`${slug}:${id}:false`);
      }
    }
  });

  it('keeps every stroke inside the viewBox once its own half-width is added', () => {
    const offenders: string[] = [];
    for (const { slug, id, element } of allElements) {
      for (const { d, width } of carriers(element)) {
        const half = width / 2;
        for (const [x, y] of coordinates(d)) {
          if (
            x - half < 0 ||
            y - half < 0 ||
            x + half > DIAGRAM_VIEWBOX.width ||
            y + half > DIAGRAM_VIEWBOX.height
          ) {
            offenders.push(`${slug}:${id} (${x}, ${y})`);
          }
        }
      }
    }

    expect(offenders).toStrictEqual([]);
    // The bound is derived from the role widths, not memorised.
    expect(ROLE_STROKE_WIDTH.yarn).toBe(YARN_CASING_WIDTH);
  });

  it('separates the drawing region from the label gutters', () => {
    const offenders: string[] = [];
    for (const { slug, id, element } of allElements) {
      if (element.kind === 'label') {
        const glyph = LABEL_FONT_SIZE * 0.75;
        if (
          !inGutter(element.x) ||
          element.y - glyph < DIAGRAM_SAFE_INSET ||
          element.y > DIAGRAM_VIEWBOX.height - DIAGRAM_SAFE_INSET
        ) {
          offenders.push(`${slug}:${id} label at (${element.x}, ${element.y})`);
        }
        continue;
      }
      for (const { d } of carriers(element)) {
        for (const point of coordinates(d)) {
          if (!inRegion(point)) {
            offenders.push(`${slug}:${id} (${point[0]}, ${point[1]})`);
          }
        }
      }
    }

    expect(offenders).toStrictEqual([]);
  });

  it('lets a leader cross out of its gutter, but lands its far end in the drawing region', () => {
    for (const { slug, id, element } of allElements) {
      if (element.kind === 'label' && element.leader !== undefined) {
        const points = coordinates(element.leader);
        expect(`${slug}:${id}:${inGutter(points[0]![0])}`).toBe(`${slug}:${id}:true`);
        expect(`${slug}:${id}:${inRegion(points[points.length - 1]!)}`).toBe(`${slug}:${id}:true`);
      }
    }
  });

  it('keeps every shading stroke on its own strand', () => {
    for (const { slug, id, element } of allElements) {
      if (element.kind !== 'yarn' || element.shading === undefined) {
        continue;
      }
      const strand = coordinates(element.d);
      const pad = YARN_CASING_WIDTH / 2;
      const minX = Math.min(...strand.map(([x]) => x)) - pad;
      const maxX = Math.max(...strand.map(([x]) => x)) + pad;
      const minY = Math.min(...strand.map(([, y]) => y)) - pad;
      const maxY = Math.max(...strand.map(([, y]) => y)) + pad;
      for (const [x, y] of coordinates(element.shading)) {
        expect(`${slug}:${id}:${x >= minX && x <= maxX && y >= minY && y <= maxY}`).toBe(`${slug}:${id}:true`);
      }
    }
  });

  it('labels with single numerals only', () => {
    for (const { slug, id, element } of allElements) {
      if (element.kind === 'label') {
        expect(`${slug}:${id}:${NUMERAL.test(element.text)}`).toBe(`${slug}:${id}:true`);
      }
    }

    expect(NUMERAL.test('yo')).toBe(false);
    expect(NUMERAL.test('10')).toBe(false);
    expect(NUMERAL.test('0')).toBe(false);
    expect(NUMERAL.test('2')).toBe(true);
  });

  it('closes the role set: every role is on exactly one contrast list', () => {
    const listed = [...CARD_STROKE_ROLES, ...TEXT_ROLES, ...KNOCKOUT_ROLES];

    expect([...listed].sort()).toStrictEqual(Object.keys(STROKE_COLOR).sort());
    expect(new Set(listed).size).toBe(listed.length);
    // Every element kind the renderer can reach names a role.
    for (const { element } of allElements) {
      expect(Object.keys(STROKE_COLOR)).toContain(element.kind);
    }
  });

  it('treats the spec document as the contract: its constants table is the code', () => {
    const spec = readFileSync(SPEC_PATH, 'utf8');
    const section = spec.slice(spec.indexOf('## 12. Constants'));
    const recorded = Object.fromEntries(
      [...section.matchAll(/^\| `([A-Za-z_.[\]0-9]+)` \| (-?\d+(?:\.\d+)?) \|$/gm)].map(
        (match) => [match[1]!, Number(match[2])],
      ),
    );
    const code: Record<string, number> = {
      'DIAGRAM_VIEWBOX.width': DIAGRAM_VIEWBOX.width,
      'DIAGRAM_VIEWBOX.height': DIAGRAM_VIEWBOX.height,
      DIAGRAM_MAX_WIDTH,
      DIAGRAM_SAFE_INSET,
      'DRAWING_REGION.minX': DRAWING_REGION.minX,
      'DRAWING_REGION.maxX': DRAWING_REGION.maxX,
      'DRAWING_REGION.minY': DRAWING_REGION.minY,
      'DRAWING_REGION.maxY': DRAWING_REGION.maxY,
      'LABEL_GUTTERS[0].minX': LABEL_GUTTERS[0].minX,
      'LABEL_GUTTERS[0].maxX': LABEL_GUTTERS[0].maxX,
      'LABEL_GUTTERS[1].minX': LABEL_GUTTERS[1].minX,
      'LABEL_GUTTERS[1].maxX': LABEL_GUTTERS[1].maxX,
      FABRIC_STROKE_WIDTH,
      HOOK_STROKE_WIDTH,
      YARN_CASING_WIDTH,
      YARN_CORE_WIDTH,
      YARN_SHADING_WIDTH,
      ARROW_STROKE_WIDTH,
      LABEL_LEADER_WIDTH,
      LABEL_FONT_SIZE,
      MAX_ARROWS_PER_STEP,
      MAX_LABELS_PER_STEP,
    };
    // Literal values too, so the doc and the code drifting together is red.
    const literal: Record<string, number> = {
      'DIAGRAM_VIEWBOX.width': 220,
      'DIAGRAM_VIEWBOX.height': 140,
      DIAGRAM_MAX_WIDTH: 320,
      DIAGRAM_SAFE_INSET: 6,
      'DRAWING_REGION.minX': 28,
      'DRAWING_REGION.maxX': 192,
      'DRAWING_REGION.minY': 6,
      'DRAWING_REGION.maxY': 134,
      'LABEL_GUTTERS[0].minX': 6,
      'LABEL_GUTTERS[0].maxX': 28,
      'LABEL_GUTTERS[1].minX': 192,
      'LABEL_GUTTERS[1].maxX': 214,
      FABRIC_STROKE_WIDTH: 2.75,
      HOOK_STROKE_WIDTH: 3.75,
      YARN_CASING_WIDTH: 9.5,
      YARN_CORE_WIDTH: 5.5,
      YARN_SHADING_WIDTH: 1.5,
      ARROW_STROKE_WIDTH: 2.75,
      LABEL_LEADER_WIDTH: 1.5,
      LABEL_FONT_SIZE: 11,
      MAX_ARROWS_PER_STEP: 2,
      MAX_LABELS_PER_STEP: 3,
    };

    expect(Object.keys(recorded).length).toBeGreaterThanOrEqual(12);
    expect(recorded).toStrictEqual(code);
    expect(code).toStrictEqual(literal);
  });

  it('no animation survives anywhere in src/', () => {
    const files = walkSource(path.join(REPO_ROOT, 'src'));
    const offenders = files
      .filter((file) => animationOffence(readFileSync(file, 'utf8')))
      .map((file) => path.relative(REPO_ROOT, file));

    expect(files.length).toBeGreaterThan(30);
    expect(offenders).toStrictEqual([]);

    // Non-tautologies: the matchers reject what #46 shipped, and accept the
    // press-scale micro-interaction that legitimately stays.
    expect(animationOffence('const { animatedProps } = useStrokeDraw(80, 0);')).toBe(true);
    expect(animationOffence('const props = useAnimatedProps(() => ({}));')).toBe(true);
    expect(animationOffence('<Path strokeDasharray={[80, 80]} />')).toBe(true);
    expect(animationOffence('return { strokeDashoffset: 0 };')).toBe(true);
    expect(
      animationOffence(
        "import Animated from 'react-native-reanimated';\nimport Svg from 'react-native-svg';",
      ),
    ).toBe(true);
    const pressScale = readFileSync(path.join(REPO_ROOT, 'src/ui/motion/usePressScale.ts'), 'utf8');
    expect(pressScale).toContain('useAnimatedStyle');
    expect(animationOffence(pressScale)).toBe(false);
  });

  it('resolves a diagram only for an authored stitch and step, with no placeholder', () => {
    expect(stitchStepDiagram('single-crochet', 0)?.elements.length).toBeGreaterThan(0);
    expect(stitchStepDiagram('single-crochet', 4)?.elements.length).toBeGreaterThan(0);
    expect(stitchStepDiagram(undefined, 0)).toBeUndefined();
    expect(stitchStepDiagram('chain', 0)).toBeUndefined();
    expect(stitchStepDiagram('single-crochet', 5)).toBeUndefined();
  });
});
