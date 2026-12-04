# ADR 0004: Push every package private first, and ship an app definition

## Status

Accepted (2026-12-03). Decided by Mark in the Puddleworks manager thread (his
answers DQ3 and DQ6, and Q1 to Q3 of the Factory handover, all option a).
Follows
[Distribution's ADR 0004](https://github.com/puddle-works/puddleworks-distribution/blob/main/docs/adr/0004-registry-and-desk-distribution.md).
New ADRs use the `NNNN-title.md` name; the earlier ones keep `ADR-00N-`.

## Context

Distribution's ADR 0004 moves delivery to the registry and each person's desk. A
builder sets an app up on a desk once, so the desk needs to know which settings
the app has and which are secret. Until now only the app's README said so.

Factory also used to write the chosen visibility into the manifest and push with
it. A package pushed public can never go private, a later push doesn't change
visibility, and the public decision belongs to the outcome owner, often after
they have tried the published version. swamp now has
`swamp extension visibility <name> --set public`, checked on 2026-12-03.

## Decision

1. **Every build writes an app definition.** `render` writes
   `NAME.app-definition.json` (`puddleworks.dev/app-definition/v1`) at the app
   repo's root, from the spec's settings, and lists it in the manifest's
   `additionalFiles`. Every build gets one, because Factory builds from an app
   spec, which has no `kind`; an app with no settings gets `settings: []`.
   Factory keeps its own copy of the contract and tests it against
   Distribution's example (ADR-001).
2. **Readiness checks it against the type.** It blocks publishing when the file
   is missing, isn't shipped, is for another package, or disagrees with the
   type's global arguments as swamp loads them, the same check Distribution's
   deploy makes.
3. **The build result points to it.** build-result/v2 gains an optional
   `appDefinition`, the file name, and `result` writes a copy beside its `out`.
4. **The first push is always private.** The manifest stays
   `visibility: private`. The new `publication` method and workflow carry out
   the decision afterwards: for public, only with `approvedBy` naming the person
   who said yes, it runs `swamp extension visibility --set public --yes`. Either
   way it asks the registry API with no login, expecting 200 for public and 404
   for private, and flags a package public without a public decision.

## Consequences

- A desk can set an app up from the pulled package alone.
- Nothing is public until a named person says yes, after the push.
- Capture ignores `appDefinition`, an optional field it doesn't know.
- A public app's GitHub repo is private at its first push, so the registry can't
  award `repository-verified` then; its grade may stay B until it rescores. Not
  yet checked.
- Factory's Stagecraft definition (`docs/stagecraft/factory-build.yaml`) follows
  this too (Mark's answer FUP a, 2026-12-04): its visibility stage keeps the
  manifest private whatever the choice, its release stage always pushes private,
  and a new `publication` stage carries out a public decision through the
  `publication` workflow, only with the name of the person who said yes, and
  needs the registry to answer 200. `@swamp/stagecraft` itself is unchanged.
- Readiness now starts swamp to load the type for every app, not only apps with
  a recipe.
