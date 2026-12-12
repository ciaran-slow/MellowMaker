# MellowMaker Architecture

**Status:** Baseline architecture for PRD0  
**Source of truth:** [`vision.md`](./vision.md)  
**Applies to:** iOS and Android application delivered through Expo and EAS

## 1. Purpose

MellowMaker is an offline-first React Native application for crocheters. It combines a stitch dictionary, personal pattern management, interactive steps, persistent row/stitch counters, and structured guides imported from YouTube.

This document turns the product vision into technical boundaries. It intentionally avoids choosing libraries or services that the repository has not yet adopted. When the implementation establishes a convention, update this document in the same change.

## 2. Architectural drivers

1. **Offline-first core:** Stitch content, patterns, imported guide structure, notes, progress, and counters remain usable without connectivity.
2. **Local durability:** User-created data survives navigation, app restarts, and application upgrades.
3. **Cross-platform behavior:** The same product capabilities ship on iOS and Android from an Expo managed project.
4. **Fast interaction:** Counter taps and step completion update immediately and never wait for a network request.
5. **Safe evolution:** SQLite schema changes preserve existing maker data.
6. **Replaceable network integrations:** YouTube metadata and transcript capabilities are isolated from the local domain because provider behavior and availability can change.
7. **Playful, accessible UI:** Visual energy and animation must not compromise legibility, touch ergonomics, or accessibility.

## 3. System context

```mermaid
flowchart LR
    Maker[Maker] --> App[MellowMaker Expo app]
    App --> DB[(On-device SQLite)]
    App --> Video[YouTube IFrame player in a WebView]
    App --> Import[YouTube metadata/transcript provider]
    EAS[EAS Build] --> App
```

SQLite is the source of truth for core application state. Network services enrich imported guides and provide video playback; they are not dependencies for opening saved content or recording progress.

## 4. Technology baseline

| Concern | Baseline |
|---|---|
| Application | React Native with Expo managed workflow, SDK 52 or later |
| Language | TypeScript with strict type checking |
| Distribution | EAS builds for iOS (`.ipa`) and Android (`.aab`) |
| Local persistence | `expo-sqlite` `~57.0.1`, one application-owned database behind a synchronous connection boundary |
| Identifier generation | `expo-crypto` `~57.0.1` `randomUUID()`, injected into the data layer rather than imported by it |
| Bundled stitch content | One committed JSON document under `src/data/seed`, validated against one documented schema in the test suite and applied through `StitchRepository` |
| Video | YouTube plays through the **YouTube IFrame Player API in a WebView** (`react-native-youtube-iframe` `2.4.1` over `react-native-webview` `13.16.1`), added by issue #11 (see §9.1). `expo-video` stays in the stack only for possible future non-YouTube media. |
| Styling | NativeWind v4 |
| Motion | React Native Reanimated |
| Vector drawing | `react-native-svg` `15.15.4` — the version Expo SDK 57 bundles, so it autolinks and runs in Expo Go with no config plugin and no prebuild. Added by issue #46 for the stitch step drawings; since issue #80 the **static** rendering surface for the step diagrams (see §10), with no animation on it. `tests/reactNativeSvgPin.test.ts` holds the pin. |
| Platforms | iOS and Android |
| Navigation | Expo Router typed routes with Stitches, Patterns, and Guides bottom tabs |
| Transient state and forms | React hooks/context and controlled inputs with pure domain validation; no global store or form dependency |
| Unit/component tests | Jest with `jest-expo` and React Native Testing Library |
| SQL integration tests | In-memory `node:sqlite` using shared production SQL/migration inputs |
| Installed-app smoke tests | Maestro on iOS and Android targets |
| Long lists | React Native `FlatList` virtualization over bounded `Page` repository reads; no third-party list dependency |
| Network metadata | The platform global `fetch` + `AbortController` (no dependency), reached through a `GuideMetadataGateway` contract in `src/data/contracts` with the oEmbed adapter in `src/platform/network`; injected `fetch` keeps it testable offline (see §9.1). Resolved by issue #9. |

The generic network-client-library question stays open, but the **one** network
need PRD0 has — best-effort YouTube metadata — is resolved by issue #9 as the
platform global `fetch` with **no added dependency** (see §9.1); a heavier HTTP
client is introduced only if a later feature justifies it. Expo Router owns typed
navigation, while durable state remains SQLite-authoritative. React hooks own
local drafts, focus, loading, and animation; narrowly scoped context may provide
stable dependencies or cross-screen ephemeral coordination, but it must never
become a second durable entity store. Controlled forms trim, parse, and validate
through pure domain functions that return discriminated success or field-error
results. A state, form, or validation dependency should be introduced only when
later feature complexity justifies changing this recorded decision.

## 5. Application boundaries

The codebase should preserve these logical layers even if the initial folder structure is compact.

Source code follows these boundaries: `src/features/<feature>/presentation`
contains screens and feature orchestration; `src/domain` contains
platform-independent entities, use cases, and validation; `src/data` contains
repository contracts and SQLite or remote implementations; `src/platform`
contains Expo/native adapters; and `src/ui` contains reusable presentation and
theme code. Direct imports are lint-restricted so domain code cannot depend on
React, React Native, Expo, or higher layers; data code cannot depend on Expo,
React Native, routes, feature presentation, or UI, keeping SQL and mapping
engine-neutral and testable without a native runtime; and feature/UI code cannot
import anything from the concrete `src/platform` implementation root. Data
contracts intended for
feature/UI consumption live under `src/data/contracts`; all other `src/data`
paths are treated as concrete implementation paths. These restrictions resolve
the imported file before checking its layer, so aliases and relative paths have
the same boundary.

### 5.1 Presentation

Screens, navigation, accessible controls, and visual states. Presentation code may call feature use cases but must not construct SQL or depend directly on a remote provider.

Expected product areas:

- Stitch dictionary and stitch detail
- Pattern library and pattern editor
- Active pattern viewer with checklist and counter
- YouTube import flow and imported guide viewer

### 5.2 Feature/domain

Owns product behavior and platform-independent types:

- searching and reading stitch guides;
- creating, editing, ordering, and deleting patterns and steps;
- completing or reopening steps;
- incrementing, correcting, and resetting counters;
- parsing supported YouTube URLs;
- creating and editing timestamped guide steps;
- coordinating import results with local persistence.

Domain behavior must not depend on React component lifecycle or a network connection.

`src/domain` exists as of the stitch dictionary. It holds the rules that both
`src/data` and a feature need to agree on, and nothing else: today that is
`stitches/stitchQuery.ts`, the one definition of what a maker's typed query
means, so the repository and the dictionary screen cannot disagree about
whether a query is blank. Lint enforces the direction — `src/domain` may not
import `@/app`, `@/features`, `@/data`, `@/platform`, `@/ui`, React, or Expo,
while `src/data` may import `src/domain`.

### 5.3 Data access

Repositories are the only feature-facing boundary to SQLite. They own queries, transactions, row-to-domain mapping, and write ordering. UI components must not contain SQL.

Remote YouTube access sits behind a separate gateway. Provider response objects are mapped into MellowMaker-owned types before reaching feature code, preventing third-party payload changes from leaking throughout the app.

### 5.4 Platform infrastructure

Contains Expo/native adapters: the `expo-sqlite` connection and the composition
of the opened, migrated app database, the YouTube IFrame player WebView (and the
`expo-video` integration reserved for future non-YouTube media),
connectivity-aware network calls, and EAS/app configuration. Schema and
migrations are engine-neutral and live with the repositories in `src/data`, so
the platform layer holds no SQL. Platform differences should remain behind
narrow interfaces where practical.

## 6. Data model

Schema version 1 is the whole PRD0 schema, version 2 adds bundled-pattern
provenance and the pattern seed ledger (issue #44), and version 3 rebuilds
`pattern_step` and `guide_step` so each carries a named non-empty `CHECK` on
`instruction` (issue #67), and version 4 adds `pattern_section` and rebuilds
`pattern_step` so every step belongs to one named, ordered section (issue #82) —
all defined in `src/data/sqlite/migrations.ts`. That module is the single source of schema truth
for the Expo adapter and for the `node:sqlite` integration tests, and it imports
nothing.

| Table | Responsibility | Key relationships |
|---|---|---|
| `stitch` | Identity, name, abbreviation, difficulty, summary, ownership provenance, and a normalized `search_text` | parent of `stitch_instruction` |
| `stitch_instruction` | Ordered instruction text and local image asset key | `stitch_id` → `stitch`, cascade |
| `pattern` | Project metadata, notes, and `origin` provenance (`bundled`/`user`) | parent of sections, steps, progress, counters |
| `pattern_section` | A named, ordered part of one pattern — "Head", "Body" (version 4). Every pattern has at least one; a migrated or newly created pattern has exactly one, titled **"Steps"**. `UNIQUE (id, pattern_id)` is the composite key `pattern_step` references | `pattern_id` → `pattern`, cascade |
| `pattern_seed_state` | Durable slug-to-pattern seed ledger: which slugs the pattern seed has already inserted. `seed_version` is re-stamped on every apply, so it records the **highest release applied**, not the release that first inserted the slug | `pattern_id` -> `pattern` **set null** |
| `pattern_step` | Ordered row/instruction text for one pattern; `instruction` carries `pattern_step_instruction_not_empty` (version 3). From version 4 `position` is scoped to the step's **section** (`UNIQUE (section_id, position)`) and reading order is `section.position, step.position, step.id` | `pattern_id` → `pattern`, cascade; `(section_id, pattern_id)` → `pattern_section(id, pattern_id)` **restrict** (version 4), so a step can never name another pattern's section and a section that holds steps cannot be deleted |
| `pattern_progress` | One row per pattern holding the active position | `pattern_id` → `pattern` cascade; `active_step_id` → `pattern_step` **set null** |
| `pattern_step_progress` | One row per step holding its `completed_at` instant | `step_id`/`pattern_id` cascade |
| `imported_guide` | Canonical YouTube identity (`video_id` unique), URL, title, creator, thumbnail, notes, metadata sync instant | parent of guide steps and counters |
| `guide_step` | Ordered instruction, optional `video_offset_ms`, transcript excerpt, note, completion, and `origin`; `instruction` carries `guide_step_instruction_not_empty` (version 3) | `guide_id` → `imported_guide`, cascade |
| `counter` | Durable count, kind, maker label, and position for exactly one owner | `pattern_id` or `guide_id`, cascade |

**PRD0 decision 3 is resolved: one maker-labelled counter per project** (issue
#7), not separate row and stitch counters. The working view surfaces exactly one
counter the maker can name (default label **"Rows"**, `kind = 'custom'`),
obtained through the idempotent owner-keyed accessor
`CounterRepository.getOrCreatePrimaryCounter(owner)`: it returns the owner's
existing counter or, on first call, inserts one at position 0 inside a
transaction, so a mount, refresh, or reopen never creates a second row.
`renameCounter(id, label)` rewrites the maker label (the caller passes an
already-normalized, non-empty label from `src/domain/counters/counterLabel.ts`,
the shared rule so the repository default and the presentation rename cannot
disagree) and leaves the value untouched. **The single-counter choice is
enforced at the accessor and the UI, not by a new schema constraint** — the
`counter` table still permits many counters per owner, so a future *deliberate*
multi-counter decision or the guide counters (#10/#11, `owner_kind = 'guide'`)
need no migration. The trade-off is that there is no DB-level "one row per
pattern" guarantee; the idempotent accessor plus the fact that the UI never
calls `createCounter` keeps exactly one in practice, and a repository test pins
the invariant. Issue #7 shipped no migration; the schema was still at
version 1 then, and `counter` is unchanged by version 2.

**A pattern is created whole by one repository method (issue #93).**
`PatternRepository.createPatternWithSections({ title, notes?, sections })`
writes the pattern (`origin = 'user'`), every section at positions `0..n-1` and
every step at positions `0..m-1` within its section, all at one instant, inside
the one guarded transaction — so a failure part way leaves no pattern, section
or step behind. It refuses an empty `sections` before any statement runs.
`createPattern` delegates to it with one `DEFAULT_SECTION_TITLE` section, so a new
pattern has exactly one write path. Like `addSection`, it does not validate
section titles: `pattern_section.title` has no schema floor, so the caller's
`validateSectionTitle` is the only guard (§9.4). No migration shipped with it.

`pattern_progress` is deliberately split in two: one row per pattern for the
active position and one row per step for completion. Each has a single job, both
cascade cleanly, and a viewer restores position and completion with two bounded
reads.

**Guide authoring and completion (issue #10) ship with no migration.** Structured
guide authoring, the offline working view, and the guide counter reuse the
version-1 schema unchanged: `guide_step` already carries instruction, optional
`video_offset_ms`, `transcript_excerpt`, `note`, `completed_at`, `origin`, and a
contiguous `position`, and `counter` already carries the `owner_kind = 'guide'`
owner and its `guide_id` FK, so issue #10 added no migration and no dependency
(the schema was still at version 1 then). Guide steps follow the same conventions as
pattern steps: an append lands at `position = current step count`, a delete
re-compacts the remainder to `0..n-1`, and a reorder validates exact membership
then runs the two-pass `reorderPositions` under `UNIQUE (guide_id, position)`.
Guide **completion is the per-step `guide_step.completed_at` instant**, written by
one absolute statement (`completed_at = now()` or `NULL`, no read-modify-write);
it deliberately does **not** bump `imported_guide.updated_at`, because completion
is working state and must not churn library recency — the same stance as pattern
completion living in a separate table. Unlike a metadata refresh, a deliberate
`updateGuideDetails` **does** rewrite the maker's title (and notes).

**Guides derive current/next and store no active pointer.** A guide has **no
`guide_progress` table** and #10 adds none (that would be a migration). The guide
working view reuses the pure `resolvePatternProgressView` with
`activeStepId: undefined`, so **current is always the first incomplete step**;
completing an out-of-order step never moves current (first-incomplete is
unchanged). The consequence is deliberate: guides have no persisted "Work on step
N" selection like the pattern viewer, only completion state and the derived
place. Timestamps are display/authoring only in #10; **issue #11 makes a
timestamped step badge a button that seeks the player** (§9.1).

The interactive pattern viewer (issue #6) reads these two tables and derives the
maker's place rather than storing it. Completion is the per-step `completed_at`
instant; the maker's position is the single `pattern_progress.active_step_id`.
The **current/next step is computed, never stored** (`src/domain/patterns/patternProgress.ts`):
it is `active_step_id` when that names an existing *incomplete* step, else the
first incomplete step by position, else none ("pattern complete"). Completing the
current step auto-advances `active_step_id` to the next incomplete step (or clears
it), so the restored position matches where the maker will work next; completing
an out-of-order step never moves the pointer. There is **no** scroll/offset
column — "viewing position" is the active step scrolled into view, and precise
scroll restoration is a presentation concern, not persisted state.

Conventions every table follows:

| Rule | Decision |
|---|---|
| Identity | `id TEXT PRIMARY KEY` holding a generated v4 UUID. Never a name, slug, or list position. |
| Timestamps | `INTEGER` milliseconds since the Unix epoch, UTC, in a column whose name ends in `_at`. One unit everywhere. |
| Calendar dates | A wall-clock date stores ISO-8601 `YYYY-MM-DD` `TEXT`. Version 1 has no such column; every temporal value is an instant. Conversion to local time happens only in presentation. |
| Ordering | Explicit `position INTEGER NOT NULL CHECK (position >= 0)`, contiguous from 0 within its parent, `UNIQUE (<parent>_id, position)`. Reads always `ORDER BY position ASC, id ASC`. A pattern step's parent for ordering is its **section** (version 4): a pattern's steps are read `ORDER BY section.position, step.position, step.id`, and the completed-steps read orders the same way. |
| Recency | `pattern` has no manual position; the library orders by `updated_at DESC, id ASC` through `pattern_recent_idx`. Manual positions exist only where the maker reorders: stitch instructions, pattern sections, pattern steps, guide steps, counters. |
| Booleans | Not stored. Completion is a nullable `completed_at` instant, so "when" is never lost. |
| Deletion | Every child of an aggregate root is `ON DELETE CASCADE`, with one deliberate exception: `pattern_step`'s section key is `ON DELETE RESTRICT` (version 4, issue #82), so a section that still holds steps structurally cannot be deleted — the editor's "Ungroup section" moves its steps into the neighbouring section first, and `deletePattern` deletes a pattern's steps before the pattern itself (§7 rule 11). Exactly two columns are `ON DELETE SET NULL`, both deliberately. `pattern_progress.active_step_id`, so deleting one step clears the pointer instead of destroying the pattern's progress. `pattern_seed_state.pattern_id` (version 2), so the ledger row **outlives the pattern it created**: if a cascade removed it, the next launch would see an unledgered slug and resurrect a bundled pattern the maker deliberately deleted. `ON UPDATE` is omitted because identifiers are immutable. |
| Ownership | Two different marks for two different jobs. `stitch.ownership` (`seed`/`user`) with `stitch.seed_version` and `stitch.user_modified_at` governs **seed write authority**: a stitch release may insert or update only rows where `ownership = 'seed'` and `user_modified_at IS NULL`. `pattern.origin` (`bundled`/`user`) records **provenance only** and grants the seed nothing, because a bundled pattern is fully maker-owned from the instant it lands - it is freely editable, reorderable, and deletable, so there is no `user_modified_at` on `pattern` and nothing ever asks whether the maker has edited one. A maker-created pattern is always written `'user'` explicitly, which makes "a maker can never create a bundled pattern" structural. `imported_guide` and its children stay unmarked and are always maker-owned. |
| Search | `stitch.search_text` is a stored generated column, `lower(trim(name)) \|\| ' ' \|\| lower(trim(abbreviation))`, indexed, so case- and whitespace-insensitive lookup cannot drift from its source columns. `StitchRepository.searchStitches` matches it with two token-prefix `LIKE ? ESCAPE '\'` clauses — `q%` and `% q%` — so an abbreviation matches as a whole token (`dc` never returns *Half double crochet* through `hdc`), a multi-word name still matches across its space, and the first clause stays index-eligible. `%`, `_`, and `\` a maker typed are escaped at that boundary rather than stripped during normalization, and results are ordered `search_text ASC, id ASC` like browse. No FTS table, no dependency, no migration. |
| Exclusive owners | `counter.owner_kind` plus paired `CHECK`s guarantee exactly one pattern or one guide owner. `UNIQUE (pattern_id, position)` and `UNIQUE (guide_id, position)` order each owner independently because SQLite treats `NULL`s in a unique index as distinct. |
| Cross-parent references | A reference that must stay inside one aggregate derives its parent in SQL rather than trusting the caller. `pattern_progress.active_step_id` and `pattern_step_progress.pattern_id` are both written by `INSERT ... SELECT ... FROM pattern_step WHERE id = ?`, so a step from another pattern — or no step at all — writes nothing instead of pointing a pattern at a position it does not own. |
| Text | Trimmed by the caller before insert; the schema never trims silently except in the generated search column. From version 3 the two step-instruction columns carry a **floor** as well: `CHECK (trim(instruction, char(9,10,11,12,13,32,160,65279)) <> '')`, named `<table>_instruction_not_empty`. It never trims or rewrites — a stored `' Chain 41 '` stays byte-identical — it only refuses text that is *entirely* whitespace, so no writer can persist a nameless step (issue #67). SQLite's one-argument `trim(X)` strips only U+0020, which is why the character set is spelled out; that set is a strict **subset** of `String.prototype.trim()`'s, so the schema can never refuse a value the domain validators accept. **Known bound, accepted knowingly:** the subset omits the exotic Unicode spaces `String.prototype.trim()` also strips — U+1680, U+2000-U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 — so an instruction consisting solely of, say, an ideographic space still persists at the schema layer (measured: a BMP-wide sweep found zero code points the schema refuses that JS `trim()` keeps, and these as the only ones it keeps that JS `trim()` strips). Enumerating twenty more code points in frozen DDL would cost more review than it buys, and the floor is not a duplicate of the domain guard. The validators stay the primary defence and keep owning the maker-facing message. |

### 6.1 Seed content

Two bundled content sets follow the same convention - a committed JSON document,
one module that *is* its documented format, and a loader with a version guard -
and diverge on exactly one point: the stitch seed revises in place, the pattern
seed only ever inserts. `createAppDatabase` applies the stitch seed and then the
pattern seed, so `DatabaseGate`'s ready state means migrated *and* both content
sets seeded.

#### Bundled stitch content

Bundled stitch content is one committed JSON document,
`src/data/seed/stitchSeed.json`, holding a document-level `seedVersion`, an
in-band `"terminology": "US"` declaration, and the records themselves. It lives
in `src/data` because that layer owns bundled data and the repository contract;
`src/domain` may not import `@/data/*`, and feature/UI code already cannot reach
a non-contract `src/data` path. JSON rather than a TypeScript literal keeps
shipped content as data validated at a boundary.

`src/data/seed/stitchSeedDocument.ts` is the one documented format. Its
`parseStitchSeedDocument` returns a discriminated result and collects every
issue, so a malformed record is a red gate rather than shipped content, and the
committed document is validated in the test suite on every run.

| Concern | Decision |
|---|---|
| Seed identity | The kebab-case `slug` is frozen at authoring time. A release is matched by slug, so a changed slug would insert a duplicate stitch. `stitch.id` stays a v4 UUID assigned on first insert and never rewritten, so later references survive content revisions. |
| Version | One monotonically increasing integer per document, never per record, stamped onto every row a release touches. |
| Launch guard | `StitchRepository.appliedSeedVersion()` reads `MAX(seed_version)` over seeded rows. An equal or higher applied version skips the import, so relaunch performs one bounded aggregate and no writes, and an older build cannot rewrite newer content — the same refusal stance as `unsupported-schema-version`. `MIN` would re-import forever once a maker edited one row. |
| Revision, not deletion | A release may add or revise records in place. No seed delete path exists in the contract, because retiring a bundled stitch would strand a maker who relies on it. |
| Maker data | The repository's `ownership = 'seed'` and `user_modified_at IS NULL` filter is the only write path, so a release never overwrites a maker edit or a maker-owned stitch. |
| Invocation | `createAppDatabase` applies the bundled content after migrations, inside its existing `try`. `DatabaseGate`'s ready state therefore means migrated *and* seeded, so dictionary screens own no seeding state, and a seed failure reuses the existing rollback-and-retry path. |
| Error taxonomy | `StitchSeedError` is deliberately outside `DatabaseError`'s four codes: invalid bundled content is not a database condition. The gate maps it to its unexpected-error state and offers a retry, and the committed content gate makes that state unreachable in a shipped build. |

#### Bundled pattern content

Bundled pattern content is `src/data/seed/patternSeed.json` - six original
beginner patterns (issue #44) with a document-level `seedVersion`, an in-band
`"terminology": "US"` declaration, and plain-string steps whose array index
becomes `pattern_step.position`. `src/data/seed/patternSeedDocument.ts` is its one
documented format, mirroring the stitch parser's collecting discriminated result.

| Concern | Decision |
|---|---|
| Seed identity | The kebab-case `slug` is frozen at authoring time and is the key of `pattern_seed_state`. `pattern.id` is a v4 UUID assigned on insert. The `pattern` table itself carries no slug: identity for the seed lives in the ledger, not on the maker's row. |
| Version | One monotonically increasing integer per document, never per record. `insertSeededPatterns` stamps **every** ledger row to the applied release at the end of the run, including rows it skipped, so a bump that adds no new slug still moves the guard and is not re-attempted on every relaunch. A row's `seed_version` therefore answers "what is the highest release this database has applied", never "which release introduced this slug" - nothing records the latter, and nothing needs it. |
| Launch guard | `PatternRepository.appliedPatternSeedVersion()` reads `MAX(seed_version)` over **`pattern_seed_state`**, never over the pattern rows. Reading it from the rows - the way the stitch guard reads `stitch` - is the resurrection bug: a maker who deleted every bundled pattern would drive the aggregate to `NULL` and get all six back on the next launch. The guard is only the fast path; the per-slug ledger check inside `insertSeededPatterns` is the actual mechanism, and it deliberately never consults the `pattern` table. |
| Revision policy | **Insert-only. The pattern seed never updates and never deletes.** A slug the ledger records is skipped whether the maker still has the pattern, has retitled and reordered it, or has deleted it. A bundled pattern becomes the maker's property on insert - they may be mid-project on it with completion rows, an active-step pointer, and a counter - so a release that rewrote its text would destroy live work and could orphan `pattern_progress.active_step_id`. A bumped version may therefore add **new slugs only**. This is the deliberate divergence from the stitch seed. |
| Recency anchoring | `insertSeededPatterns` reads `MIN(updated_at) FROM pattern` **once, before the loop** (or `now()` on an empty library) and writes record *i* at `anchor - 1 - i`. The six instants are strictly distinct and strictly descending, so document order is the fresh-install library order; and because they sit below the oldest existing row, the starters never push a maker's in-progress project down the library. A per-insert `now()` would tie the rows within one millisecond - random order on every install - and float them above the maker's own work. |
| Maker data | No write path touches a pattern the seed did not create in that same call. There is no seed update statement and no seed delete statement anywhere in the repository module. |
| Invocation | `createAppDatabase` calls `applyBundledPatternSeed` immediately after the stitch seed, inside the same `try`, so a failure rolls its transaction back and reuses the gate's retry. |
| Error taxonomy | `PatternSeedError` sits outside `DatabaseError`'s four codes for the same reason `StitchSeedError` does; the gate maps it to its unexpected-error state. |

Presentation is unchanged by bundled patterns: the library renders whatever
`listPatterns()` returns, and there is deliberately **no badge, filter, or visual
distinction** for a bundled row (a mark on a pattern the maker can freely
retitle, reorder, and delete would be noise). `origin` is carried on
`PatternSummary` so a later deliberate decision needs no migration. The "No
patterns yet" empty state remains implemented and correct - it is now reached
only after a maker clears their library rather than on first launch.

The approval, authorship, imagery, attribution, and update-policy record for both
sets is [`content-provenance.md`](./content-provenance.md) (sections 2-7
stitches, sections 8-11 patterns).

### 6.2 Backup and restore (issue #123)

The maker can save the whole library as one file and restore it, on the same
phone or another, replacing everything (owner decisions on #123: restore
replaces everything after a confirmation with counts; starters and the seed
ledger are included; readable unencrypted JSON with a SHA-256 check; no
reminder; photos later).

**The file (format version 1).** `src/data/backup/backupFormat.ts`. Pretty-printed
JSON, two-space indent, `format` first:
`{ format: "mellowmaker-backup", formatVersion: 1, schemaVersion, createdAt,
appVersion, counts, data, sha256 }`. `schemaVersion` is the database's
`user_version` when the file was made. `data` maps each backed-up table to its
rows, columns in `PRAGMA table_info` order, rows by primary key
(`tests/backupService.test.ts`, "the export lists every table's rows by primary
key"). `sha256` is the lowercase hex SHA-256 of the compact JSON of every other
envelope member, in the order above (`digestInput`; `expo-crypto` on a phone,
`node:crypto` in Jest). So a file damaged, cut short, or edited without
recomputing the digest is refused as `damaged`, including an edited `createdAt`
(the date the confirmation shows) or `appVersion` (fix loop 1 of #123; before
it the digest covered `data` alone). The digest input is built from the
parsed envelope, not from the file's bytes, so "edited" means a value
changed: a file re-indented, compacted, given CRLF line endings or with its
top-level members reordered restores the same library as the original, while
the members of a row reordered (which changes the compact JSON) is `damaged`
(`tests/backupService.test.ts`, "fix loop 2: what the digest does not see").
The digest is not a signature: anyone can
recompute it, and a file edited that way restores if it passes the checks
below, as the library it then describes. The rules below do not rely on it.

**What is in it.** `BACKUP_TABLES`: `pattern`, `pattern_section`,
`pattern_step`, `pattern_progress`, `pattern_step_progress`,
`pattern_seed_state`, `imported_guide`, `guide_step`, `counter`.
`EXCLUDED_TABLES`, each with its reason: `stitch` and `stitch_instruction`
(bundled content the app reseeds). `tests/backupTables.test.ts` (G2) fails when
a table is in neither list, so a new table (for example #97's `pattern_photo`)
must be classified before it merges.

**Restore runs in two steps.** `prepareRestore(text)` writes nothing to the
library (every refusal case in `tests/backupService.test.ts` compares a full
dump before and after):

1. Size: text over 16 MiB (`MAX_BACKUP_BYTES`) of UTF-8 is refused
   (`too-large`) before it is parsed. The file adapter also refuses a file the
   provider reports as larger before reading it; Android reports `0` when the
   provider gives no size, so that check alone does not hold there (**read**:
   `expo-file-system` 57.0.2 `SAFDocumentFile.kt:89-91`), and the text check
   is the one that always runs. One leading byte-order mark is removed (n1).
2. `JSON.parse`, then a closed envelope key set. A newer `formatVersion` or
   `schemaVersion` is refused (`newer`) before any database is opened.
3. Digest and `counts` (`damaged`).
4. The rows are loaded into a new in-memory scratch database built by the
   production migrations up to the **file's** schema version, with foreign keys
   on, closed table and column sets, no type coercion and an id pattern
   (`invalid`).
5. The production migrations bring the scratch database to the current schema,
   and `PRAGMA foreign_key_check` must be empty. Old files are upgraded by the
   same code that upgrades a phone, not by a second copy.
6. The library invariants SQLite accepts but the app does not
   (`src/data/backup/libraryInvariants.ts`): step progress and the active step
   belong to their pattern, positions are contiguous, every pattern has a
   section, one counter per owner, video ids and watch URLs are canonical,
   times are not negative (`invalid`).
7. n2: a guide thumbnail not on `https://i.ytimg.com/` is set to null and
   counted; the maker is told a refresh brings the picture back.

The scratch database is closed in a `finally` (`tests/backupService.test.ts`
covers success and a refusal at the load, the invariants and the migration).
`commitRestore(staged)` then deletes the backed-up tables child-first and
inserts parent-first in **one** `BEGIN IMMEDIATE` transaction, checks foreign
keys and each table's count, and rolls back on a failure inside it
(`write-failed`, library unchanged: R4, and the foreign-key and recount cases).
If `COMMIT` itself throws, the shared transaction runner issues no `ROLLBACK`
(`src/data/sqlite/transaction.ts`, unchanged since #18; no reachable trigger
found; `docs/runbooks/test-debt.md`).

**Export checks itself.** `createBackup` reads in one transaction and runs
`prepareRestore` on its own output; a library that would not restore is not
saved (`self-check-failed`). That includes size: a library whose backup text
would be over 16 MiB fails step 1 of its own check, so Back up now says
"Something in your library can't be backed up yet." and no file is written
(`tests/backupService.test.ts`, "a library whose backup would be over 16 MiB
is self-check-failed"). Before fix loop 1 of #123 such a library saved a file
that could not be restored.

**After a restore** `DatabaseGate` remounts the whole navigator by a keyed
`Fragment`, so no screen keeps state read from the old library (an editor
draft, a hidden tab's list), and shows a one-shot notice on the backup screen.
There is no navigation.

**Files.** `src/platform/backup/expoBackupFiles.ts` is the one file that uses
`expo-file-system` 57.0.2: `Directory.pickDirectoryAsync` and `createFile` to
save, `File.pickFileAsync` to read (`tests/offlineColdStart.test.tsx` O2 walks
the backup modules). A name that is taken is retried once as ` (2)`, and a
write whose size does not match is deleted (`tests/expoBackupFiles.test.ts`).
On iPhone `createFile` refuses an existing name (**read**:
`ios/FileSystemPath.swift:26-30`); on Android what a provider does with a taken
name is its own behaviour (**not established**: the module only calls
`DocumentFile.createFile`). The iPhone picker hands the app a copy of the
picked file inside its own storage (`asCopy: true`, **read**:
`ios/FilePickingUtils.swift:71-86`), which the app does not delete; Android
keeps a persistable read permission for each picked file and folder (**read**:
`FilePickerContract.kt:45-49`), which the app does not release. The module is imported lazily, so a
build without it shows "Backup isn't available in this version of the app."
The share sheet is a later issue.

**Evidence.** `tests/backupService.test.ts` (R1 round trip, R2 schemas 1–3, R3
newer, R4 a failure on the first, a middle or the last insert, R8 size, F1–F16
refusals), `tests/backupProperties.test.ts` (PT1–PT4 over generated libraries),
`tests/expoBackupFiles.test.ts`, `tests/BackupScreen.test.tsx`,
`tests/backupNavigation.test.tsx`. Not established: the pickers on a phone,
`expo-sqlite` with U+0000 inside bound text, and restore time under Hermes
(`docs/runbooks/deferred-smokes/123-issue-123.md`).

## 7. SQLite lifecycle

1. **One connection.** `src/platform/database/expoSqliteConnection.ts` opens
   `mellowmaker.db` once with `SQLite.openDatabaseSync` (the cached default
   connection), sets `PRAGMA journal_mode = WAL`, and adapts the synchronous
   `expo-sqlite` API to `SqliteConnection` — the one engine-neutral SQL surface
   every data module uses. `getFirstSync`'s `null` becomes `undefined` so callers
   have a single absent value. WAL is set only in the platform adapter, because it
   is a property of the real file rather than of the in-memory test harness.
2. **Foreign keys.** `initializeDatabase` runs `PRAGMA foreign_keys = ON` outside
   any transaction (the pragma is a no-op inside one), reads it back, and throws
   `DatabaseError('foreign-keys-unavailable')` unless it reports `1`.
3. **Version.** `PRAGMA user_version` is the authoritative integer schema version.
   It lives in the file header and is transactional with the migration that sets
   it, so it cannot desync from the schema. A version above the latest known
   migration throws `DatabaseError('unsupported-schema-version')` and touches
   nothing: a downgraded app must never rewrite a newer database.
4. **Migrations.** Pending migrations run in ascending version order, each inside
   one `BEGIN IMMEDIATE` transaction that ends by setting `PRAGMA user_version`.
   `BEGIN IMMEDIATE` takes write intent up front. Pragmas cannot be
   parameterized, so the version is interpolated after `Number.isInteger`
   validation; this is the single documented exception to parameterized SQL and it
   never touches maker input.
5. **Failure.** SQLite keeps DDL and `user_version` inside the transaction, so a
   failed migration rolls back schema, rows, and version together and raises
   `DatabaseError('migration-failed')` carrying the current and failing versions.
   There is no `DROP`, no delete-and-recreate, and no reset control anywhere.
   Re-running initialization after a failure is safe and resumes from the last
   good version.
6. **Error taxonomy.** `DatabaseError` (in `src/data/contracts`) carries exactly
   `open-failed`, `foreign-keys-unavailable`, `migration-failed`,
   `unsupported-schema-version`, and `empty-step-instruction`. The first four are
   lifecycle states; the fifth (issue #67) is the one **write-constraint** state,
   raised when a step-instruction `CHECK` refuses a write. Its messages carry
   codes and version numbers only, never maker content.
   `src/data/sqlite/writeErrors.ts` owns the mapping: it matches the constraint
   name inside SQLite's own `CHECK constraint failed: <name>` message with
   `includes` (so `expo-sqlite`'s native-call prefix is tolerated) and re-throws
   anything else untouched. It sits **outside** the transaction runner, so a
   refusal rolls the whole write back before the typed error escapes. There is
   deliberately **no** JavaScript pre-check in `src/data`: one would re-create
   the "every caller remembers" pattern #67 removes and would make the `CHECK`
   unreachable in production, so a regression in it would be invisible.
7. **Upgrade coverage.** Every future schema change appends a migration and ships
   its own populated fixture case that asserts literal maker rows survive.
   `LATEST_SCHEMA_VERSION` is **4**. Migration 4 (issue #82) creates
   `pattern_section`, backfills one section titled `'Steps'` per pattern, and
   rebuilds `pattern_step` with `section_id`; it is declared
   `foreignKeys: 'off'` (rule 9, rule 11). Its populated upgrade fixture is the
   "upgrades a populated version-3 database: every row survives and each pattern
   gets one "Steps" section" case in `tests/databaseInitialization.test.ts`,
   which starts from `MIGRATIONS.filter(m => m.version <= 3)` plus
   `insertPopulatedBaseline` **and** `insertSeedLedgerBaseline` (a bundled
   pattern, a live and a tombstone ledger row, and a zero-step pattern) and
   asserts every step row literally, exactly one section per pattern with its
   pattern's instants and a v4-UUID id, the completion instant and active
   pointer, both guide steps' full rows, both counters, both ledger rows, the
   table and index list, no `%_new` table, a clean `foreign_key_check`, and
   `PRAGMA foreign_keys` back at `1`. The migration-3 cases filter `MIGRATIONS`
   to `version <= 3` so they stay migration-3 tests. Migration 3 (issue #67) rebuilds
   `pattern_step` and `guide_step` through SQLite's 12-step table-rebuild
   procedure so each carries a named non-empty `CHECK` on `instruction`, and is
   declared `foreignKeys: 'off'` (rule 9). Its populated upgrade fixture is the
   "upgrades a populated version-2 database without losing a row, an instant, or
   a pointer" case in `tests/databaseInitialization.test.ts`, which starts from
   `MIGRATIONS.filter(m => m.version <= 2)` plus `insertPopulatedBaseline` and
   asserts literal step ids and instructions in position order, both guide steps'
   `origin`, offsets and transcript excerpts, both counters, the completion
   instant, the active pointer, an unchanged table and index list, no `%_new`
   table left behind, and `PRAGMA foreign_keys` reading back `1`. A pre-existing
   empty-instruction row is **repaired**, not deleted and not fatal: the copy
   `SELECT` rewrites it to the frozen literal `'Add an instruction for this
   step'`, keeping its id, position, timestamps, `origin`, completion instant and
   active pointer, so a maker gets a visible editable row instead of a nameless
   one — and an app that could never migrate. Migration 2 (issue #44) adds
   `pattern.origin TEXT NOT NULL DEFAULT 'user' CHECK (origin IN ('bundled','user'))`
   - the default is what backfills every pattern an installed version-1 database
   already holds - and creates `pattern_seed_state`. Its populated upgrade
   fixture is the "upgrades a populated version-1 database to version 2 without
   losing maker data" case in `tests/databaseInitialization.test.ts`, which
   starts from `MIGRATIONS.filter(m => m.version === 1)` plus
   `insertPopulatedBaseline`, then asserts literal titles, notes, step order, the
   active pointer, the completion instant, the guide step's offset and note, the
   counter at 7, `origin = 'user'` on every pre-existing row, and an empty
   ledger.
8. **What migration 2 established for migration 3.** #44 was the repository's
   first real migration. Five of its choices are conventions to reuse rather than
   one-offs:
   - **The populated fixture is a column-naming helper, not a snapshot of the old
     schema.** `tests/support/populatedBaseline.ts` names every column in every
     insert, so the same helper is valid against version 1 and version 2
     unchanged, and stays valid at 3. A fixture written as
     `INSERT INTO pattern VALUES (...)` would have to be forked per version.
     Extend the helper; do not copy it.
   - **The upgrade case starts from the production `MIGRATIONS` array**, filtered
     to the previous versions (`MIGRATIONS.filter(m => m.version === 1)`), never
     from a hand-written DDL copy of the old schema. The previous schema under
     test is then by construction the one the app actually shipped.
   - **Backfill in the DDL where the column allows it.**
     `ADD COLUMN ... NOT NULL DEFAULT 'user'` backfills every existing row inside
     the same migration transaction; a follow-up `UPDATE` would add a second
     failure point for the same outcome. The plan verified the exact statement
     against `node:sqlite` *before* prescribing it, which is what made the
     backfill claim reviewable rather than hopeful — do that too.
   - **Version state that must outlive its rows belongs in its own table.** The
     stitch seed derives its applied version from the seeded rows; the pattern
     seed cannot, because a maker can delete every one of them. Any future seed
     whose rows the maker can delete needs a ledger read with `MAX` over the
     ledger and an `ON DELETE SET NULL` tombstone - never an aggregate over its
     own output.
   - **Synthetic migration cases derive from `LATEST_SCHEMA_VERSION + 1`**, so
     bumping the version does not require editing them.
9. **What migration 3 established for migration 4.** #67 was the first migration
   to *rebuild* a table rather than add to one. Six of its choices are
   conventions to reuse:
   - **A `DROP` of a referenced table requires `foreignKeys: 'off'`.** With
     enforcement on, `DROP TABLE` performs an implicit `DELETE` of every row
     first, and that fires `ON DELETE` actions. Measured on a populated database:
     rebuilding `pattern_step` with foreign keys **on** empties
     `pattern_step_progress` and nulls `pattern_progress.active_step_id`, and the
     migration then **commits and reports success**. It raises nothing. That is
     the worst failure mode this repository can have and it is one missing pragma
     away. `PRAGMA defer_foreign_keys = ON` does **not** substitute — it defers
     violation *checking*, not the *actions*, and the rows still vanish.
   - **The read-back after disabling is mandatory.** `PRAGMA foreign_keys` is a
     silent no-op inside a transaction (measured both directions), so the toggle
     lives in the runner rather than in `statements` — and a swallowed disable
     produces exactly the silent loss above, so the runner reads the pragma back
     and refuses to begin unless it reports `0`.
   - **`PRAGMA foreign_key_check` is the runner's job**, because it returns rows
     rather than throwing and `statements` go through `connection.execute`, which
     discards results. Placed in the statement list it would be a silent no-op —
     the same class of defect as an unmatched Maestro `assertNotVisible`.
   - **Step 6 strictly precedes step 7**: drop the old table, *then* rename the
     new one into its place. Renaming the old one out of the way first is the
     documented way to get other tables' `REFERENCES` clauses silently rewritten.
   - **A repair belongs in the copy `SELECT`, never in a follow-up `UPDATE`** —
     migration 2's "backfill in the DDL" convention restated for a rebuild. One
     expression inside a statement that has to run anyway is one failure point
     instead of two, and the new table's `CHECK` is what proves the repair
     worked.
   - **A migration's literals are frozen and never imported from the domain.** A
     migration is a historical record: a copy change in a validator's message
     must not retroactively alter what a device already wrote. The tests write
     the same literal out independently rather than importing it.
   - **A runner capability flag decides two contracts, not one.**
     `foreignKeys: 'off'` answers *"does this rebuild run with enforcement off?"* **and**
     *"does a migration that does not declare it keep enforcement on for its own
     statements, and skip `foreign_key_check`'s whole-database scan?"* Only the
     first is anyone's acceptance criterion; the second arrives as a stated
     consequence and therefore with no test attached, so widening the runner's
     `migration.foreignKeys === 'off'` to a constant `true` left every suite in
     the repository green. Any future flag on `Migration` inherits this shape:
     name the **opting-out** contract as its own case, asserting which pragmas
     each kind of migration issues and where they fall relative to
     `BEGIN IMMEDIATE` and `COMMIT`.
   - **A new `*_instruction_not_empty` constraint must be added to
     `EMPTY_INSTRUCTION_CONSTRAINTS`** in `src/data/sqlite/writeErrors.ts`, or
     its refusal reaches the maker as a raw SQLite error instead of
     `DatabaseError('empty-step-instruction')`. That list is a hand-written
     enumeration — deriving it at runtime would mean querying `sqlite_master` on
     the error path — so it is kept honest by a **walk** rather than by this
     paragraph: `tests/databaseSchema.test.ts` reads every `CONSTRAINT <name>
     CHECK` out of the built latest schema and asserts the list equals the
     `*_instruction_not_empty` names it finds. Give a third table such a
     constraint and that test is red until the name is mapped.
10. **The probe that must run before a schema change is prescribed.** Both of
    migration 3's load-bearing findings — the foreign-keys-off requirement and
    the two-argument `trim` — came from *running* the statements against
    `node:sqlite` during planning, not from reading documentation. The
    documentation states both; neither was believed until measured, and the
    one-argument `trim` reading would otherwise have shipped a floor strictly
    weaker than `String.prototype.trim()` while looking exactly like the issue
    asked. Migration 2 established "verify the statement before prescribing it"
    (rule 8); migration 3 fixes the **shape** of that probe, which is reusable
    verbatim:
    - Open a `node:sqlite` database through `tests/support/sqliteHarness.ts`, so
      the probe runs the production connection boundary rather than a second
      one, and migrate it to the **previous** version with
      `MIGRATIONS.filter((m) => m.version <= n - 1)`.
    - Populate it with `insertPopulatedBaseline` — real rows, real children,
      real progress — never an empty database. An empty database cannot show a
      cascade firing.
    - Run the candidate statements and record, as a table, the row counts and
      the specific column values of **every referencing table**, before and
      after. **The destructive-cascade check is a named step, not a judgement
      call:** for each table the change `DROP`s or rewrites, list what references
      it and with what `ON DELETE` action, run the change once with
      `PRAGMA foreign_keys = ON` and once with it `OFF`, and put both columns in
      the plan. The FK-on run of migration 3 raised nothing, committed, set
      `user_version`, and reported success having destroyed every completion
      instant — a probe that only checks for a thrown error sees a clean pass.
    - Probe each *rejected* alternative too, and record its measured failure
      rather than a reason it "would not work": `PRAGMA defer_foreign_keys = ON`
      is the tempting one here, it can be set inside a transaction, and it
      leaves the progress rows at zero all the same.
    - Where the change is a predicate, sweep its **inputs**, not its examples: a
      row per candidate value against the issue's predicate and the chosen one,
      including the values that must stay *accepted*, so the plan shows the
      predicate is not a reject-all.
    Paste the resulting tables into the plan as evidence. They are what make a
    migration claim reviewable rather than hopeful, and they are what let verify
    reproduce the hazard independently instead of taking the diff's word for it.

11. **What migration 4 established for the next migration.** #82 was the first
    migration to add an ordered child entity *between* an aggregate root and an
    existing child. Four of its choices are conventions to reuse:
    - **Ids a frozen migration must generate are generated in SQL.** `migrations.ts`
      imports nothing, so the injected `newId` is unreachable from a statement
      list. The backfill builds a v4 UUID from `randomblob`/`random()` inside the
      `INSERT … SELECT` (re-evaluated per row; measured distinct and
      format-valid), and runtime writes keep using the injected `newId`.
    - **A rebuild drops every index its old `UNIQUE` clauses provided — re-create
      the ones a child key still needs.** The old `UNIQUE (pattern_id, position)`
      autoindex was the only index on `pattern_step.pattern_id`; without it the
      pattern-delete cascade and every `WHERE pattern_id = ?` scan the table.
      Migration 4 adds `pattern_step_pattern_idx` explicitly. Read the query
      plans (`EXPLAIN QUERY PLAN`) before and after a rebuild.
    - **`ON DELETE RESTRICT` beside a cascade depends on cascade order, so never
      rely on one statement.** SQLite runs a parent's `ON DELETE` actions in
      table-creation order. As migrated, `DELETE FROM pattern` cascades the steps
      before the sections and succeeds; after any later rebuild of
      `pattern_section` (which re-creates it after `pattern_step`) the section
      cascade runs first and `RESTRICT` refuses the delete (measured). So
      `deletePattern` deletes the pattern's steps first, then the pattern, in one
      transaction — order-independent — and
      `tests/repositories.test.ts` R14 pins it by rebuilding `pattern_section`
      and then deleting a pattern. A future rebuild of a `RESTRICT` parent
      without `foreignKeys: 'off'` fails loudly instead of destroying rows, which
      is a side benefit, not a reason to relax rule 9.
    - **A row moving between two parents is parked at `2 × POSITION_OFFSET`.**
      `reorderPositions` lifts a parent's rows into
      `[POSITION_OFFSET, 2 × POSITION_OFFSET)`; a row parked in the target at only
      `+POSITION_OFFSET` collides with one of them or not depending on the order
      SQLite scans the rows (a mover with a higher rowid than the target's rows
      fails — measured, pinned by R7). `POSITION_OFFSET` is exported from
      `reorderPositions.ts` so the park value is derived from the one constant.
    - **Two of these rules are enforced by tests** (#82 retro).
      `tests/migrationConventions.test.ts` fails when a migration drops a table
      without `foreignKeys: 'off'` (rule 9). It also fails when a foreign-key
      child column is not the first column of any index; two bounded
      `SET NULL` keys are accepted by name. Cascade order and the park value
      have no such test; R14 and R7 pin them.

Repositories are built by `createRepositories` over one `RepositoryContext`
(connection, transaction runner, injected clock, injected identifier generator),
so `src/data` never imports Expo and tests stay deterministic. Multi-record
operations — creating a pattern with steps, saving an imported guide, applying a
seed release, reordering — run in one transaction; nested calls use savepoints so
one repository method can compose another. Because the SQL API is synchronous and
shared, a read-modify-write cannot interleave; counter and completion writes
additionally use one statement (`MAX(0, value + ?)` and an `ON CONFLICT` upsert)
so rapid interaction cannot lose an update. Reordering under
`UNIQUE (<parent>_id, position)` runs two passes inside one transaction — offset
every affected row, then write final positions — because SQLite cannot defer a
unique constraint. List reads are bounded by `Page` (default 50, hard cap 200).

Data-dependent UI is gated: `src/ui/database/DatabaseGate.tsx` takes an
`initialize` function typed only by `src/data/contracts`, owns an
`initializing`/`ready`/`failed` state machine, publishes the repositories through
narrow context, and renders children only when ready. `src/app/_layout.tsx` is the
composition root and the only place that references `src/platform`.

## 8. Offline and synchronization model

PRD0 has no account or cloud synchronization requirement. SQLite is authoritative.

| Capability | Offline behavior |
|---|---|
| Browse/search stitch dictionary | Fully available |
| Open/edit personal patterns | Fully available |
| Complete steps and use counters | Fully available and persisted immediately |
| Open saved imported guide text/steps | Fully available |
| Play a YouTube video | Network may be required; show an explicit unavailable state |
| Import or refresh YouTube metadata/transcript | Network required; failure must not alter an existing saved guide |
| Back up or restore the library to a file | Fully available: no network; the maker picks the folder or file (§6.2) |

An import should stage and validate remote data before committing it locally. A failed refresh must leave the last saved guide usable. PRD0 does not download YouTube media for offline playback.

The offline-first core is a **test-enforced boundary** (issue #12). Cold start, the bundled seed, and every core read/write path — dictionary, patterns, step progress, counters, and saved-guide text — reference no network gateway or `fetch`. This is pinned by `tests/offlineColdStart.test.tsx`: a behavioural airplane-mode cold start that runs the real migrations plus a populated baseline and exercises each core flow with the global `fetch` stubbed to throw, asserting it is never called, and a static import guard asserting the enumerated core modules match no network token while the two allowlisted feature files (`useGuideImport`, `useGuideEditor`) do. The guard complements the layer lint (`scripts/check-architecture-boundaries.js`): the lint stops `src/data`/`src/domain` importing `src/platform`, but feature presentation may legitimately import the metadata gateway, so the guard is what pins the *feature* core paths. This issue resolves no new open architectural decision — the migration-failure contract (visible, non-destructive, retry-only, never resets or wipes) is already recorded in sections 7.5 and 12.

## 9. YouTube integration

The importer has four separate responsibilities:

1. **URL parsing:** Normalize supported YouTube URL forms into a canonical video identifier.
2. **Enrichment:** Fetch the available title, thumbnail, and creator name through a provider adapter - the key-free oEmbed lookup of §9.1, which is the one request application code builds itself (§12 names what else importing or showing a guide loads). No transcript, caption, chapter, or description is ever fetched (§9.1, §9.2); the owned metadata type has no transcript field.
3. **Guide authoring:** Let the maker create or edit timestamped steps and instruction text regardless of transcript availability.
4. **Step derivation from maker-pasted text:** Turn text the *maker* copied out of YouTube — a description chapter list, or transcript-panel cues — into a reviewable draft of timestamped steps the maker confirms. The app never fetches this text (§9.2).

Automatic transcript extraction or structured breakdown is optional when no compliant, reliable provider is available; manual timestamped guide creation is the required fallback. Provider credentials must never be embedded in the client bundle. Introducing a server-side credential proxy is a separate architectural decision, not an implicit part of the mobile app.

Remote titles, creator names, thumbnails, and transcript text are untrusted input. Validate payload shape, constrain displayed content, and never execute imported text.

### 9.1 Compliant sources — resolved (issue #8)

Issue #8 resolved the compliant source model for all three responsibilities
(PRD0 decisions 5 and 6). Two non-negotiable constraints govern every choice: no
design may **scrape or reverse-engineer YouTube media URLs**, and no design may
**embed a private credential in the client bundle** (AC #5; NFR-11/13). The
following is the recorded architecture; playback is implemented in #11 and URL
parsing in #9.

**Implemented in issue #9 (URL identity + metadata).** The URL matrix below is
implemented as the pure `src/domain/guides/youtubeUrl.ts` normalizer, extended to
also accept the two legacy/compliant forms the original table omitted —
`youtube.com/v/ID` (legacy embed path) and `youtube-nocookie.com/embed/ID`
(privacy-enhanced domain), both normalizing to the same bare 11-char id. Metadata
is the oEmbed path below, realized as a MellowMaker-owned `GuideMetadataGateway`
contract (`src/data/contracts`) whose oEmbed adapter lives in
`src/platform/network/youtubeOembedGateway.ts` and uses the injected platform
global `fetch` (**no dependency added**); a pure `mapOembedResponse` shape-checks
the provider payload into owned types at the boundary, keeps only the four safe
string fields, and **never returns the provider `html`** — the owned type has no
`html` and no transcript field, so neither can be rendered or claimed. The gateway
is surfaced to features through a narrow `src/ui/guides` context wired at the
composition root. A guide is deduplicated on `imported_guide.video_id UNIQUE`; a
refresh updates provider display fields only, never the maker's title and never a
`guide_step`, and a failed fetch performs no write.

**URL matrix and canonical identity (FR-YT-02/03).** Every supported form carries
an 11-character video id matching `[A-Za-z0-9_-]{11}`. Normalization extracts that
id and **discards everything else** (playlist, timestamp, tracking params); the
canonical identity is the bare id (`imported_guide.video_id`, unique), so the same
video pasted in any form never duplicates. Validation is a pure function—no
network needed—so it is unit-testable at the narrowest level (NFR-16).

| Input form | Example | Canonical id |
|---|---|---|
| `watch?v=` | `https://www.youtube.com/watch?v=dQw4w9WgXcQ` | `dQw4w9WgXcQ` |
| short link | `https://youtu.be/dQw4w9WgXcQ` | `dQw4w9WgXcQ` |
| Shorts | `https://www.youtube.com/shorts/dQw4w9WgXcQ` | `dQw4w9WgXcQ` |
| embed | `https://www.youtube.com/embed/dQw4w9WgXcQ` | `dQw4w9WgXcQ` |
| live | `https://www.youtube.com/live/dQw4w9WgXcQ` | `dQw4w9WgXcQ` |
| with extra params | `https://youtu.be/dQw4w9WgXcQ?t=42&si=abc` | `dQw4w9WgXcQ` (params dropped; `t` may seed a step timestamp but is not part of identity) |
| watch + playlist | `https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLxxxx` | `dQw4w9WgXcQ` (playlist ignored) |
| host variants | `m.youtube.com`, `music.youtube.com`, `www.`/no-`www.`, `http`/`https` | normalize host, then as above |

Input is **rejected with an actionable message** (FR-YT-02) when it is a
non-YouTube host, a YouTube URL with no extractable 11-character id (for example a
channel `/@handle`, a playlist-only `?list=` with no `v=`, or `results?search_query=`),
or any candidate id that fails the `[A-Za-z0-9_-]{11}` shape.

**Metadata — YouTube oEmbed (FR-YT-04/05/06).** Metadata comes from
`GET https://www.youtube.com/oembed?url=<encoded watch url>&format=json`. It is a
fully public endpoint with **no API key or credential**, so it satisfies the
no-secret constraint with no proxy and no offline-first violation. Fields used:
`title`, `author_name`, `author_url` (creator), `thumbnail_url`. The `html`/
`width`/`height` embed snippet is **not executed**—all fields are treated as
display-only untrusted text, shape-validated, never rendered as markup or code
(FR-GU-07, NFR-12). It is unofficial-but-public with no documented SLA or
rate-limit, so any non-200, timeout, private/removed/age-restricted video, or
malformed body is treated as "metadata unavailable": fields stay blank and
editable and manual guide creation proceeds (FR-YT-05/06, FR-DA-05). A failed
refresh must not overwrite locally edited fields or duplicate steps (FR-YT-07).
The keyed **YouTube Data API v3** (`videos.list`) is **rejected for the client**
because it requires an API key—exactly the embedded secret AC #5 / NFR-11/13
forbid; doing it compliantly would need a trusted server holding the key, a
backend PRD0 excludes.

**Transcripts — optional / manual only (FR-YT-08, FR-GU-08).** No compliant public
API returns transcripts for arbitrary videos: the Data API `captions.download`
requires OAuth from the video's owner and cannot read arbitrary or auto-generated
captions, and popular "transcript API" libraries scrape YouTube's internal
`timedtext` endpoint (non-compliant and brittle). Transcript support therefore
ships as an **optional manual field**—a maker-entered excerpt or note per step—and
the app never claims a transcript exists when none was provided. This is the only
PRD0 path; no scraping dependency is added. Issue #45 later widened how that field
is *populated*—the maker may paste text they copied out of YouTube themselves
instead of retyping it (§9.2)—but it did **not** widen what the app retrieves:
this "no compliant source, the app fetches nothing" finding is unchanged and
still governs.

**Playback — YouTube IFrame Player API in a WebView (FR-GU-04, FR-GU-06).**
Recorded blocking evidence for AC #4: `expo-video` plays a `VideoSource` pointing
at a **direct media file or stream** (progressive `mp4`, HLS, DASH); it is not a
YouTube player and has no YouTube support, and the only way to feed a YouTube
video into it is a direct media-stream URL obtainable only by scraping—prohibited.
Compliant YouTube playback through `expo-video` is therefore **not feasible**, and
the approved product revision (recorded in `docs/vision.md` and `docs/prd0.md` §5
with the owner's approval) plays YouTube inside **YouTube's own official IFrame
player, rendered in a WebView** via `react-native-youtube-iframe` over
`react-native-webview`—both Expo-managed-workflow compatible (NFR-07). It plays
within YouTube's player (no ToS violation) and exposes `seekTo(seconds)`, exactly
what FR-GU-04 needs. When online it embeds above the timestamped steps; when the
video is unavailable or offline it degrades to a **link-out to the YouTube app**
plus the saved steps and progress read from SQLite (FR-GU-06). The WebView and any
player subscription are released on view teardown (NFR-10). These offline-first
guarantees are unchanged: saved guide text, steps, and progress never depend on
the network. `expo-video` remains in the stack only for possible future
first-party/self-hosted media.

**Dependencies (added by issue #11).** `react-native-webview` `13.16.1` (the
version Expo SDK 57 pins in `bundledNativeModules.json`; native module,
autolinked, no config plugin) and `react-native-youtube-iframe` `2.4.1` (pure JS
wrapper over the WebView; no native code of its own, peer `react-native-webview
>=7` satisfied). Both resolve via autolinking, so **no `app.json` config plugin or
prebuild change** is required. These are the project's first two runtime
dependencies; nothing else — and no `expo-video` — was added. Jest **mocks
`react-native-youtube-iframe`** (a `forwardRef` stub exposing a `seekTo` spy) so
the suites run without a real WebView; no `transformIgnorePatterns` change is
needed. The on-device proving spike (a canonical id renders and seeks on iOS and
Android under EAS, with the offline link-out fallback) remains an on-device check,
logged in `docs/runbooks/smoke-verification.md`.

**Player seam — filled by issue #11.** Issue #10 shipped the guide working view
with the video region as a `GuidePlayerPlaceholder` seam (a 16:9 card + "Open in
YouTube" link-out) marked `TODO(#11)`. Issue #11 fills that seam: a
`GuideVideoPlayer` component, driven by a `useGuidePlayer(videoId)` hook, mounts
YouTube's IFrame player at the seam, keyed to the guide's canonical `videoId`, as
a **sibling above the always-rendered step list**. It **never gates, wraps, or
disables the instructions** — the saved steps, completion, counter, and progress
stay fully readable and interactive in every player state, offline included
(FR-GU-06). The player runs a text status machine: `loading` (a polite
"Loading video…" live region) → `ready` (the embedded player) → `error`. On
`error` the WebView is torn down and the widened `GuidePlayerPlaceholder` renders
the reason text mapped from the player's `onError` reason
(`video_not_found`/`embed_not_allowed`/connectivity default), a "Try again", and
the "Open in YouTube" link-out. **Seek (FR-GU-04):** a timestamped step's badge is
a button that calls `useGuidePlayer.seekToMs(ms)`, which seeks
`seekTo(videoOffsetMsToSeconds(ms), true)` — the pure, absolute
`videoOffsetMsToSeconds(ms) = max(0, ms)/1000` conversion (e.g. `42000 → 42`) —
**only when `ready`**; before ready, after error, or after unmount it is a guarded
no-op, so the instructions are never blocked. **Lifecycle (NFR-10 / AC#4):** the
player is released on **blur, not only on unmount** — `GuideWorkingViewReady`
drives `useGuidePlayer.release()` from `useFocusEffect`'s blur cleanup and
`resume()` from its focus body. Because guide routes are flat, hidden bottom-tab
screens, no index change unmounts a route — navigating away with "Back to guides"
(`router.navigate('/guides')`, issue #73), a tab press or a hardware back all
leave the view **mounted** (only blurred); a purely unmount-tied release would
leave the WebView running off-screen. On blur a `live` ref flips false
(suppressing any in-flight `onReady`/`onError`/seek), the player ref is nulled, and
the component unmounts the `<YoutubePlayer>` (real native WebView teardown); on
focus it re-arms and remounts for a fresh load. **Retry (AC #3):** `retry()` returns the machine to `loading`
and bumps a remount key only — it reads and writes **no** repository, so recovery
can never duplicate or mutate local guide data. No implementation scrapes or
reverse-engineers YouTube media URLs — playback is purely the sanctioned IFrame
embed of `videoId` (AC #5).

### 9.2 Guide steps from maker-pasted text — resolved (issue #45)

Issue #45 resolved how a YouTube guide becomes usable steps. Before it, a guide
was a video identity plus hand-typed steps: `useGuideImport.createGuide` calls
`guides.saveImportedGuide({ guide, steps: [] })` — literally an empty array — so
`docs/vision.md` §3C's "structured breakdown" had no implementation. The approved
model is **step derivation from text the maker pastes**, implemented in **#50**.

**The app fetches no transcript, caption, chapter or description.** §9.1's
constraint is unchanged and absolute: the one request application code builds
itself remains the key-free oEmbed lookup (§12 names what else importing or
showing a guide loads: the thumbnail and the player). Transcripts, captions,
chapters, and descriptions are never retrieved by MellowMaker — no API, no
scraping, no `timedtext`. What changes is only that the app will *accept* such
text when **the maker** selects it in YouTube's own UI, on a page they are
lawfully viewing, and pastes it into their own local guide. The app performs no
access, no automation, and no reproduction of its own, and the app sends none of
the text anywhere (NFR-13). This is materially the same content FR-GU-03
already lets a maker type by hand; accepting a paste changes the ergonomics, not what is stored.

**Description chapters are the primary source; transcript cues are the fallback.**
Both are accepted behind **one auto-detecting paste field** — the maker is never
asked to choose a mode. Two research findings drive that ordering:

- A caption transcript is **not a step list**. YouTube's "Show transcript" panel
  emits caption *cues* of roughly 2–6 seconds, split mid-phrase; a 20-minute
  tutorial yields on the order of 300–600 of them. Emitting one step per cue
  would produce hundreds of fragments — worse than the empty list, and a breach
  of NFR-09's bounded lists. Cues must therefore be **merged** into coarse blocks
  that the maker curates, which is exactly the "optional breakdown, manual
  authoring is the required fallback" stance of FR-GU-08.
- **Chapter timestamps in the video description are creator-authored and
  semantic.** YouTube's chapter rules require the first timestamp to be `00:00`,
  at least three timestamps in ascending order, and a ten-second minimum per
  chapter — so a description that reads `0:00 Materials / 1:12 Magic ring /
  2:40 Round 1` already *is* a step list, with a meaningful label and a working
  seek target per entry, at 3–30 steps rather than 400. It needs almost no
  heuristics.

Platform reality reinforces the ordering: the transcript panel is a **web-only**
feature and does not exist in the YouTube iOS/Android app, whereas the
description is ordinary long-press-selectable text right there in the app.
On the platform MellowMaker actually ships, pasting the description is a
realistic gesture and pasting the transcript is a chore.

**Retention: only the derived steps are stored — never the raw paste.** The
pasted blob is transient input; the artefact is the steps. Only the text that
becomes a step's `instruction`/`transcript_excerpt` reaches SQLite. Pasted text is
maker content and is never logged and never placed in an error message body
(NFR-12).

**Recorded contract for #50.**

- Parsing is a **pure function** in `src/domain/guides/`, which the lint-enforced
  boundaries keep free of `src/ui`, `expo-sqlite`, and `react-native`, and which
  the walk-based `offlineColdStart` guard keeps network-free by default.
- It reuses `parseStepTimestamp`/`formatStepTimestamp` from `guideStepDraft.ts` —
  one time grammar in the app, already returning whole milliseconds that match
  `video_offset_ms`. No second time grammar is introduced.
- It must tolerate **both clipboard shapes** (timestamp alone on its line with
  text following, and timestamp inline with its text), because YouTube's "Toggle
  timestamps" affects the displayed panel, not reliably the clipboard.
- Cue merging takes the **first** cue's offset for the merged block; input and
  output are bounded so NFR-09 holds.
- **Nothing is written until the maker confirms**: parse to an in-memory draft,
  show a review list, write on an explicit tap — the same draft-then-commit shape
  `PatternEditorScreen` uses in create mode, and the same explicit-consent stance
  FR-YT-06 requires of import.
- Parsed steps are written with **`origin = 'import'`**; a later maker edit stamps
  `user_modified_at` and leaves `origin` unchanged. The column is fully modelled
  in schema version 1 and, until #50, entirely unexercised — it exists so a
  re-import cannot silently discard maker edits.
- The paste field is a plain multiline text input written to with the OS paste
  menu. **`expo-clipboard` is deliberately not adopted**: a *programmatic*
  pasteboard read raises the iOS 16 "Allow Paste" prompt while a user-initiated
  paste does not, so reading the clipboard ourselves would buy a dependency and a
  permission prompt for nothing.
- **FR-YT-08 is unaffected.** Parsed steps are maker-supplied and must never be
  presented as fetched or as "the transcript we retrieved". `GuideMetadata`
  structurally keeps no transcript field, so neither can be claimed.

**No dependency and no migration.** The `guide_step` table has carried
`video_offset_ms`, `transcript_excerpt`, `note`, `origin`, and `user_modified_at`
since schema version 1, so #50 added no migration and no dependency:
`LATEST_SCHEMA_VERSION` is unchanged (it is `2` since #44's `pattern.origin`,
which post-dates the wording this paragraph originally carried), `MIGRATIONS`
gains no entry, and `dependencies`, `devDependencies`, and `package-lock.json`
are byte-identical. The one `package.json` edit is the smoke script
`test:smoke:guides:paste`, which the acceptance criteria themselves require.

**How #50 implemented it.**

- `src/domain/guides/pastedGuideSteps.ts` exposes one pure entry point,
  `parsePastedGuideSteps(raw)`, returning either `{ ok: true, source, steps }` or
  `{ ok: false, reason }` over the reason codes `empty`, `too-long`,
  `no-timestamps`, `no-step-text`, `too-many-steps`. Presentation owns the copy
  for each reason, and no message interpolates any of the maker's text (NFR-12).
- **The classifier's discriminator is the ten-second gap, not YouTube's full
  chapter rule.** `source = 'chapters'` iff there are at least **two** labelled
  entries, strictly ascending, with every consecutive gap at least ten seconds;
  otherwise `cues`. The other two halves of YouTube's rule — first timestamp
  `00:00`, at least three timestamps — govern whether YouTube *renders* chapters,
  not what text a maker may select, and the realistic phone gesture is a partial
  selection of the description. Requiring `00:00` would push a clean chapter list
  grabbed from the middle into the cue path, where its labels would come back
  merged and duplicated into an excerpt.
- **Four bounds, all module-private** so a test cannot derive its fixture from the
  constant it pins: a 100 000-character input cap checked *before* any scanning, a
  200-step output cap that **refuses rather than truncates**, the ten-second
  chapter minimum, and a 30 000 ms cue merge window. A merged cue block carries
  the **first** cue's offset, and a run breaks on a blank line, on a
  non-ascending offset, or once the window is reached.
- Only **colon-separated** time codes are recognized as a line-leading timestamp,
  even though `parseStepTimestamp` also accepts bare seconds: `6 double crochets`
  is prose, and reading it as 0:06 would fabricate a step out of a stitch count.
  This narrows the *recognizer*, not the grammar — `parseStepTimestamp` stays the
  one converter, so "no second time grammar" holds. A line whose time code will
  not parse is skipped **whole**, so its text is never attributed to a neighbour,
  and an all-malformed paste is rejected rather than silently succeeding.
- `transcript_excerpt` is written on the **cue path only**, where it holds the
  same joined text as the instruction so a maker can rewrite the instruction
  without losing the words they pasted. A chapter label is an instruction, not a
  transcript, and copying it into both columns would make the column meaningless.
- The paste surface lives on the **guide editor**, not the import screen: every
  criterion constraining it presupposes an existing guide with existing steps.
  Import still writes `steps: []`.

**Contract gap 1 — closed.** `addGuideStep` still hard-codes `origin: 'user'`
(correct for hand-typed steps). Parsed steps go through
`GuideRepository.appendImportedGuideSteps(guideId, steps)`, which writes them at
`position = current count + index` with `origin = 'import'` and
`completed_at`/`user_modified_at` `NULL`, then touches the guide, all in **one
transaction** — so a throw part-way through leaves no partial step list and
`UNIQUE (guide_id, position)` can never be straddled. It takes
`GuideStepAuthoringInput[]`, **not** `GuideStepInput[]`: the authoring shape
carries no `origin`, so the method owns it and a caller writing `'user'` for
imported text is unrepresentable rather than merely untested. An empty list
writes nothing and does not touch the guide. **The same paste applied twice
appends a second copy** — it is neither refused nor deduplicated, because the
repository has no notion of paste identity and text-equality dedup would wrongly
suppress a legitimately repeated instruction; a duplicate is visible in the review
list before the write and deletable after it, whereas a silently swallowed step is
neither.

**Contract gap 2 — settled: a pasted `?t=` seeds no step.** A `guide_step` needs a
non-empty `instruction` and `?t=` carries no text, so seeding one would require the
app to author words the maker never typed or pasted — against `docs/vision.md`
§3C's "Maker-Supplied Sources" and this feature's own "keep only the text that
becomes a step". `startSeconds` **stays** on `NormalizeYoutubeUrlResult` (removing
it would churn #9's recorded contract for nothing) and is documented there as
deliberately unconsumed for that reason. Both branches are pinned by test: the
import writes `steps: []`, and the maker can still put a step at that time by hand
or by paste.

**Model-assisted (LLM) step cleanup is deferred, with no backend in this cycle.**
Three shapes were assessed and none is adopted for PRD0:

- A **provider key in the client** is rejected mechanically, not as a preference:
  `EXPO_PUBLIC_` values are inlined in plain text into the compiled app, so a
  hosted-model key is extractable by any user of the binary (OWASP Mobile M1).
  That is exactly what NFR-11/13, issue #8's AC #5, decision #13, and
  `tests/secretsAudit.test.ts` forbid.
- **Our own backend proxy** would mean maker-authored craft notes leaving the
  device to a third-party model. It contradicts NFR-13, PRD0 §12, and §15's "a
  general-purpose backend" non-goal, and would require a `docs/vision.md` and
  PRD0 revision, a published privacy policy, an in-app disclosure and explicit
  consent under Apple App Review guideline 5.1.2(i), a Google Play Data safety
  declaration, and an ongoing per-request bill with no offline story — a large
  product commitment bought for a small quality gain over the chapter path.
- **On-device inference** is the only shape that could ever keep "nothing leaves
  the device" intact, but it needs a native module and config plugin plus either a
  large bundled/downloaded model or platform-divergent system models. If model
  assistance is ever wanted, it is this shape, and it must be its own post-PRD0
  decision with its own bundle-size and platform-parity spike — never a rider on
  the paste path.

### 9.3 Save as pattern from a guide — resolved (issue #45)

Issue #45 also resolved how a guide becomes a pattern, implemented in **#51**.
`docs/vision.md` §3B promises "personal or **imported** patterns", but no import
path existed: nothing under `src/features/patterns`, `src/domain/patterns`, or
`patternRepository.ts` referenced a guide at all.

The approved model is a **notes-only snapshot**. "Save as pattern" reads the
guide with `getGuideWithSteps`, seeds a review screen, and on explicit confirm
composes over the existing `PatternRepository.createPattern({ title, notes,
steps })`, which already writes a pattern and its ordered steps in one
transaction. **All** steps convert, in position order, not only the completed
ones, and no completion state carries over.

The conversion is **lossy by construction, deliberately**. `pattern_step` is
`(id, pattern_id, position, instruction, created_at, updated_at)` — no
`video_offset_ms`, no `transcript_excerpt`, no per-step `note`, no `origin` — and
`CreatePatternInput.steps` is a bare `readonly string[]`. Timestamps, transcript
excerpts, and per-step notes are therefore dropped from the steps, and the source
is recorded **once** in `pattern.notes` as the canonical
`https://www.youtube.com/watch?v=<id>` URL.

**Snapshot, not link — no foreign key and no migration.** A real
`pattern.source_guide_id` column was considered and **rejected**: it would force
this repository's first-ever migration (schema version 2) and a separate
`ON DELETE SET NULL` vs `CASCADE` call, for no product gain. Consequently editing
the guide after the conversion does not change the pattern, and `deleteGuide`
leaves the pattern and every one of its steps intact — a cascade structurally
cannot reach it.

**No schema work ships with this feature, and no dependency.** #45 wrote this
section before #44 shipped migration 2, so its original closing sentence said
`LATEST_SCHEMA_VERSION` stays `1`; the constant is `2` today
(`src/data/sqlite/migrations.ts`) and only a *down*-migration could restore `1`,
which would contradict the "no migration ships" half of the same decision. The
contract this feature is actually held to: **`MIGRATIONS` gains no entry,
`LATEST_SCHEMA_VERSION` is unchanged, no column/table/CHECK change, and
`package-lock.json` is byte-identical.**

**Implemented in #51.** The entry control is a `bg-tealStrong` "Save as pattern"
button beside "Edit guide" inside the guide working view's
`ListHeaderComponent`, disabled when the guide has no steps — every guide starts
with zero, so an unconditional control would put an empty pattern in the library
on the most common path. It pushes the hidden route
`/guides/[guideId]/save-as-pattern`, a review screen seeded from
`getGuideWithSteps` through the pure `guidePatternSnapshot`
(`src/domain/guides/guidePatternSnapshot.ts`), which owns the whole lossiness
contract; the same disabled-when-empty rule is applied there too, because the
route is reachable by deep link. Nothing is written until "Save pattern", which
commits through `createPattern` and `router.replace`s onto the pattern viewer.
The recorded notes are `Saved from YouTube: <canonical watch url>` — derived
from `video_id`, the canonical identity, rather than copied from the stored
`source_url`, which carries no canonical-form constraint — followed, when the
guide has notes of its own, by a blank line and those notes with only their
outer whitespace trimmed (internal line breaks are preserved; `trim()` in
`guidePatternSnapshot`, pinned by `tests/guidePatternSnapshot.test.ts`). The
converted pattern carries `origin: 'user'` with no code change at all:
`createPattern`'s SQL names `'user'` and `CreatePatternInput` has no `origin`
field, and a third CHECK value such as `'guide'` was rejected because it would be
a schema-v3 migration buying nothing the notes line does not already carry.
Converting the same guide twice is deliberately **not** idempotent: it produces
two independent patterns, because a maker may fork a project and the only
available dedupe key (the title or the notes URL) is editable afterwards.

**Two accepted consequences of re-seeding on focus** (recorded by the #51 retro
so neither is re-diagnosed as a defect). The route is a hidden `Tabs` screen, so
it re-reads the guide on every focus and the title field re-seeds on the *draft's
identity*: (1) a rename the maker abandons by leaving the screen is discarded on
return — the field follows the guide's current name, which is the same rule that
makes a second visit a review of the guide rather than of the first visit's
draft; a rename kept within one visit is never clobbered. (2) After a failed
commit, "Try again" re-reads the guide rather than retrying the write, so a title
typed before the failure is not preserved. Both are the cost of one recovery
control shared by the read and the write path, on a path only a SQLite write
failure reaches; neither is worth a second convention here.

### 9.4 Patterns from maker-pasted text — resolved (issue #93)

A maker can bring in a whole written pattern — typically one a chat assistant
wrote, or one kept in a notes app or on a web page — by pasting it into one
field. It is the pattern-side sibling of §9.2's guide paste, under the same
contract: **the app fetches nothing and runs no model.** The text arrives through
the OS paste menu into a plain `TextInput` (no `expo-clipboard`, for §9.2's iOS
"Allow Paste" reason), is parsed on the phone by a pure function, and the app
sends none of it anywhere (NFR-13). §15's "model-assisted cleanup" non-goal is
unchanged: the parser is closed-list heuristics, and the review is the
correction surface.

**Flow.** "Paste a pattern" sits on the New pattern form only (owner decision 4,
A) and pushes the hidden route `/patterns/paste` (`PastePatternScreen`,
`usePatternPaste`). **Review pattern** parses; the maker sees the detected title,
notes, sections and steps, can edit, remove or move any step (the editor's own
`PatternStepEditorRow` and #82's `planStepMove`, so a boundary crossing behaves as
in the editor), rename any section, and edit the title and notes. The line
under the heading reads "Found …" from the parse until the maker removes a step
or a move empties a section, then the live "Keeping …" count. **Save
pattern** commits through `createPatternWithSections` (§6) in one transaction and
`router.replace`s onto the new pattern's viewer, as #51 does. Every paste creates
a new pattern; there is no append path.

**Parser contract** (`src/domain/patterns/pastedPattern.ts`, imports nothing
outside `src/domain`; review helpers in `pastedPatternDraft.ts`):

- `parsePastedPattern(raw)` returns `{ ok, draft: { title?, notes?, sections:
  [{ name?, steps }] } }` or a reason code (`empty`, `too-long`, `no-steps`,
  `too-many-steps`, `too-many-sections`); copy lives in presentation
  (`patternPasteLabels.ts`) and never interpolates the paste (NFR-12). It never
  throws on any string. `explainPastedPattern(raw)` returns the same result and
  the **disposition of every input line**.
- **Bounds, refused never truncated:** 100 000 characters (checked before any
  scanning), 300 steps, 30 sections — module-private, written literally in tests.
- **Lossless by construction (issue #93 fix loop 2).** Every non-blank line gets
  exactly one disposition from a closed set: the title, the notes, a section
  name, a step (alone, or one cell of a composed table row), or **dropped** with
  one of four named reasons. Those reasons are the complete list of what may
  vanish:
  1. `citation-link` — a chat app's citation (below), and the 1–3 digit image
     count on its own line right after an image card's caption line;
  2. `table-header-cell` — a round or abbreviation table's header cells
     (`Round`, `Instructions`, `Stitch count`, `Abbreviation`, `Meaning`, a pipe
     table's header row);
  3. `markup-only` — a line with no letter or digit once list markup is
     stripped (a rule, `|---|`, a code fence with or without its language tag,
     `:` or an emoji alone);
  4. `title-label` — the `Pattern:` / `Title:` label in front of the title.

  The same reasons name the only text cut from a kept line: a citation link (and
  a source link's bare domain word before it, or a markdown chat citation), the
  title label. Bare list numbers (`1.`, `2)`, a flattened `1` + spaces or tab)
  are list markup (owner decision 3). Everything else is kept. The heuristics
  below decide only **where** a line goes; a line no rule claims is a step
  (inside a section) or notes (before any). There is no catch-all sweep (fix
  loop 3 removed an unreachable one): `tests/support/pastedPatternLosslessCheck.ts`
  fails any paste in which a non-blank line has no disposition, and — reading
  only the paste and the draft, never the dispositions — any line whose words
  are not in one field of the draft unless the pasted text itself shows it is a
  citation, an image count, a header cell, markup or the title label.
- **Passes, each linear.** (1) citations are cut; (2) tables are segmented into
  composed rows, kept cells and dropped header cells; (3) every line is
  classified once and each unit's next content unit precomputed; (4) one walk
  places every unit; (5) a heading with no step under it is kept and the draft
  assembled. No rule scans ahead without a bound: look-aheads read the
  precomputed next unit, and a table row looks ahead at most one row's width
  (or two, to tell a count from the next row's number); an image caption looks
  for its nearest non-citation line on each side, passing over blank lines and
  at most eight other citation lines; a labelled table's extent (below) visits
  each row-number line once. `tests/pastedPatternGuarantees.test.ts` times
  eighteen adversarial shapes at the cap: each must parse in under a second
  there (every quadratic found so far took 15–38 s). No growth ratio is
  asserted (fix loop 6): under CPU load noise alone reached 11×, and no
  threshold separates linear (≈4×) from quadratic (≈16×) at these sizes.
- Markup is stripped (`#` headings, a markdown bold pair `**x**`/`__x__` whose
  content neither starts nor ends with a space, `-`/`*`/`•`/`+` bullets, a `>`
  quote marker); a **single `*` is kept**, because it is crochet's repeat
  marker, and so are `** … **` repeat brackets and a leading `* ` when another
  `*` follows in the line. Emoji are removed from headings and the title only.
- **Chat pleasantries are never dropped (owner decision 5).** A closed,
  start-anchored list ("Sure!", "Here's…", "Let me know if…", "Happy
  crocheting!", "Great choice!"…) only routes a line: an opener *sentence*
  (punctuated) before the title is passed over for the title and goes to the
  notes; a run of such lines after everything else (the closers) goes to the
  notes; and such a line is never read as a bare or colon heading. Anywhere else
  it is placed like any other line.
- **The title.** Intro lines are passed over to the notes: an assistant's
  opener sentence, any line ending `.`, `!`, `?` or `:` or longer than eight
  words (unless it is a round or starts with a stitch verb, which starts the
  steps), and an unpunctuated pleasantry (`Sure thing`, `Certainly`, `Here's
  your bee pattern`) with a `#` or bold heading under it. The first line after
  them is the title when it reads as one — a heading, or a line of eight words
  or fewer that is no list item, round, step or front matter — except that after
  intro prose that is not an opener only a `#` or bold heading is taken (`This
  bee is quick!` / `Body` gives no title and a `Body` section). So `What a fun
  project!` / `# Buzzy the Bee` gives `Buzzy the Bee`, and `Good Luck Clover
  Keychain` (no punctuation, no heading under it) is a title, not an opener.
- **Every heading starts a section and every line under it is a step (owner
  decision 6)** — `Eyes` / `Two black safety eyes between rounds 8 and 9.` is a
  one-step section — except a **notes heading**: a notes keyword alone
  (materials, what you'll need, yarn, hook, abbreviations, gauge, tension, size,
  notes, tips, skill level, finished size, finished result, variations, care
  instructions, final thoughts, summary, customization ideas, troubleshooting,
  optional additions, overview, time, before you start, stitch key…) or a
  heading holding an abbreviations keyword anywhere (`Abbreviations (US
  terms)`, `Stitches & Abbreviations`), whose lines are notes unless a round
  comes straight under it; or a short heading led or ended by a keyword (`Yarn
  tail`), whose lines are notes unless any step comes straight under it (`Size
  small` over its rounds, `Yarn tail` over `Cut the yarn…` are parts). A part
  name such as `Tips of the ears (make 2)` is never a notes heading.
- **A notes block claims only the block under its heading** (fix loop 3): its
  list items and prose paragraphs (the owner's closing `My tip: …` paragraph
  after a blank line stays with `Finished result`). It ends at the next
  heading-shaped line — which starts a section whatever its first line says
  (`Materials` / bullets / `Instructions` / `1. 6 sc in magic ring (6)`, or
  `Body` / `Foundation: ch 21.`) — or at a change of block: a labelled round
  (outside a table always a step, with heading markup or without — fix loop
  4), a `Step N:` line, a numbered list after lines that were not one (or one
  restarting at `1` after a blank), or, after a blank line, an unbulleted line
  shaped like an instruction: a stitch verb first, a parenthesised stitch count
  last (`2 sc in each st (12)`), or a number and a stitch abbreviation first
  (`6 sc in magic ring`) — the last two are read only there (fix loop 4), and
  such a line starts the steps. A numbered list straight under the heading
  (`Materials` / `1. Yarn`) is the block's own list.
- **A heading with nothing under it is never dropped** (the build's call): before
  the first step it is notes (`Beginner friendly`); after one it is a step at
  the end of the section before, where it was read (`Part 2: Spots` over
  sub-parts, `Hide the tail inside` at the end).
- Heading shapes: a markdown heading; a line bold whole (not a sentence ending
  `.!?`); `Part N: …` / `Section N: …`; a list item bold whole (`1. **Head**`); a
  colon line of five words or fewer that does not open with a stitch verb (and,
  straight under a part with no step yet, `## Body` / `Yellow yarn:` is a step);
  a bare line of four words or fewer, digit-free but for `(make N)`, after a
  blank line (in a flattened paste no blank is needed); and a short `Step N:
  <title>` line — six words or fewer after the label, no sentence end —
  directly over list items (`Step 1: Make the foundation chain` over `•`
  bullets; fix loop 4). Any other `Step N: <text>` line (`Step 1: Ch 5 and join
  with a sl st…`, `**Step 1:** …`) is a step kept as written. `(make N)` is
  kept in a section's name.
- **A round label on its own line** (`### Round 1`, `**Round 1:**`, `Round 1`)
  is joined to the next line as one step: `Round 1: 6 sc in magic ring (6)`. A
  round line bolded whole, or written whole as a markdown heading (`### Round 1:
  6 sc in MR (6)`, fix loop 4), is a round kept as `Round 1: 6 sc in MR (6)`,
  not a part.
- Before any section, prose and bulleted lists with no round label or stitch
  verb are notes (front matter, owner decision 2 — which is why plan sample F5,
  a bulleted tips answer with no heading and no step, is still refused
  `no-steps`); a numbered list, a labelled round, a `Step N:` line or a
  stitch-verb line starts the steps. A round label may carry a count before its colon (`Rnd 1 (6 sts):`).
- **Tables.** A markdown table (`| Round | … |`, a `|---|` rule) or a
  **flattened** one (one cell per line) whose first header cell is a round/row
  word (`Round`, `Rnd`, `Rnd.`, `Row`, `Row(s)`, `Rows`, `Rounds`, `Step`, `#`,
  `Round number`, `Row number`) and whose further header cells come from a closed
  vocabulary composes a row as `<Header word> <n>: <instruction> (<count>) —
  <note>` (a range in the first column kept as written, decision 1). The header
  gives the column count and, by its words (`Stitch count`, `Stitches`, `Sts`,
  `Total`, `Total stitches`, `Number of stitches`…), which column is the count;
  no stitch-verb vocabulary is consulted. Flattened rows are **read by their row
  numbers**: a row starts at a bare line equal to the next expected number (or a
  range starting at it), and the non-blank lines up to the next row's number are
  its cells, at most one per column; blank lines are skipped, never cells and
  never the table's end. A cell is a **count** only if it starts with a digit and
  reads as a count (`6`, `12 (+6)`, `6 sc`, `60 sts`), and only in the count
  column's place in a full row, or, in a row with a cell missing, as the only
  digit-led cell after the instruction; a row whose cells cannot be placed that
  way keeps its number (`Round n`) and each cell as separate steps, and the walk
  re-anchors at the next row's number. **A flattened table that starts with a
  labelled row such as `Foundation` or `MR` is shown one cell per step; read it
  in the review** (fix loop 5). Such a table (its first line after the header
  is a cell that is not a plain row number or range) is never composed. With a
  cell missing, a regular reading of it cannot be told apart from one shifted
  by a cell (counts that rise by one read exactly like row numbers), so no
  reading is chosen. Instead it has an **extent** (fix loop 6), which only
  says how far "kept as written" reaches: from every row number within one
  row's width of the label, the chain of consecutive numbers is followed, each
  within one row's width of the one before (blank lines and dash cells not
  counted; every line reading the next number is tried, since a count can read
  as one); the table ends after the furthest number any chain reaches and that
  row's cells — at most one line per remaining column, stopped early by a
  blank line, a line that is not a cell, another table's header or the end of
  the text. **Every line inside the extent is its own step, verbatim, in
  order** (not a heading, not notes, not joined to a neighbour), except dash
  cells, dropped as markup; the header cells are dropped. A line after the
  extent is read as an ordinary line; one can fall inside it when the last row
  is short of cells (it is then a step as written). A row whose number does not
  follow within one row's width of the previous one (a gap, or a row with more
  cells than columns), or a list item, heading or bold line inside the table,
  ends the extent, and what follows is read line by line. In 120 000 generated
  labelled tables (0–2 cells missing, notes such as `Blue` or `Right side`, row
  numbers such as `Rnd 4`) every cell fell inside. A table whose first line
  after the header has no row number within one row's width is not read as a
  table at all, and neither is a header whose next line is not a cell (a list
  item, heading, bold line or citation): its lines are read one by one. A line
  is dropped as `markup-only` only when it has no letter or digit once its
  markup is stripped, and as `table-header-cell` only when a header scan
  matched it; any other line is placed. The table ends when a row is complete
  or cannot grow and the next row's number does not follow; the **last row**
  takes cells only up to its count, so a line after the table is read as a
  line — and so the last row's note, if it has one, is a step of its own after
  it. Where a number could be either (the `4` that is round 3's count or round
  4's number), one rule resolves it: a bare `4` with another `4` within the
  row's room is the count when the row after the second can be placed and
  either the other reading does not fit, or the table's own evidence settles
  it (fix loop 4) — it has a count column, every earlier row was composed with
  its count, the first `4` falls where this row's count goes, and nothing but
  blank lines or dashes lies between the two (`11` / `(1 SC, DEC) repeat 6
  times` / `12` / `12` / `DEC around` / `6` gives `Round 11: … (12)`, `Round
  12: DEC around (6)`, and that last row may be followed by text). Otherwise
  both rows are kept verbatim; and the last row after a row with no count keeps
  its number as written (`3 / Stuff firmly / 4 / Dec around` gives `Round 3:
  Stuff firmly`, `4`, `Dec around`), because `4` may be round 3's count.
  **What is measured, not proved:** in tables with every cell present, or with
  only count and note cells missing, no composed step was seen to hold another
  row's cell or count, and no row number shown was one the table does not have
  — over the property tests in `tests/pastedPatternGuarantees.test.ts`
  (generated tables with counts colliding with row numbers on purpose and range
  rows) and 180 000 more tables generated the same way in fix loop 4's own
  run. A table with an **empty instruction cell** is not covered: a cell can
  then be composed in the wrong role. Nothing is lost in any case, and the
  review shows every step. Known limits: a flattened table that starts with a
  labelled row (`Foundation`, `MR`, `Start`) — or whose first row number has
  text after it (`1 (MR)`, `R1-R2`) — is never composed, whatever its cells,
  so its rows reach the review one cell per step; a last row whose
  instruction cell is empty reads the line after the table as its instruction;
  a last row whose count is its own number plus one, followed by text (`5` /
  `DEC around` / `6` / `Fasten off…`), keeps `6` as its own step; a real note
  between the two equal numbers keeps both rows verbatim (in fix loop 4's model
  of realistic amigurumi and row tables, 1.3 % of regular tables are left
  partly uncomposed, down from 7.0 %). A gap or repeat in the numbering ends
  the table. A list item or heading line is never a table cell. In a pipe
  table cells are explicit (an empty cell is empty) and a row that does not fit
  keeps every cell, joined by ` | `; a header row over its own `|---|` rule
  starts a new table. A pipe table is unaffected by the labelled-row rule: its
  labelled first row is kept as one step of its cells joined by ` | `
  (`Foundation | Ch 21 | 21`) and its numbered rows are composed, as before.
  An `Abbreviation` / `Meaning` table goes to the notes as `MR — Magic ring`
  lines and has a **hard end**: the first key not written like an abbreviation
  (all capitals, all lower case, or a common one such as `Ch`), a list item or
  heading, or a meaning that is a round — so `Head` after it is a part. Any
  other markdown table is left as written.
- **The flattened clipboard shape.** Selecting a rendered chat answer and
  copying it (not the Copy button) gives plain-line headings with no blank line
  before them, flattened tables, indented `•` bullets with blank lines between,
  numbered items as an indented number then two-plus spaces (or a tab; non-
  breaking spaces read as spaces), and citation lines. A paste is read this way
  only when it carries one of those signals (a citation line, a flattened table,
  an indented `•` or spaced/tabbed list number); then a short bare line is a
  heading without a blank before it. A markdown paste keeps the blank-line rule.
- **Citations, the exact rule** (fix loop 3). A citation is `<label> (<url>)` at
  the end of a line, the url holding no space, its host exactly
  `images.openai.com` or the url carrying `utm_source=chatgpt.com`. For a
  **source link** only the link is cut, with a bare domain word right before it
  (`ballwool.com`); the line is dropped only when nothing but markup is left. So
  `    •    Cotton DK yarn – about 20 g lovecrafts.com (…)` keeps `Cotton DK
  yarn – about 20 g`, and `Part 2 - Wings ravelry.com (…)` is the heading `Part
  2 - Wings`: dashes, pipes and separators in the kept text decide nothing. An
  **image card's** line is dropped whole only when it is nothing but `<caption>
  (<image url>)`: no list marker, no round label, no stitch verb or sentence, and
  not between two list items; otherwise only the link is cut. Markdown chat
  citations (`([site](https://…utm_source=chatgpt.com))`) are cut from the text
  they end. The image count (`10`) is dropped only on its own line right after a
  dropped caption line and before a blank line or the end. A link to any other
  site is kept as written.
- **Owner decisions:** (1) a range line such as `R4–6: sc around (18)` is one step
  kept as written; (2) front matter — and the intro prose before the first step
  or part — becomes the pattern's **notes**, markdown stripped, editable in the
  review; (3) round labels and stitch counts are kept as written while bare list
  numbers are stripped as list markup; (5) chat openers and closers are notes;
  (6) every heading is a section, its lines steps, notes headings excepted.
- An unnamed section is saved as `DEFAULT_SECTION_TITLE`; a section emptied in
  the review is dropped on save; a blanked section name is refused with
  `validateSectionTitle`'s message — load-bearing, because the schema accepts an
  empty `pattern_section.title`. The review's "Keeping …" line replaces "Found …"
  once a step is removed or a move empties a section.

**Retention: only the kept text is stored — never the raw paste.** The pasted
text lives in the screen's own state; only the title, notes, section names and
step instructions the maker keeps reach SQLite. `tests/pastedPatternRetention`
walks every table in `sqlite_master` for a sentinel carried on a chat
image-citation line, one of the few lines the parser drops whole.

**The route stays mounted** (a hidden `Tabs` screen) and reads no persisted data,
so it has no focus re-read. Its in-memory draft is reset on save (before the
navigation) and on Discard, and an abandoned draft survives leaving and returning
within a session; it is never persisted, so a restart loses it. Router revisit
tests pin both directions.

**Keyboard.** The screen renders inside `Screen`, so §10's one keyboard rule
applies with no second copy. A whole pattern is far taller than a phone screen,
so the paste field passes `CraftTextField`'s `maxVisibleLines` (10 body lines):
past it the field stops growing and scrolls inside itself, and its growth report
is clamped at the cap, because past the cap the caret no longer moves down the
screen.

**No schema work and no dependency:** `MIGRATIONS` gains no entry,
`LATEST_SCHEMA_VERSION` stays `4`, and `package-lock.json` is unchanged.

## 10. UI and interaction architecture

The design system follows the “Playful Craft” direction in `vision.md`:

- off-white `#F9F8F6` application backgrounds;
- white `#FFFFFF` cards with soft shadows;
- pink `#FF6B8B`, yellow `#FFD166`, teal `#06D6A0`, and blue `#118AB2` accents;
- strong companions pink `#C15169`, teal `#048765`, and blue `#1080A6` for any
  accent that carries text or a selection indicator (issue #14);
- deep ink `#26547C` text;
- chunky rounded surfaces, friendly typography, and clear hierarchy.

Centralize colors, spacing, radii, typography, and motion values rather than reproducing literals across screens. NativeWind provides styling; Reanimated provides short, purposeful state feedback. Persist the state change independently from animation completion.

Interactive controls require accessible names, roles, and state; usable touch targets; text scaling; safe-area handling; and feedback that does not rely on color alone. Reduced-motion preferences should disable or simplify nonessential animation.

Shared primitives exist so a second copy of the same behaviour never appears:
`useScreenContentInsets` owns the safe-area plus token padding every screen
uses (`Screen` applies it to its `ScrollView`; a screen that owns a virtualized
list applies it directly rather than nesting a `FlatList` in a `ScrollView`),
`usePressScale` owns the reduced-motion-aware press feedback behind
`CraftPressable` and `CraftTabBarButton`, `CraftTextField` owns the one
controlled input, and `CraftInlineError` owns the one inline validation error
line.

A screen reading local data presents four labelled states, as the stitch
dictionary does: a `progressbar` while the first read runs, the loaded content,
an empty result that names the query and offers a way back to browse, and an
`alert` with a retry for a failed read. A post-ready read failure is
screen-local — `DatabaseGate` owns open/migrate/seed, so one bad read must not
black out the whole app. A search field belongs above its list, never in
`ListHeaderComponent`, so a list re-render cannot remount it and drop keyboard
focus mid-word. Otherwise a working view's chrome — its title, progress summary,
media card, and counter — scrolls **with** its list as the
`ListHeaderComponent`, and only bounded, content-independent chrome (a back
control) may sit outside; the list carries `flex-1` so its height never depends
on what the header contains. Chrome left as a sibling above the list starves it:
the guide working view's header stood ~897pt tall on an 844pt phone, so the list
was laid out entirely off-screen and the whole screen appeared frozen (issue
#43). **Both** working views follow this convention: the pattern viewer was
brought into line by issue #56, where the same sibling chrome came to 639pt on
the same 844pt frame — 205pt of list, under one and a half step rows — 55pt on
an iPhone SE class phone, and off-screen entirely at iOS accessibility text size
AX1 on an SE or AX3 on an 844pt phone. That screen was never frozen at default
text size, which is why it was correctly out of #43's scope; `flex-1` is
nonetheless the fix, because it makes the list's height a function of the frame
rather than of the header, so the failure becomes structurally impossible
instead of arithmetically unlikely. The pattern viewer **gave up** its
`initialScrollIndex` jump to the current step rather than making the offsets
header-aware: its header is 504pt tall inside the list, so a header-unaware
offset would have landed a maker on step 3 at 264pt — inside the counter card,
hiding the title and not reaching the step — and the estimate it used
(`ESTIMATED_STEP_HEIGHT = 132` against real rows of 92 and 148) was already
drifting badly on its own: laid out with `contentContainerStyle`'s 12pt gap a
completed row occupies 104pt, so the estimate ran 28pt long per row and by step
25 the jump **overshot by roughly 670pt — about six rows — past** the step it was
aiming at. FR-PV-05's restored position is durable state
(`activeStepId` plus completion in SQLite, rendered as the `selected` current
step), never a persisted scroll offset, so only the approximate visual jump was
lost. **Issue #63 put that jump back in a form the header cannot break**: a
mount-time `scrollToIndex({ animated: false, index, viewPosition: 0 })` driven by
the list's `onContentSizeChange`, owned by `usePatternPositionRestore`. It is correct where `getItemLayout` was not because
the two read offsets from different places — with no `getItemLayout` on the list,
`scrollToIndex` can only reach a real scroll offset for a **measured** cell, and a
measured offset comes from that cell's own `onLayout` relative to the *content
container*, which contains the header cell, so the header is already in it
(`@react-native/virtualized-lists/Lists/ListMetricsAggregator.js`). An unmeasured
index cannot land anywhere wrong: `VirtualizedList` calls `onScrollToIndexFailed`
and returns before scrolling. That handler therefore **must not scroll to an
estimate; it may hop to the measured row it names** — the payload it is given
offers an average row length to multiply by the index, which is the same
header-unaware arithmetic removed above, and the hook's handler is typed to read
only `highestMeasuredFrameIndex`.

**Reach (issue #100).** Waiting for the target to be measured has two limits,
both from the installed sources. (1) With no `initialNumToRender`,
`maxToRenderPerBatch` or `windowSize` on the list, the defaults 10 / 10 / 21
apply (`VirtualizedListProps.js`): each window update renders at most ten new
rows in one commit, so one content-size change, and #63's five attempts saw rows
measured up to index 9, 19, … 49 — a step past about row 50 never restored. (2)
The render window is computed around the scroll offset — `overscanEnd =
visibleEnd + 0.5 × (windowSize − 1) × visibleLength` (`VirtualizeUtils.js`) — so
with nothing scrolling it stops about eleven screen-heights from the top (about
row 72 flat on a 390 × 844 phone, fewer with section headings or larger text);
rows past it are never rendered or measured, and without `getItemLayout` the
content simply ends at the last measured row (`VirtualizedList.js`), so raising
the cap alone cannot reach them. **The remedy is a hop.** When an attempt fails,
the hook reads `highestMeasuredFrameIndex`, row *h*, measured by definition; if
*h* is further down than any row hopped to before, it calls
`scrollToIndex({ animated: false, index: h, viewPosition: 1 })`. That lands
(*h* is not above the highest measured index) at *h*'s own measured frame, with
the row at the **bottom** of the viewport so the offset is always inside the
content and iOS and Android behave alike. The hop's native scroll event moves the
render window (`_onScroll` is the only writer of the offset the window is
computed from; a hop changes no layout), the next rows render and lay out, a
content-size change fires, and the deferred attempt tries the target again.
Hops only go forward and index 0 is never one. **It stops** when an attempt
lands; when the maker touches the list (`onTouchStart`, a bubbling touch event
on every host view, so the header and every row reach it; a hop already
dispatched may still complete); or after `MAX_STALLED_ATTEMPTS` (5)
**consecutive** failing attempts that found no new row to hop to — a hop resets
the count. Only the **reach** depends on the hop's scroll event arriving (on a
device, iOS `scrollToOffset:animated:` forces the next scroll event and Android's
`scrollTo` → `onScrollChanged` emits one whenever the position changed); safety
depends on no ordering, because the only offsets ever scrolled to are the
target's own measured one and a measured row's. If reach failed, the list would
rest part-way down on a real row rather than at the top. Rows far behind the
viewport unmount into a spacer sized from their measured frames, so offsets do
not shift and memory stays bounded. Cost, where *T* is the target's list index:

| | 200 rows (T ≈ 199) | 1,000 rows (T ≈ 999) |
|---|---|---|
| Window updates (≤ 10 new rows each) to reach T | ⌈(T − 9)/10⌉ ≈ 19 | ≈ 99 |
| Restore attempts | ≈ updates + ≤ 5 | ≈ 100 + ≤ 5 |
| Rows mounted when it lands | ≤ ~21 screen-heights of rows + the 10 retained; independent of T | same |
| Largest single JS task | one window update: ≤ 10 rows | same |
| Time to land | UNMEASURED (owner's device check, ≤ 3 s on the 300-step test pattern) | UNMEASURED |

The 1,000-row column is arithmetic only: the paste cap is 300 steps in 30
sections. `getItemLayout`, `initialScrollIndex`, a larger `initialNumToRender` and
an estimated offset were each rejected (issue #100's plan, D2): the first two
take estimated offsets, the third mounts every row up to the target for the life
of the list, and the last cannot reach past the content's measured end.
`tests/PatternViewerScreen.test.tsx` pins the list props absent.

**Each attempt is
deferred by one task, and that deferral is what makes the mechanism work at all.**
`onContentSizeChange` is not a native content-size event: it is the JS `onLayout`
of the ScrollView's *content container*
(`ScrollView.js` `_handleContentOnLayout`), and Fabric emits `onLayout` in
pre-order — `YogaLayoutableShadowNode::layout` pushes a child onto `affectedNodes`
*before* recursing into it, `ShadowTree::emitLayoutEvents` emits in that order,
and `BaseViewEventEmitter` preserves it. The content container is the parent of
every cell, so its `onLayout` reaches JS **before** the `onLayout` of the cells the
same commit laid out, and an attempt made inline would read the *previous* fill
batch's metrics: a pattern of ten steps or fewer (every bundled starter) fires
once, before any cell is measured, and would never restore at all, while a current
step in the final fill batch would have no later fire to be rescued by. Deferring
to a macrotask is enough because the whole commit's layout events are flushed to
JS in a single entry (`EventQueue::flushEvents`) and JavaScript is
single-threaded, so a task queued from the first of them cannot run until the last
has returned. **Since issue #86 the restore's target is a list index, not a step
index.** With two or more sections the viewer's section headings are ordinary
items in the same `FlatList` data (`patternViewerListItems.ts`), not a
`SectionList` and not sticky headers; a heading cell is measured by its own
`onLayout`, relative to the content container, exactly like a step, so the
header-aware rule above covers it with no change to `usePatternPositionRestore`.
The screen passes `restoreTargetIndex(items)`: the current step's row, or its
section's heading when it is the first step of that section, so a maker reopens
seeing which part of the make they are in. When the current step is the first
step of the whole pattern — no step row precedes it, however many headings do,
empty sections included — the target is `0`, which the hook's `<= 0` guard reads
as "already there", so a pattern not yet started never scrolls on open (#86's fix
loop: a leading empty section had made it scroll past the chrome). Heading keys
are prefixed (`section:<id>`) because `VirtualizedList` caches each cell's
measured metrics by key and `getCellMetrics` rejects a cached frame whose
recorded index differs from the asked-for one, so a heading sharing a key with a
step would leave one of them with the average-length estimate instead of its own
measured offset. A
pattern with one section has no heading, so its items, indices and offsets are
the steps' own. The restore is
**once per mount**: a completion tap or a counter tap can never move the list out
from under a maker mid-read, and returning to a still-mounted viewer from the
editor keeps the native scroll position rather than re-snapping. Since #91 the
viewer's route keys the screen on the pattern id, so "once per mount" means once
per record per visit sequence: a *different* pattern is a fresh mount and
restores to its own current step, while the *same* pattern re-opened from the
library is not a mount and does not restore again (tracked by #89). The
`ListHeaderComponent` must be an element of a module-level component
type, never an inline `() => (…)`, which is a new component type on every render
and would remount the header — tearing down a WebView player mid-session. A list
with a `ListHeaderComponent` cannot keep `getItemLayout`/`initialScrollIndex`
unless the offsets are made header-aware: `VirtualizedList` takes cell offsets
from `getItemLayout` verbatim and tracks the header's height separately, so an
otherwise-correct `initialScrollIndex` scrolls to the wrong place. That bar is
specific to those two props — it is **not** a bar on `scrollToIndex`, which is
exactly why #63's replacement is available.

**The general rule, after the second application of the same fix (#43, then
#56): a screen that owns a `FlatList` renders its chrome in
`ListHeaderComponent`; no sibling chrome above a list — unless that chrome is
*bounded*, meaning a fixed number of rows whose heights are derivable and do not
grow with the maker's data.** The mechanism is flexbox, not virtualization: a
`View` does not shrink (React Native's default is `flexShrink: 0`), while
`ScrollView`'s base style already carries `flexGrow: 1, flexShrink: 1`
(`react-native/Libraries/Components/ScrollView/ScrollView.js`,
`styles.baseVertical`), so a sibling list's height is *always* `frame − chrome`
and collapses to zero the instant chrome exceeds the frame. That is why `flex-1`
on the list would not by itself have unfrozen the guide view: what makes the
height independent of the chrome is moving the chrome **inside** the list, and
`flex-1` (`flexBasis: 0`) is the pin that stops a future sibling claiming
intrinsic space ahead of it. Bounded chrome is safe for the same reason — a
short, fixed remainder is subtracted and the list keeps the rest.

The three library screens keep chrome outside their lists and are measured safe
under that test, on the same 390 × 844 fixture frame with a 47pt top inset:
`PatternsScreen`, `GuidesScreen` and `DictionaryScreen` each stack a title
(display lineHeight 40), one full-width control (48 — "New pattern" / "Import
from YouTube" via `CraftPressable`'s touch minimum, or `CraftTextField`'s
`minHeight`) and a one-line status summary (label lineHeight 20) inside a
`gap-4 pb-4` wrapper under the 71pt content inset: **227pt, leaving 617pt of
list**. Three fixed rows, none of which grows with what the maker stored —
against the 332pt counter card and the 242pt video card that made the two
working views unbounded. `DictionaryScreen` additionally *must* keep its field
outside, under the search-field rule above. The residual on all three is line
wrapping of those three labels at extreme accessibility text sizes; that is not
derivable from the constants (it depends on glyph metrics), so it is a bound
rather than a value and belongs to the #16 device pass, not to this rule.

**Every screen that displays persisted data re-reads it on focus**
(`useFocusEffect` paired with a stable `refresh`/`reload`), so a change made
elsewhere is reflected on return and SQLite stays authoritative without a global
store. This is not only a list rule: it covers a list's first page, a single
aggregate (`PatternViewerScreen`, `GuideWorkingViewScreen`), and a screen that
merely *derives* a draft from persisted data (`SaveGuideAsPatternScreen`, whose
review is a read of the guide). Every route here is a flat, hidden (`href: null`)
bottom-tab screen with no `unmountOnBlur`, so a visited screen **stays mounted**
and a mount-time read never runs again: without the focus re-read the maker
reviews, and can act on, what the data looked like on their first visit. That
mistake has now been made three times — #11 (the guide WebView kept alive after
blur), #43 (`useFocusEffect` reload on the working view), #51 (the save-as-pattern
review re-seeded on focus) — so treat "hidden tab screens stay mounted" as a
property of this navigator, not a surprise. Both editors joined the rule with
#91 (`usePatternEditor.refresh`, `useGuideEditor.reload`): a record deleted
while its editor sat hidden reads as missing on return, and the re-read never
passes through `loading`, so a typed draft on the same record survives it.

**A route with a dynamic segment renders its screen keyed on its param (#91).**
Opening record B after record A is not a new screen here: `TabRouter`'s
`NAVIGATE` branch (`expo-router/build/react-navigation/routers/TabRouter.js`)
finds the existing route by name and rewrites its `params`, keeping `route.key`
because no `getId` is configured. Without a key the screen re-renders with B's id
and every `useState`/`useRef` below it survives — and the data hooks never pass
through `loading` on an id change, so a `ready` subtree seeded from A stays
mounted. That carried A's title and notes into B's editor (and Save details
wrote them onto B), A's counter rename draft onto B's counter, A's staged guide
paste onto B's guide, A's section status line and "New section name" draft, a
confirmation dialog opened on A onto B after a params-only navigation (a
`mellowmaker://` deep link; no blur, so cancel-on-blur cannot reach it), and a
late metadata response for A into B's editor. So each of the six dynamic routes
— `patterns/[patternId]`, `patterns/[patternId]/edit`, `guides/[guideId]`,
`guides/[guideId]/edit`, `guides/[guideId]/save-as-pattern`,
`dictionary/[stitchId]` — renders `<Screen key={param} …/>` in its route file,
and another record is a fresh mount. The identity is the **route param string**,
never the loaded row, its `updated_at` or a focus count, so a re-read of the
*same* record (a step add/move/delete, the focus re-read, a metadata refresh)
never remounts and never clears a draft. Focus-scoped work survives the remount:
`useFocusEffect` runs on mount when the screen is already focused and cleans up
on unmount, so after a params-only remount exactly one `useBackToParent`
listener is live beside expo-router's container (two in all), and arriving at B
costs exactly one read on the Jest router, where the load microtask is faked
(`tests/focusReadBudget.test.tsx`); under a real scheduler a first arrival may
read twice — bounded, not a loop, and the same shape the working views already
had — which is not established either way. B starts at the top
of its scroll surface; returning to the same record keeps its position.
Owner decision (issue #91, Q1 = a): an unsaved edit is kept while the maker is
away from the *same* record, is gone once another record was opened on that
screen in between, and never appears on another record. The three
routes with no param that commit a draft stay mounted too, and nothing resets
them unless they reset themselves. Their identity is the commit: `/patterns/new`
keys its create form on a create count and `/guides/import` keys its import flow
on an import count, each bumped by a successful create before the navigation,
so the whole draft — children's state included (an un-added step, the link
field) — starts fresh, while a draft that was never committed keeps its key
and survives a visit elsewhere. The key moves only after a successful create.
A failed guide create keeps its review; a failed pattern create does not keep
its draft, because `createDraftPattern` sets the editor `failed`, which unmounts
the form (pre-existing; tracked by #117). `/patterns/paste`
resets its own phase on save, before the navigation (§9.4), which unmounts
every review child. A hand-written list of fields to clear is what missed the
un-added step (#91's verify), so prefer the key. `tests/recordIdentityConvention.test.ts`
walks `src/app/` and fails any dynamic route whose `@/`-imported elements are not
keyed on every param of the path, any `_layout` inside a dynamic segment, any
file outside `src/app/` that reads the route itself (`useLocalSearchParams` and
kin), so a screen learns its record only through the keyed prop, and any
static route that is unclassified or that commits a draft (its screen or a
feature module that screen imports calls `create…(`/`save…(`) without naming a
fresh-after-commit and an abandoned-draft router case. Rejected: `getId` /
`dangerouslySingular` on `Tabs.Screen`, which buys the same remount by changing
navigation state through an API marked unstable.

The **dependency array of that focus callback is itself load-bearing**:
`useFocusEffect` re-runs the callback whenever its identity changes while the
screen is focused, so it must depend only on the stable `refresh`/`reload`, never
on the per-render state or view model — a read produces new state, which would
re-arm the effect, which reads again. `tests/focusReadBudget.test.tsx` pins one
bounded read per focus for every such screen (both editors since #91, plus one
read on arriving at another record) by counting repository calls on the real
router; the isolated screen suites cannot, because they mock
`useFocusEffect` as a capture and fire it themselves.

A screen that holds a **resource** — a media/WebView player, a subscription, or
a timer — must release it on **blur** via `useFocusEffect`'s cleanup, not only on
component unmount. The Stitches / Patterns / Guides routes are flat, hidden
(`href: null`) bottom-tab screens with no nested Stack and no `unmountOnBlur`, so
navigating away does **not** unmount the screen — whatever action moves the
navigator's index (a back control's `router.navigate(...)`, a tab press, a
hardware back), the departed view stays mounted but blurred. A release tied to
unmount therefore leaks the resource off-screen (issue #11: the guide WebView
player stayed alive after navigating away). Pair the blur `release()` with a
focus `resume()` so the resource re-arms on return, and prove the release with a
router-level test that asserts the resource was observably torn down — not
merely that a post-teardown call does not throw.

**A back control navigates to its parent route, never back through the
navigator** (issue #73). The rule: *a hidden (`href: null`) child route's back
control navigates, unconditionally and explicitly, to its own parent route — the
route one segment up in the URL — and its label names that parent.
`router.canGoBack()` and `router.back()` are not used in `src/` while this
navigator is one flat `Tabs`.* The table today:

| Route | Label | Destination |
|---|---|---|
| `/patterns/[patternId]` | Back to patterns | `router.navigate('/patterns')` |
| `/patterns/new` | Back to patterns | `router.navigate('/patterns')` |
| `/patterns/[patternId]/edit` | Back to pattern | the pattern's viewer |
| `/guides/[guideId]` | Back to guides | `router.navigate('/guides')` |
| `/guides/import` | Back to guides | `router.navigate('/guides')` |
| `/guides/[guideId]/edit` | Back to guide | the guide's working view |
| `/guides/[guideId]/save-as-pattern` | Cancel | the guide's working view |
| `/dictionary/[stitchId]` | Back to stitches | `router.navigate('/dictionary')` |

Why `router.back()` is not available here: expo-router vendors react-navigation,
and its `TabRouter` defaults to `backBehavior: 'firstRoute'`, whose history is
`[routes[0], routes[index]]`. `GO_BACK` therefore resolves to `routes[0]` — the
first declared `<Tabs.Screen>`, i.e. Stitches — from **every** route, and
`canGoBack()` is `true` even on a deep link with nothing behind it, which is why
the shipped `canGoBack() ? back() : replace(<library>)` pair landed every back
control on Stitches and its fallback never once ran. A pattern's home is its
viewer and its editor is one level deeper, the same shape as a guide and its
editor, so the editor's control returns to the viewer rather than throwing the
maker two levels out.

Three alternatives were measured on the installed `TabRouter` and rejected:

- **`backBehavior="history"`** fixes the library-row arrivals but mis-lands after
  a post-commit `replace`: the router's expo-router-specific `REPLACE` branch
  slices `history` using an index into `routes`, so the replaced route stays the
  back target — Back after creating a pattern lands on the empty **New pattern**
  form, after importing a guide on the **import** screen, after saving a guide as
  a pattern on the guide. The slice is harmless under `'firstRoute'` (history is
  never longer than two) and lives in `node_modules`. Combining `'history'` with
  explicit destinations is worse: the explicit `navigate` appends to the history
  it just left, so a hardware back walks straight back into the screen the maker
  left. `backBehavior` stays at its default.
- **`router.replace(<parent>)`** reaches the same destinations, but the same
  mis-slice collapses `'firstRoute'` history to one entry, so the next Android
  hardware back exits the app from Patterns/Guides instead of stepping to
  Stitches. `router.navigate(...)` leaves history exactly as a tab press does.
- **Nested per-tab `Stack`s** are the only structure that makes hardware back
  correct by construction, and they would unmount a popped screen — which changes
  the meaning of the "hidden tab screens stay mounted" property this section's
  blur-release and focus re-read conventions (and
  `tests/focusReadBudget.test.tsx`) rest on. That is a design issue with its own
  device pass, not a bug fix.

**Android system back lands where the on-screen control does** (owner decision
on #73, 2026-11-29). One primitive owns a screen's parent:
`useBackToParent(parent)` (`src/ui/navigation/useBackToParent.ts`) returns the
on-screen control's handler, and while — only while — the screen is focused it
registers a `BackHandler` `hardwareBackPress` listener that calls the same
`router.navigate(parent)` and returns `true`. Every back-control screen gets its
handler from it; none calls `router.navigate` for its back itself. Three
properties carry the mechanism, each pinned in
`tests/systemBackNavigation.test.tsx`:

- **Focus-scoped, never mount-scoped.** Every route here stays mounted once
  visited (the hidden-tab property above), so a mount-scoped listener on a
  pattern the maker left would keep answering system back from every other
  screen, the libraries included. `useFocusEffect` adds it on focus and removes
  it on blur.
- **Registered once per focus.** `BackHandler` calls listeners newest-first and
  stops at the first `true`. `CraftConfirmDialog` registers when it opens, after
  the screen's focus did, so an open dialog still takes the first press and
  cancels. That ordering holds only because a dialog never outlives its
  screen's focus (the next convention): a dialog left open across a blur would
  meet the screen's freshly re-registered listener on return, and lose to it. The listener reads the latest handler through a ref rather than
  re-registering when it changes; a re-registration while the dialog is open
  would put the screen's listener above the dialog's. (The editors also memoize
  their object `parent`; the two defences are redundant, and only removing both
  reddens the dialog tests.)
- **Ahead of expo-router's container listener.** The container
  (`expo-router/build/fork/useBackButton.native.js`) answers system back with
  `canGoBack() ? goBack() : false`, i.e. Stitches from any child route. It
  registers in the container's first commit while `DatabaseGate` is still
  initializing; screens focus in a later commit, so theirs are newer and run
  first. Consuming the press (`return true`) keeps the container from also
  dispatching its `GO_BACK`.

A **library root** (Stitches, Patterns, Guides) has no on-screen back control
and no listener, so the navigator still answers: Patterns or Guides → Stitches
(`'firstRoute'`), Stitches → the app exits. `backBehavior="history"` was
re-measured for this decision and stays rejected: after the on-screen control's
`navigate` to the library, `GO_BACK` re-enters the pattern just left, and after
a delete it re-enters the deleted pattern's editor.

A **post-commit** landing on a **child screen** — create, paste, import (and its
duplicate *Open guide*), save-as-pattern — keeps `router.replace(...)`. A
**delete** lands on its **library root** with `router.navigate(...)` (#95):
expo-router's `REPLACE` cuts the tab history using route indexes as history
indexes, so a replace onto a root at route index 1 or 2 collapses the
`'firstRoute'` history and the next system back exits the app. Under
`'firstRoute'` neither action leaves the departed screen in history: every
index change rebuilds it as `[Stitches, focused]`, so after a delete system
back goes Patterns or Guides → Stitches → exit, and no back path reaches the
deleted record's viewer or editor, which stay mounted, hidden, on the deleted
id (the "right after a delete" cases in `tests/systemBackNavigation.test.tsx`).
The "post-commit landings" block of `tests/backControlConvention.test.ts`
parses every file under `src/` with the TypeScript compiler, as its extension
says (`.ts` as TS, `.tsx` as TSX), fails on any file with a syntax error
rather than walking it, and fails a call whose callee is `replace` on a
router-like receiver — `.replace`, `?.replace`, `.replace?.`, `['replace']`,
with or without type arguments, on `router`, `useRouter()` (its callee
parenthesised or not) or a local initialised with it, or a `replace`
destructured from one (plain, quoted or computed-literal key) — when its first argument is a string or
no-substitution template literal, or an object literal's `pathname` in any key
order (plain, quoted or computed-literal key), that is `patterns`, `guides` or
`dictionary` once a `?query` or `#hash`, a leading `/`, a `(tabs)/` group and
trailing `/`s are removed; each branch has a known-bad sample there.
`/dictionary` stays banned although a replace onto route 0 is not #95's
defect, so the ban does not depend on tab order. Any spelling not listed is
not claimed; among those that get past it: `Expo.useRouter().replace(…)`,
`(0, router.replace)(…)`, a spread `pathname`, a router
under any other name (a router passed in as `nav`, `props.router`),
`router.replace.call(…)` / `.bind(…)`, a path built at run time or chosen by an
expression (a variable, a template with substitutions, a shorthand
`{ pathname }`, a ternary of literals), `<Redirect>`, `<Link replace>` and a
navigation `dispatch`.
`tests/backControlConvention.test.ts` walks `src/` and fails on four
carriers: `canGoBack`, `router.back(`, `.goBack(` and a destructured `back`
(`const { back } = useRouter()`). It does not catch every spelling — an alias,
optional chaining, a raw `GO_BACK` dispatch or a `'..'` href get past it — so a
new back control also needs its own behavioural test. Its "system back follows
the on-screen control" block fails a
back-control screen (hand-listed, or any `.tsx` holding a `"Back to …"` label)
that does not call `useBackToParent`, and any `hardwareBackPress` listener
outside the primitive and `CraftConfirmDialog`. **Resolved by #95** (owner
decision: after a delete, system back is the same as any other visit): right
after a delete lands on Patterns or Guides, system back steps to Stitches and
the next press exits; pinned by the two "right after a delete lands on …"
cases in `tests/systemBackNavigation.test.tsx` (entered through the viewer, so
both hidden routes hold the deleted id) and the "post-commit landings" guard;
the Android device
check is in `docs/runbooks/deferred-smokes/095-issue-95.md`. Introducing nested
per-tab stacks is the change that would retire both the guard and the
primitive's listener.

Two further shared conventions, introduced by the pattern editor (issue #5):

- **Ordered-list reorder is button-driven.** Reorderable rows expose accessible
  "Move up" / "Move down" controls (disabled at the ends via
  `accessibilityState`) rather than a drag gesture, so reordering needs no
  third-party list dependency and works with a screen reader. The persisted
  positions stay contiguous from zero: deleting a row re-compacts the remainder
  so an append at `position = count` can never collide with the
  `UNIQUE (parent_id, position)` constraint. **Pattern sections (issue #82)**
  use the same controls twice: "Move section up/down" reorders sections, and a
  step's Move up/down **crosses a section boundary** — up from the top of a
  section lands at the end of the previous one, down from the bottom lands at
  the top of the next, empty sections included — so only the pattern's first
  and last step have a disabled control. One pure rule,
  `planStepMove` in `src/domain/patterns/patternSections.ts`, decides both the
  move and each row's enabled state. Step rows are numbered across the whole
  pattern ("Step 4 of 9"), so the editor and the flat viewer agree. With exactly
  one section every control keeps its pre-section label ("Add step",
  "New step instruction", testID `pattern-step-field`); with two or more each
  carries the section's **ordinal** (never its title, because duplicate titles
  are ordinary) through `sectionControlLabel`. "Ungroup section" is disabled on
  the last section — a pattern always keeps one — and needs no confirmation,
  because it discards nothing. The **New pattern** form stays a flat list;
  sections are added through Edit pattern (owner decision D6 on #82), and the
  viewer shows one flat list in reading order until #86 adds headings.
- **Destructive confirmation uses `CraftConfirmDialog`.** It is the one shared
  accessible confirmation surface: an in-tree overlay (not a React Native
  `Modal`, to stay testable and match the no-portal habit) that announces its
  message as an assertive `alert`, spells the consequence out in words rather
  than colour, and on Android cancels on the hardware back button. **A
  confirmation never outlives its screen's focus** (#73): the overlay leaves the
  tab bar reachable and the screen stays mounted when hidden, so when the screen
  blurs with the dialog open, the dialog cancels itself through its own
  `onCancel` (the same path as "Keep …"). This is the primitive's property, not
  each owner's, so the only owner obligation is that `onCancel` closes the
  dialog. Before it, a dialog left by a tab press reappeared on return — where
  the screen's re-registered system-back listener outranked it and took the
  press to the screen behind — carried over onto another pattern's editor (where
  "Yes, delete" would delete the pattern on screen), and swallowed a system back
  on a library root from the hidden screen. `tests/systemBackNavigation.test.tsx`
  pins the cancel per owner (both editors, and the counter's Reset on both
  working views); `tests/backControlConvention.test.ts` walks `src/` for
  `<CraftConfirmDialog` and fails an owner that is not listed with its case.
  Deliberate
  deletion of a whole pattern is confirmed through it because confirming
  discards the pattern's saved progress; lower-stakes edits such as removing a
  single step during editing stay immediate.

Two conventions introduced by the interactive pattern viewer (issue #6):

- **A pattern's home is its working viewer.** The canonical route
  `/patterns/[patternId]` is the interactive viewer (folder `index.tsx`), and
  structural editing lives on the child route `/patterns/[patternId]/edit`
  (`edit.tsx`), reached from the viewer's "Edit pattern" control. This matches
  vision Journey B: a library row and the post-create redirect both open the
  viewer, and the editor is one push deeper. Both child routes stay `href:null`
  so the tab bar remains exactly `Stitches / Patterns / Guides`.
- **`CraftPressable` expresses completion state, never colour alone.** The shared
  press primitive accepts an optional `accessibilityRole="checkbox"` with
  `checked`, and an optional `selected`, defaulting to the plain button so every
  existing caller is unchanged. A step's completion is an accessible checkbox and
  the current step is `selected`; status is additionally stated in words (a
  status pill and the step's label) and in shape (a check vs empty circle, a left
  accent bar and marker on the current step), so meaning survives without colour
  (A11Y-01/03, UX-05). A completion announcement and the progress summary use a
  polite live region.

Four conventions introduced by the accessibility pass (issue #14):

- **Bright accents are for large decorative areas; anything that must stay
  legible — text, indicators, and fine graphic lines — sits on a strong accent.**
  Measured against the documented palette, ink on pink is 2.93:1, ink on blue
  2.01:1, ink on teal 4.21:1, white on blue 3.96:1, and the pink selected-tab
  bar 2.64:1 against the white tab surface — all below WCAG AA (A11Y-04). The
  three `*Strong` tokens clear 4.5:1 with `text-surface` and 3:1 against the
  backdrop, so they are valid both as a text surface and as a non-text
  indicator. The bright hexes are unchanged and keep to `CraftCard` stripes,
  step accent bars, the tab bar's yellow divider, and decorative icons. The
  yellow accent already carries ink at 5.51:1 and has no companion.
  **"Decorative" in the accessibility sense and "decorative" in the palette sense
  are different tests, and the stitch step diagrams (#46, now #80) are the case
  that separates them.** The diagrams are decorative to assistive technology —
  hidden outright, the instruction sentence carrying the meaning — yet a fine
  stroke is a *non-text graphic* under A11Y-04 and must clear 3:1 against the
  card, which the bright accents do not (pink 2.72:1, teal 1.89:1, yellow
  1.44:1). So they are stroked in `pinkStrong`/`blueStrong`/`tealStrong`/`ink`. The palette rule is therefore about
  **area, not semantics**: bright accents fill large regions where nothing depends
  on discriminating a shape; strong accents carry anything read as a form, whether
  that form is a glyph or a line. `docs/vision.md` §4 states the same rule.
  `tests/accessibilityContrast.test.ts` is the **walk-based** guard: every
  `.tsx` under `src/` is scanned by default, a bright accent may never appear
  as `bg-*` or `text-*`, every string literal (a `className`, or a class map
  such as a status pill's) and every `CraftPressable` pairing a token
  background with a token text or icon colour must clear the threshold,
  and the strong tokens are pinned to literal hexes. For SVG the guard is
  **value-based rather than hex-based**: every `stroke=`/`fill=` written anywhere
  in `src/` must resolve to a `STROKE_COLOR` role, a `tokens.colors.*` reference,
  or `"none"`. A hex ban alone is not enough — a colour imported from a sibling
  module carries no hex into the file that strokes with it, so it escaped both
  hex rules (#46 verify finding, closed by the #46 retro). Issue #80 adds two
  halves for the step diagrams. **`fill=`, scoped:** inside
  `src/features/dictionary/presentation/` (`.ts` and `.tsx`) every `stroke=` and
  `fill=` must be `"none"` or a `STROKE_COLOR` role — a bare `tokens.colors.*`,
  which the repo-wide rule permits, would let `fill={tokens.colors.surface}` paint
  an invisible arrowhead. **Knockout:** the diagram roles are split into card
  roles (3:1 on both surfaces), text roles (4.5:1 — the numerals), and exactly one
  knockout, `yarnCore`, measured against its casing instead of the card; the three
  lists must cover `STROKE_COLOR` exactly, and a knockout may never be a `fill`.
- **Announcements have two platform paths behind one seam.** React Native's
  `accessibilityLiveRegion` is honoured on Android only; VoiceOver never reads
  it, so without more every counter change, step completion, error, and loading
  completion was spoken on Android and silent on iOS (A11Y-07).
  `useAnnouncement(message)` (`src/ui/accessibility/`) calls
  `AccessibilityInfo.announceForAccessibility` on **iOS only** — Android keeps
  its live region, and announcing on both would double-speak — never on first
  render (so a screen does not talk over its own initial focus), and only when
  the message changes from the immediately previous one. An `undefined`/empty
  message announces nothing and **clears** that memory, so the same text
  reappearing later — an inline error the maker repeats, a refresh that ends the
  same way twice — is spoken again, matching Android's remounting alert (verify
  finding B1 on PR #41). A tab return stays quiet because every list hook's
  `reload` keeps the list `ready` rather than blinking through `loading`, so
  an unchanged count never changes the message. `CraftAnnouncement` renders the live-region `Text`
  and runs the hook, and is the primitive for a status line that stays mounted
  (the counter's announcement, a viewer's progress summary and completion
  announcement, the guide editor's refresh status). A **transition into a
  state** — loading→ready result counts, a read/save failure, an import
  outcome, a playback failure — is announced by the **owning screen** with
  `useAnnouncement` over its state, because a region that mounts already
  showing its text would be skipped by the first-render rule; the existing
  `alert`/live-region markup stays as Android's path. The hook only ever
  announces text the maker can already see; it never synthesizes wording or
  logs anything (NFR-12).

  `useAnnouncement(message, attempt)` takes a second, optional **attempt**
  argument (issue #66): an **unchanged** message whose attempt advanced is
  announced again. `attempt` defaults to `0` and never moves for a caller that
  omits it, so every other call site is unchanged, and it is bumped only by
  whoever owns a submit handler — never on an input change, a mount, or in an
  effect. It stands between two scenarios: it **serves** the maker who taps the
  same failing control twice, where the rejection is already on screen so
  nothing changes and nothing would otherwise be spoken; and it **must not
  break** the re-render the maker did not cause (a keystroke in a neighbouring
  field), which leaves both message and attempt untouched and stays silent.
  `CraftInlineError` is the primitive for an **inline validation error**, as
  distinct from `CraftAnnouncement`'s persistent status line: it renders `null`
  while the field is valid, and keys its alert `Text` on the attempt so React
  remounts it — Android's re-speak path — while the component itself stays
  mounted and the hook's memory survives. Its `nativeID` carries the same value
  because a `key` is invisible to the test harness (§14), scoped by a `useId`
  as well as by the attempt so the two lines that share one counter — an
  instruction and a timestamp validated by the same submit — cannot render the
  same id. Every inline rejection goes through it;
  `tests/inlineErrorPrimitive.test.tsx` walks `src/` and bans a second
  hand-rolled `<Text>` that is both an `alert` and a live region, **and** the
  two indirect routes to that shape: a props spread on a live-region `Text`,
  and a non-literal `accessibilityRole` on one. `CraftAnnouncement` is a status
  line and no longer accepts an `accessibilityRole` at all — it spread one onto
  its live region until the #66 retro, which made
  `<CraftAnnouncement accessibilityRole="alert" politeness="assertive">` a
  runtime copy of the banned shape with no `attempt` behind it and no literal
  for the walk to see.

  `CraftAnnouncement` takes an **opt-in** `attempt` of its own (issue #82), for
  a status line whose identical consecutive messages are reachable — the
  pattern editor's structural status line, where ungrouping two sections both
  titled "Arm" into the same neighbour says the same sentence twice. It is the
  same three-part mechanism as `CraftInlineError`: the attempt reaches
  `useAnnouncement` (iOS), and **only when provided** it keys the `Text` and
  forms a `useId`-scoped `nativeID` (Android's remount and its assertable
  carrier). A caller that omits it — the counter, the viewers — renders exactly
  as before, with no `key` and no `nativeID`; `tests/CraftCounter.test.tsx` pins
  that opting-out half. The editor bumps the attempt once per successful
  structural write and never on a re-read the maker did not cause.
- **Essential text never clamps.** Step instructions, notes, the counter value
  and controls, and error/empty bodies carry no `numberOfLines`, and nothing in
  `src/` sets `allowFontScaling={false}` or `maxFontSizeMultiplier`, so a large
  system text size reads the whole instruction (A11Y-05, UX-03). Only the three
  list-row previews may clamp — the full text is one tap away on the detail
  screen. `tests/textScaling.test.tsx` walks `src/` with that allowlist as the
  only exemption and asserts the allowlist is live.
- **Reduced motion is pinned at the hook.** `usePressScale`'s gate is asserted
  in `tests/usePressScale.test.tsx` on both branches with literal values (0.96
  press scale, spring back to 1; nothing animated and a literal 1 under reduced
  motion), and `CraftPressable` is asserted to call `onPress` synchronously
  either way, so motion can never sit between a tap and its durable write
  (A11Y-06, UX-04). Status without colour (A11Y-03) is pinned by
  `tests/nonColorStatus.test.tsx`, which reads only roles, states, and rendered
  words. The one raw `Pressable` in `src/` — `DatabaseGate`'s retry, kept raw
  because it renders before the database exists — carries an explicit name and
  a full 48×48 target.

One convention introduced by the field-alignment fix (issue #42):

- **The field surface owns the touch minimum; a single-line input reaches it
  through symmetric padding.** `CraftTextField`'s container carries
  `minHeight: tokens.touch.minimum` as an inline token style — matching how
  `CraftPressable` and `CraftTabBarButton` already express touch minimums — and
  the single-line `TextInput` gets `paddingVertical: tokens.spacing[3]` instead
  of a `min-h-touch` class of its own. The previous arrangement put the 48px
  minimum on the input alone, and iOS top-aligns a short line inside a
  `TextInput`'s own height, so every field's text read high.
  **Issue #79 completed this:** #42's padding fixed the box and never touched
  the *line*, and the owner's device pass on 2026-09-06 still showed the text
  high. `text-body` is three values, not one — `[16, { lineHeight: '24px',
  fontWeight: '400' }]` — so the single-line branch now carries
  `fontSize: tokens.typography.body.fontSize` as an inline token style and
  **no line height at all**, while multiline keeps `text-body`. On the new
  architecture a `lineHeight` on a `TextInput` becomes an `NSParagraphStyle`
  `minimumLineHeight`/`maximumLineHeight` with none of the half-leading baseline
  correction `<Text>` receives — `RCTApplyBaselineOffset` is called only from
  `RCTTextLayoutManager`, never from `RCTTextInputComponentView` — while
  Android's `CustomLineHeightSpan` splits the same leading evenly on the input.
  The offset was therefore iOS-only and unreachable by padding: with the
  fragment and the text rect both 24pt, no vertical placement rule had any slack
  to place. Removing the line height emits no paragraph style at all, so the
  rect exactly fits the natural line. The consequence, accepted deliberately, is
  that the single-line input's own box drops from 48pt to
  `12 + ≈19.1 + 12 ≈ 43pt`; the *surface* stays 48pt via the container minimum
  and `items-center`, so the visible field and every existing assertion are
  unchanged, and the ≈5pt of edge-of-surface tap area is recorded in
  [`runbooks/deferred-smokes/079-issue-79.md`](./runbooks/deferred-smokes/079-issue-79.md).
  `textAlignVertical` is passed explicitly on both
  branches (`center` single-line, `top` multiline; the prop is Android-only and
  inert on iOS) so the multiline contract has an exact expected value. Multiline
  fields keep their own `min-h-touch` and stay deliberately top-aligned.
  `tests/CraftTextField.test.tsx` pins both branches and, walk-based, asserts
  `CraftTextField` remains the only file in `src/` that renders a `TextInput`,
  so a hand-rolled field cannot reintroduce the misalignment. Because NativeWind
  classes are not resolved to styles under `jest-expo`, that suite asserts the
  `className` as well as the style — a class-expressed minimum would otherwise
  be unassertable and unfalsifiable.

One convention introduced by the keyboard fix (issue #81):

- **One keyboard rule for every scroll container, and one growth report for
  every multiline field.** `keyboardAwareScrollProps` in `screenLayout.ts` is
  the single definition — `automaticallyAdjustKeyboardInsets: true` plus
  `keyboardShouldPersistTaps: 'handled'` — spread onto `Screen`'s `ScrollView`
  and onto each of the five `FlatList`s a screen owns directly, exactly as
  `useScreenContentInsets` is applied in both places. Two lists host no field
  today; they carry it anyway so the rule has no exemption list to go stale.
  `automaticallyAdjustKeyboardInsets` is the iOS mechanism:
  `RCTScrollViewComponentView.mm` grows the bottom `contentInset` by the
  keyboard's overlap in absolute window coordinates — so a tab bar below the
  list is accounted for — and shifts `contentOffset` by `focusEnd - keyboardTop`
  so the first responder ends up above the keyboard. It defaults to `false`,
  which is why the offset simply did not move when the keyboard opened and a
  step field low on an editor screen was covered from the second step onward.
  The prop is inert on Android, so it is set unconditionally rather than behind
  a `Platform.OS` branch. **Android's half is owner-verified on one device, not
  explained from source.** `ReactScrollView` does scroll a focused child into view
  (`scrollsChildToFocus`, default `true`) and Expo does default the window to
  `adjustResize`, but `react-native` 0.86.2 targets SDK 36 and enables
  edge-to-edge wherever the OS enforces it (`WindowUtil.kt`), and no installed
  Android source was found applying the IME inset to the content view — so
  "the window shrinks to the area above the keyboard" is not a fact this
  convention rests on. The owner's 2026-12-07 device result
  (<https://github.com/ciaran-slow/MellowMaker/issues/81#issuecomment-7475107185>)
  records the step field staying above the keyboard on their Android phone
  (scenario D-3 in the deferred-smoke entry passing there); the Android version
  was not stated, so whether that phone enforces edge-to-edge is not
  established, and #16 keeps D-3 for an Android 15+ device.
  `KeyboardAvoidingView` was **rejected**: it sets its own bottom padding,
  height or position from keyboard events and never touches the scroll offset or
  looks at the first responder, so it would shrink the viewport to the keyboard's
  top and leave the focused field exactly as far below the fold as it already
  was — it does not fix this defect at all — while fighting
  `useScreenContentInsets`' bottom padding and double-counting against
  `adjustResize`. A JS `scrollResponderScrollNativeHandleToKeyboard` path was
  rejected too: its arithmetic mixes a content-relative `measureLayout` top with
  a screen-relative keyboard Y, which is exact only when the scroll view's frame
  origin is (0,0) — true for `Screen`, false for both working views, whose list
  sits below a back control.
  **The native reveal cannot cover a field that grows while the maker types**, so
  `CraftTextField` carries the second half. That reveal runs only from
  `UIKeyboardWillChangeFrameNotification`, and typing posts none; and for a
  multiline input the focus rect is the bare caret rect, because iOS adds its
  15pt cushion (`kSingleLineKeyboardBottomOffset`) only for a non-`UITextView`
  input — so the caret's line is pinned flush to the keyboard's top edge, and
  from the first wrap onward each new caret line would land under it. A
  multiline field therefore reports the delta of its **text height** from
  `onContentSizeChange` through `FieldGrowthContext`, and `Screen` scrolls by
  exactly that delta, unanimated. No geometry is involved: when the text grows
  by Δ, the caret moves down by Δ in content coordinates while the offset stays
  put, so scrolling by Δ restores the caret's screen position exactly — which
  makes it platform-neutral. The report is growth-only and focus-gated, and both
  guards fail safe to the pre-fix behaviour rather than to a wrong scroll.
  **The first wrap needs the box to move.** iOS emits `onContentSizeChange`
  only from `updateLayoutMetrics:` (`RCTTextInputComponentView.mm`), which
  Fabric calls only when the box's layout metrics change
  (`RCTMountingManager.mm`). A box floored at 48 around one 24pt line therefore
  absorbed the wrap to line two with no event at all, and that caret line stayed
  under the keyboard (PR #84 verify, D-1). So the multiline input carries one
  body line of bottom padding as an inline token style beside its 48 minimum:
  one line is 24 + 24 = 48, exactly as before, and every wrap from line two on
  grows the box and is reported. A multiline field is consequently one line
  taller than it used to be once it holds two or more lines. Both values are
  inline styles because a class-expressed value is unassertable under
  `jest-expo` (§14).
  **"Add step" moves the focused field without a keyboard event.** Because the
  tap is handled, the keyboard stays up and the add-step field keeps focus while
  a new row lands above it — 132pt on the pattern editor — and the native reveal
  has nothing to re-run on (PR #84 verify, D-2). Every `CraftTextField` tells its
  `Screen` when it gains and loses focus; the two add-step submits call
  `useHoldFocusedField()` just before adding; `Screen` then measures the focused
  field's top (Fabric's `measureLayout` answers synchronously from the committed
  tree) and again on its next `onContentSizeChange`, and scrolls by however far
  the field moved down. The hold is explicit on purpose: content that grows
  above a focused field for any other reason — the maker opening "Edit step 1"
  while the add-step field still has focus — is where the maker is looking, and
  following the field there would yank the view. One hold covers one change.
  The context's default is a no-op, so a field outside a `Screen` — the counter
  rename in either working view — is unchanged. `tests/keyboardAvoidance.test.tsx`
  walks `src/` for both carriers (the spread, and a literal keyboard prop
  outside `screenLayout.ts`), pins the container set — matching `SectionList`,
  `VirtualizedList`, `Animated.*`, generic and aliased spellings too — and the
  `multiline` set, and asserts the rule on all ten routes through
  `renderRouter`. **Keyboard
  geometry itself is unassertable in Jest** — no layout engine, no keyboard, no
  `UIScrollView` — so where the caret lands on glass is the owner's device pass
  (passed on the owner's iPhone and Android phone, 2026-12-07), scripted in
  [`runbooks/deferred-smokes/081-issue-81.md`](./runbooks/deferred-smokes/081-issue-81.md).

One convention introduced by the static stitch step diagrams (issue #80, which
replaces the issue #46 animation spike):

- **Stitch step diagrams are static, decorative, token-stroked, and authored to a
  written language.** No Reanimated runs on the stitch detail screen's diagrams:
  #46's dash-offset draw-on never reached the native SVG path in Expo Go (the
  owner's 2026-09-06 device result), so the whole animation path — the hook, the
  animated component, the stagger, its tests, its two motion tokens, and the
  `useAnimatedProps`/`withDelay` entries of the Jest Reanimated mocks — is gone,
  and `tests/stitchDiagramLanguage.test.ts` walks `src/` to keep it gone (no
  `useAnimatedProps`, no dash offsets or arrays, no file importing both
  Reanimated and `react-native-svg`). `StitchStepDiagram` is a pure function of
  its props: no effect, no state, no timer. The visual language lives in
  [`stitch-diagram-language.md`](./stitch-diagram-language.md), whose constants
  table is machine-compared against `stitchDiagram.ts`. Its role palette is
  `fabric` and `label` in `ink` (7.95:1 on the card), `yarn` in `pinkStrong`
  (4.52:1), `hook` in `blueStrong` (4.51:1), `arrow` in `tealStrong` (4.51:1), and
  the `yarnCore` knockout in `surface`. Yarn is an outlined ribbon — one
  centre-line painted as a `pinkStrong` casing with a white knockout channel on
  the identical `d` — and the knockout is the one enumerated exemption from the
  card rule, measured at 4.52:1 against its casing; a bright-pink core was
  rejected at 1.66:1 because the two strand edges would smear into it. Each
  stitch exports one `elements` record and per-step `carried`/`introduced` id
  lists, so "this step continues from the last" is a checked rule rather than
  copy-paste, and arrows and labels are step-local. The diagram is decorative —
  `accessibilityElementsHidden` plus
  `importantForAccessibility="no-hide-descendants"`, no `accessibilityRole="image"`
  — because the step sentence above it already says everything it shows; it
  renders in the same pass as that sentence and sits **below** it, so neither a
  screen reader nor a large system text size is affected by it. Geometry is
  project-authored inline TypeScript under
  `src/features/dictionary/presentation/stitchArt/`, one module per stitch: never
  an `assets/` file, which would enter the bundled-imagery gate, and never seed
  content, which feature code may not import at all. Being in that directory
  also puts it inside the `offlineColdStart` walk by default, so the diagrams can
  never become network-dependent. Each stitch module is budgeted at 6,144 B
  gzipped (`npm run measure:art`, enforced by `tests/stitchArtBudget.test.ts`).

## 11. State, forms, and concurrency

- SQLite owns durable state and is the only authoritative copy of persisted entities.
- Component hooks own transient input, focus, loading, and animation state.
- Narrow React context may provide stable dependencies or cross-screen ephemeral coordination, but durable records must be rebuilt from SQLite after restart.
- Controlled React Native inputs keep draft state in their owning feature. On submit, pure domain functions trim, parse, and validate, returning discriminated success or field-error results that presentation maps to accessible text.
- No global state or form dependency is adopted until a later feature demonstrates complexity that warrants revisiting this decision.
- Counter and completion commands must prevent stale reads and lost writes during rapid taps.
- **A screen's main Save commits every open field, or stops on it (issue #98).**
  Save details (pattern editor), Create pattern (New pattern) and Save pattern
  (paste review) first check every open step-edit and section-rename field, and
  every "Add step" / "New section" field holding text (owner decision Q1 (b); an
  empty add field is ignored). Any refusal stops the Save: nothing is written,
  each refused row shows its own `CraftInlineError`, and a line directly above
  the Save names the fields to fix. Otherwise the typed text is written with
  what the Save already writes — in the editor through `savePatternEdits`, one
  transaction (section titles, step edits, added steps, added sections, then
  title and notes; a stale or foreign id throws); in the paste review applied to
  a copy of the draft and written once; on the New pattern form by each step's
  stable key. The mechanism is the open-drafts registry
  (`src/ui/components/openDrafts.ts`): a narrow context, sibling of
  `FieldGrowthContext`, whose provider is the form and whose entries are
  registered by the open fields themselves (`useOpenDraft`) and removed on
  close or unmount, so an entry never outlives its field (pinned by
  `tests/openDrafts.test.tsx` and the R6, R7 and R5b router cases in
  `tests/openDraftSave.test.tsx`). The registry is a set outside React state,
  so opening a field does not re-render the form (`tests/openDrafts.test.tsx`).
  `tests/openDraftConvention.test.ts` walks `src/` and makes every
  `<CraftTextField>` and `<TextInput>` tag, including a tag of a local alias of
  either, carry a classification, and checks from the syntax tree that a
  `registered` field's component calls `useOpenDraft`. A field reached through a
  wrapper component (a new form rendering `<NotesField>`, `<AddStepField>` or
  `<PatternStepEditorRow>`) is classified only where the wrapper renders its
  tag, so a new use of a wrapper needs its own router case
  (`docs/runbooks/test-debt.md`). The guide editor's fields are still
  `deferred-119`. A main Save activated twice before its form re-renders runs
  once (`useSaveOnce`; the V-D cases in `tests/openDraftSave.test.tsx`).
- Navigation away from a screen must not cancel an already acknowledged durable change.
- **Working-view command convention (issue #6).** Durable working-view commands
  — step completion and active position now, the counter (#7) and later features
  next — are absolute, idempotent, set-based SQL keyed by the target row (an
  `ON CONFLICT` upsert taking an absolute value, never a counter/array mutation),
  applied through a synchronous serialized runner (`usePatternViewer`'s `run`)
  that writes then re-reads. There is **no read-modify-write** and the UI never
  computes a `!state` toggle: each control shows an absolute "Mark complete" or
  "Reopen" action fixed by the last-committed status. Because `expo-sqlite` is
  synchronous over one shared connection and each write is one autocommitted
  statement, rapid or interleaved taps commit in issue order and the final state
  equals the last command per row — no duplicate, skip, or corruption (FR-PV-06,
  NFR-02). Persistence is independent of Reanimated animation completion
  (NFR-08). This is the convention #7/#12/#14 inherit.
- **Counter commands (issue #7) inherit that convention.** The project counter's
  `useCounter` hook resolves the owner's primary counter once (idempotent
  accessor) and applies increment, decrement, reset, and rename through the same
  synchronous serialized runner (write, then re-read the returned row). Each
  command issues **one absolute-delta SQL statement** — `adjustCounter` is
  `UPDATE counter SET value = MAX(0, value + ?) …` (the zero clamp lives in SQL,
  so a decrement can never go negative and the UI never computes `value - 1`),
  reset is `SET value = 0`, rename touches only the label. There is no
  read-modify-write and the UI never writes a value computed from a rendered
  count, so a rapid double-tap commits both deltas in issue order and lands on
  exactly the sum (FR-CO-07). The value-change "pop" and press feedback are
  gated on `useReducedMotion()` (the codebase's reduced-motion method, shared
  with `usePressScale`) and no durable write waits on an animation (FR-CO-08,
  NFR-08). The reusable `CraftCounter` control is presentational only and
  owner-generic, so the guide working views (#10/#11) reuse it unchanged; its
  read failure is screen-local and retryable, never blacking out the step list.
- **The guide working view (issue #10) inherits both conventions unchanged.**
  `useGuideViewer` applies completion through the same synchronous serialized
  write-then-re-read runner, and each completion is one absolute
  `setGuideStepCompleted` statement (`completed_at = now()` or `NULL`, no
  read-modify-write, no `!state` toggle), so rapid taps commit in issue order and
  land on the last command per step. Because a guide's completion lives on the
  step rows, the runner re-reads `getGuideWithSteps` rather than a separate
  progress table. The guide counter reuses
  `getOrCreatePrimaryCounter({ kind: 'guide', id })` + `useCounter` +
  `CraftCounter` unchanged, keyed by the guide id and isolated from every other
  pattern and guide by the `guide_id` column and its per-owner unique index — the
  "no new plumbing" reuse #7 intended. `useCounter` lives under
  `src/features/patterns/presentation` and the guide screen imports it
  cross-feature; feature→feature is not restricted by the boundary lint (which
  restricts domain/data/platform/ui edges only), so this is deliberate reuse
  rather than a second convention.

## 12. Error handling and observability

Use user-actionable states rather than raw exceptions:

- malformed or unsupported YouTube URL;
- offline during import or playback;
- metadata or transcript unavailable;
- local database initialization/migration failure;
- corrupted or incomplete provider response;
- media playback failure.

Log technical context in development without recording pattern text, notes, transcript content, or other maker-created data unnecessarily.

**Telemetry (PRD0 decision 7 — resolved, issue #13).** PRD0 ships **no analytics, crash reporting, or telemetry**; the app itself sends no maker-created content anywhere, and no usage data except the launch-time update check below; the phone's own backup, under the maker's settings, can copy the app's data to the maker's account or computer (both below; NFR-13 and its stated exceptions). Introducing any such SDK is a future deliberate decision that carries its own privacy disclosure. This is enforced, not merely stated: `tests/analyticsAbsent.test.ts` denylists analytics/crash dependencies and Expo plugins (with a planted-dependency non-tautology arm), and `tests/secretsAudit.test.ts` walks the committed trees for any credential/telemetry DSN. The no-egress guarantee for core content is proven by the #12 offline suite (`tests/offlineColdStart.test.tsx`), and `tests/youtubeOembedGateway.test.ts` pins that the one request application code builds and sends itself, the YouTube oEmbed lookup (`src/platform/network/youtubeOembedGateway.ts`), is a pure function of the public 11-character video id, carrying no maker content. Importing or showing a guide also makes requests that application code causes but does not build (read from source, not captured): React Native's `<Image>` loads the thumbnail from the `thumbnailUrl` the oEmbed answer gave, kept only when it parses as an absolute `http(s)` URL (`GuideImportScreen.tsx:265-272`, `GuideListRow.tsx:44-48`); and the player (`GuideVideoPlayer.tsx:99`) is a `react-native-youtube-iframe` 2.4.1 web view which, by the library's default (`useLocalHTML` not set), loads its page from `https://lonelycpp.github.io/react-native-youtube-iframe/iframe_v2.html` with the video id and the player settings in the query (`src/YoutubeIframe.js:272-275`, `src/constants.js:42-43`), and that page loads YouTube's IFrame API (`src/PlayerScripts.js:186`) and the video. These carry no maker text, but they go through the platform's image loader and web view, so they also carry whatever those add; what that is was not read or observed. An installed build also makes requests that application code does not cause: the launch-time update check below.

**Launch-time update check — NFR-13 exception (owner decision, #111, 2026-12-08).** An installed build's `expo-updates` checks Expo's update service for a newer bundle on the build's channel (§13). The owner chose to keep over-the-air updates and to state what the check sends rather than turn any of it off ([decision](https://github.com/ciaran-slow/MellowMaker/issues/111)). The statements below come from three kinds of evidence, and each says which: **read** from the installed source (`expo-updates` 57.0.12, `expo-eas-client` 57.0.5, `@expo/config-plugins` 57.0.7, `react-native` 0.86.2, `eas-cli` 27.11.0); **read upstream**, from OkHttp's source at tag `parent-4.9.2`, which is not installed here (no Java toolchain or Gradle cache on the build machine); and **observed on macOS**, by #111's verify, which captured what `URLSession(configuration: .default)` sends to a local listener on a Mac, the same CFNetwork stack as iOS, **not** on an iPhone. No capture of the app's own traffic, on either platform, was made. Paths are under `expo-updates/android/src/main/java/expo/modules/updates/` (Android) and `expo-updates/ios/EXUpdates/` (iOS) unless stated.

*When* (read). On every cold start of an installed build: the generated configuration sets the check to `ALWAYS` (pinned by `tests/easConfig.test.ts` T3), and `UpdatesUtils.kt:188` returns `true` for `ALWAYS`. Launch does not wait for it (`EXPO_UPDATES_LAUNCH_WAIT_MS` / `EXUpdatesLaunchWaitMs` `0`, also T3), and a failed or offline check falls back to the bundle already on the device, so the offline-first guarantee is unchanged. **And again after a crash in the launch window:** the library's error recovery, on a fatal error while its handlers are installed (from startup until 10 s after the first screen appears), starts a new remote load whenever the check is not `NEVER` and none is running — iOS `ErrorRecovery.swift:194-203` → `Procedures/StartupProcedure.swift:252-268`; Android `errorrecovery/ErrorRecoveryHandler.kt:130-147` → `procedures/StartupProcedure.kt:241-249`, triggered by a React instance exception (`errorrecovery/ErrorRecovery.kt:40-76`). That second manifest request is built the same way as the first, so on iOS it can carry the crash just logged (below). It does not run in Expo Go or under Jest.

*The manifest request* goes to `updates.url`, `https://u.expo.dev/<project id>` (`loader/FileDownloader.kt:886`; `AppLoader/FileDownloader.swift:479`; host and path pinned by T1). The library sets:

| Item | Value | Source (read) |
| --- | --- | --- |
| `Expo-Platform` | `android` or `ios`: the platform name, no OS version (but see the platform-added `User-Agent` below) | `FileDownloader.kt:889`; `FileDownloader.swift:455` |
| `Expo-Runtime-Version` | the app `version` (`1.0.0`; pinned by T2) | `FileDownloader.kt:895-899`; `FileDownloader.swift:461` |
| `EAS-Client-ID` | the install id (below) | `FileDownloader.kt:894`; `FileDownloader.swift:459` |
| `Expo-Protocol-Version: 1`, `Expo-API-Version: 1`, `Expo-Updates-Environment: BARE`, `Expo-JSON-Error: true`, `Accept` | constants | `FileDownloader.kt:888-893`; `FileDownloader.swift:454-460` |
| `Expo-Current-Update-ID`, `Expo-Embedded-Update-ID` | the ids of the running and the built-in JavaScript bundle | `FileDownloader.kt:940-945`; `FileDownloader.swift:365-371` |
| `Expo-Recent-Failed-Update-IDs` | the ids of bundles that recently failed to launch, when there are any | `FileDownloader.kt:947-954`; `FileDownloader.swift:373-380` |
| `Expo-Fatal-Error` | both platforms, only when a fatal error was logged since the last check: the first 1,024 characters of the log, sent once, after which the log is deleted (contents below) | `FileDownloader.kt:901-911`; `FileDownloader.swift:463-468`; `ErrorRecovery.swift:355-367` |
| Build-time request headers (the channel) | whatever the build wrote into its update configuration. For EAS builds the EAS build worker writes it; eas-cli hands that worker `updates: { channel }` (`eas-cli/build/build/android/prepareJob.js:71`, `ios/prepareJob.js:65`). **Not established:** the worker's source is not installed, so the header's exact form is not verified | `FileDownloader.kt:914-916`; `FileDownloader.swift:470-472` |
| Server-defined headers | values the update service returned earlier in `expo-server-defined-headers`, echoed back. **Not established:** what Expo puts in them | `FileDownloader.kt:933-934`; `FileDownloader.swift:348-352` |
| `Accept-Encoding: zstd, br, gzip` | Android, a constant, set by an application interceptor before OkHttp's own | `loader/CompressionInterceptor.kt:43-46`; client built at `FileDownloader.kt:74-79` |

*Not sent* (read): `Expo-Extra-Params`, which only the JavaScript `Updates.setExtraParamAsync` sets, and nothing in `src/` imports `expo-updates`; `expo-expect-signature`, which needs code signing, and none is configured (`FileDownloader.kt:936-938, 918-922`).

*What the platform's network stack adds.* The library sets none of these itself.
- **iOS** (read, then observed on macOS). The session is built from `URLSessionConfiguration.default` (`FileDownloader.swift:95, 114`), and nothing in `expo-updates/ios/` sets additional headers, a User-Agent, a language or a cookie policy. On macOS that configuration added: `User-Agent: <executable name> (<build version>) CFNetwork/<version> Darwin/<kernel version>` — the kernel version tracks the OS version, so on iPhone this very likely reveals the iOS version, which `Expo-Platform` does not; `Accept-Language` with the user's preferred languages and regions, with q-values; `Accept-Encoding: gzip, deflate`; and `Connection: keep-alive`, plus `Host`. The capture showed no cookie and no cache validator. Separately, by Apple's documented defaults for `URLSessionConfiguration.default` (neither read in source nor observed here), the default configuration uses the shared cookie store and the shared URL cache, so a cookie the service set, or a cache validator for a cached response, would go back with later requests. **Not established:** the exact bytes an iPhone sends (the values above are from macOS), and whether Expo's service ever sets a cookie.
- **Android** (read: the client; read upstream: OkHttp). `FileDownloader.kt:74-79` builds an `OkHttpClient` with a 50 MiB cache and the compression interceptor, and sets no cookie jar and no User-Agent. `expo-updates` and React Native both declare OkHttp 4.9.2 (`expo-updates/android/build.gradle:159`, `react-native/gradle/libs.versions.toml:37`). In OkHttp 4.9.2's `BridgeInterceptor`, a request without them gets `Host`, `Connection: Keep-Alive` and `User-Agent: okhttp/<OkHttp version>`; it adds `Accept-Encoding: gzip` only when none is set, which here it is; and it sends cookies only from the cookie jar, whose default (`CookieJar.NO_COOKIES`) sends none. With a stale cached response, OkHttp's cache adds `If-None-Match` (the ETag) or `If-Modified-Since`. Over HTTP/2, `Connection` is dropped and `Host` goes as `:authority`. **Not established:** the OkHttp version Gradle actually resolves in the build (another library could raise it), whether the connection uses HTTP/1.1 or HTTP/2, and the exact bytes a phone sends.

*Not established* (beyond the rows above): what Expo's service records or keeps, and for how long. Like any connection, the request reveals the phone's IP address to the service.

*Asset requests* (read) are made only when a new update exists: the bundle and each new asset. They go to the asset URLs the manifest names (**not established:** which host) and carry `Expo-Platform`, the protocol, API and environment constants, `EAS-Client-ID`, `Expo-Runtime-Version`, the current, embedded and requested update ids, `Accept`, `A-IM: bsdiff` for the launch bundle, any headers the manifest attaches to the asset, the build-time request headers, and the same platform-added headers as above. They carry no `Expo-Fatal-Error` (`FileDownloader.kt:765-799, 959-976`; `FileDownloader.swift:391-409, 436-448`).

*The install id* (read) is a random UUID created the first time the library asks for it and then kept in app-private storage: on Android the `SharedPreferences` file `dev.expo.EASSharedPreferences`, `MODE_PRIVATE` (`expo-eas-client/android/.../EASClientID.kt:26-37`); on iOS the `UserDefaults` key `expo.eas-client-id` (`expo-eas-client/ios/EASClient/EASClientID.swift:7-13`). No code path in either library rotates or deletes it, so it is the same on every launch until the app is uninstalled or its data cleared, and Expo can tell that successive launches come from the same install. **The app's half of the backup question:** the generated Android manifest has `android:allowBackup="true"` (pinned as stated by `tests/easConfig.test.ts`, "docs pin: OS backup eligibility"), so the app's data, this preferences file included, is eligible for Android's device backup; on iOS `UserDefaults` lives in the app container. Whether a restore to a new phone brings the id back is the platform's behaviour and is **not established** here. The owner decided on #127 (2026-12-10) to keep the phones' own backup and say so (README, NFR-13).

*The phones' own backup (owner decision, #127, 2026-12-10: keep it and say so).* This is the operating system copying data under the maker's own settings, not the app sending it. What the app contributes is read: the generated Android manifest has `android:allowBackup="true"` and no backup rules (no `android:fullBackupContent` or `android:dataExtractionRules`; pinned by `tests/easConfig.test.ts`, "docs pin: OS backup eligibility"). The maker's database is in the app's files directory on Android (`expo-sqlite/android/src/main/java/expo/modules/sqlite/SQLiteModule.kt:35-37`, `filesDir/SQLite`) and in `Documents/SQLite` on iOS (`expo-sqlite/ios/SQLiteModule.swift:24-30`), which is where `openDatabaseSync(databaseName)` with no directory puts it (`src/platform/database/expoSqliteConnection.ts:27`). Nothing in the installed `expo-sqlite` 57.0.1 excludes it from backup: a search finds no `isExcludedFromBackup` and no `noBackupFilesDir`. The install id's storage is above. That the platforms then back such data up is their documented behaviour, from their published pages rather than from source or observation. Android's "Auto Backup for Apps" (https://developer.android.com/identity/data/autobackup) lists shared preferences and files in `getFilesDir()` as included by default and stores the backup in a private folder in the user's Google Drive account. Apple's "File System Basics" (https://developer.apple.com/library/archive/documentation/FileManagement/Conceptual/FileSystemProgrammingGuide/FileSystemOverview/FileSystemOverview.html, an archived 2018 guide) says the contents of an app's `Documents` directory are backed up by iTunes and iCloud, so a computer backup lands on that computer, not in an account. The OS backup is not a guarantee: the same Android page documents a limit of 25 MB of backup data per app, over which the system does not back up to the cloud, and says a device might never back up (backup must be switched on, and the device idle and on Wi-Fi unless the user allows mobile data). Whether a real backup and restore on the owner's phones brings the data back has **not been observed**.

*What `Expo-Fatal-Error` can hold* (read) differs by platform:
- **Android:** only `expo-updates`' own startup failure, as `exception.toString()` (`launcher/NoDatabaseLauncher.kt:32-40`, reached from `procedures/StartupProcedure.kt:83` and `DisabledUpdatesController.kt:116`). Nothing else in the installed Android source writes that log, so the app's JavaScript errors do not reach this header on Android.
- **iOS:** the library's own startup errors (`Procedures/StartupProcedure.swift:108`, `DisabledAppController.swift:90`), plus any React Native fatal error or exception raised while its handlers are installed, from startup until **10 seconds after the first screen appears** (`ErrorRecovery.swift:125-137, 306-351`). A fatal JavaScript error arrives as `"Unhandled JS Exception: "` followed by its message (`react-native/React/CoreModules/RCTExceptionsManager.mm:78-85`), and the message can include React's component stack, which names components (`react-native/Libraries/Core/ExceptionsManager.js:68-76`). Each entry is written as `Fatal error: ` or `Fatal exception: ` and then: for an `NSError`, time, domain, code and description, its failure reason when present, and each underlying error in turn; for an `NSException`, time, name and reason; for the library's own errors, time and description (`ErrorRecovery.swift:370-435`). No JavaScript stack is written. Entries are appended, so one log can hold more than one error, and the 1,024 characters are cut from the start of the whole log. Because `handle(error:)` starts the recovery pipeline and writes the log in the same call (`ErrorRecovery.swift:129-137`), and recovery makes a new manifest request (*When*, above), the error text can leave the phone in the same session, moments after the crash, rather than at the next start. That ordering is read from the code, not run.

*Maker text in error messages.* Two separate statements:
- **What a read found.** At `59cd559` (the PR branch after merging `main` `9dd4c9c`; `main` added four constant-string `throw new Error(…)` sites in `createPatternRepository.ts` and no error class since `1bdc51e`, where the first read was made), no app-authored route carries maker text into an error message. The three error classes under `src/` each have an explicit constructor. The only interpolations are app-generated ids, an owner-kind enum, a count, paths into bundled seed content, and `DatabaseError`'s schema versions. Nothing throws a string. The three bare re-throws (`createAppDatabase.ts`, `transaction.ts`, `writeErrors.ts`) pass on what the database layer raised. Both `new URL(<maker input>)` calls and the oEmbed `response.json()` are inside `try`/`catch`, and the one `new RegExp` is built from a constant. SQL is parameterised (NFR-15), so a SQLite error carries the statement, not bound values. Route params are ids only, and the paste parser is specified never to throw (`src/domain/patterns/pastedPattern.ts:10`). None of this is a test; it is a reading at that commit.
- **What T4 catches in future.** `tests/loggingHygiene.test.ts` T4 reports exactly these forms anywhere under `src/`. F1: `new E(msg)` or `E(msg)` with `E` spelled `Error` or a PascalCase `…Error`, unless it is a class under `src/` with its own constructor (sample: ``throw new Error(`Could not save ${pattern.title}`)``; this covers `cause: new Error(…)` and an `…Error`-named class with no constructor). F2: `super(msg)` in a class extending an `…Error` (sample: ``super(`Bad ${input}`)``). F3: a string literal, a template or a `+` concatenation, written directly after `throw` (sample: ``throw `Could not save ${title}` ``). F4: any `return` in `DatabaseError`'s `describe` (sample: `return 'Saving ' + title`). Each is red unless the message is a plain string, an interpolating message listed with its exact text and file in the test's reviewed list, a listed message constant declared once in its file as a top-level string `const`, or (F1/F2) `describe(…)` in `databaseError.ts`. **Any other route is not claimed.** Routes it does not see include: a thrown variable or call (`throw title`, `throw String(title)`, `throw 'x'.concat(title)`); a template behind parentheses, a conditional or `as`; an error class with no constructor whose name does not end in `Error`; `describe` rewritten as an expression-bodied arrow, which has no `return`; a message set after `super('constant')` (`this.message = …` or a `message` getter); `error.message = …`, `error.name = …` or `Object.assign(error, …)`; an aliased or parenthesised constructor (`const F = Error; new F(t)`, `new (Error)(t)`); `throw { message: t }`; and a library error re-thrown, or a library call such as `JSON.parse`, `new URL` or `new RegExp` left uncaught with maker input. **Not established:** the messages of errors raised inside third-party libraries (React, expo-router, Reanimated, WebView).

**Logging hygiene (NFR-12).** Production source under `src/` uses **no direct `console.*`** call. Any future diagnostic logging must go through a code/context-only seam that records error codes, ids, and versions — never pattern text, notes, transcript excerpts, or other maker content — mirroring the `DatabaseError` stance (§7.6). `tests/loggingHygiene.test.ts` walks `src/` and enforces the no-`console.*` invariant (with a synthetic-offender non-tautology arm).

**Untrusted backup files (issue #123).** A file picked for restore is untrusted input: it may be damaged, cut short, edited without recomputing its digest, edited so that a rule in §6.2 breaks, from a newer app, or not a backup. Each of those is refused with its own message and "Nothing on this phone was changed." (§6.2; `tests/backupService.test.ts`, `tests/backupProperties.test.ts`). A file edited with its digest recomputed and still valid is restored as the library it describes (§6.2). A change to layout alone (indentation, line endings, top-level member order) is not an edit to the digest, which is computed over the parsed content: such a file restores the same library (§6.2). The refusal and its message carry no text from the file (the refusal is a fixed reason code; `tests/loggingHygiene.test.ts` T4 walks all of `src/`, the backup code included). A backup file holds maker content in plain JSON; where it goes after the app writes it is the maker's choice of folder. If that folder is synced, for example iCloud Drive, its provider may copy the file elsewhere under the maker's settings (provider behaviour, **not established** here; whether Android's folder picker offers a Google Drive folder at all is device step 10). The backup screen's code makes no request (`tests/offlineColdStart.test.tsx` O1/O2).

**Untrusted provider content (FR-GU-07).** Remote oEmbed title/creator/thumbnail/author-url fields are display-only untrusted data. `mapOembedResponse` (architecture §9.1) hardens them at the platform boundary (issue #13): `title`/`creator` are kept **verbatim** only within `MAX_METADATA_TEXT_LENGTH` (500) and otherwise coerced to `undefined` (not truncated — a partial hostile string still misleads); `thumbnailUrl`/`creatorUrl` are kept only when they parse as absolute `http(s)` URLs, so a `javascript:`/`data:`/relative value can never reach an `<Image>` or a link-out. Free text is never stripped/escaped at the boundary because React Native `<Text>` renders it literally, never as markup; `tests/guideRemoteContentSafeRender.test.tsx` pins that a hostile title renders as inert literal text and nothing executes.

## 13. Build and configuration

EAS configuration must retain distinct development, preview, and production concerns without committing signing secrets. Both production store targets must be reproducible from committed configuration.

`eas.json` carries two profiles. **`preview`** builds an Android APK with internal distribution, so a tester installs it from a link with no store account, and it listens on the `preview` update channel. **`production`** builds a store artifact (`.aab` on Android) on the `production` channel with a remotely managed, auto-incremented build number. A `development` profile is not committed yet: it needs `expo-dev-client`, and daily development runs in Expo Go; it belongs to issue #15 with the store-signing and minimum-OS-version work. No signing material is committed — EAS generates and holds the Android keystore.

Over-the-air updates use `expo-updates` (pinned to the SDK's bundled version) with `runtimeVersion: { policy: "appVersion" }`: an update is delivered only to builds whose `version` in `app.json` matches the one it was published from. An update can change JavaScript and assets only. **Any change to native code — adding or upgrading a native module, an Expo SDK bump, a config-plugin change — requires bumping `version` and shipping a new build**, or older installs would be handed JavaScript their binary cannot run. Since #123, `tests/nativeModuleSurface.test.ts` (N1) enforces that rule for the modules **Expo autolinking** resolves (a module added, removed or at another version), keyed by `version`. It cannot see React Native libraries linked by the community CLI (`react-native-webview`, `react-native-svg` and the rest; pinned by exact versions in `package.json` instead), and a config-plugin change or other native configuration change merged without a bump is still not caught (#94, #97).

The EAS project link is committed to `app.json` (owner decision, #111, 2026-12-08): `extra.eas.projectId`, `owner`, and `updates.url`, which is `https://u.expo.dev/<project id>`. All three are identifiers, not credentials; publishing a build or an update still needs an authenticated Expo account with access to the project. A clean clone or a fork can run the app, tests, typecheck and lint without them, but `eas build` and `eas update` against the committed link need an account with access to the maintainer's project; what eas-cli shows anyone else is not established (README, "From a clean clone or a fork"). `android.blockedPermissions` is committed too, and removes `SYSTEM_ALERT_WINDOW`, `READ_EXTERNAL_STORAGE` and `WRITE_EXTERNAL_STORAGE` from the build. The generated app manifest then requests only `INTERNET` and `VIBRATE`; the build also merges `ACCESS_NETWORK_STATE`, which `expo-updates` declares in its own manifest (`expo-updates/android/src/main/AndroidManifest.xml`). `updates.requestHeaders` is deliberately **not** committed: whether an EAS build's profile channel overrides a committed `expo-channel-name` header cannot be established from installed source (the build worker that writes it is not installed), and if it does not, a `production` build would follow `preview`; any non-EAS build of `main` would too. The locally built iPhone app gets its channel header from a local, never-committed edit (`docs/runbooks/smoke-verification.md` §1). Pins: `tests/easConfig.test.ts` T1 (a UUID id, a non-empty owner, and an `https` URL on host `u.expo.dev`, without userinfo, query or fragment, whose path is the id), T2 (the runtime version every platform generates is `version`), T3 (updates enabled, the check set to `ALWAYS`, launch wait `0`) and T5 (no request headers, raw or generated), and `tests/permissionSurface.test.ts` T6 (the blocked set exactly; the generated app manifest keeps only `INTERNET` and `VIBRATE`, in both `uses-permission` forms; and a walk of the source manifests of every package in the runtime-dependency closure, React Native's included and debug-only manifests excluded, which allows only those two, `ACCESS_NETWORK_STATE` and the blocked set). T1 pins that the id and the URL agree and are well formed and that an owner is present, not which project or account they name; [AC 4] checked the real values against the service once (#111). T2, T3, T5 and T6 read the native configuration a build would generate (`tests/support/introspectAppConfig.ts`, the code path of `expo config --type introspect`), not only the JSON. That Gradle's manifest merger honours the removal for a permission a library declares is Android behaviour that Jest cannot check, and T6 cannot see permissions inside prebuilt Maven AARs.

**`expo-file-system` (issue #123).** The package is pinned to `57.0.2` in `package.json` (`tests/easConfig.test.ts` L1). That is the version `expo` 57 already depended on, and `expo-modules-autolinking` resolves it on both platforms with or without the pin, so the module is in the installed 1.0.0 builds (**inferred** from the lockfile, which has carried 57.0.2 since the bootstrap commit, and from autolinking; not read off a phone). The pin lets app code import it. `tests/nativeModuleSurface.test.ts` (N1) runs `expo-modules-autolinking resolve` for Android and Apple and fails if the Expo-autolinked module set differs from the list recorded for the current `version`, `1.0.0`. Its config plugin is already applied automatically, with no options, whenever the module is autolinked (`@expo/prebuild-config`'s legacy auto-plugins); its two storage permissions are removed by `blockedPermissions` (`tests/permissionSurface.test.ts` T6 (ii)). It is not listed in `app.json`, where it would add nothing without options and the iOS file-sharing keys with them (T7 (iv)); the pickers need no permission. The generated iOS settings carry no usage description, file-sharing or iCloud key (T7 (v)).

The application id is `com.ciaranslow.mellowmaker` on both platforms and must not change once a build has been shared, because a different id installs as a different app with an empty database. `tests/easConfig.test.ts` pins these contracts.

Environment-dependent service URLs or public identifiers must use Expo-supported configuration. Secrets required to call a provider cannot be protected in a distributed mobile bundle and therefore require a separately designed trusted service.

## 14. Verification strategy

The repository uses one Jest stack for pure domain tests and React Native
component/router tests: Jest, `jest-expo`, and React Native Testing Library.
Repository and migration integration tests open a fresh in-memory `node:sqlite`
database through the production `SqliteConnection` boundary and run the
production `MIGRATIONS`, so they execute the same SQL and migration inputs as the
Expo adapter rather than maintaining a second schema. Every harness connection is
created with `enableForeignKeyConstraints: false`, because `node:sqlite` enables
foreign keys by default and would otherwise pass even if the initializer never
enabled enforcement.

The Jest `expo-sqlite` mock (`tests/support/expoSqliteMock.ts`) is backed by the
same in-memory engine and implements only `execSync`, `runSync`, `getAllSync`,
`getFirstSync`, and `closeSync`, throwing on anything else so adapter drift is
caught rather than silently mocked away. Component and router tests therefore run
the real migrations and repositories. `expo-crypto` is mocked with Node's
`randomUUID`, which has the same RFC 4122 v4 contract.

**NativeWind classes are not resolved into styles under this Jest stack.**
`global.css` maps to `tests/styleMock.js`, so a `className` reaches the rendered
element as a raw string prop and produces no `style` at all. Two consequences
bind every component test: `toHaveStyle` can never *see* a class-expressed
value, and — the dangerous half — it can never *fail* on one, so "this element
carries no minimum height" passes vacuously while a `min-h-touch` class sits
right there. A value a test must pin therefore has to be either an inline
`tokens.*` style (the convention `CraftPressable`, `CraftTabBarButton`, and
`CraftTextField`'s surface already follow for touch minimums) or asserted as an
explicit `className` string match, and the test should say which of the two it
is doing. A plan that specifies `toHaveStyle` against a NativeWind class is not
buildable as written; issue #42 moved the load-bearing values to inline token
styles for exactly this reason, and issue #79 moved the single-line field's font
size for the same reason, because "this input carries no line height" is
assertable only as a `className` non-match while the value lives in a class.

**A React `key` is invisible to this harness, in the same way and with the same
consequence.** RNTL renders an identical tree either side of a key change: the
key is React's reconciliation input, never a prop on the rendered element, so no
query and no matcher can reach it. A test therefore cannot see a **remount** —
which matters here because a remounted `accessibilityLiveRegion` is Android's
whole re-speak path (§10). Issue #66 deleted the attempt-derived `key` on
`CraftInlineError`'s alert `Text` as a mutation and every one of the
repository's 646 tests stayed green, while a `throw` on the same line reddened
seventeen, so the
line is reached and the mutation is genuinely unassertable rather than
inert-by-fixture. The convention that follows is the NativeWind one again: give
the value a second, **assertable** carrier derived from the same source — there,
a `nativeID` built from the same attempt — assert that, and say in the test that
it is a **structural proxy** for the remount and not the utterance. What proves
the utterance is the on-device pass, deferred in
[`runbooks/deferred-smokes/066-issue-66.md`](./runbooks/deferred-smokes/066-issue-66.md).

**`renderRouter` installs Jest's fake timers** (`expo-router/testing-library`
calls `jest.useFakeTimers()`). In a real-router case, work the app defers with
`setTimeout` (the viewer's restore attempt) never runs by itself and cannot be
awaited: run it with `jest.runOnlyPendingTimers()` inside `act`
(`tests/patternsNavigation.test.tsx`, issue #86). Suites that never call
`renderRouter` run on real timers unless they opt in (`jest.config.js` sets no
timer mode). Nothing scrolls in Jest either: `scrollToOffset` reaches a mocked
native command and no `onScroll` arrives unless the test fires it, so a case that
drives the viewer's restore past its first hop must fire the list's `onScroll`
with the offset the hop asked for before the next fill batch (issue #100), or the
render window never moves and every implementation plateaus at the same row.

Node SQLite and that mock prove SQLite schema, query, transaction, foreign-key,
and migration behavior plus adapter JS wiring. Neither proves the `expo-sqlite`
native bridge. Maestro covers installed-app behavior on iOS and Android:
`.maestro/database.yaml` (`npm run test:smoke:database`) asserts the fresh-install
migration path and the reopen path against an already-migrated database on both
platforms, and `.maestro/dictionary.yaml` (`npm run test:smoke:dictionary`)
browses, searches, opens a stitch, and returns to the list.

`setAirplaneMode` exists only on Android, so the dictionary flow toggles it
behind `when: platform: Android` and stays platform-neutral otherwise. The iOS
half of release acceptance 3 is a manual step, not an automated one: run the
same flow on a physical iPhone with airplane mode switched on in Control Centre
(an iOS simulator has no airplane mode), and confirm browse, search, and detail
still work.

Configured CI runs a clean npm install, lint, strict type checking, and the full
Jest suite. Maestro runs against locally installed targets using a caller-supplied
application identifier until the EAS issue provides dedicated artifacts.

**The local gates exclude `.claude/`, because the workflow keeps whole
repositories inside it.** Every plan/build/verify/retro stage runs in a git
worktree at `.claude/worktrees/<agent>/`. `.gitignore` hides that from git and
from nothing else: Jest walks `rootDir`, and flat-config ESLint does not skip
dot-directories, so a worktree left on disk after a stage ends puts a second
complete copy of the repository — another branch, possibly mid-edit — inside the
primary checkout's `npm test` and `npm run lint`. `jest.config.js` therefore
ignores `<rootDir>/.claude/` and `eslint.config.js` ignores `.claude/**`. The
Jest pattern must be **anchored to `<rootDir>`**: a bare `/.claude/` matches the
worktree's own absolute path, so a stage running its gates from inside a worktree
would collect zero tests and exit green. `tsc` needs no rule — TypeScript's
wildcard `include` already skips dot-directories. `tests/jestConfig.test.ts` pins
all of this (issue #46 retro).

Bundled content carries three suites per set. For patterns (issue #44):
`tests/patternSeedContent.test.ts` pins the shipped bytes (the literal
`[slug, title, stepCount]` identity table, the `mm` hook token in every note, the
used-abbreviation set measured against `stitchSeed.json`, zero imagery, the
row-for-row cross-check against `content-provenance.md` section 8, and the
SHA-256 fingerprint); `tests/patternSeedDocument.test.ts` pins the parser's
rejections by exact issue path; and `tests/patternSeedLoader.test.ts` pins the
seed's behaviour against `node:sqlite` - fresh-install apply, the documented
library order with strictly descending instants, the no-write fast path,
**non-resurrection with the version guard bypassed and again across a version
bump**, no rewrite of a pattern the maker retitled and reordered, starters sorting
below a populated baseline, and a newly created pattern floating above them. The
migration suite covers the version-1 upgrade fixture and the seeded-upgrade order,
`databaseSchema` covers the `origin` `CHECK`, the `'user'` default backfill, and
the ledger tombstone surviving a pattern delete, `repositories` extends its
`patterns` describe with an end-to-end bundled-pattern edit/progress/counter/
reopen/delete round trip, and `offlineColdStart` seeds both content sets and works
a bundled pattern with `fetch` stubbed to throw.

The version-3 step-instruction floor (issue #67) is covered at three layers.
`databaseSchema` asserts it **at the connection**, with no repository method
involved: `''`, spaces, tab, newline, NBSP, and BOM are refused on both tables by
name for `INSERT` and for `UPDATE` alike, while `'Chain 41'`, `' Chain 41 '`,
`'0'`, `'-'`, and a zero-width space are accepted and stored byte-identically —
the arms that keep the predicate from being a reject-all and pin the
subset-of-JS-trim rule. `databaseInitialization` covers the populated v2 to v3
upgrade, the four whitespace shapes of the repaired pre-existing row, the
foreign-key re-enable on the *failure* path, `foreign_key_check` catching an
orphaning rebuild, and the disable read-back refusing to rebuild at all.
It also pins the **opting-out** half of `foreignKeys: 'off'`, which the plan did
not name: a migration that does not declare it must keep enforcement on for its
own statements and must not pay `foreign_key_check`'s full-database scan.
Widening the runner's `migration.foreignKeys === 'off'` to a constant `true`
leaves every other suite in the repository green, so two cases record which
pragmas each kind of migration issues, and in what order relative to
`BEGIN IMMEDIATE` and `COMMIT`.
`databaseSchema` additionally **walks** the built schema for every
`CONSTRAINT <name> CHECK` and asserts `EMPTY_INSTRUCTION_CONSTRAINTS` equals the
`*_instruction_not_empty` names it finds, so the mapper's hand-written
enumeration cannot fall behind a migration that adds a third one (§7 rule 9);
planting a `stitch_instruction_instruction_not_empty` constraint reddens exactly
that case.
`patternSeedLoader` covers the eighth guarded writer, `insertSeededPatterns`,
which the bundled document cannot reach because `parsePatternSeedDocument`
refuses an empty step upstream: a hand-built record with a whitespace-only step
is refused as `empty-step-instruction` and the whole release rolls back to an
empty, still-seedable library.
`guideRepository` and `repositories` pin the typed
`DatabaseError('empty-step-instruction')` and the whole-batch rollback for
`appendImportedGuideSteps` (the empty entry deliberately at index 1, so an
`INSERT` has already run), for `saveImportedGuide`, `addGuideStep`,
`updateGuideStep`, `createPattern`, `createPatternWithSections` (#93), `addStepToSection` (`addStep` before #82), `editStep`, and `savePatternEdits` (#98, the empty entry in the middle of the batch) — plus the mapper's
negative branch, where a different constraint failure must **not** be reported as
an empty instruction. `expoSqliteAdapter` proves the constraint name survives the
`expo-sqlite` seam, which is what justifies matching it with `includes`.

Five walk-based guards under `tests/` pin repository-wide contracts rather than
one file's behaviour, all defaulting every `src/` file to "included" so a new
file cannot escape them: `offlineColdStart` (no network seam in the core),
`loggingHygiene` (no `console.*`), `accessibilityContrast` (no bright accent
under text, every token pairing legible), `textScaling` (no clamp outside
list previews), and `inlineErrorPrimitive` (no hand-rolled inline alert line
outside `CraftInlineError`, issue #66). `.maestro/accessibility.yaml` (`npm run test:smoke:accessibility`)
asserts the inputs a screen reader relies on — unique accessible names, status in
words, and the spoken counter text — because Maestro cannot drive VoiceOver or
TalkBack; the screen-reader pass itself is manual (iOS VoiceOver on a physical
iPhone and Android TalkBack, both deferred from issue #14 and tracked in
[`runbooks/deferred-smokes/014-issue-14.md`](./runbooks/deferred-smokes/014-issue-14.md)
for #16).

Every release candidate should exercise, on both platforms where applicable:

1. cold start with existing data and no network;
2. stitch search and detail;
3. pattern creation, step completion, counter changes, and restart persistence;
4. successful and failed YouTube import;
5. saved guide access offline;
6. video playback failure and recovery.

## 15. Current non-goals

- User accounts, cloud backup, or cross-device synchronization. A backup file
  the maker saves to a folder they pick and restores by hand (§6.2, issue #123)
  is not cloud backup: the backup feature's code makes no request
  (`tests/offlineColdStart.test.tsx` O1/O2) and writes the file into the folder
  the maker picks (the verify of PR #136 **read** no other file write in
  `src/`; on iPhone the picker also leaves a copy of a restored file, §6.2)
- Social/community features or a pattern marketplace
- Offline downloading of YouTube video
- Fetching transcripts, captions, chapters, or descriptions from YouTube (§9.2:
  the maker may paste such text; the app never retrieves it)
- Model-assisted (LLM) step cleanup in any shape — deferred by issue #45, with no
  backend in this cycle (§9.2)
- A general-purpose backend
- Desktop-specific behavior
- Supporting crafts other than crochet in PRD0

## 16. Open decisions

These must be resolved by the issue that first needs them:

Navigation, state/forms, and verification tooling are resolved in the technology
baseline and verification sections above. Bundled stitch-content source, image
licensing, and the shipping content set are resolved in section 6.1 and recorded
in [`content-provenance.md`](./content-provenance.md): the project authors and
owns the instruction text, no third-party imagery is bundled, and twelve records
ship at `seedVersion` 1. Only the imagery half could reopen, if a later decision
adopts licensed or self-produced assets; that would need a schema attribution
field and an in-app attribution surface.

Bundled **pattern**-content source and set are likewise resolved, here in section
6.1 and in [`content-provenance.md`](./content-provenance.md) sections 8-11
(issue #44): the project authors and owns all six starter patterns, no
third-party pattern text or imagery is bundled, they ship at `seedVersion` 1,
they are editable and deletable like any other pattern with no UI distinction,
and the seed is insert-only so a deleted starter never returns. As with the
dictionary, only the imagery half could reopen, under the same attribution
requirements. Sourcing third-party patterns stays closed unless a separate
`type: decision` issue reopens the provenance stance.

Pattern organization is resolved: issue #5 confirmed **recency as the single
PRD0 pattern-organization method** (PRD0 decision 4). The library orders by
`updated_at DESC, id ASC` through `pattern_recent_idx`, every create/edit/step
mutation bumps the parent `updated_at` so recent work floats to the top, and
PRD0 adds no tags, folders, search, or filtering over patterns. Tags or folders
could only reopen this as a deliberate post-PRD0 decision with its own schema and
UI.

The counter model is resolved: issue #7 confirmed **one maker-labelled counter
per project** (PRD0 decision 3), default label "Rows", surfaced through the
idempotent `getOrCreatePrimaryCounter` accessor with the single-counter choice
enforced at the accessor and UI rather than a schema constraint (see section 6).
Separate row/stitch counters could only reopen as a deliberate post-PRD0
decision; the schema already permits it without a migration.

The YouTube source model is resolved: issue #8 confirmed the **compliant
metadata, transcript, playback, and URL-identity architecture** recorded in
section 9.1 (PRD0 decisions 5 and 6). Metadata is key-free **oEmbed**;
transcripts are **optional/manual** (no compliant provider exists); playback uses
the **YouTube IFrame Player API in a WebView**—not `expo-video`, which cannot
compliantly play YouTube—with a link-out and offline saved-guide fallback; and no
design depends on scraped media URLs or a client-embedded secret. Playback is
implemented in **#11**, which adds `react-native-youtube-iframe` `2.4.1` and
`react-native-webview` `13.16.1` (autolinked, no config plugin) and fills the #10
player seam with the `GuideVideoPlayer`/`useGuidePlayer` timestamp-seek surface;
URL parsing **and the oEmbed metadata path are implemented in #9**
(§9.1), which added **no dependency** — metadata uses the injected platform global
`fetch` behind a `GuideMetadataGateway` contract. `expo-video` stays in the stack
only for possible future non-YouTube media.

How a guide becomes usable steps and a pattern is resolved: issue #45 confirmed
the model recorded in sections 9.2 and 9.3. The app **accepts text the maker
pastes** out of YouTube and derives timestamped steps from it — **description
chapters as the primary source, transcript cues as the fallback, behind one
auto-detecting paste field** — storing only the text that becomes a step and
never the raw paste; **the app still fetches nothing**, so §9.1's source model is
unchanged. A guide converts to a pattern as a **notes-only snapshot** — the steps
are copied, the source link is recorded in `pattern.notes`, there is no foreign
key and no migration, and deleting the guide leaves the pattern untouched.
**Model-assisted (LLM) cleanup is deferred with no backend in this cycle**: a
client-held provider key is non-compliant outright, a backend would cost NFR-13, a
vision/PRD revision, a privacy policy, Apple 5.1.2(i) consent, a Play data-safety
declaration, and an ongoing bill, and on-device inference is the only shape that
could ever preserve "nothing leaves the device" — it would be its own post-PRD0
decision with its own spike. The two implementing issues are **#50** (paste →
guide steps) and **#51** (save a guide as a pattern); neither adds a dependency
and `LATEST_SCHEMA_VERSION` stays `1` for both. Model assistance could only
reopen this as a deliberate post-PRD0 decision, on-device only.

The analytics/crash-reporting/telemetry question is resolved: issue #13 confirmed
**no analytics, crash reporting, or telemetry in PRD0** (PRD0 decision 7) — the app
itself sends no maker content anywhere, and no usage data except the launch-time
update check; the phone's own backup, under the maker's settings, can copy the app's data to the maker's account or computer
(§12; NFR-13). The stance and its enforcing guards are recorded in
§12. Adopting any such SDK could only reopen this as a deliberate post-PRD0
decision carrying its own privacy disclosure.

The stitch step **rendering** decision is resolved, and was **revised — not
reopened — by issue #80**. Issue #46 confirmed `react-native-svg` `15.15.4` over
`lottie-react-native`. Both are bundled in Expo Go for SDK 57, so packaging drove
nothing: neither needs a dev build. svg won on the grounds this repository
already holds: its content is plain path strings in a reviewable, diffable `.ts`
file — trivially project-authored and auditable line by line
(`content-provenance.md` §3) — where a Lottie document is an opaque artifact
exported from a third-party authoring tool whose provenance is a review burden
and whose templates risk third-party derivation. It also adds no file under
`assets/`, so the bundled-imagery gate stays green untouched, and it is one
package rather than a package plus an authoring tool in the loop. That half
stands: `react-native-svg` stays at exactly `15.15.4`, and Lottie stays rejected.

The **motion** half is closed **NO-GO**. On the product owner's physical iPhone
(2026-09-06, [issue comment](https://github.com/ciaran-slow/MellowMaker/issues/46#issuecomment-5557126046))
the drawings rendered already complete and static — Reanimated's animated props
never reached the native SVG path in Expo Go — and their geometry fell short of
a printed stitch guide's clarity. The owner decided on **static, high-clarity
per-step diagrams authored in-house to a documented visual language**
([`stitch-diagram-language.md`](./stitch-diagram-language.md)).

So the #46 rollout state is **withdrawn and replaced**:

- the **provisional GO** for the eleven-stitch rollout, contingent on #16's fps
  measurement, is withdrawn. Threshold (1), minimum UI fps ≥ 55, **was never
  measured and is now unmeasurable** — there is no motion left to measure — so
  the provisional GO it was contingent on could never resolve;
- the four #46 thresholds are superseded by #80's: a per-stitch art budget of
  **≤ 6,144 B**, measured as `node:zlib` `gzipSync(file, { level: 9 }).length`
  over each module under `src/features/dictionary/presentation/stitchArt/`
  (`npm run measure:art`, enforced in CI by `tests/stitchArtBudget.test.ts` with
  the budget pinned as a literal), plus no regression in any guarded suite;
- the rollout itself is gated on **#80's prototype gate**: Single crochet's five
  diagrams are authored alone and the owner judges them on the phone
  ([`runbooks/deferred-smokes/080-issue-80.md`](./runbooks/deferred-smokes/080-issue-80.md)).
  Only a `CLEAR — proceed.` verdict on #80 lets the remaining eleven stitches be
  authored, in a follow-up issue filed by the orchestrator or the owner. A
  `NOT CLEAR.` verdict routes to the geometry or the language, never back to
  animation.

The only remaining PRD0 decision is the minimum supported iOS/Android versions
for the first EAS release (PRD0 decision 8), which belongs to the EAS/release
issue (#16). An open decision must not be resolved by quietly adding a
dependency. Update this document when the repository adopts any future answer.
