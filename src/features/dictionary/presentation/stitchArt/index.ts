import { SINGLE_CROCHET } from '@/features/dictionary/presentation/stitchArt/singleCrochet';
import type { StitchDiagramSet } from '@/features/dictionary/presentation/stitchDiagram';

/**
 * Every stitch with authored step diagrams, keyed by seed slug.
 *
 * Issue #80 is a **prototype gate**: Single crochet alone is authored, and the
 * owner judges it on device before any other stitch is drawn.
 * `tests/stitchDiagramLanguage.test.ts` pins these keys, so a second stitch
 * cannot arrive before that verdict without a red suite.
 *
 * Each value lives in its own module beside this one — one file per stitch —
 * because that file is the artifact `npm run measure:art` gzips against the
 * per-stitch budget. This index is not measured.
 */
export const STITCH_DIAGRAMS: Readonly<Record<string, StitchDiagramSet>> = {
  'single-crochet': SINGLE_CROCHET,
};
