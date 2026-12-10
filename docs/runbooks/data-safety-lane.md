# The data-safety lane

Owner decision of 2026-12-10, recorded on #129. It came from the #91 retro:
#91 (*Save details* wrote pattern A's title and notes onto pattern B) waited 11
days from filing to merge, queued behind device-gated feature work.

## 1. Definition

A **`data-safety`** defect is one that **can write to the wrong record, or lose
or corrupt saved data**.
- In scope: a write that lands on another record, removes a stored record or
  part of one, or damages it.
- Not in scope: text the maker typed and never saved, which is not saved data.
- Borderline cases (a duplicate record, a typed edit dropped by a Save the maker
  pressed) are not labelled. Ask the owner if one seems to belong.

This section is the only definition. The plan, verify and smoke-verification
docs cite it.

## 2. Who labels

The orchestrating session, or the stage that finds the defect (plan, build or
verify), applies the `data-safety` label when the issue is filed, and tells the
owner. There is no prior ask.

## 3. Order

- A `data-safety` issue is **planned next**, ahead of any other unplanned issue.
  `node scripts/next-issue.js` lists open `data-safety` issues first.
- It is **built from `main`**, and never stacked on an unmerged branch, even by
  an owner choice that covers other work.
- It merges ahead of open feature PRs. Those PRs then merge `main` and take any
  conflict.

## 4. Device check

Its device question goes to the owner **on its own**, as soon as a build with the
fix is on the phones. It is never held for a batch. Print it with
`node scripts/device-question.js docs/runbooks/deferred-smokes/<entry>.md`.

## 5. Merge evidence: unchanged

The lane changes the order, not the evidence. The PR says `Refs #<n>` while its
device criterion has no owner result (`smoke-verification.md` §2.1, #113). The
owner was not asked whether such a fix may merge on router-test evidence alone,
so today's rule stands.
