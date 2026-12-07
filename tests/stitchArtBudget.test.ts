/** @jest-environment node */

import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

/**
 * Issue #80, plan §7.3 T1: the per-stitch size budget for the step diagrams,
 * enforced in CI by the same module `npm run measure:art` reports from — so the
 * number printed and the number enforced cannot drift apart.
 *
 * Quantity: `node:zlib` `gzipSync(file, { level: 9 }).length`, in bytes, over
 * each module under `src/features/dictionary/presentation/stitchArt/` except
 * `index.ts`. A miss routes to simplifying the geometry — never to raising the
 * budget, which is why it is pinned here as a literal.
 */

interface ArtRow {
  readonly slug: string;
  readonly file: string;
  readonly rawBytes: number;
  readonly gzipBytes: number;
}

const { ART_GZIP_BUDGET_BYTES, measureStitchArt } = jest.requireActual<{
  ART_GZIP_BUDGET_BYTES: number;
  measureStitchArt: () => readonly ArtRow[];
}>('../scripts/measure-stitch-art.js');

const rows = measureStitchArt();

describe('stitch diagram art budget', () => {
  it('pins the budget at 6 KiB, gzipped, per stitch', () => {
    expect(ART_GZIP_BUDGET_BYTES).toBe(6144);
  });

  it('keeps every stitch module within the budget', () => {
    expect(
      rows.filter((row) => row.gzipBytes > ART_GZIP_BUDGET_BYTES).map((row) => row.slug),
    ).toStrictEqual([]);
  });

  it('measures something real (the walk is not vacuous)', () => {
    expect(rows.length).toBeGreaterThanOrEqual(1);
    expect(rows.map((row) => row.slug)).toContain('single-crochet');
    for (const row of rows) {
      expect(row.rawBytes).toBeGreaterThan(1000);
      expect(row.gzipBytes).toBeGreaterThan(0);
    }
  });

  it('measures in the named unit: node:zlib level-9 gzip of the file bytes', () => {
    for (const row of rows) {
      const source = readFileSync(row.file);
      expect(row.rawBytes).toBe(source.length);
      expect(row.gzipBytes).toBe(gzipSync(source, { level: 9 }).length);
    }
  });
});
