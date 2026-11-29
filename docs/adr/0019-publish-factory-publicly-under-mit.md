# 0019: Factory itself is published publicly, under MIT, in the @puddleworks collective

## Status

Accepted. Done in
[PR #20](https://github.com/puddle-works/puddleworks-factory/pull/20), merged on
2026-10-23, for version 2026.10.23.1.

## Context

**Rationale not recorded.** PR #20 records what changed, not why:

- The package moved from `@mesgme/puddleworks-factory` to
  `@puddleworks/puddleworks-factory`. It had never been published under either
  name.
- `visibility: private` was dropped, so the package is public, which is the
  registry's default.
- An MIT `LICENSE` was added, with `license: MIT` in the manifest.

ADR-001 had already planned three separate packages, at first under `@mesgme/`.
ADR-002 later relies on Factory staying MIT: it copies no AGPL Stagecraft
source, only a definition written against Stagecraft's published types.

## Decision

Factory is published publicly on the swamp registry as
`@puddleworks/puddleworks-factory`, under the MIT licence, from the public
GitHub repo `puddle-works/puddleworks-factory`.

## Consequences

- Anyone can install it, so the skill and README must work outside Puddleworks
  ([0015](0015-the-skill-works-outside-puddleworks.md)) and must not name
  Puddleworks' other tools.
- Its repo and issues are public, so issues avoid repeating private details
  (#145 leaves out the address it found for that reason).
- A public repo lets the registry verify it, which an A grade needs
  ([0014](0014-every-client-quality-factor.md)).

## Questions

- Why publish Factory publicly, under MIT, and in `@puddleworks` rather than
  `@mesgme`?
