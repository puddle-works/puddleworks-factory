# ADR 0028: a contract for the builder profile, spec/factory.json

## Status

Accepted (2026-12-25), as the manager's AUTO-REC choices Y307 a and Y308 a on
[puddleworks-factory#232](https://github.com/puddle-works/puddleworks-factory/issues/232).
The owner can undo them with "Y307 b" or "Y308 b". The wiring follows the
manager's AUTO-REC choices Y336 a to Y339 a (2026-12-25), which the owner can
undo with "Y336 b" and so on. This records the contract and its wiring into
`render`, `extend`, readiness and the change plan.

It ships in 2026.12.25.2, one release with ADRs 0024 to 0031 (Y345 a).

## Context

#168 planned a profile of builder knowledge in each app repo,
`spec/factory.json`: what the extension is the home for, its methods, where new
code goes, what to reuse, its fixtures and its invariants. ADR 0010 deferred it.
Until it exists, a change plan names where new code goes and what to reuse by
hand.

#232 left two questions open:

1. Does the profile's `home` replace the `home` judgment `assess` takes as an
   input today, or only inform it?
2. Does the profile need a contract in `extensions/contracts/`, like the app
   spec?

## Decision

**The profile informs the builder (Y307 a).** `assess` keeps `home` as an input
and doesn't read the profile. The builder will judge a request against the
profile's `home` once the change plan reads the profile; `assess` takes `home`
as an input, as today.

**The profile has a contract (Y308 a)**, in the same style as the app spec and
the app definition: `puddleworks.dev/factory-profile/v1`, kind `FactoryProfile`,
a schema in `extensions/contracts/factory_profile_v1.ts` with
`parseFactoryProfile`, which gives the profile or plain-language problems, an
example in `docs/contracts/`, and `docs/contracts/factory-profile.md`.

The shape follows #168: `extension`, `home` (`for` and `never`), `methods`
(`name`, `model`, optional `workflow` and `recipe`, `readOnly`, `serves`),
`newMethods` (`model`, `workflow`, `tests`), `reuse`, `fixtures` and
`invariants`.

- It changes #168's sketch in five places. `home` is an object with `for` and
  `never` rather than one string. A method's `method` is `name`. `newMethods` is
  an object of three paths rather than one string. Each invariant is an object
  with an `id` and `text`, so tests can name it, rather than a string. `serves`
  holds request ids rather than request URLs: the outcome spec's `request.id`
  for the request the app was built for, and `requests[].id` in the app spec for
  a later one, never a folder name, since an older app's first request has no
  folder and folder names can escape characters of the id.

- It holds nothing `spec/app-spec.json` says, so the two can't disagree.
- Unknown fields are refused, not dropped, so a misspelt field or a copied app
  spec fact is a problem rather than silently lost.
- Every path must be inside the app repo: relative, never through `..`, with no
  drive letter, not the repo root itself, and no NUL, leading `-` or spaces at
  either end. The profile is read from a repo that may come from anywhere, and
  later checks open the paths it names or pass them to git.
- Method names and invariant ids are unique, since a change plan and its tests
  refer to them.

**`render` writes a starter (Y336 a).** Its one method serves the request of the
highest-version outcome spec in the checkout, which the skill copies there
before `render` runs; with none, it serves none. A profile already there is
kept. The builder completes the starter, and readiness checks it.

**A missing profile blocks only where the draft wrote one (Y337 a).** The draft
record's `files` says whether it did.

**`extend` writes a starter for an app with none, and its plan quotes only a
profile that was already there (Y338 a).** Extend lists a starter it writes in
the draft record, so readiness needs it from then on. A starter's values are
guesses until the builder completes them, so the plan lists them as unfinished
and says to complete the profile before planning, rather than plan from them.

**A method that writes a starter for an app nobody is extending is a follow-up
(Y339 a)**, tracked on its own issue. It is the `profile` method, decided in
[ADR 0034](0034-a-profile-method-for-an-app-nobody-is-extending.md).

## Consequences

- The contract can be reviewed and settled before any method depends on it.
- Every app `render` drafts now has a profile. Readiness blocks when the profile
  is wrong, such as a request missing from `serves` that the starter couldn't
  know, but it can't tell whether the builder completed it: an unfinished
  starter that is otherwise right passes. An older app gets one the first time
  `extend` changes it, or when the `profile` method is run on it (ADR 0034),
  with no mass migration.
- `assess` is unchanged (Y307 a): the builder judges `home` against the
  candidate's profile when it has one.
- Checks that need a checkout belong to readiness, not the contract. Readiness
  checks a profile that is in the checkout: every path it names is there,
  reached without a symlink (so it can't lead out of the repo), and a path
  ending in `/` is a folder. Every request of the app, each outcome spec's
  `request.id` and each id in the app spec's `requests`, is in some method's
  `serves`, and `serves` names no other. An outcome spec whose request can't be
  told, and a profile readiness can't read (a symlink, binary, over 512 KB or a
  folder), block too rather than being skipped. Each problem names
  `spec/factory.json` and blocks.
- A missing profile blocks only an app whose draft record lists
  `spec/factory.json` (Y337 a): `render` wrote one, so it being gone is a
  mistake. An app drafted before that passes, so no older app is newly blocked,
  and readiness's summary says `Builder profile: none`. A reuse build lists the
  profile as not applicable, since Factory didn't build that repo.
- A later change to the shape is a new version, `factory-profile/v2`, as with
  the other contracts.
