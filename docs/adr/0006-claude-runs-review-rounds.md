# ADR 0006: The builder's agent runs up to eight review rounds without asking

## Status

Proposed (2026-12-09), for
[puddleworks-factory#181](https://github.com/puddle-works/puddleworks-factory/issues/181),
which the owner raised. Accepted when the owner merges its pull request. Amends
[ADR-002](ADR-002-stagecraft-runs-the-stages.md).

## Context

A Factory build had at most two adversarial review rounds. Step 10 of the
factory-build skill asked the builder before each round, a hook in
`.claude/settings.json` asked again whenever a review agent started, and a third
round needed `grant=true` and, under Stagecraft, a cycle override. The owner
wants Claude to own the review loop: run the rounds, fix what they find, and ask
the builder only to publish.

## Decision

1. **A build has up to eight review rounds** (`ROUND_LIMIT` in
   `extensions/lib/rounds.ts`), counted as before: per build, across versions,
   until a publish.
2. **The builder's agent runs them without asking.** Step 10 says it decides
   when the work is ready, and the builder is asked only to publish, never to
   merge. The review-round hook is removed from this repo's
   `.claude/settings.json`.
3. **A ninth round still needs the builder's yes**, as `grant=true` to the round
   workflow and, under Stagecraft, a cycle override for `code-review`.
4. **Stagecraft mirrors the limit**: `code-review`'s `maxCycles` and the round
   gate are 8.

## Consequences

- A build no longer stops to ask between rounds, so it finishes sooner and the
  builder sees only the publish decision.
- A build can spend up to eight fresh reviewer agents before a person is asked.
- What ships is frozen after round 8, not round 2: a change after round 2 now
  starts another round instead of blocking readiness.
- builder-workbench's QUICKSTART.md and its own copy of the hook change in that
  repo.
