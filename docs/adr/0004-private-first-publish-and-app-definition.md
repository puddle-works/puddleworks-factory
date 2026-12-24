# ADR 0004: Push every package private first, and ship an app definition

## Status

Accepted (2026-12-03). Decided by the owner in the Puddleworks manager thread
(their answers DQ3 and DQ6, and Q1 to Q3 of the Factory handover, all option a).
Follows
[Distribution's ADR 0004](https://github.com/puddle-works/puddleworks-distribution/blob/main/docs/adr/0004-registry-and-desk-distribution.md).
Decision 4 is replaced by [ADR 0008](0008-public-on-one-yes.md) (2026-12-22): a
new extension goes public on one yes, asked before its first push. New ADRs use
the `NNNN-title.md` name; the earlier ones keep `ADR-00N-`.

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
  this too (the owner's answer FUP a, 2026-12-04): its visibility stage keeps
  the manifest private whatever the choice, its release stage always pushes
  private, and a new `publication` stage carries out a public decision through
  the `publication` workflow, only with the name of the person who said yes, and
  needs the registry to answer 200. `@swamp/stagecraft` itself is unchanged.
- Readiness now starts swamp to load the type for every app, not only apps with
  a recipe.

## Amendment (2026-12-04): a later version of a public package

Decision 4 holds for a new package and for one that is private. It can't hold
for a package that is already public: swamp's publishing reference says the
registry answers a private push of one with a conflict, and the client ends a
push that asked for private and was not confirmed private in an error. A push
never changes a package's visibility either, so nothing is gained by trying.
This rests on the reference and the client's code: it was not seen on a real
push.

So a later version of a package that is already public (a revision, or another
request's change, of a public app) is pushed with public intent:

- The skill reads `swamp extension visibility <package> --json` before it asks
  about visibility. On `public` it tells the person, before the review rounds,
  that this version is public the moment it is pushed and that private is not on
  offer, and the manifest and `ci.yml` say `visibility: public` from then on. It
  has to be then: the review is bound to the content hash, and the manifest's
  visibility is part of it.
- The push is `make publish VISIBILITY=public`. `publication` then runs with the
  public decision and the name of the person who approved publishing; it sets
  nothing and checks the registry from outside.
- The Stagecraft definition records what the registry said as
  `package-visibility`. Only when that says public do its gates take a manifest
  that says public and a release pushed public, by a new exit,
  `released-public`, which goes to `record`. Without it every gate is as before.

Nothing is public sooner than a person agreed to: the package already was, and
the person is told before they approve the version.
