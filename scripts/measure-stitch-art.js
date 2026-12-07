/**
 * The per-stitch size measurement for the stitch dictionary's step diagrams
 * (issue #80, plan §7.3 T1).
 *
 * One quantity, one unit, one artifact, one command:
 *
 * - quantity — `zlib.gzipSync(readFileSync(file), { level: 9 }).length`, in
 *   bytes. Not `gzip -9 <file>` (which also stores the filename and mtime in
 *   the header) and not `cat <file> | gzip -9` (mtime): those differ by header
 *   bytes, only this reading can be computed by a Jest test, and so only this
 *   reading can be a gate rather than a report;
 * - artifact — each module under `src/features/dictionary/presentation/stitchArt/`
 *   except `index.ts`: one file per stitch, never the directory or the bundle;
 * - command — `npm run measure:art`, which prints the table and exits non-zero
 *   when any stitch is over budget;
 * - comparison — `gzipBytes <= ART_GZIP_BUDGET_BYTES`.
 *
 * `tests/stitchArtBudget.test.ts` requires this same module, so the number this
 * script reports and the number CI enforces cannot drift apart. A miss routes
 * to simplifying the geometry, never to raising the budget — the test pins the
 * budget as a literal.
 */
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ART_GZIP_BUDGET_BYTES = 6144;
// Run from the repository root, like `check-architecture-boundaries.js`:
// `npm run` and Jest both set that as the working directory.
const ART_DIR = path.join(
  process.cwd(),
  'src',
  'features',
  'dictionary',
  'presentation',
  'stitchArt',
);

/** One row per stitch module: its seed slug, path, raw bytes and gzip bytes. */
function measureStitchArt(dir = ART_DIR) {
  return readdirSync(dir)
    .filter((name) => /\.tsx?$/.test(name) && name !== 'index.ts')
    .sort()
    .map((name) => {
      const file = path.join(dir, name);
      const source = readFileSync(file);

      return {
        slug: name
          .replace(/\.tsx?$/, '')
          .replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`),
        file,
        rawBytes: source.length,
        gzipBytes: zlib.gzipSync(source, { level: 9 }).length,
      };
    });
}

if (require.main === module) {
  const rows = measureStitchArt();
  const over = rows.filter((row) => row.gzipBytes > ART_GZIP_BUDGET_BYTES);

  console.log(
    `Stitch diagram art — node:zlib gzipSync level 9, budget ${ART_GZIP_BUDGET_BYTES} B per stitch`,
  );
  for (const row of rows) {
    console.log(
      `  ${row.slug.padEnd(16)} raw ${String(row.rawBytes).padStart(6)} B   gzip ${String(row.gzipBytes).padStart(5)} B   ${row.gzipBytes <= ART_GZIP_BUDGET_BYTES ? 'within budget' : 'OVER BUDGET'}`,
    );
  }
  if (rows.length === 0) {
    console.error('No stitch art modules found.');
    process.exitCode = 1;
  } else if (over.length > 0) {
    process.exitCode = 1;
  }
}

module.exports = { ART_GZIP_BUDGET_BYTES, ART_DIR, measureStitchArt };
