# 0005: One run from spec to published extension, with visibility decided last

## Status

Accepted. Asked for in
[#31](https://github.com/puddle-works/puddleworks-factory/issues/31) and built
in [PR #33](https://github.com/puddle-works/puddleworks-factory/pull/33) (merged
2026-10-26).
[PR #59](https://github.com/puddle-works/puddleworks-factory/pull/59) (merged
2026-10-30) made the visibility question always asked.
[0007](0007-check-every-build-as-public.md) later changed what "private" means
for the checks.

## Context

Recorded in #31:

- `factory-build` stopped at a skeleton and a build plan. Someone pasted the
  plan into an agent and carried on by hand.
- Visibility was picked at the start of a build and never looked at again.
- Nothing ran `swamp extension push`.

PR #59 records why the question had to be asked every time: locally,
`swamp extension quality` marks the verified-repository factor as provisional,
so every finished app scored 87%, failed the visibility check's 100% quality
rule, and was never offered Public.

## Decision

- One `/factory-build` run takes an agreed spec to a published extension, in
  about an hour, through checks that must pass.
- A new app repo and its draft start private, "so nothing leaks while it is in
  progress".
- At the end, a Factory method checks what is there and recommends public or
  private, "so the answer is the same every time". The skill shows the
  recommendation and always asks, offering both choices; when Public is blocked,
  it says which checks block it.
- The quality check passes when either the local score or the score with the
  registry's provisional points is 100%.
- Pushing is an outward step, so the person confirms it either way.
- The build result records the published package, version and visibility.

## Consequences

- Visibility has its own method and workflow, and its record is read again by
  readiness.
- Publishing is part of the run, so every build needs the person present at its
  end.
- Since 0007, choosing Private no longer lowers the bar: every build must pass
  the checks that guard a public release.
