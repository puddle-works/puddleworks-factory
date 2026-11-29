# 0020: Stagecraft is used only when the engine setting asks for it

## Status

Accepted. Built in
[PR #154](https://github.com/puddle-works/puddleworks-factory/pull/154), merged
on 2026-11-12, and released from 2026.11.12.1.

## Context

ADR-002 chose `@swamp/stagecraft` to run Factory's stages, and expected the
skill to become a Stagecraft driver. PR #154 added that, but behind a new
setting, with the skill's own steps kept as the default.

**Rationale not recorded** for keeping `steps` as the default, or for what
should happen before `stagecraft` becomes the default. The portfolio registry's
next milestone for Factory is a timed Stagecraft run on 2026.11.23.1.

## Decision

- The skill's `engine` setting is `steps` by default: the skill's own steps keep
  the order, and Stagecraft is not needed.
- With `engine` at `stagecraft`, the skill pulls `@swamp/stagecraft`, installs
  the definition this package ships (`docs/stagecraft/factory-build.yaml`), and
  drives one Stagecraft work item through its 20 stages.
- Revisions stay on `steps`.
- Factory's own review count wins if it and Stagecraft's disagree.

## Consequences

- Both ways of running a build must be kept working and documented.
- CI drives a real Stagecraft work item on the definition
  ([PR #153](https://github.com/puddle-works/puddleworks-factory/pull/153)).
- The first real build on `stagecraft`, Capture request #74, finished only by
  working around gaps in the definition and the reuse path
  ([#158](https://github.com/puddle-works/puddleworks-factory/issues/158),
  open).

## Questions

- Why does `steps` stay the default, and what must the timed Stagecraft run show
  before `stagecraft` becomes the default?
