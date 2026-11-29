# 0011: A release may ship with known review issues, recorded and tracked

## Status

Accepted for each release where it was used. Whether it is a standing rule is
not recorded.

## Context

**Rationale not recorded.** What is recorded is that Mark chose this, release by
release:

- 2026.11.06.1: three findings "Waived by the user for the 2026.11.06.1 publish"
  ([#97](https://github.com/puddle-works/puddleworks-factory/issues/97),
  [#98](https://github.com/puddle-works/puddleworks-factory/issues/98),
  [#99](https://github.com/puddle-works/puddleworks-factory/issues/99)).
- 2026.11.10.1: the third review round's `issue` verdict; "Mark chose to publish
  with it recorded"
  ([#144](https://github.com/puddle-works/puddleworks-factory/issues/144)).
- 2026.11.11.1 and 2026.11.12.1: an `issue` verdict each time, tracked in
  [#147](https://github.com/puddle-works/puddleworks-factory/issues/147), and
  smaller gaps in
  [#157](https://github.com/puddle-works/puddleworks-factory/issues/157).
- 2026.11.13.1: smaller gaps "Mark chose to track"
  ([#161](https://github.com/puddle-works/puddleworks-factory/issues/161)).

## Decision

When a review round records an `issue`, or smaller gaps, that are not fixed in
the release, Mark may choose to publish anyway. The verdict stays in the
committed review report, and the gap is tracked in a GitHub issue that names the
release and the review round that found it.

## Consequences

- Releases are not held up by every finding, and nothing found is lost.
- Open issues build up (#144, #147, #150, #157, #158 and #161 are open).
- In the apps Factory builds, readiness blocks any `issue` verdict. So far this
  choice has been made only for Factory's own releases, by Mark.

## Questions

- Is this a standing rule, and are there kinds of issue (security, say) that
  must never ship?
