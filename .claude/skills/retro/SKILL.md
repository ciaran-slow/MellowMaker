---
name: retro
description: Run a retrospective on the current task or chat history. Use when the user wants to understand mistakes, dead ends, wasted effort, root causes, and what should change to improve performance next time.
allowed-tools:
  - Read
  - Grep
  - Glob
  - Bash
---

# Retro

Run a retrospective on the work that just happened.

This skill is for understanding:

- what went wrong
- what took too long
- what wasted tokens or effort
- what dead ends appeared
- what actually worked well
- what should change next time

The goal is not just to list mistakes.

The goal is to find the underlying causes and propose changes that improve future performance.

## When to Use

Retro is the mandatory closing stage of the per-issue workflow: **plan → build
→ verify → retro**. Run it on every issue once verify has posted its verdict
and the PR has merged, even when the cycle went smoothly — a clean run still
surfaces what to preserve. The `verify` skill hands off to this stage.

Also activate this skill when the user asks to:

- do a retro
- review what went wrong
- figure out why a task took too long
- find inefficiencies or wasted effort
- understand repeated failure patterns
- improve the workflow for next time

### Running as the issue-closing retro

When invoked to close out an issue, scope the review to that issue's full
cycle. Pull, at minimum:

- the issue body, acceptance criteria, and posted plan comment;
- the PR, its diff, and the verify review;
- any build- or verify-stage gate failures, corrections, or reruns.

On a `type: decision` issue the equivalents are the **framing comment**, the
**owner-decision comment** (`docs/runbooks/decision-issues.md` §2), the record PR
and its adapted verify, and the implementing issues that were filed — judge
whether the record matches what the owner actually approved and whether the
findings reached the issues that need them.

Judge whether the plan was buildable as written, whether the build followed it,
and whether verify caught what mattered. Route every durable fix into the
`plan`, `build`, or `verify` skill, a repo doc, or a script — never memory.

**Verify's non-blocking findings are the retro's inbox.** Verify deliberately does
not fix what it finds, and it runs in a transient worktree, so anything it rated
non-blocking — stale doc prose, a deviation worth recording, a pre-existing wording
trap — has no other home. Walk the list and, for each, either fix it in the retro
commit (a doc or comment fix usually costs one line), file it as an issue, or say
in the retro why it needs neither. Silently inheriting the list is how a "noted
only" finding survives ten cycles.

**If an acceptance criterion named the issue as an artifact's home and the
artifact is not there, put it there.** The retro is the last stage that can. #46's
AC5 required the spike's numbers and go/no-go *"posted on the issue"*; the
recommendation lived in the PR body and `docs/architecture.md` §16 only, and
verify rated the gap non-blocking because §16 is the more durable home — which is
true, and still leaves whoever opens the follow-up issue from #46 alone with no
recommendation. Post it as a comment that **quotes the merged record verbatim**
and adds no new judgement, say plainly that it supersedes nothing, and declare
`stage: retro` in a `Stage-Provenance` block
(`docs/runbooks/stage-independence.md` §4). Never invent the missing artifact: if
the record does not exist anywhere, that is a finding, not something to author now.

**A defect class that recurs after a skill already names it gets a guard, not
more prose.** Before recommending a rule, grep `.claude/skills/` and `docs/` for
the class. If a rule already exists and the class came back anyway — mounted-tab
staleness was codified in the plan skill §5.1 by the #51 retro, then recurred as
#91's seeded drafts and #73's dialog that outlived its screen's focus — the
recommendation must be enforceable: a walk guard or test that fails on the next
instance (as `tests/backControlConvention.test.ts`'s dialog-owner block does), or
an issue that lists every current instance an audit found. An issue that keeps
collecting addenda from each review (#91 took two from PR #88's) is the symptom,
not the fix.

**A retro that codifies a hazard class for new code also audits the code that
already exists.** #51's retro wrote the mounted-tab checklist for "any new
screen". The pattern and guide editors, built three weeks earlier, already held
#91's defect, and nobody looked. In the same retro PR, list every existing
instance, or file an issue that will. If a guard is cheap, it is better still:
it covers old code and new code in one step.

**A fix nobody has seen working is not a clean cycle.** If the issue reported a
symptom seen on a device and no owner device result shows it gone, the Retro
Summary's first line says so. It does not rate the cycle as going well. It checks
the issue is still open (`smoke-verification.md` §2.1), and it proposes, as an
issue, any fallback cause the plan named for "if it still fails". #42's retro
PR merged 22 minutes after the fix and called the cycle clean, with AC1 unobserved
and the plan's R2 unfiled. The owner's check failed three days later, and R2
became #79.

If the verify review recorded a **non-blocking coverage gap**, own its
durable landing: either (a) confirm it was fixed in-cycle, or (b) commit the row
to `docs/runbooks/test-debt.md` as part of the retro follow-up. The retro commit
is the durable home — verify runs in a transient worktree and cannot land it
itself, so an un-carried gap is lost. (Prefer fixing a one-test gap over
ledgering it.)

## Inputs to Review

Look across the full context that shaped the outcome:

- the chat history
- the user's instructions
- the skills used
- the repo or task context
- the tool behavior
- the sequence of decisions taken

If relevant, also look at:

- error outputs
- retries
- abandoned approaches
- unclear handoffs
- changes in user intent during the task

## Interaction Mode

Do not assume every retro should be one-shot.

Use judgment:
- If the failure pattern is already clear from context, produce the retro directly.
- If the causes are ambiguous, contested, emotional, or likely to benefit from richer operator insight, engage the user with a short iterative retro first.

In iterative mode:
- ask a small number of focused questions
- use the answers to refine the root-cause analysis
- then produce the final retro

Good questions are about:
- what the user noticed that the agent missed
- which failure mattered most
- whether the problem was skill, prompt, tool, workflow, or judgment
- what durable fix the user wants to see in the system

Do not ask broad or redundant questions just to prolong the retro.
Ask only when it will materially improve the resulting persistent changes.

## What to Look For

### 1. Errors and mistakes

Find:

- wrong assumptions
- incorrect tool use
- missed instructions
- factual or process errors

### 2. Inefficiencies

Find:

- wasted token-heavy exploration
- duplicated work
- unnecessary retries
- avoidable browsing or searching
- places where a simple tool or script would have been better

### 3. Dead ends

Find:

- lines of investigation that did not help
- loops caused by unclear context
- repeated attempts that should have been abandoned earlier

### 4. What worked well

Protect the good parts.

Find:

- useful framing from the user
- effective skills
- strong workflow steps
- fast paths that worked
- good heuristics that should be preserved

Do not propose changes that accidentally break those strengths.

## Root Cause Analysis

Do not stop at the surface symptom.

For each meaningful problem, ask:

1. What happened?
2. Why did it happen?
3. What allowed it to happen?
4. What is the deeper pattern underneath it?

Root causes often come from:

- unclear user request framing
- missing or weak skill instructions
- bad skill boundaries
- missing shared vocabulary
- poor repo/context visibility
- no lightweight tool for a repeated task
- bad workflow sequencing
- no checkpoint or review gate

Prefer a small number of real causes over a long list of shallow complaints.

If using iterative mode, test your draft causes against the user's answers before finalizing them.

## Output

Produce a retrospective with these sections:

### Retro Summary
- What the task was
- Whether it went well overall
- The biggest issues
- The biggest strengths

### What Went Wrong
- Concrete failures, mistakes, delays, or dead ends

### Root Causes
- The underlying causes behind the issues
- Separate symptoms from causes

### What Worked Well
- The good patterns worth preserving
- Why they worked

### Recommended Changes

Suggest concrete improvements for next time.

These must be practical, durable changes rather than reminders to "be more careful" or "do better."

**NEVER save retro learnings to memory.** The only valid output artifacts are:

- **Skills** - update an existing skill or create a new one (SKILL.md files)
- **Docs** - markdown files committed to the repo (runbooks, checklists, reference docs)
- **Scripts** - deterministic helpers committed to the repo

Memory is not a valid destination for retro outcomes. If a learning isn't worth encoding into a skill, script, or repo doc, it isn't worth persisting.

Valid changes include:

- updating an existing skill's instructions or checklist
- creating a new skill
- adding a checklist or runbook as a markdown file in the repo
- creating a CLI script committed to the repo
- adding a review gate to a skill, script, or runbook
- changing workflow sequencing in a skill or repo doc

For each suggestion, explain:

- what should change
- why it would help
- whether it is high leverage or optional
- what artifact should be updated (skill, script, or repo doc)
- the exact file path where the change should be made

### Highest-Leverage Next Step

End with the single most valuable change to make first.

This must be one concrete change to a skill, script, or repo doc, such as:
- update a specific skill's SKILL.md
- create a helper script in the repo
- add a review or validation gate to a skill or runbook
- write or update a runbook/checklist markdown file in the repo

Do not end with vague advice like:
- "be more careful"
- "check more often"
- "communicate better"
- "do better next time"

The chosen next step must be a change to a skill, script, or repo doc. Never memory.

If you used iterative mode, the output should reflect what changed after questioning the user rather than ignoring their added signal.

## Good Behavior

- Be honest but not noisy
- Focus on future improvement, not blame
- Preserve what already works
- Prefer structural fixes over one-off hacks
- Be specific enough that the human could actually implement the suggestion
- All recommendations must result in changes to skills, scripts, or repo docs — never memory
- When the user's observations can materially improve the retro, engage them briefly before finalizing