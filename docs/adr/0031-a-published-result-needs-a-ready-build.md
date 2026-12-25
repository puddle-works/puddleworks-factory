# ADR 0031: a published result needs a ready build

## Status

Accepted (2026-12-25), for
[puddleworks-factory#235](https://github.com/puddle-works/puddleworks-factory/issues/235).
The manager took decision Y341 (a) for the owner under AUTO-REC; the owner can
still reverse it. It takes the issue's first question as yes, keeps its second
as settled, and answers its third (Q235-TIE) with option (a): result checks the
content itself, and readiness doesn't change. The review of that tie found that
a checkout at `buildRef` with uncommitted changes still passed; the manager took
decision Y344 (a) for the owner under AUTO-REC, so result refuses such a
checkout too (the owner can still reverse it with Y344 b). Numbered 0031 because
#233 holds 0030.

It ships in 2026.12.25.2, one release with ADRs 0024 to 0031 (Y345 a).

## Context

`result` with `publishedVersion` records the version on the build result and on
the review rounds, and Capture records that result against the request. It never
read whether readiness found the build ready. The confirm review of #225 part 2
showed the gap: after the way out of a publish, readiness reported
`ready: false` ("No review round is recorded for this content"), and `result`
with the published version still wrote a build result at the new spec version.
Capture would then record content no review round covers.

The only check of the version was ADR 0022's decision 1: the version readiness
checked since the latest render, or else the `version:` in the checkout's
manifest. A build no readiness check had seen could still be recorded as
published.

## Decision

1. `result` with `publishedVersion` V reads the latest readiness check of the
   build being recorded (the later request's, when one is being built). It
   refuses, and records nothing, when:
   - there is no check since the latest render or adoption;
   - the check is of another version than V;
   - the check isn't ready, naming its blockers (the first three, and how many
     more);
   - the check records no content hash.
2. The check must be of the content `buildRef` names (Q235-TIE a). `result` asks
   git, in the checkout readiness checked, for the commit `buildRef` resolves to
   and for HEAD, and refuses when `buildRef` names no commit there or another
   commit than HEAD. It then refuses when the checkout has changes that commit
   doesn't hold (Y344 a): edited, staged, deleted or untracked files, as
   `git status` lists them, and files git is told not to look at
   (`assume-unchanged` or `skip-worktree`, which `git ls-files -v` shows), since
   `git status` doesn't list an edit to those. A sparse checkout counts too,
   since git marks the files it leaves out `skip-worktree`. A git that fails to
   say is refused too, saying to run result again. What a reviewer writes there
   is allowed, as `round` allows it: `swamp-extension-review/` and the
   acceptance maps under `spec/`, where step 12 writes the after-publishing
   entries before committing them. `make publish` writes nothing in the
   checkout. Only then does it score the checkout with
   `swamp extension quality`, the run readiness takes its content hash from, and
   refuses when the hash isn't the one readiness recorded, or when the run fails
   (saying to run result again). The commit is checked first, so a wrong
   `buildRef` costs no quality run. git reads that checkout alone: it doesn't
   search a repo above it, and runs with only `PATH`, `HOME` and that limit in
   its environment, so `GIT_DIR`, `GIT_WORK_TREE` or other git settings in
   result's environment can't point it at another repo. The refusals don't
   repeat `buildRef`, which may hold a token.
3. The manifest-version fallback of ADR 0022's decision 1 goes: with no ready
   check, nothing says the published build was ready.
4. A result with no `publishedVersion` reads no readiness, asks git nothing and
   runs no quality check, as before. Step 13 still writes one with the pull
   request and nothing published when the user stops before publishing.
5. Each refusal says what to run, then "run this again. Nothing was recorded."

## Consequences

- A build readiness didn't pass can't be recorded as published, so Capture can't
  record it against a request. The republish case from #235 is refused, and the
  build result from the earlier publish stays.
- Every published result now needs readiness to have run on the build since its
  latest render. Step 12 of the skill runs it again with the pull request and
  the commit to publish; a builder who publishes without that check has to run
  it before recording the result.
- A checkout at the right commit with changes on top can't let a result through
  either, even changes that put back content readiness scored. Files git ignores
  aren't checked, as in `round`.
- A ready check of other content can't let a result through: a checkout moved or
  edited after readiness, or a `buildRef` for another commit, is refused.
- A published result runs `swamp extension quality` once more, in the checkout,
  and so needs swamp; offline it refuses, and running it again later is safe.
  Option (b), readiness recording its HEAD for result to match, was not taken:
  it would trust a record instead of the checkout as it is.
- After-publishing checks are read only from that ready check, since an older
  check can no longer get a version through.
- Tests record a ready check with `readyInHand`, and give result's git and
  quality run with `tied` or `tiedGit` (in `extensions/lib/target_testing.ts`),
  where they are about something else. The tie's own tests use git itself.
