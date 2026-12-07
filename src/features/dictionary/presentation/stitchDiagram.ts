/**
 * The registry binding a seed slug to its authored diagram set. The import is
 * one-way — the art modules import only this file's *types*, which erase at
 * compile time — so the registry stays the only place a slug is bound.
 */
import { STITCH_DIAGRAMS } from '@/features/dictionary/presentation/stitchArt';
import tokens from '@/ui/theme/tokens.json';

/**
 * The types, canvas, palette and lookup for the stitch dictionary's **static**
 * step diagrams (issue #80).
 *
 * The written contract is `docs/stitch-diagram-language.md`; the constants
 * tabulated there are machine-compared against the ones exported here by
 * `tests/stitchDiagramLanguage.test.ts`, so code drift, doc drift, or both
 * drifting together are each red.
 *
 * This is **presentation, not content**: the path strings are drawn for this
 * repository from the authored instruction sentences, they are never
 * third-party imagery, and they deliberately do not live in `src/data/seed`
 * (feature code may not import concrete data adapters) nor under `assets/`
 * (which would put them inside the bundled-imagery gate). `imageAssetKey` stays
 * unset on every record.
 *
 * Nothing here is fetched, required from a file, or read from disk — the
 * strings are constants in the JS bundle, so the diagrams render identically
 * offline and on a cold start.
 *
 * Nothing here animates. Issue #46's dash-offset draw-on never reached
 * the native SVG path in Expo Go and is removed entirely; a walk-based guard in
 * `tests/stitchDiagramLanguage.test.ts` keeps it removed.
 */

/** Every drawing role the language defines. `yarnCore` is the knockout channel. */
export type DiagramRole =
  | 'fabric'
  | 'yarn'
  | 'yarnCore'
  | 'hook'
  | 'arrow'
  | 'label';

export type DiagramElement =
  | { readonly kind: 'fabric'; readonly d: string }
  | { readonly kind: 'hook'; readonly d: string }
  | { readonly kind: 'yarn'; readonly d: string; readonly shading?: string }
  | { readonly kind: 'arrow'; readonly shaft: string; readonly head: string }
  | {
      readonly kind: 'label';
      readonly text: string;
      readonly x: number;
      readonly y: number;
      readonly leader?: string;
    };

export interface StitchDiagramStep {
  /** Ids still on the fabric from earlier steps. Painted first, in order. */
  readonly carried: readonly string[];
  /** Ids this step adds. Painted after `carried`, in order. */
  readonly introduced: readonly string[];
}

export interface StitchDiagramSet {
  readonly elements: Readonly<Record<string, DiagramElement>>;
  readonly steps: readonly StitchDiagramStep[];
}

export interface ResolvedStepDiagram {
  /** Paint order: `carried` first, then `introduced`. */
  readonly elements: readonly DiagramElement[];
}

/** The authoring canvas every path is drawn inside. */
export const DIAGRAM_VIEWBOX = { width: 220, height: 140 } as const;
/** Caps the drawing on a wide screen so it stays beside its sentence, not over it. */
export const DIAGRAM_MAX_WIDTH = 320;
/** Nothing is painted within this many units of the viewBox edge. */
export const DIAGRAM_SAFE_INSET = 6;

/** Fabric, hook, yarn and arrows live here — never in a label gutter. */
export const DRAWING_REGION = {
  minX: 28,
  maxX: 192,
  minY: 6,
  maxY: 134,
} as const;

/**
 * Numerals live here, and only numerals. The gutters are card-white, which is
 * what lets a numeral be held to the 4.5:1 **text** threshold against `#FFFFFF`
 * with no knockout disc behind it. A numeral over the pink ribbon would sit at
 * 1.76:1.
 */
export const LABEL_GUTTERS = [
  { minX: 6, maxX: 28 },
  { minX: 192, maxX: 214 },
] as const;

export const FABRIC_STROKE_WIDTH = 2.75;
export const HOOK_STROKE_WIDTH = 3.75;
export const YARN_CASING_WIDTH = 9.5;
export const YARN_CORE_WIDTH = 5.5;
export const YARN_SHADING_WIDTH = 1.5;
export const ARROW_STROKE_WIDTH = 2.75;
export const LABEL_LEADER_WIDTH = 1.5;
export const LABEL_FONT_SIZE = 11;
export const MAX_ARROWS_PER_STEP = 2;
export const MAX_LABELS_PER_STEP = 3;

/**
 * Stroke colours are token-only and measured. Every card role clears the 3:1
 * non-text threshold against both the white card (`#FFFFFF`) and the off-white
 * backdrop (`#F9F8F6`); the label is text and clears 4.5:1 on both. The bright
 * accents `pink`, `teal` and `yellow` do not and are excluded by measurement.
 * Bright `blue` (`#118AB2`) does clear 3:1 (3.96:1 on the card, 3.73:1 on the
 * backdrop); it is kept out by the allowed-colour list, not by measurement —
 * `tests/accessibilityContrast.test.ts` holds both halves.
 *
 * `yarnCore` is the deliberate, enumerated exemption: it only ever paints
 * *inside* the `yarn` casing, so it is measured against that casing (4.52:1)
 * rather than against the card. The tempting alternative — a bright-pink core
 * inside a `pinkStrong` casing — is rejected on a measured number: 1.66:1, at
 * which the two 2.91pt strand edges smear into the fill and the double-strand
 * reading is lost.
 */
export const STROKE_COLOR: Readonly<Record<DiagramRole, string>> = {
  fabric: tokens.colors.ink, // #26547C — 7.95:1 / 7.49:1
  yarn: tokens.colors.pinkStrong, // #C15169 — 4.52:1 / 4.26:1
  yarnCore: tokens.colors.surface, // #FFFFFF — knockout; 4.52:1 against `yarn`
  hook: tokens.colors.blueStrong, // #1080A6 — 4.51:1 / 4.25:1
  arrow: tokens.colors.tealStrong, // #048765 — 4.51:1 / 4.25:1
  label: tokens.colors.ink, // #26547C — 7.95:1 / 7.49:1 (text, 4.5:1)
};

/** Roles that sit directly on the card and must clear 3:1 there. */
export const CARD_STROKE_ROLES = ['fabric', 'yarn', 'hook', 'arrow'] as const;
/** Roles carrying text, held to 4.5:1. */
export const TEXT_ROLES = ['label'] as const;
/** Roles exempt from the card rule because they only ever paint inside a casing. */
export const KNOCKOUT_ROLES = ['yarnCore'] as const;
/** Which casing each knockout must clear 3:1 against. */
export const KNOCKOUT_CASING: Readonly<Record<string, DiagramRole>> = {
  yarnCore: 'yarn',
};

/**
 * The stroke width each role paints at — the outermost width for `yarn`, whose
 * casing is the widest of its three passes. The conformance walk expands every
 * coordinate by half of this, so widening a stroke tightens the safe-area bound
 * instead of silently clipping on device.
 */
export const ROLE_STROKE_WIDTH: Readonly<Record<DiagramRole, number>> = {
  fabric: FABRIC_STROKE_WIDTH,
  yarn: YARN_CASING_WIDTH,
  yarnCore: YARN_CORE_WIDTH,
  hook: HOOK_STROKE_WIDTH,
  arrow: ARROW_STROKE_WIDTH,
  label: LABEL_LEADER_WIDTH,
};

/**
 * The diagram for one step, or `undefined` when none is authored — an unknown
 * slug, a maker-owned stitch (which has no slug at all), or a position past the
 * authored set. **Absence is the whole "no diagram" path: there is no
 * placeholder.**
 */
export function stitchStepDiagram(
  slug: string | undefined,
  position: number,
): ResolvedStepDiagram | undefined {
  if (slug === undefined) {
    return undefined;
  }

  const set = STITCH_DIAGRAMS[slug];
  const step = set?.steps[position];
  if (set === undefined || step === undefined) {
    return undefined;
  }

  const elements = [...step.carried, ...step.introduced].flatMap((id) => {
    const element = set.elements[id];

    return element === undefined ? [] : [element];
  });

  return { elements };
}
