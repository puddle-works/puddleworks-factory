# 0016: Each build plan is reviewed against the agreed spec, as advice

## Status

Accepted. Asked for in
[#86](https://github.com/puddle-works/puddleworks-factory/issues/86) and built
in [PR #109](https://github.com/puddle-works/puddleworks-factory/pull/109),
merged on 2026-11-09. With `engine` at `stagecraft`, Stagecraft's own
plan-review stage is also part of every build (ADR-002's amendment).

## Context

Recorded in #86: the skill writes a build plan and building starts from it, but
nothing checked that the plan meets the agreed outcome spec. A person had to
read both and judge.

**Rationale not recorded** for making the review advisory, so that a failed or
missing reviewer never blocks the build.

## Decision

- After the plan is written, a reviewer that didn't write it is given the plan
  and the spec, and asked whether the plan meets the spec and is a good plan.
- `planReview` records the verdict against the hash of the plan it reviewed. A
  new plan gets a fresh review; an older review stays with its own version.
- If the reviewer is unavailable, the review is recorded as pending or failed,
  and the build can still go ahead.
- The review is advisory: a person still decides whether to go ahead.

## Consequences

- A plan can be built without a passing review, so the person deciding to go
  ahead is the only check that it meets the spec.

## Questions

- Why is the plan review advice only, rather than a check that must pass?
