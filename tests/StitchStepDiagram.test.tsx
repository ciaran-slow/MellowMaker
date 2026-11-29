import { readFileSync } from 'node:fs';
import path from 'node:path';

import { render, screen } from '@testing-library/react-native';
import * as Reanimated from 'react-native-reanimated';

import { StitchStepDiagram } from '@/features/dictionary/presentation/StitchStepDiagram';
import { STITCH_DIAGRAMS } from '@/features/dictionary/presentation/stitchArt';
import {
  stitchStepDiagram,
  type DiagramElement,
} from '@/features/dictionary/presentation/stitchDiagram';

import { renderedNodes, type RenderedNode } from './support/renderedArt';

/**
 * Issue #80: the static diagram itself. `react-native-svg` is stubbed for every
 * suite, so this proves the plumbing — paint order, palette, the knockout, the
 * accessibility stance, and that nothing is scheduled — never the native
 * rendering, and never whether the drawing is clear. That half is the owner's
 * on-device gate in `docs/runbooks/deferred-smokes/080-issue-80.md`.
 */

function diagramFor(position: number) {
  const diagram = stitchStepDiagram('single-crochet', position);
  if (diagram === undefined) {
    throw new Error(`No authored diagram for single-crochet step ${position}.`);
  }

  return diagram;
}

/** The rendered diagram, found through the hidden-inclusive query. */
function drawing(index: number): RenderedNode {
  return screen.getByTestId(`stitch-step-diagram-${index}`, {
    includeHiddenElements: true,
  }) as unknown as RenderedNode;
}

/** Every rendered path's props, in pre-order (paint order). */
function paths(index: number) {
  return renderedNodes(drawing(index))
    .map((node) => node.props)
    .filter((props) => typeof props.d === 'string');
}

function geometry(element: DiagramElement): string[] {
  switch (element.kind) {
    case 'fabric':
    case 'hook':
      return [element.d];
    case 'yarn':
      return element.shading === undefined ? [element.d] : [element.d, element.shading];
    case 'arrow':
      return [element.shaft, element.head];
    case 'label':
      return element.leader === undefined ? [] : [element.leader];
  }
}

const SOURCE = readFileSync(
  path.resolve(
    __dirname,
    '../src/features/dictionary/presentation/StitchStepDiagram.tsx',
  ),
  'utf8',
);

describe('StitchStepDiagram', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('renders the diagram but hides it, numerals included, from assistive technology', async () => {
    await render(<StitchStepDiagram diagram={diagramFor(1)} stepIndex={1} />);

    // Resolved through RNTL's own `isHiddenFromAccessibility`, not by reading
    // the props back: the default query cannot see the diagram at all, which
    // is exactly what a screen reader does. The step sentence is the content.
    expect(screen.queryByTestId('stitch-step-diagram-1')).toBeNull();

    const diagram = screen.getByTestId('stitch-step-diagram-1', {
      includeHiddenElements: true,
    });
    expect(diagram).toBeOnTheScreen();
    // One prop per platform: iOS and Android hide a subtree differently.
    expect(diagram.props.accessibilityElementsHidden).toBe(true);
    expect(diagram.props.importantForAccessibility).toBe('no-hide-descendants');
    expect(screen.queryByRole('image')).not.toBeOnTheScreen();

    // The numerals are real text nodes, yet a screen reader reaches none of
    // them — so they can never be read out beside the step-number pill.
    expect(screen.queryByText('1')).toBeNull();
    expect(screen.getByText('1', { includeHiddenElements: true })).toBeOnTheScreen();
  });

  it('is static by construction: nothing animated, scheduled or stateful', async () => {
    const withTiming = jest.spyOn(Reanimated, 'withTiming');
    const withSpring = jest.spyOn(Reanimated, 'withSpring');
    const useAnimatedStyle = jest.spyOn(Reanimated, 'useAnimatedStyle');

    await render(<StitchStepDiagram diagram={diagramFor(2)} stepIndex={2} />);

    expect(
      renderedNodes(drawing(2)).filter((node) => node.props.animatedProps !== undefined),
    ).toStrictEqual([]);
    expect(withTiming).not.toHaveBeenCalled();
    expect(withSpring).not.toHaveBeenCalled();
    expect(useAnimatedStyle).not.toHaveBeenCalled();

    for (const banned of [
      'useEffect',
      'useState',
      'setTimeout',
      'setInterval',
      'react-native-reanimated',
    ]) {
      expect(SOURCE).not.toContain(banned);
    }
  });

  it('paints every strand as a casing then a narrower white knockout on the identical centre-line', async () => {
    const diagram = diagramFor(1);
    await render(<StitchStepDiagram diagram={diagram} stepIndex={1} />);
    const rendered = paths(1);
    const strands = diagram.elements.filter((element) => element.kind === 'yarn');

    expect(strands.length).toBeGreaterThan(0);
    for (const strand of strands) {
      const passes = rendered.filter((props) => props.d === strand.d);

      // Literal widths: the casing is wider than the knockout, so two pink
      // edges show either side of a white channel.
      expect(passes.map((props) => [props.stroke, props.strokeWidth])).toStrictEqual([
        ['#C15169', 9.5],
        ['#FFFFFF', 5.5],
      ]);
    }
  });

  it('paints shading last, and only on a strand that has it', async () => {
    const diagram = diagramFor(0);
    await render(<StitchStepDiagram diagram={diagram} stepIndex={0} />);
    const rendered = paths(0);
    const shaded = diagram.elements.find(
      (element) => element.kind === 'yarn' && element.shading !== undefined,
    );
    const plain = diagram.elements.find(
      (element) => element.kind === 'yarn' && element.shading === undefined,
    );
    if (shaded?.kind !== 'yarn' || plain?.kind !== 'yarn') {
      throw new Error('Step 1 should hold one shaded and one plain strand.');
    }

    const indexOf = (d: string | undefined, stroke: string) =>
      rendered.findIndex((props) => props.d === d && props.stroke === stroke);
    const core = rendered.findIndex(
      (props) => props.d === shaded.d && props.stroke === '#FFFFFF',
    );
    const shading = indexOf(shaded.shading, '#C15169');

    expect(core).toBeGreaterThanOrEqual(0);
    expect(shading).toBe(core + 1);
    expect(rendered[shading]?.strokeWidth).toBe(1.5);
    // The plain strand is exactly casing + knockout, with nothing after it.
    expect(rendered.filter((props) => props.d === plain.d)).toHaveLength(2);
  });

  it('fills each arrow head and leaves each shaft unfilled', async () => {
    const diagram = diagramFor(0);
    await render(<StitchStepDiagram diagram={diagram} stepIndex={0} />);
    const rendered = paths(0);
    const arrow = diagram.elements.find((element) => element.kind === 'arrow');
    if (arrow?.kind !== 'arrow') {
      throw new Error('Step 1 should hold an arrow.');
    }

    const head = rendered.find((props) => props.d === arrow.head);
    const shaft = rendered.find((props) => props.d === arrow.shaft);
    expect([head?.fill, head?.stroke]).toStrictEqual(['#048765', 'none']);
    expect([shaft?.fill, shaft?.stroke]).toStrictEqual(['none', '#048765']);
  });

  it('paints only the documented palette, by literal hex', async () => {
    // Step 1 holds every kind: fabric, a strand, the hook, an arrow, a label.
    await render(<StitchStepDiagram diagram={diagramFor(0)} stepIndex={0} />);

    const colours = new Set(
      renderedNodes(drawing(0)).flatMap((node) =>
        [node.props.stroke, node.props.fill].filter(
          (value): value is string => typeof value === 'string',
        ),
      ),
    );

    expect([...colours].sort()).toStrictEqual(
      ['#048765', '#1080A6', '#26547C', '#C15169', '#FFFFFF', 'none'].sort(),
    );
  });

  it('paints what a step carries before what it introduces', async () => {
    const set = STITCH_DIAGRAMS['single-crochet']!;
    const step = set.steps[1]!;
    await render(<StitchStepDiagram diagram={diagramFor(1)} stepIndex={1} />);
    const rendered = paths(1).map((props) => props.d);

    const firstCarried = geometry(set.elements[step.carried[0]!]!)[0];
    const firstIntroduced = geometry(set.elements[step.introduced[0]!]!)[0];
    const carriedAt = rendered.indexOf(firstCarried);
    const introducedAt = rendered.indexOf(firstIntroduced);

    expect(carriedAt).toBeGreaterThanOrEqual(0);
    expect(introducedAt).toBeGreaterThan(carriedAt);
  });

  it('hands every authored path to the renderer verbatim', async () => {
    const positions = [0, 1, 2, 3, 4];
    await render(
      <>
        {positions.map((position) => (
          <StitchStepDiagram
            diagram={diagramFor(position)}
            key={position}
            stepIndex={position}
          />
        ))}
      </>,
    );

    for (const position of positions) {
      const rendered = new Set(paths(position).map((props) => props.d));
      const authored = diagramFor(position).elements.flatMap(geometry);

      expect(authored.length).toBeGreaterThan(0);
      expect(authored.filter((d) => !rendered.has(d))).toStrictEqual([]);
    }
  });

  it('renders with the network stubbed to throw', async () => {
    const originalFetch = globalThis.fetch;
    const fetchSpy = jest.fn(() => {
      throw new Error('airplane mode: no network');
    });
    globalThis.fetch = fetchSpy as unknown as typeof globalThis.fetch;

    try {
      await render(<StitchStepDiagram diagram={diagramFor(2)} stepIndex={2} />);

      // The path strings are constants in the bundle: nothing is fetched and
      // nothing is required from a file, so offline changes nothing.
      expect(drawing(2)).toBeTruthy();
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('the shared react-native-svg mock still throws on an export the diagrams do not use', () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const svg = require('react-native-svg') as Record<string, unknown>;

    expect(svg.Path).toBeDefined();
    expect(svg.Text).toBeDefined();
    expect(() => svg.Circle).toThrow('react-native-svg mock: Circle is not stubbed');
  });
});
