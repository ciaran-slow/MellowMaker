/** @type {import('jest').Config} */
module.exports = {
  preset: 'jest-expo',
  // Cap workers so a default `npm test` does not oversubscribe CPU. The
  // router-heavy suites poll with `findBy`, and under full-core contention
  // that polling times out — a flake that only reproduces in parallel and
  // vanishes under --runInBand. Half the cores keeps runs reliable without
  // serializing the whole suite. CI passes --runInBand, which overrides this.
  maxWorkers: '50%',
  // A real-router case in a cold Jest process also pays for transforming the
  // app, and can overrun the 5 s default. An overrun leaves its `act()` scope
  // open, which reddens every later case in the file (PR #88's verify saw
  // 20/20 red once on a cold cache, 28/28 green on re-run). 30 s removes the
  // overrun at its cause for every suite, not one at a time; a genuinely hung
  // case still fails, just later (issue #73 retro).
  testTimeout: 30_000,
  setupFilesAfterEnv: ['<rootDir>/tests/setup.ts'],
  // Stops a run on a Node outside package.json's `engines` with one clear line,
  // instead of every `node:sqlite` suite failing to load (issue #91 retro;
  // `tests/jestConfig.test.ts` pins it).
  globalSetup: '<rootDir>/tests/nodeVersionGate.js',
  moduleNameMapper: {
    '\\.css$': '<rootDir>/tests/styleMock.js',
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  // `<rootDir>/.claude/` keeps agent worktrees out of the primary checkout's
  // run. Every stage works in a worktree under `.claude/worktrees/`, which is
  // gitignored but not invisible to Jest: it walks `rootDir` itself, so a
  // leftover worktree's `tests/*.test.tsx` is collected here and a whole second
  // copy of the suite — on someone else's branch, mid-edit — is swept into
  // `npm test`. It must be anchored to `<rootDir>`: a bare `/.claude/` matches
  // the *worktree's own* absolute path, so running the gates from inside a
  // worktree would silently collect zero tests and exit green
  // (issue #46 retro; `tests/jestConfig.test.ts` pins both halves).
  testPathIgnorePatterns: ['/node_modules/', '/.expo/', '<rootDir>/.claude/'],
  collectCoverageFrom: [
    'src/**/*.{ts,tsx}',
    '!src/app/**/*.tsx',
    '!src/**/*.d.ts',
  ],
};
