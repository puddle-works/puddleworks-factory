# ADR 0036: the outcome spec says which factory builds it

## Status

Decided by the owner's answers BUILD-TARGET (a) and Y1588 (a), 29 Dec 2026. For
BUILD-TARGET the owner wrote "BUILD-TARGETa - keep in mind that the existing
extension may not yet have a factory"; Y1588 (a) came through the owner's "Rec".
Capture adds an optional field to the agreed spec, and Factory reads it to route
the build. Capture adds the field in its own repository; this records Factory's
side. How Factory knows which extensions have a factory of their own follows
Y1588 (a). It ships in 2026.12.29.1.

## Context

The owner plans a factory of its own for each existing extension, with this
Factory, the main Factory, kept for new work. Nothing recorded whether a request
was for a new extension or an update to a published one. Upgrades were marked
only by habit: a title prefix, a description naming the extension, and the
extension listed in `recipe.candidateExtensions`. That field also lists
dependencies a build reuses, and Factory drops it when it reads the spec.

No extension has a factory of its own yet. At first nothing said how Factory
would know that one has, so every update was treated as having none. Y1588 asked
how Factory should know: a list Factory keeps (a), a marker in the extension's
repo (b), a field Capture records (c), or no change (d). The owner chose (a).

## Decision

**Factory's copy of `outcome-spec/v1` gains an optional
`specification.change`**: `{"kind": "new"}`, or
`{"kind": "update", "extension": "@<scope>/<name>"}`. It is a v1 change, since
the field is optional. A missing field means unknown, not new, so a spec agreed
before it keeps today's behaviour. A `kind` other than `new` or `update`, or an
update without an extension name, is refused, since it would route the build
wrongly. `agreement.specHash` covers the field, as it covers every field of the
specification.

**A new extension, and a spec that doesn't say, go to the main Factory.** An
update goes to the extension's own factory.

**Factory keeps the list of extensions with a factory of their own (Y1588 a).**
The draft model's `ownFactories` setting, like `ourCollectives`, lists each such
extension once with `at`, where its factory lives: a repo's or an Amp project's
https URL. It starts empty, and the spec doesn't change. An update to a listed
extension is handed to its factory, and Factory names the place instead of
building: `prefill` warns and records it as `route.factory`, `extend` and
`revise` stop before writing anything with a message naming it, and the skill
reads the setting before step 2 and stops the run there. A `new` spec, or one
without the field, is never handed elsewhere.

**An update to an extension with no factory of its own is built, not refused.**
The main Factory builds it in the extension's own repo, through the change path
it already has (`extend`, or `revise` for a request the app already has). It
says clearly that the extension has no factory of its own yet and records that
it needs one:

- `prefill` records a `route` (`change`, `extension`, `factory`,
  `needsOwnFactory`) in its `prefill` resource and warns that the starter is not
  for a new app.
- `extend` and `revise` record the same `route` on the request's entry in the
  app's `requests` resource, so the update path has the record too, though it
  never runs `prefill`.
- `extend`'s change plan opens with **Which factory builds it**, kept in the
  extension's repo with the request. It compares the spec's extension with the
  app's whole package name, scope included.
- The `factory-build` skill passes an update's extension to `assess` as `extend`
  when it is in one of our collectives. When it isn't, or `assess` refuses it,
  the skill shows the reason and asks the user which extension the request
  changes, rather than stop. Its final report says the extension needs a factory
  of its own.

An extension `ownFactories` doesn't list counts as having none. Factory doesn't
look anywhere else for one.

**A spec that disagrees with the build is a question for the user.** When
`extend` changes one app but the spec names another extension, or says `new`,
the change plan says to agree which it is before planning. Factory doesn't
choose.

## Consequences

- Capture's agreed spec, not habit, says whether a build is new or an update,
  and the requester agrees it with the rest of the spec.
- Every update to an unlisted extension is built by the main Factory and
  reported as needing a factory of its own. Those reports say which factories to
  build next.
- When an extension gets a factory of its own, the builder adds it to
  `ownFactories`, and from then on its updates are handed there. Factory doesn't
  check that the place is a working factory; it names it.
- The list belongs to each Factory instance, so two instances can disagree. An
  instance without the setting has none listed, as before it existed.
- `assess` doesn't read the field itself. The skill passes it as `extend`, so an
  exact fit elsewhere still wins and the user still decides on the verdict.
- `revise`'s change plan has no **Which factory builds it** section. A revision
  is of a request the app already has, so its `requests` entry and the skill's
  report say it instead.
