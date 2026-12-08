# Build record — issue #95 / PR #118

This file holds the per-loop history of the build stage of
[PR #118](https://github.com/ciaran-slow/MellowMaker/pull/118), newest loop
first. It follows the build skill §9 rule that from the second fix loop on,
loop history lives here and not in the PR body. The PR body keeps:
- what the PR does;
- its current guarantees and limits;
- the acceptance criteria;
- the device script;
- every `Stage-Provenance` block.

Each section is as written at the end of its loop. `docs/architecture.md` §10
and the guard's own comment in `tests/backControlConvention.test.ts` are the
current contract.

## Fix loop 3 (commit `a0a3f3a` …; third review https://github.com/ciaran-slow/MellowMaker/pull/118#pullrequestreview-6234094294)

The third review confirmed B2 fixed and found one input inside the stated
coverage that was still unreported.

**B3:** `replace` destructured through a computed-literal key was missed:
`const { ['replace']: land } = useRouter(); land('/guides');`. The destructuring
site accepted only a plain or quoted key.

**Fix:** a single `propertyNameText(name)` reads a property name in all three
literal forms (`name`, `'name'`, `['name']` / `` [`name`] ``). Both key sites
now use it:
- an object literal's `pathname`;
- a destructured `replace`.

**Red, then green:** I added the sample *reports a known-bad landing:
destructured through a computed key* before changing the matcher.
- On `0bc49f7`, the guard suite ran 1 failed and 60 passed: that sample failed,
  "Expected length: 1, Received length: 0".
- After the fix (`a0a3f3a`), it passes. The suite is 64/64, with the samples
  below added.

**Sweep for the same asymmetry.** I checked every place the matcher accepts a
property name:

| site | identifier | string literal | computed literal | change |
|---|---|---|---|---|
| member access (`.replace` / `['replace']`) | yes | yes | yes, including a template literal, through `literalText` | none needed; added the sample `` router[`replace`]('/patterns') `` |
| object-literal key (`pathname`) | yes | yes | yes, since fix loop 2 | moved onto `propertyNameText`; added a computed **template** key sample |
| destructuring key (`replace`) | yes | yes | **no: B3** | fixed; added computed-key and quoted-key samples (the quoted form had no sample before) |

No other site reads a property name. `useRouter` is matched as a callee
identifier, not as a property.

**Mutations.** I ran these after committing; each was restored, and the tree
was clean after each.

| mutation | red |
|---|---|
| remove `propertyNameText`'s computed branch | computed pathname key, computed template pathname key, destructured through a computed key |
| put the destructuring site back to fix loop 2's reading (plain or quoted key only) | destructured through a computed key, alone |
| remove `propertyNameText`'s quoted-key branch | quoted pathname key, destructured through a quoted key |

**Wording:** the guard's comment and architecture §10 now say "plain, quoted
or computed-literal key" for the destructured `replace` too.

## Fix loop 2 (commits `4f5dfc7` …; re-verify https://github.com/ciaran-slow/MellowMaker/pull/118#pullrequestreview-6234011014)

The re-verify confirmed B1 fixed and found one new blocker.

**B2: the guard parsed every file as TSX.** In a `.ts` file, two constructs are
misparsed, and every call after them was invisible to the walk:
- a generic arrow function with a block body;
- an angle-bracket assertion (`<number>value`, `router.replace(<Href>'/guides')`).

The re-verify planted such a function above `useGuideEditor.remove`, with the
landing put back to `replace`. ESLint and `tsc` passed, and the guard stayed
green. `src/data/sqlite/transaction.ts` already gave 15 parse errors as TSX.

**Fix:**
- New `tests/support/parseSource.ts`:
  - `parseSource(fileName, text)` parses `.tsx` as TSX and anything else as TS;
  - `syntaxErrors(file)` returns the parser's diagnostics as `line: message`.
    It throws if the installed `typescript` stops exposing them, so the check
    cannot silently become a no-op.
- `libraryRootReplaces` parses with the real file name and puts every syntax
  error (`parse error …`) ahead of its hits. The walk therefore fails on, and
  names, any file it could not read.
- The unwrap now also covers `<T>value`. Without it, `router.replace(<Href>'/guides')`
  is still missed once the file parses correctly.

**The two rare spellings found inside the wording but unmatched are now
matched,** each a two-line change:
- a computed `['pathname']` key;
- a parenthesised `(useRouter)()` callee, called directly or through an alias.

**Named as limits in the guard's comment and architecture §10** (the test
header and the #95 entry point to those):
- `.call` / `.bind`;
- `props.router`;
- a ternary of literals.

**New samples:**
- `.ts` known-bad samples:
  - after a generic arrow function with a block body;
  - after `<number>value`;
  - `router.replace(<Href>'/guides')`.
- A `.tsx` sample: JSX still parses and the landing after it is reported.
- An unparseable `.ts` sample: it is reported, as parse errors only.
- Two trailing slashes (the re-verify's surviving M5).
- A computed pathname key.
- A parenthesised `useRouter` callee, called directly and through an alias.

**Mutations, fix loop 2.** The runner was a scratch script. Each mutation was
restored and the tree was clean after each.

| mutation | result |
|---|---|
| parse every file as TSX (the B2 defect) | red: **the production walk** (`transaction.ts`'s parse errors) and the three `.ts` samples |
| drop the syntax errors from the result | red: the unparseable sample |
| `syntaxErrors` reports nothing | red: the unparseable sample |
| no `<T>value` unwrap | red: the assertion-argument sample |
| no computed pathname key | red: its sample |
| no parenthesised `useRouter` callee | red: both of its samples |
| strip only one trailing `/` (re-verify M5) | red: two trailing slashes |
| the re-verify's plant (generic arrow above `remove`, landing back to `replace('/guides')`) in `useGuideEditor.ts` | red: the walk names `useGuideEditor.ts` |

**The sibling guard.** `tests/recordIdentityConvention.test.ts` is not in this
PR's tree; it arrives with #102 (`issue-91-record-identity`, head `42c14ba`).
At line 156 it calls `ts.createSourceFile(…, ts.ScriptKind.TSX)` and never
reads the parse diagnostics, so it has the same defect.

Fixing it here would mean stacking on #102, which needs an owner decision. It
stays open for #102 or a follow-up: switch it to `parseSource` and fail on
`syntaxErrors`, with a `.ts` sample after a generic arrow function and an
unparseable sample. There is no other `ts.createSourceFile` caller in
`tests/`, `scripts/` or `src/`.

**Gates, fix loop 2:** listed in the PR body's fix-loop-2 note.

## Fix loop 1 (commits `65e1f84` … `3de90e0`; verify review https://github.com/ciaran-slow/MellowMaker/pull/118#pullrequestreview-6233890265)

The verify found the two-line production change correct. It returned "not ready" on one item.

**B1: the guard's stated coverage was false.** The regex guard stayed green on several spellings that, swapped in for the delete landing on the real router, make the first system back exit again:
- `'/patterns?x=1'` and `'/patterns#top'`;
- `'patterns'` and `'(tabs)/patterns'`, with no leading slash;
- `{ params: …, pathname: '/patterns' }`, with `pathname` after another key.

It also missed `?.replace(`, `['replace'](` and `replace<Href>(`. The docs and the test comments said "any `replace(`".

**Fix:** the regex is replaced by a TypeScript-AST matcher (`libraryRootReplaces` in `tests/backControlConvention.test.ts`). There is no comment stripper any more: comments and strings are not call expressions.

It reports a **call expression** that meets both conditions below.

*The callee is a router's `replace`:*
- `.replace`, `?.replace`, `.replace?.(` or `['replace']`, with or without type arguments, on a **router-like receiver**: the identifier `router`, a call `useRouter()`, or a local initialised with `useRouter()`. Parentheses, `!`, `as` and `satisfies` are unwrapped first.
- Or a bare name bound by destructuring `replace` (renamed too) from a router-like value, or by `const x = router.replace`.

*The first argument is a library root:*
- a string or no-substitution template literal, or an object literal's `pathname` (any key order, identifier or quoted key) holding one;
- that equals `patterns`, `guides` or `dictionary` after removing any `?query` or `#hash`, one leading `/`, a `(tabs)/` group and trailing `/`s.

**Router-like, decided:** the name `router` (every screen's `const router = useRouter()` and expo-router's imperative export), `useRouter()` and its aliases. So `title.replace('/patterns', '')` and `'/patterns'.replace(…)` are allowed.

**`/dictionary` stays banned.** Stitches is route 0, so a replace onto it is not the defect #95 measured. But `navigate` lands there identically, and the ban then does not depend on the tab order staying as it is.

**Not caught** (named in the guard's comment, the test header and architecture §10):
- a router under any other name (one passed in as `nav`);
- a path built at run time: a variable, a template with substitutions, or a shorthand `{ pathname }`;
- `<Redirect>`, `<Link replace>` and a navigation `dispatch`.

**Samples:**
- 28 known-bad samples: every spelling above, the wrapped call, and a call after a string holding `//` and `/*`.
- 10 allowed samples:
  - child landings, including `'/guides/import?x=1'`;
  - a navigate to a root;
  - `title.replace('/patterns', '')` and a string method on a literal;
  - a string that mentions the call, and comments that mention it;
  - `/patternsx`, and a root held under another key.

**Mutations, fix loop 1** (scripted, each restored and the tree clean after each):
- **Each known-bad spelling planted in real source** (in place of `PatternEditorScreen`'s landing): **28/28 reported by the walk by file name**.
- **Each branch of the matcher removed**: 22 mutations, 22 red, each on a sample named for that branch. The branches:
  - query, hash, leading `/`, `(tabs)/` and trailing `/` stripping;
  - the `dictionary` root;
  - template literals, the `pathname` object and quoted keys;
  - element access;
  - the `useRouter()` receiver and its alias;
  - `router.replace` taken into a local, destructuring and renamed destructuring;
  - unwrapping of parentheses, non-null, `as` and `satisfies`;
  - the `router` name;
  - the router-like check (red on the two string-method samples);
  - the bare-name callee.

  The first run of "no unwrap" stayed green, because the mutation only disabled parentheses and no sample had a parenthesised receiver. Parenthesised-receiver and `satisfies` samples were added, and each unwrap branch now has its own red.
- The `dictionary` root is pinned by the template-literal sample (`` `/dictionary` ``).

**Also in this loop:**
- Two router cases the verify had probed and noted as not committed, both in `tests/systemBackNavigation.test.tsx`:
  - *a delete reached by deep link to the editor: system back goes to Stitches, then exits (issue #95)*;
  - *a second delete right after the first: system back still goes to Stitches, then exits (issue #95)*.

  Both are **falsifiers**: red on `main`'s two source files, green here.
- The test header, the guard's comment, architecture §10 and the #95 entry now say exactly what the guard matches and what gets past it. Architecture's "no back path reaches the deleted record" names its tests.
- `src/features/guides/presentation/useGuidePlayer.ts:40` (comment only): the stale "`replace('/guides')` fallback" now says that hidden tab screens stay mounted.
- Device script and entry: the Data line asks for two throwaway patterns, because step 3 deletes a second one.

**Gates, fix loop 1:**
- `npm run typecheck` exit 0; `npm run lint` exit 0.
- Targeted (`backControlConvention`, `systemBackNavigation`, `PatternEditorScreen`, `GuideEditorScreen`): 139/139.
- Full `npx jest --ci --runInBand`: **86 suites, 1515 tests, all passed**.
- `origin/main` is unchanged at `e0f9bc0`.

