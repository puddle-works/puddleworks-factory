# 0012: build-result/v2 carries the published recipe, and the request's owner tests the router

## Status

Accepted. Decided by Mark for
[#78](https://github.com/puddle-works/puddleworks-factory/issues/78) and
puddle-works/puddleworks-capture#27. The contract is
[PR #139](https://github.com/puddle-works/puddleworks-factory/pull/139) and the
writer [PR #140](https://github.com/puddle-works/puddleworks-factory/pull/140),
both merged on 2026-11-10. See
[build-result-v2.md](../contracts/build-result-v2.md).

## Context

In `build-result/v1`, the builder reported for each example phrase whether it
reached the app through puddlerouter (`examples[].recipeId` and `router`). The
v2 contract records one reason for carrying the recipe: so the tool the spec
came from can compare the recipe's phrases and empty answer with the agreed
spec, exactly.

**Rationale not recorded** for why the router test moves from the builder to the
request's outcome owner, and for why the empty answer must match `whenEmpty`
exactly rather than loosely.

## Decision

Mark decided:

- The request's outcome owner runs the router test, on their own desk, and
  records it where the request lives (in Capture, `record_router_test`). A
  builder doesn't report router evidence.
- The recipe's empty answer must match the agreed `whenEmpty` exactly, and a
  blank one is refused.
- This is a new contract version, `build-result/v2`, which carries the published
  `recipe` (`id`, `phrases`, `empty`) and drops v1's router fields.
- A reused recipe may name the request it was first written for, and still
  release another request (option (a) on capture#27, recorded in
  [PR #111](https://github.com/puddle-works/puddleworks-factory/pull/111)).

## Consequences

- Readiness blocks a recipe with no empty answer.
- A spec whose `whenEmpty` describes the answer instead of giving its text can
  never match, so its request stays at Building. This held up Capture requests
  #28 and #74
  ([#150](https://github.com/puddle-works/puddleworks-factory/issues/150),
  [#158](https://github.com/puddle-works/puddleworks-factory/issues/158)).
- A build result carries one recipe, so an app answered by two recipes can't
  report both (#150).

## Questions

- Why does the request's owner, not the builder, run the router test, and why
  must the empty answer match `whenEmpty` exactly?
