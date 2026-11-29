# 0008: Check for an existing extension before building anything

## Status

Accepted. Decided in
[#41](https://github.com/puddle-works/puddleworks-factory/issues/41) and
[#55](https://github.com/puddle-works/puddleworks-factory/issues/55), and built
in [PR #110](https://github.com/puddle-works/puddleworks-factory/pull/110) and
[PR #111](https://github.com/puddle-works/puddleworks-factory/pull/111), merged
on 2026-11-09. Both issues are still open: the reuse path itself is skill
instructions, not Factory methods.

## Context

Recorded in #41: `/factory-build` always made a new app, and only searched for
existing extensions while planning the code, after the repo already existed.
"When an extension already fits, that is an hour of building and a new package
for something one recipe could have done."

Recorded in #55: the person asking doesn't know or care about recipes or swamp
extensions. Working out whether a request needs a recipe, a new method or a
whole app is the builder's job, so it belongs in Factory, not in the outcome
spec.

## Decision

- An `assess` method and workflow run first, before the app spec is prefilled
  and before any repo is made. The stage is read-only.
- An existing method is an exact fit only when it does the whole job, every
  input and setting maps onto it, and its output can be shown as text. A recipe
  also needs the method to be read-only.
- Each candidate is recorded as ours (`@puddleworks`, `@mesgme`) or external.
  Our own exact fit wins over an external one.
- Assess also checks whether a recipe already answers every agreed phrase. If
  one does, the verdict is `done` and nothing is built.
- The verdicts are a recipe or a scheduled workflow on an existing method (in
  our extension, or elsewhere), `done`, or `build-functionality`, which builds
  an app as before.
- Factory shows the verdict and asks before acting on it: "Choosing someone
  else's extension over a new build is the user's call."

## Consequences

- Where a recipe or workflow then goes is
  [0009](0009-where-recipes-and-workflows-go.md).
- On the reuse path, `visibility`, `round`, `readiness` and `result` refuse,
  because there is no draft
  ([#158](https://github.com/puddle-works/puddleworks-factory/issues/158)). The
  builder writes that build result by hand.
