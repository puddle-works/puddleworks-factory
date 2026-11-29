# 0006: A fresh agent reviews each build, and a readiness check comes before publishing

## Status

Accepted. Asked for in
[#34](https://github.com/puddle-works/puddleworks-factory/issues/34) and built
in [PR #35](https://github.com/puddle-works/puddleworks-factory/pull/35), merged
on 2026-10-26. Tightened by
[#50](https://github.com/puddle-works/puddleworks-factory/issues/50)
([PR #136](https://github.com/puddle-works/puddleworks-factory/pull/136)).

## Context

Recorded in #34: `/factory-build` already had checks that must pass, but the
adversarial review was done by the agent that built the code, and the publish
confirmation asked the person to say yes without one place that showed what they
were saying yes to.

## Decision

- Before the pull request, a fresh agent that has not seen the build reviews the
  app repo against the spec. It reads only the spec and the repo, writes the
  review report bound to the content hash, maps each acceptance criterion to the
  tests that check it (or to a stated manual check) in `spec/acceptance.json`,
  and changes no code. The builder fixes what it finds.
- A `readiness` method and workflow record what blocks publishing and write a
  one-screen summary: package, version, visibility, review verdicts, criteria
  and their tests, pull request and commit.
- The skill puts the summary in the pull request and shows it at the publish
  confirmation.
- Since #50, readiness scores and tests the checkout itself and accepts the
  review only for the content as it is now, instead of taking the builder's
  word.

## Consequences

- Any change after a review needs another review, which costs time; the number
  of rounds is limited by [0010](0010-two-review-rounds-per-build.md).
- Locally the agent and the person run as one user, so Factory cannot prove that
  a reviewer was independent or that a person gave an approval. ADR-002 and the
  [quality and gates plan](../factory-quality-and-gates-plan.md) say so.
