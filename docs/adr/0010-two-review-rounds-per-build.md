# 0010: At most two review rounds per build, publish included

## Status

Accepted. Built in
[PR #151](https://github.com/puddle-works/puddleworks-factory/pull/151), merged
on 2026-11-12. On the same day Mark set Stagecraft's `code-review` stage to two
reviews and chose that round 2 reviews only the diff since round 1 (ADR-002's
amendment and
[PR #152](https://github.com/puddle-works/puddleworks-factory/pull/152)).

## Context

Recorded in PR #151: builds went past two rounds because the limit covered only
the skill's review, fix and review loop in step 10. Nothing recorded the count.
Problems found while publishing, a late switch to public and every version bump
sent the build back to step 10 with a fresh count. `swamp-extension-checker`'s
first build ran four rounds this way. The first Stagecraft definition allowed
three reviews in all.

**Rationale not recorded** for choosing two, rather than another number.

## Decision

- Every review round starts with the `round` method, which records it per app,
  version and content hash. A round starts only when the work is committed and
  the publish dry run has nothing but the review left to fix.
- A build has two rounds, end to end, until it is published. A third needs the
  person's yes (`grant=true`), and each round after that needs its own yes. A
  new version in the middle of a build keeps the count.
- Round 2 reviews only what changed since round 1.
- A change that only bumps the version carries the last review over, with no
  round.
- Once round 2 is recorded, anything that ships is frozen until the change is
  undone or another round is granted.

## Consequences

- Builds stop running review after review, but a person must step in when two
  are not enough: Mark granted rounds 3 and 4 for the 2026.11.23.1 release
  ([PR #162](https://github.com/puddle-works/puddleworks-factory/pull/162)).
- A bypass with a hand-committed report was fixed in 2026.11.13.1
  ([#155](https://github.com/puddle-works/puddleworks-factory/issues/155)). Gaps
  that remain are in
  [#161](https://github.com/puddle-works/puddleworks-factory/issues/161).

## Questions

- Why two rounds per build?
