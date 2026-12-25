# ADR 0026: back to ready after a publish

## Status

Proposed (2026-12-25), for
[puddleworks-factory#225](https://github.com/puddle-works/puddleworks-factory/issues/225)
part 2. Its open questions are below; nothing is built until they are answered.
Part 1 (Y320 a) is decided and stays as it is.

## Context

In #225, an app was published at a manifest version (call it P) while its draft
record still named an older version of the outcome spec than the checkout held.
The build result then named the old version, and Capture refused it. Part 1 now
catches that mismatch before a publish. Part 2 is the case where it was missed
and P is already published.

"Back to ready" means: the draft record names the agreed version N, readiness
passes for the checkout as it is, and `result` writes a build result at version
N with its recipe and examples, so Capture can record and release the request.

What the code does today:

- **The record can reach N without changing what shipped.** An app's `spec/`
  folder isn't in its package: the manifest ships only the README, the licence,
  the app definition, the model and the workflows. Part 1's way out (delete
  `outcome-spec.vN.json` and run `revise` again, in the build's own checkout)
  records N with its change plan and rewrites `spec/app-spec.json`. The content
  hash stays the one published at P, and the record keeps its `targetDir`. The
  throwaway worktree in the issue was needed only because revise refused before
  part 1. Using it moves `targetDir`, which is why the visibility check then
  said it was "for another checkout".
- **readiness then blocks on the review round.** It counts only the rounds of
  the build in progress, and after `result` records P as published, that build
  starts after the last round of P. So the round that reviewed this exact
  content no longer counts: "No review round is recorded for this content".
- **round can't start one.** The publish dry run's `version-exists` check fails
  for P, and round refuses before it looks at any committed report ("Choose the
  next version").
- **result needs a fresh readiness.** It takes the examples only from a
  readiness check made after the latest revise (`renderedAt`), and the recipe
  comes with them.

## Decision (proposed)

When the content hash is the one published at P, and a recorded round of P is of
that content, the app can be made ready again at P with no new version:

1. The builder brings the record to N with part 1's way out, in the build's own
   checkout, and commits `spec/`. Nothing that ships changes.
2. The review of that content counts again (how: question 1).
3. readiness runs as usual. The tests, recipe phrases, acceptance map and
   visibility check are all of the checkout as it is now.
4. `result` with `publishedVersion=P` writes a build result at N, with its
   recipe and examples. It still checks that the registry has P.

Records that change: the draft (`source` at N, recipe phrases and `renderedAt`),
the checkout's `spec/` files (committed), readiness, and the build result. The
review rounds record changes only if question 1 says so. No version is published
next: P stays the published version.

If anything that ships changed (a phrase in the recipe workflow, say), the
content hash differs, and nothing here applies. The app needs the next version
and a round, as now, or a bump-only carry when only the version changed.

**What still holds:**

- #144: revise still refuses an outcome spec at N with no change plan and the
  record older, and the way out still writes the plan. Part 1's message is
  unchanged.
- Part 1: round, readiness and result still refuse a checkout whose
  `spec/app-spec.json` or newest outcome spec disagrees with the draft record.
- The round limit: no round is started, so none is counted. A changed hash still
  needs a real round.
- `version-exists` still blocks every other round of a published version.

## Open questions

1. How does the review of the published content count again?
   - (a) round recognises it. When `version-exists` is the dry run's only
     blocker, the version is the one recorded as published, and a recorded round
     is of this version and content hash, round answers with that round instead
     of refusing. readiness then counts it. The builder's steps stay round,
     readiness, result.
   - (b) readiness alone counts the published version's round when the version
     and content hash match it. round still refuses, and the skill says to skip
     round in this case.
   - (c) result takes the examples and recipe from the readiness of the
     published version when the content hash is unchanged, with no new
     readiness.
   - (d) No code change: bump to the next version and publish it. The existing
     bump-only carry takes the review over.
2. Should revise keep the draft record's `targetDir` when it is given another
   one?
   - (a) No change: the way out is revise in the build's own checkout, and the
     docs say so.
   - (b) A new argument says the given `targetDir` is only for this run, so the
     record keeps its own.
3. The issue's "Also" section: revise's copy of the outcome spec keeps the
   requester's name and the raw `currentProcess` text.
   - (a) A separate issue.
   - (b) Part of part 2.

## Consequences

To be written once the questions are answered.
