# 0004: Each app is drafted into its own repository

## Status

Accepted. Asked for in
[#25](https://github.com/puddle-works/puddleworks-factory/issues/25) and
[#24](https://github.com/puddle-works/puddleworks-factory/issues/24), and built
in [PR #32](https://github.com/puddle-works/puddleworks-factory/pull/32), merged
on 2026-10-26.

## Context

Factory used to write each app into a `puddles/<name>/` folder of the
`puddle-works/puddleworks-apps` monorepo. That repo is private, and its own ADR
4 (one repository per app) retires it.

The issue gives the reasons recorded at the time:

- The swamp registry can't verify a `repository:` link that points at a private
  repo, so a public package kept there tops out at 12 of 14 on the quality score
  (puddle-works/puddleworks-apps#49).
- Every drafted app had to be moved by hand before it could be published
  publicly.
- The drafted manifest had no `license:` and no `repository:`, and no `LICENSE`
  file was written, so an app could not be published as generated.

## Decision

- `render` writes into the root of a checkout of the app's own swamp repo,
  `ORG/NAME`, made from the template repo. There is no `puddles/<name>/` folder:
  `manifest.yaml`, `README.md` and `LICENSE` sit at the root.
- The build workflow takes a `repository` input, and the manifest gets
  `repository:`, `license: MIT` and `LICENSE` in `additionalFiles`. A `LICENSE`
  the repo already has is kept.
- Making the repo is an outward step, so the skill asks before it creates it.
- The new repo starts private (see
  [0005](0005-one-run-to-publish-visibility-last.md)).

## Consequences

- There is one repo, with its own CI, per app.
- Creating a repo needs the person's yes at every build that makes one.
- Later checks build on this: Factory's methods refuse to write anywhere but the
  approved app checkout
  ([0013](0013-confine-factory-writes-to-the-app-checkout.md)).
