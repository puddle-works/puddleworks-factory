# 0014: Every quality factor that can be checked before publishing must be earned

## Status

Accepted. Findings for
[#49](https://github.com/puddle-works/puddleworks-factory/issues/49) are in
[quality-gate.md](../quality-gate.md); built in
[PR #133](https://github.com/puddle-works/puddleworks-factory/pull/133), merged
on 2026-11-09.

## Context

The [quality and gates plan](../factory-quality-and-gates-plan.md) sets the
goal: take an agreed spec to an extension that meets the current requirements
for an A grade on the registry. Recorded in quality-gate.md:

- The grade is a percentage of 16 points; A is 90% and up.
- 14 points can be proved before publishing. The other 2, a verified public
  repository, are decided only by the registry, so the best local result is 14
  of 16, 87%, grade B.
- A freshly rendered draft failed the format gate.

## Decision

- Factory's own CI fails unless every client factor is earned and no gate fails.
- `render` writes code laid out as `deno fmt` lays it out, so a fresh draft
  scores 14 of 14 client points.
- New drafts pin puddle-tooling `v0.2.3`, whose publish script also stops unless
  every client factor is earned.
- No separate review extension is built: the only one in the registry bridges
  into `@swamp/software-factory`, which ADR-002 ruled out.

## Consequences

- A private app in a private repo gets a B at best, unless Swamp Club marks the
  collective for private source hosting.
- The registry's grade is known only after a publish, so Factory never claims
  one before.
