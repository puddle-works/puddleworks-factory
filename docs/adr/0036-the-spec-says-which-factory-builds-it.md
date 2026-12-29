# ADR 0036: the outcome spec says which factory builds it

## Status

Accepted (2026-12-29), as the owner's answer BUILD-TARGET a: Capture adds an
optional field to the agreed spec, and Factory reads it to route the build. The
owner added that an existing extension may not have a factory yet. Capture adds
the field in its own repository; this records Factory's side. It is not released
yet.

## Context

The owner plans a factory of its own for each existing extension, with this
Factory, the main Factory, kept for new work. Nothing recorded whether a request
was for a new extension or an update to a published one. Upgrades were marked
only by habit: a title prefix, a description naming the extension, and the
extension listed in `recipe.candidateExtensions`. That field also lists
dependencies a build reuses, and Factory drops it when it reads the spec.

No extension has a factory of its own yet, and nothing yet says what one is or
how Factory would find it.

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

**An update to an extension with no factory of its own is built, not refused.**
The main Factory builds it in the extension's own repo, through the change path
it already has (`extend`, or `revise` for a request the app already has). It
says clearly that the extension has no factory of its own yet and records that
it needs one:

- `prefill` records a `route` (`change`, `extension`, `needsOwnFactory`) in its
  `prefill` resource and warns that the starter is not for a new app.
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

Since no extension has a factory of its own yet, Factory treats every update
this way. It doesn't guess how to find one.

**A spec that disagrees with the build is a question for the user.** When
`extend` changes one app but the spec names another extension, or says `new`,
the change plan says to agree which it is before planning. Factory doesn't
choose.

## Consequences

- Capture's agreed spec, not habit, says whether a build is new or an update,
  and the requester agrees it with the rest of the spec.
- Every update today is built by the main Factory and reported as needing a
  factory of its own. That list is what the per-extension factories are built
  from.
- When the first extension has a factory of its own, Factory needs a way to know
  it has one, and to send the update there. That is a later decision, and this
  ADR changes then.
- `assess` doesn't read the field itself. The skill passes it as `extend`, so an
  exact fit elsewhere still wins and the user still decides on the verdict.
- `revise`'s change plan has no **Which factory builds it** section. A revision
  is of a request the app already has, so its `requests` entry and the skill's
  report say it instead.
