# 0007: Every build is checked as if it will be public

## Status

Accepted. Asked for by Mark in
[#145](https://github.com/puddle-works/puddleworks-factory/issues/145), where he
settled its four open decisions, and built in
[PR #149](https://github.com/puddle-works/puddleworks-factory/pull/149), merged
on 2026-11-12.

## Context

Recorded in #145:

- A private repo can be made public later with one `gh repo edit`, and its git
  history goes with it. So choosing Private should not lower the bar.
- Email addresses were found by the visibility scan but never blocked: they only
  pushed the recommendation towards Private.
- Readiness held only a public manifest to the required checks, so a private app
  with a failed `secrets` check could still be published.
- Addresses reached app repos through the copied outcome spec, the app spec's
  `recordedBy`, and commit authors and trailers.

## Decision

- Readiness blocks on any failed required visibility check, whatever the
  manifest's visibility. The person still chooses Public or Private.
- A new required `emails` check fails on any address outside the allow list, in
  every file, tests included, and in the author, committer and `Co-authored-by:`
  of each commit not yet on origin's main. Allowed, as Mark settled:
  documentation domains (`example.com`, `.example`, `.invalid`, `.test` and the
  like), no-reply addresses, and an explicit list of coding tools' co-author
  addresses.
- Home folder paths, internal host names and private IP addresses also become
  required failures, with no exemption for test code (Mark: "yes, they block").
- The outcome spec is copied into the app with every person's email blank. The
  app spec's `specification.recordedBy` holds a name, not an email (Mark's
  decision 2). The field keeps its shape, so the contract stays `app-spec/v1`.
- The git history of apps that are already public is not rewritten. Mark
  considered it and decided against it, because the address is already public
  elsewhere.

## Consequences

- Apps built before this fail the `emails` check until their `spec/` files are
  fixed.
- Builders set the app repo's `user.email` to their GitHub no-reply address
  before the first commit.
- An app spec with a name in `recordedBy` is refused by Factory 2026.11.11.1 and
  older.
