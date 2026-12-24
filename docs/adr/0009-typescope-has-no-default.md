# ADR 0009: typeScope has no default, and an upgrade adds none of the builder's collectives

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
3. **Version 2026.12.24.1**, with an upgrade entry for each behavior that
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
- The factory-build skill already passes `typeScope=$COLLECTIVE` to every
  `swamp model create`, so builds through the skill are unchanged.
