# ADR 0009: typeScope and collective have no default, and an upgrade adds none of the builder's collectives

## Status

Proposed (2026-12-24), for Factory 2026.12.24.1, under Mark's instruction of 24
December: "Published extensions should use the users key rather than mine
(except where I am the user) - rewrite them so that's how they work". Accepted
when Mark approves the release. It replaces decision 3 of
[ADR 0005](0005-our-collectives-per-instance.md).

## Context

`typeScope` is the collective an instance's apps are published under. It starts
each app's model type, manifest name and workflow name. Up to 2026.12.22.1 it
defaulted to `@puddleworks`, Mark's collective. Another team that left it out
got drafts named `@puddleworks/...`, and `swamp extension push` then refused
them, because they aren't members of `@puddleworks`. They found out only at
publish time.

ADR 0005 made `ourCollectives` default to none, but its upgrade gave every
instance made before 2026.12.09.1 `@puddleworks` and `@mesgme`, so those
instances still treated Mark's extensions as their own.

The packaged factory-build skill reads its settings from `factory-build.json`.
With no file it already stopped and asked for the organisation and collective,
but a file that left `collective` out took `@puddleworks`, and the skill passes
it to `swamp model create` as `typeScope`.

Separately, swamp keeps the data name `latest` for itself. The draft record is
stored under the bare app name, so an app named `latest` had every file rendered
into its checkout before swamp refused the record, leaving the checkout changed
with nothing recorded.

## Decision

1. **`typeScope` is required, with no default.** swamp refuses an instance's
   settings without it, with a message saying what to set:
   `--global-arg 'typeScope=\@your-collective'` when creating the model, or
   `typeScope` in an existing model's global arguments. If a method is reached
   anyway, `assess` and `render` stop with the same message before writing
   anything, and the draft renderer refuses too. Nothing falls back to
   `@puddleworks`.
2. **The 2026.12.09.1 upgrade gives an instance with no `ourCollectives` an
   empty list**, not `@puddleworks` and `@mesgme`. Its own `typeScope` is always
   ours, so it counts only that. The `PUDDLEWORKS_COLLECTIVES` constant is gone.
3. **The skill's `collective` has no default.** A `factory-build.json` without
   it stops with: "factory-build.json has no collective: ask the user which
   collective they publish under and add "collective": "@COLLECTIVE" to
   factory-build.json (collective= in the arguments does for one run). There is
   no default." The other settings keep their defaults.
4. **An app named `latest` is refused** with the reserved prefixes, before
   anything is rendered or written (in any case, as swamp compares it;
   upper-case names already fail the slug rule).
5. **Version 2026.12.24.1**, with an upgrade entry for each behavior that
   changes no stored data.

## Consequences

- A team that installs Factory names its apps for its own collective from the
  first draft, or is told to set `typeScope` before anything is drafted.
- After upgrading, an existing instance that set `typeScope` works as before.
  One that relied on the default stops every method with the message above until
  `typeScope` is added to its definition. Mark's instance adds
  `typeScope=\@puddleworks` if it doesn't have it. Stored drafts, assessments
  and other records are kept and read as before.
- An instance made before 2026.12.09.1 that upgrades now counts only its own
  `typeScope` as ours, so `assess` gives a pack or workflow verdict for
  Puddleworks' extensions instead of sending it to a Puddleworks repository. One
  that already went through the old upgrade keeps the `@puddleworks` and
  `@mesgme` it was given, and can remove them from its definition. Mark's
  instance lists them in `ourCollectives` if it wants them.
- The factory-build skill passes `typeScope=$COLLECTIVE` to every
  `swamp model create`. A `factory-build.json` that names its collective works
  as before; one that doesn't stops until `"collective"` is added. Mark's adds
  `"collective": "@puddleworks"` if it lacks it.
- The `org`, `template` and `secrets` defaults are still Puddleworks' values
  when a `factory-build.json` leaves them out. They name a GitHub organisation,
  a template repo and secret names, not a collective, and aren't changed here.
- An app can't be named `latest`. No app could be recorded under that name
  before either, so no existing app is affected.
