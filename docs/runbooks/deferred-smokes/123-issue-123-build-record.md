# Build record — issue #123 / PR #136

This file holds the per-loop history of the build stage of
[PR #136](https://github.com/ciaran-slow/MellowMaker/pull/136), newest loop
first. It follows the build skill §9 rule that from the second fix loop on,
loop history lives here and not in the PR body. The PR body keeps what the PR
does, its guarantees and limits, the acceptance criteria, the device script
and every `Stage-Provenance` block. Fix loop 1's history is still in the PR
body, where it was written.

## Fix loop 3 (records only; re-verify of `0948ab3`: https://github.com/ciaran-slow/MellowMaker/pull/136#pullrequestreview-6308520530)

No change under `src/`, `package.json` or `app.json`
(`git diff 0948ab3..HEAD -- src package.json app.json` is empty), so the build
made from `0948ab3` for the phones is this head's code.

- **B1.** Step 4's closing sentence "No step so far writes Android's library:
  it is as you left it, and the step 3 file is still on Android." was not true
  for the comparison the same step asks for: opening a pattern or guide with no
  counter yet runs `getOrCreatePrimaryCounter` from `useCounter`
  (`src/features/patterns/presentation/useCounter.ts:53-62`), which inserts a
  `counter` row with value 0 (`src/data/sqlite/createCounterRepository.ts:124-155`),
  read at `0948ab3`. Replaced by the reviewer's wording, checked against those
  two files: "Nothing you saved on Android has been changed by any step so
  far: it is as you left it, and the step 3 file is still on Android." Every
  other sentence of that shape in the Setup and steps 1–8 was checked against
  the same fact and left: the Setup's and step 3's "do not use MellowMaker on
  Android other than as the steps say" and step 4's "only look" are
  instructions about what the owner saved; step 2's "Android has not been
  touched" (no step has used Android yet); step 5's "tap **Cancel** and stop:
  nothing is changed" (`BackupScreen` S3) and "as they were at step 3" (what
  the owner wrote down; step 5 also removes the empty counter rows). The
  counter-row fact is stated once, in the paragraph before the Setup, which
  `scripts/device-question.js` does not print.
- **Non-blocking 1 (restart).** The Setup's restart sentence now says to pick
  the newer of two files by the time at the end of its name, and that the
  older file can be deleted once the new one is made. The name format is
  `MellowMaker backup YYYY-MM-DD HHmm.json` in local time
  (`src/data/backup/backupFormat.ts`, `backupFileName`); the confirmation
  shows the date, not the time (`backupLabels.ts`, `backupDateLabel`).
- **Non-blocking 2 (pictures).** Step 4: a guide's picture missing on the
  iPhone while it is offline is not a difference. Reasoned from
  `GuideListRow.tsx` by the reviewer; not observed.
- **Non-blocking 3 and 5** are rows in `docs/runbooks/test-debt.md`.
- **Non-blocking 4.** The PR body's test count now gives CI's on this head.

**Absolute words** (`origin/main`'s `scripts/absolute-claims.js`, run from a
scratch copy on `0948ab3..HEAD`: 14 lines. Ten are this record's own: the
table rows and the B1 item quote the entry's words; "records only" is the
empty `git diff` above; "Every other sentence … was checked" is this loop's
own reading, listed sentence by sentence in the same item. The entry's four:

| Line | Word | Evidence |
|---|---|---|
| entry, paragraph before the Setup: "Do not use MellowMaker on Android" and step 4's "only look" are about what the owner saved | only | quotes the step's instruction; the sentence's claim is the counter-row fact, read in `src/` at `0948ab3` |
| same paragraph: "nothing the owner saved or can see changes" | nothing | read: the only write on opening is the empty counter row (re-verify B1 lists the tap-only writes, `usePatternViewer.ts`, `useGuideViewer.ts`); a pattern with no row shows the same empty counter |
| Setup (printed): "only ever restored from the file you make in step 3", "Cancel changes nothing", "Tap nothing else" | only, nothing | unchanged sentences on a line this loop edited (the restart clause); instructions, and Cancel by `BackupScreen` S3 |
| step 4 (printed): "Nothing you saved on Android has been changed by any step so far" | nothing | the reviewer's wording, checked here against `useCounter.ts` and `createCounterRepository.ts`; by the order of the steps, step 5 is the first that restores on Android |

## Fix loop 2 (commits `113668d`, `9ec21e3`, `c41ede0`; re-verify of `60db5dd`: https://github.com/ciaran-slow/MellowMaker/pull/136#pullrequestreview-6290958595)

### B2: a busy view that outlived its action

`src/features/backup/presentation/useBackup.ts`. Fix loop 1 made `enter()`
show the busy view when the maker returns while an action runs. Four early
returns then ended the action without clearing it, when the maker had left and
come back. The fix: `backUp` and `chooseRestore` (and the commit task in
`confirmRestore`) keep a local `reported` flag, set by every path that shows an
outcome, keeps one for the next visit, or shows the confirmation. Their
`finally` clears `running` and, when nothing was reported, sets the screen to
idle, on any visit. Loop 1's behaviours are kept: a kept outcome shown once on
return; no folder picker after leaving in the same tick (the visit check is
unchanged); the busy view before the commit, which runs on the next task; a
restore's remount drops everything.

**Every early return in the hook**

| Where | Path | Now | At `60db5dd` |
|---|---|---|---|
| `backUp` | another action running | returns; nothing changes | same |
| `backUp` | no file adapter | "isn't available" shown | same |
| `backUp` | left before the folder picker (visit check after `createBackup`) | no picker; idle | no picker; the busy view stayed if the maker had come back |
| `backUp` | backup fails its own check | message shown | same |
| `backUp` | saved / save failed | shown, or kept for the next visit | same |
| `backUp` | folder picker cancelled | idle, on any visit | idle only on the same visit; the busy view stayed if the maker had come back |
| `backUp` | `createBackup` or `saveBackup` throws | idle; the rejection still propagates | the busy view stayed |
| `chooseRestore` | another action running | returns; nothing changes | same |
| `chooseRestore` | no file adapter | "isn't available" shown | same |
| `chooseRestore` | pick answered after the maker left (visit check) | dropped; idle | dropped; the busy view stayed if the maker had come back |
| `chooseRestore` | pick cancelled (same visit) | idle | same |
| `chooseRestore` | pick refused (same visit) | message shown | same |
| `chooseRestore` | file check answered after the maker left (visit check) | dropped; idle | dropped; the busy view stayed if the maker had come back |
| `chooseRestore` | file refused (same visit) | message shown | same |
| `chooseRestore` | file staged | confirmation | same |
| `chooseRestore` | the picker or the check throws | idle; the rejection still propagates | the busy view stayed |
| `confirmRestore` | an action running, or nothing staged | returns; nothing changes | same |
| commit task | restored | the session remounts every screen | same |
| commit task | refused | shown, or kept for the next visit | same |
| commit task | `commitRestore` throws (#141) | idle; the error still propagates | the busy view stayed |

`cancelRestore`, `leave` and `enter` have no early return.

**Action → event** (plan §4.3 form; rows that changed)

| Action | Event | Result |
|---|---|---|
| Restore from a backup, maker leaves and returns | pick or check resolves while the maker is back | dropped; busy view ends; both buttons usable |
| Back up now, maker leaves and returns | `createBackup` resolves while the maker is back | no picker; busy view ends |
| Back up now, maker leaves and returns | folder picker cancelled while the maker is back | busy view ends |
| any action | its promise rejects or the commit throws | busy view ends |

**New cases, classified against `60db5dd`** (the hook at `60db5dd` with this
loop's tests)

Red on `60db5dd` (9):
- `backupNavigation`, "an action that ends after the maker left and came back
  clears its busy view (fix loop 2, B2)": the pick answers a valid backup after
  the return; the pick is cancelled after the return; a picker refusal after
  the return; the file check finishes after the return; the folder picker is
  cancelled after the return; the backup is made after the return, and no
  folder picker opens (6).
- `BackupScreen`, "an action that throws ends its busy view": making the
  backup, the folder picker, the file picker (3).

Added after that run, and so not run on `60db5dd`: "when the commit throws
(#141)" (red under M11; at `60db5dd` the busy view stayed, by reading) and "a
cancelled file picker shows nothing and leaves both buttons usable" (green on
`60db5dd` by reading: the same-visit cancel set idle; red under M5).

Green on `60db5dd` (guards: the re-verify's coverage gaps), each red under the
review's mutation:
- R1 `running.current = 'restore'` removed from `confirmRestore` →
  `BackupScreen` S4 "a confirmed restore is running before it commits: Back up
  now in the same tick starts nothing" and "…Restore from a backup…" (2).
- R2 `running` not cleared after the commit → `BackupScreen` S2 "after a failed
  commit both actions start again".
- R3 `deliver` replaced by a visit check for the failed commit →
  `backupNavigation` "a restore that fails to commit after the maker left is
  shown on return (fix loop 2)".

**Mutations of the hook** (each applied alone by a script over
`BackupScreen`, `backupNavigation` and `systemBackNavigation`, the file
restored after each; `git status` clean of them afterwards)

| # | Mutation | Red |
|---|---|---|
| M1 | `backUp`'s `finally` sets no idle | 5: the two Back up now router cases, "a cancelled folder picker shows nothing", the two `backUp` throw cases |
| M2 | `chooseRestore`'s `finally` sets no idle | 5: the four Restore from a backup router cases, the file-picker throw case |
| M3 | `chooseRestore` idles only on the same visit (`60db5dd`'s rule) | 4: the four Restore from a backup router cases |
| M4 | `backUp` idles only on the same visit (`60db5dd`'s rule) | 2: the two Back up now router cases |
| M5 | a cancelled pick marked reported | 1: "a cancelled file picker shows nothing and leaves both buttons usable" (survived the first run; the case was added for it) |
| M6 | a staged restore not marked reported | 23, every case that reaches the confirmation |
| M7 | a save not marked reported | 8, among them "while saving: a busy progress bar…" and "returning while a save is still running…" |
| M8 | no visit check before the folder picker | 2: loop 1's same-tick case and "the backup is made after the return, and no folder picker opens" |
| M9 | no visit check after the file check | 1: "the file check finishes after the return" |
| M10 | `enter` shows no busy view on return | 5: loop 1's case and four of this loop's router cases |
| M11 | the commit task sets no idle after a throw | 1: "when the commit throws (#141)" (survived the first run; the case was added for it) |
| M12 | a refused save not marked reported | 2: "a save that is write-failed", "…unavailable" |

None survives. Not mutated: the `files === undefined` paths (unchanged; "no
file adapter at all" covers Back up now).

### B1: the device script

`docs/runbooks/deferred-smokes/123-issue-123.md`. The setup, step 3 and step 5
now say that MellowMaker must not be used on Android between step 3 and step
5, because step 5 replaces anything changed there; step 5 no longer says "over
one change". The stop line says to tap **Cancel** on an open confirmation
(label read in `BackupScreen.tsx`'s `cancelLabel`, not `backupLabels.ts`).
Step 3 says Android may ask "Allow MellowMaker to access files in …?",
labelled as the reviewer's knowledge of Android's picker. Step 4 adds a
side-by-side, look-only comparison of both whole lists by name and order and
two or three patterns and guides, and says not to run step 5 if anything
differs. Step 1 asks for a guide and a non-zero counter on the iPhone. Step 8
says the merge waits on it, and reads correctly whether the owner confirms the
iPhone sample or chooses Android. Steps 2, 4 and 5 say what a failure leaves.
`tests/backupRealSample.test.ts`'s header says step 8.

### The documents

- README §"A backup is a file you save yourself" and `docs/architecture.md`
  §6.2 and the untrusted-files paragraph: the digest is over the parsed
  content, so a re-indented, compacted, CRLF or top-level-reordered file
  restores the same library; a row's members reordered is `damaged`. Checked
  in `src/data/backup/backupFormat.ts` (`digestInput`). Pinned by
  `backupService` "a file re-indented, compacted…" (red when `digestInput`
  keys the envelope by its own member order) and "a row with its members
  reordered is damaged" (no mutation run).
- §6.2 "Export checks itself" and README: a library whose backup would be over
  16 MiB is `self-check-failed`, "Something in your library can't be backed up
  yet.", no file. Pinned by `backupService` "a library whose backup would be
  over 16 MiB is self-check-failed" (red when `prepareRestore`'s size check is
  disabled) and `BackupScreen` "a backup that fails its own check" (no folder
  picker).

**Absolute words** (`node scripts/absolute-claims.js 60db5dd..HEAD`, 2 lines):

| Line | Word | Evidence |
|---|---|---|
| README:19 | `only` ("only re-indented, compacted or given other line endings") | `backupService` "a file re-indented, compacted…" |
| README:19 | `nothing` ("changes nothing") | unchanged sentence; its tests are named in it |
| architecture:2375 | `nothing` ("Nothing on this phone was changed.") | unchanged sentence; the added layout sentence is pinned by the same layout case |
