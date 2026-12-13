# Runbook — Smoke verification and headless deferral

Both the `build` and `verify` stages mandate a smoke launch of the changed path
on a real target (simulator, device, or the repository's Maestro/e2e flow). Many
stage runs happen in a **headless environment** with no booted simulator, no
`APP_ID`, and no installed app build, so that smoke cannot run there. This
runbook defines what to do in that case so the gap is handled consistently and,
critically, **tracked** rather than re-improvised and forgotten each PR.

## 1. Establish whether an on-device smoke is possible

Before claiming or deferring the smoke, check for a booted target:

```sh
xcrun simctl list devices booted    # iOS: is any simulator booted?
```

If a booted simulator (or device/e2e target) and an installed build with an
`APP_ID` are available, run the repository's smoke flow for the changed path and
report it normally, for example:

```sh
npm run test:smoke:patterns         # or the relevant .maestro/<flow>.yaml script
```

Do not claim a platform or flow was exercised when it was not run.

### Owner device surfaces (as of 2026-11-29) — supersede the list below where they differ

- **The owner has a physical Android phone** running the EAS `preview` APK, and
  checks Android on it. An Android device check is an acceptance criterion like
  the iPhone one, not a deferral to #16, unless the owner defers it on the issue.
  A plan must not assume an Android deferral (#73's plan did, and the owner
  withdrew it mid-PR).
- **The iPhone surface is a locally Xcode-built app, not Expo Go** — that is what
  the owner checked on 2026-12-07 (#73's device-result comment; #94). A script
  that says `npx expo start` / Expo Go, or uses the `exp://…/--/` deep-link form,
  does not describe what the owner runs; ask before writing one.
- **The locally built iPhone app follows the `preview` update channel only
  because of a local, never-committed edit**: `updates.requestHeaders:
  { "expo-channel-name": "preview" }` in the build machine's `app.json`. Since
  #111 committed the EAS project link and `android.blockedPermissions` to `main`,
  that is the only device-only change to `app.json` a local
  iPhone build needs.
  `tests/easConfig.test.ts` T5 fails if it is ever committed (architecture §13
  says why it stays out of `main`). Jest cannot check that the local edit is
  present: a local build made without it sends no channel header, and what the
  update service then serves it is not established.
- The build machine itself is unchanged: no Android SDK, JDK or simulator
  runtime, so no stage runs a device or Maestro.

### Environment facts for this machine (as of #14, 2026-09-03)

Re-established from scratch each cycle so far; recorded here so a stage stops
re-discovering them. Re-check rather than assume — an SDK or runtime can be
installed at any time — but expect these:

- **No Android SDK and no `adb` on `PATH`.** No Android emulator or device can
  be reached, so every Android smoke and TalkBack pass is deferred (currently to
  #16).
- **Maestro cannot launch at all: no Java runtime is installed.** This is the
  binding constraint — *no* `test:smoke:*` script can run on this machine,
  regardless of platform, because they all shell out to `maestro`. Do not report
  a Maestro flow as "not run because no simulator"; it is not runnable at all.
- **No iOS simulator runtimes are installed**, so `xcrun simctl list devices
  booted` is empty and cannot be made non-empty by booting one.
- **The only device surface is a physical iPhone (iOS 26.6.1) running Expo Go
  57.0.9**, reachable with `npx expo start --clear` because the project has no
  custom native code. A build stage cannot drive it, and cannot operate
  VoiceOver/Dynamic Type on it; those passes are **product-owner-run**, scripted
  as an issue comment (see #14's "iOS VoiceOver pass — product-owner run"), or
  deferred to #16 by an explicit owner decision and logged in the per-issue file
  described in §2.1 and §3.
- A flow needing a **new native module** additionally needs a fresh dev/EAS
  build, which the physical-device Expo Go surface cannot supply (see the #11
  row).

## 2. When the smoke cannot run headlessly

The automated Jest/integration/router suites (which run the real SQLite
migrations, repositories, and expo-router) are the **accepted proxy for logic
and navigation wiring**. They are *not* a substitute for on-device behavior.

Treat these acceptance-criterion wordings as **only provisionally met** when the
smoke is deferred, because the proxy cannot exercise them:

- app **restart / relaunch** persistence ("after app restart", "reopen");
- Android **hardware back** behavior;
- real **gestures**, scroll/virtualization on a device, and safe-area/keyboard
  layout;
- anything whose contract is a native/platform surface rather than JS logic.

Required disclosure wording (use in the PR body for build, and in the review for
verify):

> On-device/Maestro smoke not run: no booted simulator / `APP_ID` / installed
> build in this environment (`xcrun simctl list devices booted` empty). Logic and
> navigation covered by the Jest/router suites; criteria requiring on-device
> behavior (list them) are provisionally verified pending an on-device smoke,
> logged in `docs/runbooks/deferred-smokes/NNN-issue-<n>.md`.

Name the per-issue file, not this runbook: the ledger stopped being a table here
in #57 (§3), and a disclosure that points at `smoke-verification.md` sends a
reader to a file that no longer holds the entry.

**When no installed build can show the change**, the disclosure above would be
false, because nothing is deferred. That is when this prints nothing:
`git diff --name-only origin/main...HEAD | grep -vE '^(tests|docs|scripts|\.claude|\.github)/|^README\.md$'`.
Then write this line, and add no `deferred-smokes/` entry and no `eas update`:

> On-device smoke: not applicable. Every changed file is in `tests/`, `docs/`,
> `scripts/`, `.claude/`, `.github/` or `README.md`, so nothing an installed
> build does changes, and nothing is deferred.

#92's plan, build and verify each had to write their own line (PR #143).

## 2.1 When a provisional acceptance criterion may merge

"Provisionally met" is a real merge state in this repository, not a hedge, and it
has been used deliberately — #14's iOS VoiceOver pass, #46's fps cascade,
Reduce-Motion relaunch, and airplane-mode render. Because it lets an unmet half of
an AC through a merge gate, the conditions are fixed. **All five must hold:**

1. **The half that ran is named and green** — the specific Jest/router suites
   accepted as the logic proxy, listed by name, not "the suite passes".
2. **The half that did not run is logged** as a `Status: Open` per-issue file
   under `docs/runbooks/deferred-smokes/` (§3), carrying the **exact steps and the
   exact threshold** the device run must clear, so #16 can execute it without
   reconstructing them from a merged PR.
3. **The product owner has posted the deferral as a comment on the issue**, in
   the form `docs/runbooks/decision-issues.md` §2 defines, before the stage that
   relies on it acts. Neither the build nor the verify stage may grant itself the
   deferral: the build must not assert it, and verify must not invent it. Verify
   links that comment by URL in the AC row.
4. **Nothing is upgraded in the wording.** The AC reads "provisionally met —
   `<the deferred half>` deferred to #16 by owner decision `<link>`", in the PR
   body, in the review, and in any doc that records the outcome. Never plain
   "met". A recommendation resting on a deferred input is likewise **provisional**
   and says what it is contingent on. **Quote the phrase; a paraphrase is a
   finding even when it is honest.** #66's PR body wrote "provisionally verified
   pending an on-device smoke" — accurate, linked, nothing upgraded — and verify
   still had to re-derive the whole condition against the other five records to
   establish that, because a reworded provisional cannot be checked by reading
   it. Fill in the two placeholders and change nothing else.
5. **No number is invented for the deferred measurement.** An unmeasured
   threshold is recorded as **UNMEASURED**, never "roughly met", "expected to
   pass", or a figure carried over from a similar change.

### Condition 3 stays per-issue, even when the owner's reason is standing (screen readers excepted since 2026-12-11)

**Resolved by the #51 retro.** The owner's deferral on #51 said it "extended this
same deferral to the remaining issues in the current loop", which raises the
obvious question: could one standing comment on the tracking issue (#16) cover
every issue in a loop and save the owner from repeating themselves? **No.**
Condition 3 requires a comment **on the issue being merged**, and a blanket
comment posted somewhere else does not satisfy it. Three reasons, in order of
weight:

1. **The deferral is a judgement about *this* issue's unverified behaviour, not
   about the machine.** The environment (no JDK, no Android SDK, no simulator
   runtime — §1) is constant and needs no per-issue decision. What is decided per
   issue is whether *these particular* device-only behaviours may ship unproven:
   #14's VoiceOver utterance, #46's fps cascade, #51's relaunch and cross-tab
   navigation legs. A standing comment approves a list nobody has read.
2. **It is the only evidence a stage actually checks.** Every verify runs
   `gh issue view <n> --comments`. Evidence living on another issue is not in that
   output, so accepting it would turn a checked condition into an unverifiable
   claim, and the runbook would be back to "verify must invent it".
3. **The stage must not author the evidence that authorizes it.**
   (`docs/runbooks/decision-issues.md` §2.) If a standing deferral were allowed,
   the practical effect would be a stage quoting the blanket comment onto the
   issue itself — which is the build granting itself the deferral with an extra
   step.

A standing decision is still a perfectly good **reason**; it just has to arrive
on the issue. The owner may restate it in one line that links the standing
comment, and that restatement is what satisfies condition 3. A stage that finds
only an off-issue standing deferral does what #51's build did: record the
criterion as **unmet**, say so in the PR body and the deferred-smokes entry, and
ask the owner to post it — then update the wording once it exists. That cost one
follow-up commit on #51 and is the whole mechanism working.

**The one exception: screen-reader passes, by the owner's standing decision of
2026-12-11** (<https://github.com/ciaran-slow/MellowMaker/issues/16#issuecomment-7602518160>,
asked on #100). The owner chose, in these words: *"Screen-reader checks for this
fix and every later feature wait for the release check (#16) unless I flag one as
risky. I record this as a standing decision so it isn't asked each time."* So:

- **For the VoiceOver and TalkBack half only**, condition 3 is met by linking
  that comment. No per-issue owner comment is needed. The phrase in condition 4
  links it: "provisionally met — the VoiceOver and TalkBack pass (entry steps
  <n>) deferred to #16 by owner decision
  https://github.com/ciaran-slow/MellowMaker/issues/16#issuecomment-7602518160".
- **Condition 2 still holds.** The entry writes the screen-reader steps #16 will
  run. The recording on #16 says so too.
- **"Unless I flag one as risky."** The owner decides what is risky. If the
  owner flags a feature, its screen-reader half is asked as a run-or-defer
  question on its own issue, as before. #16's recording adds that a stage or the
  orchestrating session that flags one asks the owner. That narrows the deferral,
  so follow it too.
- **Every other device-only half stays per-issue**: Android system back,
  keyboard, a platform, a system setting. The three reasons above still apply to
  them. Earlier per-feature deferrals (2026-12-08's six, #98's, #123's) stand as
  recorded.

**A decision cited as the reason not to ask is cited by URL.** #100's first
owner-answers comment said the screen-reader question was "not asked again: the
owner's standing decision of 2026-12-08". There was no such decision, only six
per-feature deferrals, and the comment gave no link. Verify found it, and the
owner had to be asked the next day. If you cannot paste the decision's URL, it
was not made: ask the question.

If any of the five is missing, the criterion is **unmet**, and the PR does not
merge on it. Two things this state is explicitly *not*: it is not a way to defer a
measurement the environment **could** have taken (§1 — measure it), and it is not
a way to retire a criterion. Retiring one is an owner decision in its own right,
posted on the issue with its reason, as #46's threshold (3) was.

**Nor does a provisional criterion close a defect whose symptom only a device
shows** (#79 retro). When the issue reports something the owner saw on a phone
(text sitting high, a screen that freezes), "the symptom is gone" is met only by
the owner's device result on a build containing the fix. If that half merges
provisional or pending, the PR carries `Refs #<n>`, not `Closes #<n>`, and the
issue stays open until the result is posted. #48 merged with `Closes #42` and
AC1 provisional; the issue closed on the merge click, the retro called the cycle
clean, and the owner's first check three days later failed — the plan's own
fallback suspect (R2, the line height) became #79.

### Recording an owner device result: ask about every device-only half at once

When the owner reports a device result, the session recording it does three
things **in the same exchange, before posting**:

- [ ] **Quote the owner's words, and if they could mean more than one thing, ask
  which** — "its all good for now. keep going" (#93) had to be resolved into
  "All six passed on both phones" before anything merged.
- [ ] **List every device-only half the issue's criteria carry** — screen reader
  (VoiceOver and TalkBack), Android system back, keyboard, each platform — and,
  for each the owner did not explicitly run, **ask now: run it, or defer it to
  #16?** Record the answer as an owner decision under condition 3.
- [ ] **Never write a half as "stays with #16" without that decision.** #93's
  result comment did, so the screen-reader half was neither run nor deferred,
  and the verify of PR #87 (#80, checked on the same pass) came back "not ready —
  records only" until the owner was asked and the deferral posted.
- [ ] **When asking run-or-defer, say what the half does today**, in maker terms
  (the plan skill §4 rule on non-goals). #73's Android deferral was granted
  without "the back gesture from a pattern still lands on Stitches" in view, and
  was withdrawn mid-PR once the owner heard it.
- [ ] **For a schema change, ask whether each phone held data from before the
  update**, and record yes or no per phone with the owner's before/after notes.
  A "no" means the upgrade step was not exercised. Ask in the same exchange
  whether to exercise it (from an older build) or rest it on the fixture test.
  #82's pass came back with an empty iPhone and an unknown Android phone.
- [ ] **When a scenario names a device condition, ask for that value per
  phone.** A device condition is an OS version, a device model or a text size. A
  pass that does not give the value does not clear that scenario. Record the
  scenario as still open and name the missing value. #81's D-3 needs Android 15+
  (edge-to-edge enforced). Its R-1 needs an iPad, or the largest iPhone at a
  small text size. The result recorded neither, so the Android pass is still
  unproven for Android 15+.
- [ ] **A step whose answer decides whether a follow-up is filed, if not
  reported, is asked again in the same exchange.** Tag it `[ask #<n>]` (§3) so
  the script prints it. If the owner does not run it,
  propose the follow-up as an issue. The edge tap went unreported in #42's pass
  and again in #79's (`079-issue-79.md` §2).
- [ ] **Build the question from the tags, not from a summary.** Run
  `node scripts/device-question.js docs/runbooks/deferred-smokes/<entry>.md …`
  for every entry the build carries and send what it prints, so every `[AC]`
  step is asked by number. The 2026-12-08 question paraphrased the batch's
  scripts. It dropped #91's `[AC2]` step 2 and #86's `[AC1]` step 3, so "Passed
  on both phones" covered neither, and both had to be asked again the next day.
- [ ] **Write the result comment from the template.** Run
  `node scripts/device-question.js --result-template <the same entries>` and
  fill in every `<…>`. It quotes the question as printed and has a line for the
  build, each phone's model and OS version, one answer per asked step, the steps
  not asked, each device-only half with its decision's URL (the screen-reader
  half may link the standing decision above), and **Records now stale**. A line
  still holding `<…>` is not finished. #100's comment was written by hand. It
  had no phone model, no iOS version and no Records now stale list, so the
  re-verify ran before the records were updated.
- [ ] **A `data-safety` fix is asked about on its own.** Ask the owner as soon as
  a build with the fix is on the phones. Run `scripts/device-question.js` with
  that issue's entry alone; do not hold the question for, or merge it into, a
  batch (`docs/runbooks/data-safety-lane.md` §4, #129).

**Any owner decision that withdraws or grants a deferral, or changes a
criterion, while a PR is open updates the records that quote it in the same
step.** On #73 the owner withdrew the Android deferral and made system back a
requirement (2026-11-29); the relaying comment noted that the PR body and the
deferred-smoke entry "still describe the Android half as deferred" and left them
for later, and they kept saying so through a build pass, two verify rounds and a
fix loop. So the comment ends with a **Records now stale** list (the PR body's AC
lines, the entry's `Status:` line and any script it changes, any doc section
quoting the old state), and those are updated — or, for a branch the session may
not push to, handed to the build's next pass — **before the next verify runs**,
the old wording marked superseded with a link rather than deleted. Verify treats
a record still quoting a withdrawn or changed decision as a finding.

## 3. Log the deferred smoke (mandatory)

Whenever a smoke is deferred, add **one new file** to
`docs/runbooks/deferred-smokes/` named `NNN-issue-<n>.md` (the issue number,
zero-padded to three digits so the directory sorts numerically). This is what
makes the accumulating on-device debt visible at release time. The
**release-acceptance issue (#16)** must clear every open entry — running each
listed flow on a real iOS and Android target — before PRD0 is called releasable.

### Why a file per issue, not a row in a shared table

This ledger used to be a single Markdown table that every build stage appended
to. That made it a **serial merge-conflict magnet**: every parallel PR adds its
row at the same place, at the end of the same table, so any two PRs in flight at
once conflict on it even though they touch nothing else in common. #48 and #49
hit exactly this — both appended a row, and #49's branch had to be rebased by
the orchestrator purely to resolve a ledger append that had no semantic
disagreement in it (the resolution kept both rows). The cost is paid by whoever
merges second, every time, and it scales with how much parallelism the workflow
runs.

A new file per issue cannot conflict: two PRs adding
`043-issue-43.md` and `044-issue-44.md` touch disjoint paths, so git merges them
without a decision. **The directory listing is the ledger.** Do not reintroduce
an index, summary table, or count anywhere in this runbook — an index is the
shared append point again, and it would have to be edited by every PR that adds
a file.

### Entry format

Copy this shape (see any existing file for a worked example):

```md
# Deferred on-device smoke — issue #<n>

- **Issue:** #<n>
- **PR:** #<pr>
- **Flow file:** `.maestro/<flow>.yaml`
- **Status:** Open

## Proxy coverage that ran

<the Jest/router suites accepted as the logic proxy, named specifically>

## Still on-device-unverified

<the exact acceptance-criterion wording that stays provisional, and why this
environment cannot exercise it>
```

An entry may carry additional `###` sub-sections when the deferral has a
specific scenario attached — for example a named platform scenario a reviewer
derived but could not run (see `043-issue-43.md`'s Android
`removeClippedSubviews` scenario). Put such a scenario in the deferred entry
rather than in a PR review, which disappears from view once the PR merges.

### One fixture is evidence for one position, not for the mechanism

When the deferred behaviour turns on a **discrete** parameter — which fill batch a
row lands in, which page a record is on, which migration step ran — a device
script that exercises a single value proves that value and says nothing about the
others. #63's owner script used a 24-step pattern at step 20, which lands under
both the mechanism that shipped and the broken one it replaced; the case that
separates them (a current step in the pattern's **final** fill batch, which has no
later batch to be rescued by) was not in the script at all, so #16 would have
cleared AC1 while a mainstream input failed it silently. Verify derived that and
the entry gained two named scenarios: the discriminating one, and a **positive
control** one region below it, so a failure tells the owner *which* reading is
wrong rather than only that something is.

So when an entry's behaviour has such a parameter, name the regions and cover at
least the boundary region plus one control. And say plainly where an existing flow
leg passes either way — `063-issue-63.md` records that the 3-step Maestro fixture's
legs cannot report the difference, which is why the flow is not evidence for AC1.
A leg that cannot fail on the thing is not evidence for it.

### Tag every device-script step with what it proves

#73's owner scripts ran to 12 iPhone steps and A, B1–B13, C1–C3, D1–D2 on
Android, checked on a combined integration build; the owner answered "All six
passed on both phones", with no per-step notes. Mapping that onto the acceptance
criteria had to be reconstructed afterwards, and three groups (the deep link, the
library roots, keyboard-first) ended up "not reported". Separately, the plan had
dropped one leg of the owner's own acceptance comment (deep links) on an
unestablished reason, and only verify noticed. So, in every device script a plan,
build or entry writes:

- **Tag each step** `[AC<n>]` when the criterion cannot be met without it, or
  `[info]` when it is a control or an observation. Every leg of the owner's
  stated acceptance appears as at least one `[AC<n>]` step; a leg left out is
  named, with its reason, as a question to the owner on the issue.
- **Tag `[ask #<n>]` a step only a device can answer whose answer an open issue
  `#<n>` (or a known limit it owns) is waiting on**: a tap-timing, keyboard or
  native-rendering observation Jest cannot make. `scripts/device-question.js`
  prints these after the `[AC]` steps under their own heading, so they are asked
  every time; they gate no criterion. #98's steps 11 (#105's class) and 13 (two
  taps in one frame, #72) were `[info]`, so the script never printed them, while
  its eight `[AC3]` steps, each already proved in Jest on the same code, were all
  asked.
- **What the owner must prepare before step 1 goes in a `*Setup:*` paragraph**
  directly above the steps, written so it can be done on the phone alone (where
  to copy any text from, by URL). `scripts/device-question.js` prints it ahead of
  the required steps. #100's steps began "In Long Test Blanket…", and the
  question printed from them never said how to make that pattern (verify of
  PR #134, finding 3).
- **Put the `[AC]` steps first and keep them short**, so an overall answer can
  honestly be read as covering them. Ask the owner for an overall pass on the
  `[AC]` steps by number, and for any failure by step number.
- **Record the result against the tags**: an overall pass covers the `[AC]`
  steps it was asked about; `[info]` steps not reported individually are listed
  as not reported, and do not hold a criterion open. Name the build that was
  checked (commit, and whether it was this PR alone or an integration build).
- **A combined script carries each issue's pre-registered gate as written.**
  Keep its threshold and its verdict wording, and ask for that verdict as a
  question of its own. #80's plan asked the owner to explain each of five
  diagrams from the picture alone, and to answer `CLEAR — proceed.` or
  `NOT CLEAR.` with the defect named per step. The six-part batch script reduced
  this to "the Single crochet diagrams", the answer was "All six passed on both
  phones", and three gate steps and the verdict form went unrecorded.
- **An acceptance criterion about assistive technology, a platform or a system
  setting needs a device step.** "Hidden from assistive technology on both
  platforms" needs a VoiceOver and a TalkBack step. If there is none, the plan
  lists it as a run-or-defer question for the owner. #80's script had no
  screen-reader step. AC4's device half then sat under the Android deferral, and
  nothing covered it once that deferral was withdrawn.
- **A combined-build pass is evidence for that combination at that commit**
  (#82 retro; batch 2, #103). It covers a constituent PR only while that PR's
  head is unchanged since the check. If a PR changes afterwards, name the steps
  the change touches and re-run them. It also covers the merge only if the PRs
  merge together or the merged tree contains the whole combination.
- **Before publishing it, read each constituent PR's verify review for findings
  that name another PR in the build.** Each one becomes a script step or a filed
  issue before the merge. #90's review named #84's `holdFocusedField()`, did
  neither, and the gap shipped as #105.
- **A schema version only moves forward on a phone.** Once a build carrying
  migration N has reached a phone, any build without it shows the
  `unsupported-schema-version` failure screen there until the app is deleted,
  with its data. So #90's build forced every later device check onto builds that
  contained it. Before `eas update`, compare `LATEST_SCHEMA_VERSION` in the tree
  you are publishing (`grep 'LATEST_SCHEMA_VERSION =' src/data/sqlite/migrations.ts`)
  with `origin/main`'s and with the last build published to that channel. Never
  publish a lower one.
- **A PR's build may reach the phones before its verify verdict only if nothing
  in it can damage saved data.** All of these must hold:
  - it changes JavaScript only: no native module, no `app.json` or `eas.json`
    change;
  - `LATEST_SCHEMA_VERSION` is unchanged;
  - the plan's persistence section says it writes nothing (#100's §4: "None");
  - the diff adds or changes no call to a repository's create, update, delete,
    import or restore method;
  - it is not labelled `data-safety`.

  The update is published from the PR head, and the question names that commit.
  An update replaces the bundle on every phone on the channel, so while another
  PR's device question is still unanswered on that channel, publish `main` plus
  every such PR instead and name each commit in the update message and the
  question. #138's verify warned that a later `preview` update without its
  commit would put the old sentence back on the phones, and #133's plan, posted
  the same evening, also said it would publish from its own head.
  #100 changed only where the list scrolls. Its question went out before verify
  finished and saved a round. PR #136 (backup and restore) fails these checks, so
  it waits for verify. If verify later changes a step's wording, the result says
  which answers were given on the old wording, as #100's step 4 does.
- **The upgrade step needs a phone with older data.** See the plan skill's §4.2:
  which phone holds data from the previous version is settled before the build is
  installed, not discovered in the result.

### Clearing an entry

Run the flow on-device, then set `**Status:**` to `Done — <date>, <targets
exercised>` in that file (or delete the file once #16 records it). Editing or
deleting a single-issue file is likewise conflict-free.

### Deferred on-device smokes

See [`deferred-smokes/`](./deferred-smokes/) — one file per issue, sorted by
issue number. Everything open is a file in that directory; there is deliberately
no summary here to keep it out of every PR's diff.

## 4. Selector discipline for flows that have never been run

Every `.maestro` flow in this repository was written blind and has never been
executed: no JDK, no simulator runtime, no Android SDK (§1). The first real run
is issue #16. That makes selector correctness a **review** problem, not a debug
problem — nobody gets a red flow to fix, so a wrong selector sits in the tree
looking exactly like a right one.

Three facts decide it:

1. **A row is one accessible element, and its label is the merged string.**
   `CraftPressable` sets `accessible`, so React Native groups the row's children
   into a single element. The only text a row exposes is the label the row's
   label helper builds — `"Single crochet, sc, Beginner"`,
   `"Practice Swatch. Hook 5.0 mm · Worsted (medium 4) cotton or acrylic · …"` —
   not the title `<Text>` nested inside it. On iOS especially, the inner text is
   not a separate element to find.
2. **A Maestro text selector is a regular expression matched against the whole
   string.** A bare title is therefore not a prefix search; under whole-string
   semantics it matches nothing at all.
3. **Regex metacharacters in the label are live.** `patternSeed.json` notes carry
   `(medium 4)` and `5.0 mm`, so pasting the full label in as a selector makes
   the parentheses a capture group and stops it matching the literal text.

The rule that follows from all three: **select a row by its full accessible
label when the label is metacharacter-free, and otherwise by its
metacharacter-free prefix closed with `.*`.** `"Single crochet, sc, Beginner"`
and `"Practice Swatch.*"` are both correct whether Maestro matches whole strings
or substrings, which is the property that matters on a machine that cannot run
Maestro to settle the question.

**`assertNotVisible` is where a bad selector does real damage.** A selector that
can never match *passes* — so `assertNotVisible: "Practice Swatch"` reports
success whether or not the deleted starter came back, which is exactly the
acceptance criterion (#44 AC3) that leg exists to prove. Check every
`assertNotVisible` against this rule first; a vacuous negative assertion is
worse than no assertion, because it is counted as evidence.

**When a first on-device run fails at a selector, it is a selector defect until
proved otherwise.** Read the label helper and the seeded content before opening
a product bug: a `tapOn` that cannot find a row and a resurrected pattern look
identical from the flow's exit code.
