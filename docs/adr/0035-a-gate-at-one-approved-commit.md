# ADR 0035: a gate that checks a build at one approved commit

## Status

Accepted (2026-12-26), as the owner's answers 312-1 A to 312-5 A on Capture
request 312, "Run Factory readiness checks at a pinned head", at version 2. It
ships in 2026.12.26.4.

## Context

`visibility` and `readiness` assess a checkout. The one who asks for a push or a
publish approves a commit. Between the two, a person had to check by hand that
the checkout was that commit with nothing else in it, that the commit
fast-forwards `main`, and that the agreed spec was still the one built, and then
read two records and judge whether both were from the run just made.

## Decision

**A behavior type of its own, `gate`, runs Factory's two workflows and adds the
missing checks.** The assessments are not changed and not copied: the gate
starts them through swamp, in the repo that holds the build's records, which may
not be the repo it runs in, and reads what they recorded.

- **It fails closed.** A command that fails, times out or can't be read is a
  blocker, never a skipped check. A check that wasn't asked for (a pull request,
  Capture) is recorded as not asked for, and the answer names it.
- **A record counts only if it is this run's:** written after the assessment was
  started, for this checkout and, for readiness and a public decision, at this
  commit. A private decision's visibility record names no commit, so it is tied
  to the commit by the checks before and after it.
- **What can move is read twice.** The checkout, origin's `main`, the pull
  request's head and Capture's spec are read before and after the assessments.
  What moves after the second read isn't seen; the push itself still refuses a
  `main` that moved, since it is a fast-forward.
- **`main` is asked of origin**, not read from the checkout's copy, with the
  hooks off and the environment the history check uses (ADR 0032). Its commit is
  fetched when missing, and no branch, tag or `FETCH_HEAD` moves.
- **git's assume-unchanged and skip-worktree flags block**, since `git status`
  doesn't list an edit under one. So does a file git ignores under `extensions/`
  or `workflows/`: the tests and the package would use it, and the commit
  doesn't have it. One elsewhere, such as `.env` or `node_modules`, doesn't.
- **Text from other programs is cleaned** of home paths, emails and secrets
  before it is recorded, because the answer is shown in a chat.
- **The phrase answers from the last record.** An assessment takes minutes and a
  recipe has seconds, so `latest` only reads. The package can't carry
  `effects-read`, as its other methods write; the desk allows `latest` by name.

## Consequences

- The gate is as good as the two assessments: what they don't check, it doesn't.
- `check` leaves a new visibility and readiness record in Factory's repo, as
  running them by hand does, so the viewer's stages move with it.
- A build recorded in a repo with an older Factory is assessed by that version.
