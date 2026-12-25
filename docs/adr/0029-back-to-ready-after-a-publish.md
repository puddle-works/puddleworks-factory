# ADR 0029: back to ready after a publish

## Status

Accepted (2026-12-25), for
[puddleworks-factory#225](https://github.com/puddle-works/puddleworks-factory/issues/225)
part 2. It takes option (a) of each open question the proposal had (Y332 a to
Y335 a). Part 1 (Y320 a) is decided and stays as it is.

It ships in 2026.12.25.2, one release with ADRs 0024 to 0031 (Y345 a).

## Context

In #225, an app was published at a manifest version (call it P) while its draft
record still named an older version of the outcome spec than the checkout held.
The build result then named the old version, and Capture refused it. Part 1 now
catches that mismatch before a publish. Part 2 is the case where it was missed
and P is already published.

"Back to ready" means: the draft record names the agreed version N, readiness
passes for the checkout as it is, and `result` writes a build result at version
N with its recipe and examples, so Capture can record and release the request.

What the code did before this change:

- **The record can reach N without changing what shipped.** An app's `spec/`
  folder isn't in its package: the manifest ships only the README, the licence,
  the app definition, the model and the workflows, and for an Amp project its
  `factory-test.json`. Part 1's way out (delete `outcome-spec.vN.json` and run
  `revise` again, in the build's own checkout) records N with its change plan
  and rewrites `spec/app-spec.json`. The content hash stays the one published at
  P, and the record keeps its `targetDir`. The throwaway worktree in the issue
  was needed only because revise refused before part 1. Using it moves
  `targetDir`, which is why the visibility check then said it was "for another
  checkout".
- **readiness then blocked on the review round.** It counts only the rounds of
  the build in progress, and after `result` records P as published, that build
  starts after the last round of P. So the round that reviewed this exact
  content no longer counted: "No review round is recorded for this content".
- **round couldn't start one.** The publish dry run's `version-exists` check
  fails for P, and round refused before it looked at any committed report
  ("Choose the next version").
- **result needs a fresh readiness.** It takes the examples only from a
  readiness check made after the latest revise (`renderedAt`), and the recipe
  comes with them.

## Decision

**round recognises the published round (Y332 a).** round answers with the round
P was published from, instead of refusing, when all of these hold:

- `version-exists` is the publish dry run's only blocker;
- the manifest version is the one `result` recorded as published;
- the last recorded round of that version, the one it was published from, is of
  this content hash. An earlier round of P doesn't count: its content didn't
  ship, even if the checkout is back to it;
- every shipped recipe tag names, in its `source`, a request on record, at the
  spec version that request's record is at (Y335 a, below).

round then records nothing new and counts no round against the limit. readiness
counts the same round, with the line "the review of P as published, since only
spec/ changed". The builder's steps stay revise, round, readiness, result:

1. In the build's own checkout, take part 1's way out to bring the record to N,
   and commit `spec/`. Nothing that ships changes.
2. Run round. It answers with P's round.
3. Run readiness. The tests, recipe phrases, acceptance map and visibility check
   are all of the checkout as it is now.
4. Run `result` with `publishedVersion=P`. It writes a build result at N, with
   its recipe and examples, and still checks that the registry has P.

Records that change: the draft (`source` at N, recipe phrases and `renderedAt`),
the checkout's `spec/` files (committed), readiness and the build result. The
review rounds don't change. P stays the published version.

**The spec-only path needs what ships to name N (Y335 a).** A recipe workflow's
tag says which request, by its page in `source.url`, and which version of its
spec it was built for, and the tag ships. Each tag is held to the record of its
own request: the first request's in the draft, or a later request's in the
requests record. So in an app another request changed, each request's tag is
held to that request's version, whichever request is being built. When a shipped
tag names a version other than its request's record, the content would have to
change to say it, so the hash would change. round then refuses, names each file
and the version it names, and says to choose the next version. A tag whose
request is on no record is refused the same way. This also covers the case where
the tags name N but the record does not yet: run the way out first.

**revise keeps its `targetDir` as it is (Y333 a).** The way out is revise in the
build's own checkout, and the skill says so. No new argument.

**The issue's "Also" section is a separate issue (Y334 a).** revise's copy of
the outcome spec keeps the requester's name and the raw `currentProcess` text.
That is tracked in its own issue, linked from #225.

**What still holds:**

- #144: revise still refuses an outcome spec at N with no change plan and the
  record older, and the way out still writes the plan. Part 1's message is
  unchanged.
- Part 1: round, readiness and result still refuse a checkout whose
  `spec/app-spec.json` or newest outcome spec disagrees with the draft record.
- The round limit: no round is started, so none is counted. A changed hash still
  needs a real round.
- `version-exists` still blocks every other round of a published version: any
  other blocker, another content hash, a version other than the recorded
  publish, or a stale recipe tag.

## Consequences

- An app published with its record behind the spec can be made ready again at P,
  with no new version and no throwaway worktree. Capture gets a build result at
  N for the version that is live.
- A build that changed anything that ships still needs the next version and a
  round, or a bump-only carry when only the version changed.
- round and readiness now read the shipped recipe tags' `source`. A tag that
  can't be read, or has no source, names nothing and doesn't block this path;
  readiness's own recipe check still says what is wrong with it. A tag with a
  source but no version is held only to its request being on record.
- The other options were turned down. Counting the round in readiness alone (b)
  would have needed the skill to say to skip round in one case. Taking the
  examples from the published readiness (c) would have reported checks of a
  checkout that is no longer there. Always bumping (d) would publish a version
  that changes nothing.
- No data migration: the review rounds and draft records keep their shape.
