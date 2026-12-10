/**
 * Issue #91 retro. The database-backed suites import `node:sqlite`, which this
 * repository's `engines` range (`package.json`) exists for. A fresh shell on
 * Node 20 loads none of them and reports every one as a module-resolution
 * failure, which reads as a broken change rather than a wrong runtime. Jest
 * runs this once before any suite (`globalSetup` in `jest.config.js`), so a run
 * on an unsupported Node stops with one line saying which Node to use.
 * `.nvmrc` names CI's version (`.github/workflows/ci.yml`).
 */

const { engines } = require('../package.json');

/**
 * True when `version` (e.g. `v24.22.1`) satisfies `range`, a `||` list of
 * `^X.Y.Z` and `>=X[.Y.Z]` clauses — the only forms `engines.node` uses. Any
 * other clause throws, so a new form cannot pass silently.
 */
function satisfiesEngines(version, range) {
  const [major, minor, patch] = version.replace(/^v/, '').split('.').map(Number);
  const at = [major, minor, patch];
  const compare = (a, b) => {
    for (let i = 0; i < 3; i += 1) {
      if ((a[i] ?? 0) !== (b[i] ?? 0)) {
        return (a[i] ?? 0) - (b[i] ?? 0);
      }
    }
    return 0;
  };

  return range.split('||').some((raw) => {
    const clause = raw.trim();
    const caret = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(clause);
    if (caret) {
      const floor = caret.slice(1).map(Number);
      return major === floor[0] && compare(at, floor) >= 0;
    }
    const atLeast = /^>=(\d+)(?:\.(\d+)\.(\d+))?$/.exec(clause);
    if (atLeast) {
      return compare(at, atLeast.slice(1).map((part) => Number(part ?? 0))) >= 0;
    }
    throw new Error(`nodeVersionGate: unsupported engines clause "${clause}"`);
  });
}

module.exports = async function nodeVersionGate() {
  if (!satisfiesEngines(process.version, engines.node)) {
    throw new Error(
      `Node ${process.version} does not satisfy engines.node "${engines.node}" ` +
        '(package.json). The database suites need node:sqlite. Use the version ' +
        'in .nvmrc (`nvm use`) and run Jest again.',
    );
  }
};
module.exports.satisfiesEngines = satisfiesEngines;
