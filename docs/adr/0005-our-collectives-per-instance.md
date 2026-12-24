# ADR 0005: Each instance says which collectives are its own

## Status

Proposed (2026-12-09), for
[puddleworks-factory#186](https://github.com/puddle-works/puddleworks-factory/issues/186),
from the 9 Dec 2026 architecture review. Accepted when the owner merges its pull
request.

Decision 3 is replaced by [ADR 0009](0009-typescope-has-no-default.md): from
2026.12.24.1 the upgrade gives an instance with no `ourCollectives` an empty
list, and from 2026.12.24.2 an instance that the old upgrade gave exactly
`@puddleworks` and `@mesgme` loses them when it upgrades (ADR 0009, decision 2).

## Context

`assess` decides whether an extension that already does the job is "ours" or
someone else's. Ours means the verdict is to write the recipe or workflow in
that extension's own repo (`recipe-in-our-extension`,
`workflow-in-our-extension`), and `extend` accepts it as one to change. Someone
else's means a recipe in a pack (`recipe-in-pack`) or a workflow app.

Ours was `@puddleworks`, `@mesgme` and the model's `typeScope`, for every team.
A team whose collective is `@acme` was told to open a pull request in a
Puddleworks repository it can't push to, when `recipe-in-pack` is the route that
works for it.

## Decision

1. **A model setting, `ourCollectives`, lists the collectives besides
   `typeScope` whose extensions are ours.** It defaults to none, so a new
   instance counts only its own `typeScope`. Puddleworks' own instance sets
   `@puddleworks` and `@mesgme`.
2. **`typeScope` is always ours.** The apps an instance builds are published
   under it, and the skill extends them as `$COLLECTIVE/NAME`.
3. **An upgrade keeps existing instances as they were.** The draft behavior's
   2026.12.09.1 upgrade gives an instance with no `ourCollectives`
   `@puddleworks` and `@mesgme`, so its verdicts don't change.

## Consequences

- Another team's first verdict no longer sends it to a Puddleworks repository.
- A team that installed Factory before this kept `@puddleworks` and `@mesgme` as
  its own until 2026.12.24.2, whose upgrade removes exactly that list (ADR 0009,
  decision 2). An instance that set another list keeps it.
- An instance that records no `typeVersion` isn't upgraded by swamp, so it gets
  the new default, its `typeScope` alone.
- puddlerouter's default allowlist (`@swamp/*`, `@mesgme/*`, `@webframp/*`,
  `@puddleworks/*`) is a separate list, about which extensions a recipe may
  call, and doesn't change.
