# 0013: Factory writes only into the approved app checkout

## Status

Accepted. Planned in the
[quality and gates plan](../factory-quality-and-gates-plan.md) as
[#48](https://github.com/puddle-works/puddleworks-factory/issues/48), and built
in [PR #132](https://github.com/puddle-works/puddleworks-factory/pull/132),
merged on 2026-11-09.

## Context

The plan's goal says a build must stay within its approved target repository and
scope. `render` checked only that the target had a `.swamp.yaml`, so it could
not tell the intended app from the Factory's own checkout. The plan also asks
that Factory maintenance be separately authorised work, and that Factory not
claim restrictions it cannot enforce.

## Decision

- Before writing anything, `render` refuses a path that is relative or goes
  through a symlink or `..`, a folder inside a checkout, a checkout whose origin
  is not the approved `repository`, the Factory's own repo or checkout, the
  wrong branch, and any draft file that is a symlink.
- `visibility` and `readiness` run the same checks on the checkout they read,
  against the repository the draft was rendered for.
- The README says plainly that these checks bind Factory's own methods, not the
  agent that drives a build: its own edits, `git` and `gh` commands run with
  whatever its tools allow.

## Consequences

- The builder must run the agent with its tools limited to the app's checkout.
  That limit is documented, not enforced.
- The reuse path writes through skill steps, not a Factory method, so its
  targets are not checked in code.
