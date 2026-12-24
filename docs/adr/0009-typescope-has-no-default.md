# ADR 0009: typeScope, org, template and collective have no default, and an upgrade adds none of the builder's collectives

## Status

Proposed (2026-12-24), for Factory 2026.12.24.1, amended for 2026.12.24.2
(decision 2's second paragraph, decision 6 and the upgrade consequence), under
the owner's instruction of 24 December: "Published extensions should use the
users key rather than mine (except where I am the user) - rewrite them so that's
how they work". Accepted when the owner approves the release. It replaces
decision 3 of [ADR 0005](0005-our-collectives-per-instance.md).

## Context

`typeScope` is the collective an instance's apps are published under. It starts
each app's model type, manifest name and workflow name. Up to 2026.12.22.1 it
defaulted to `@puddleworks`, the owner's collective. Another team that left it
out got drafts named `@puddleworks/...`, and `swamp extension push` then refused
them, because they aren't members of `@puddleworks`. They found out only at
publish time.

ADR 0005 made `ourCollectives` default to none, but its upgrade gave every
instance made before 2026.12.09.1 `@puddleworks` and `@mesgme`, so those
instances still treated the owner's extensions as their own.

swamp accepts a model created or saved without a required global argument: it
checks only a value that is present, at create and at method run. An instance
saved without `typeScope` (`globalArguments: {}`) upgrades and runs every method
with `typeScope` undefined.

The packaged factory-build skill reads its settings from `factory-build.json`.
With no file it already stopped and asked for the organisation and collective,
but a file that left a key out took Puddleworks' value: `@puddleworks` as the
collective (passed to `swamp model create` as `typeScope`), `puddle-works` as
the organisation and `puddle-works/puddle-template` as the template. Step 4 then
ran `gh repo create puddle-works/NAME` from that template and granted the
`puddle-works` organisation's `SWAMP_API_KEY` and `SWAMP_SIGNIN_TOKEN` secrets
to it. The template is public, but it is Puddleworks' own: it names
`puddle-works` and `@puddleworks` throughout.

A model the skill made before stores `typeScope: "@puddleworks"` explicitly when
the collective came from that default, and keeps naming apps `@puddleworks/…`
after the file names another collective.

Separately, swamp keeps the data name `latest` for itself. The draft record is
stored under the bare app name, so an app named `latest` had every file rendered
into its checkout before swamp refused the record, leaving the checkout changed
with nothing recorded.

## Decision

1. **`typeScope` is required, with no default.** swamp accepts a model created
   or saved without `typeScope`, so every method checks it; swamp itself rejects
   a malformed value. Every method first checks it in the shared method wrapper
   and stops before it reads, writes or calls anything when it is missing or
   isn't `@name`. The message says how to add it to an existing model:
   `swamp model edit <model name>` and `typeScope: "@your-collective"` under
   `globalArguments`, or that line in the model's YAML file under `models/`; and
   `--global-arg 'typeScope=\@your-collective'` only for a new model. The draft
   renderer refuses too. Nothing falls back to `@puddleworks`.
2. **The 2026.12.09.1 upgrade gives an instance with no `ourCollectives` an
   empty list**, not `@puddleworks` and `@mesgme`. Its own `typeScope` is always
   ours, so it counts only that. The `PUDDLEWORKS_COLLECTIVES` constant is gone.

   2026.12.24.1 changed only that step, and swamp runs an upgrade step once, so
   an instance that had already gone through the old step kept
   `["@puddleworks", "@mesgme"]`. **The 2026.12.24.2 upgrade removes
   `ourCollectives` when it is exactly that list**, in that order, and keeps any
   other value, the same two in another order included. The exact list is what
   the old step wrote; a different one was chosen by the instance's owner. With
   the setting gone, swamp fills in its default, none.
3. **The skill's `org`, `template` and `collective` have no default.** A
   `factory-build.json` without one stops, naming it, for example:
   "factory-build.json has no collective: ask the user which collective they
   publish under and add "collective": "@COLLECTIVE" to factory-build.json
   (collective= in the arguments does for one run). There is no default."
   `template` is required rather than given a neutral default, because there is
   no neutral template: it must provide the `Makefile` targets and
   `contracts.ts` Factory's checks use, and Puddleworks' public one is
   Puddleworks-specific. `secrets` keeps its default list of names, which are
   now read from the user's own `org`. `engine` and `reviewers` keep theirs.
4. **The skill checks the model it uses.** Step 1 reads the model's `typeScope`
   and stops when it isn't the settings' `collective`, saying to run
   `swamp model edit` or fix `factory-build.json`.
5. **An app named `latest` is refused** with the reserved prefixes, before
   anything is rendered or written: by `render`, by `reuse`, and by `prefill`
   when the request's title makes that name (in any case, as swamp compares it;
   upper-case names already fail the slug rule).
6. **Version 2026.12.24.1**, with an upgrade entry for each behavior that
   changes no stored data. **Version 2026.12.24.2** adds the draft behavior's
   upgrade in decision 2 and a version-only entry for the web behavior.

## Consequences

- A team that installs Factory names its apps for its own collective from the
  first draft, or is told to set `typeScope` before anything is drafted.
- After upgrading, an existing instance that set `typeScope` works as before.
  One that relied on the default stops every method, before anything is read or
  written, with the message above until `typeScope` is added with
  `swamp model edit` or in its YAML file. The owner's instance adds
  `typeScope: "@puddleworks"` if it doesn't have it.
- An instance the skill made with the old default holds
  `typeScope: "@puddleworks"` and still works on its own. Through the skill it
  stops at step 1 once `factory-build.json` names another collective, until the
  model or the file is fixed. Used directly, outside the skill, it keeps naming
  apps `@puddleworks/…` until its owner edits it: Factory can't tell that value
  from the owner's own. Stored drafts, assessments and other records are kept
  and read as before.
- An instance made before 2026.12.09.1 that upgrades now counts only its own
  `typeScope` as ours, so `assess` gives a pack or workflow verdict for
  Puddleworks' extensions instead of sending it to a Puddleworks repository. One
  that already went through the old upgrade loses the `@puddleworks` and
  `@mesgme` it was given when it upgrades to 2026.12.24.2, and does the same. An
  owner who set exactly that list on purpose loses it too, because Factory can't
  tell it from the old upgrade's; they add it back with `swamp model edit`, and
  no later upgrade removes it. The owner's instance does this if it wants
  `@mesgme` as its own; `@puddleworks`, its `typeScope`, is ours either way.
- The factory-build skill passes `typeScope=$COLLECTIVE` to every
  `swamp model create`. A `factory-build.json` that names its org, template and
  collective works as before; one that leaves any out stops until it is added.
  The owner's adds `"org": "puddle-works"`,
  `"template":
  "puddle-works/puddle-template"` and
  `"collective": "@puddleworks"` if it lacks them.
- Factory's own CI scripts (`.github/scripts/sandbox-dry-run.sh` and
  `stagecraft-drive.sh`) create the draft behavior with
  `--global-arg 'typeScope=\@puddleworks'`, since their drafts are Puddleworks'
  own. Until 2026.12.24.8 they passed none, so from 2026.12.24.1 every CI run
  stopped at the sandbox dry run on render's typeScope refusal, and the
  Stagecraft drive's render refused for typeScope before it checked the branch.
  A package test checks that both scripts pass one, quoted so the shell keeps
  the backslash; unquoted, swamp would read `@puddleworks` as a file. Every
  draft create in the README and the skill, written as `model create` or
  `behavior create`, is checked for its typeScope too.
- No app repo is made in Puddleworks' organisation, from its template, or with
  its organisation's secrets unless the user names them.
- An app can't be named `latest`. No app could be recorded under that name
  before either, so no existing app is affected.
