# 0017: A revised spec updates the built app through a change plan

## Status

Accepted. Asked for in
[#28](https://github.com/puddle-works/puddleworks-factory/issues/28) and built
in [PR #112](https://github.com/puddle-works/puddleworks-factory/pull/112),
merged on 2026-11-09.

## Context

Recorded in #28: a request's agreed spec can be revised to a version 2.
`/factory-build` only drafted from scratch, and re-drafting with
`overwrite=true` replaces the generated files, which would throw away the
finished code. The example was `obsidian-task-scan`, whose owner wanted two
things its v1 spec had left out of scope.

## Decision

- When a request already has a built app, `revise` writes the new spec and a
  change plan into the app's `spec/`: what changed between the versions, and
  which code, tests and workflow inputs that affects. It never writes code.
- The builder works from the plan on a `revise/NAME-vN` branch of the existing
  app, then goes through the same checks, review and publishing as a new build.
- A revision can also start on the build side: the builder proposes a change
  back to where the request lives, and the owner agrees it there (comment on
  #28).
- Revisions stay on `engine` `steps`
  ([PR #154](https://github.com/puddle-works/puddleworks-factory/pull/154)).

## Consequences

- `revise` needs the draft record from the swamp repo that built the app.
- A rerun that finishes a stopped revision can record the new version while
  `spec/app-spec.json` stays old
  ([#144](https://github.com/puddle-works/puddleworks-factory/issues/144),
  open).
