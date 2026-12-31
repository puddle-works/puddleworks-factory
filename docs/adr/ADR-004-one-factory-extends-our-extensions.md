# ADR-004: One Factory extends our extensions, with a profile in each

## Status: Accepted

Accepted by Mark Ellens on 2026-12-18. Not built yet. Design issue:
[#168](https://github.com/puddle-works/puddleworks-factory/issues/168). Builds
on [#41](https://github.com/puddle-works/puddleworks-factory/issues/41) and
[#55](https://github.com/puddle-works/puddleworks-factory/issues/55), and
generalises the revise path of
[#28](https://github.com/puddle-works/puddleworks-factory/issues/28).

## Context

Factory has two ways to change one of our own extensions (`@puddleworks/*`,
`@mesgme/*`), and both are narrow:

- **The "ours" assess verdicts** (`recipe-in-our-extension`,
  `workflow-in-our-extension`). They apply only when an existing method passes
  every fit check of #41, so the change is one recipe or scheduled workflow and
  no model code.
- **Revising an app that is already built** (#28, `revise`). It applies only to
  a newer version of the same request: `revise` refuses an outcome spec whose
  `request.id` is not the app's.

A request whose natural home is one of our extensions, but which needs that
extension to change (a new method, a new input, a broader output), fits neither.
It falls through to `build-functionality`, which makes a new repo and a new
skeleton. #55 says `build-functionality` builds "the missing method or app", but
the skill only builds the app. As the suite of extensions grows, more requests
will belong in an extension we already have, and each will become a new package
that duplicates part of an old one.

The extensions differ in what a builder needs to know before changing them:
where a new method goes, which helpers and test fixtures to reuse, and what must
stay true. The process does not differ. Every change still needs a plan, tests
written first, the checks, a visibility decision, at most two review rounds, a
readiness check, a confirmed publish and a build result.

Some of the files the Factory writes assume one request per app:

- `revise` and readiness read the outcome spec with the highest
  `specification.version` in `spec/`, whichever request it is for.
- `app-spec/v1` has one `source`. The draft record, the `CLAUDE.md` "Spec:" line
  and the recipe tag each carry that one source too.
- `revise` needs the draft record that `render` wrote in the same swamp repo.
  Extensions built before Factory, or from another swamp repo, have none.

## Decision

**There is one Factory, and each extension has a profile.** The Factory's stages
and gates stay in one place. What it knows about each extension lives in that
extension's repo.

1. **A new assess verdict, `extend-our-extension`.** One of our extensions is
   the right home for the request, but no existing method passes every fit
   check. A candidate is home when the request falls within the extension's
   stated domain (its profile's `home`, or its app spec's purpose when it has no
   profile). The request must also need nothing on that extension's own
   out-of-scope list, and must break none of its invariants. The verdict order
   is `done`, then an exact fit in our extension, then an exact fit in someone
   else's extension, then `extend-our-extension`, then `build-functionality`. An
   exact fit builds no code, so it comes before an extension. The user is asked
   before any verdict is acted on, as today.
2. **`revise` becomes `extend`.** It takes an agreed outcome spec, either a new
   request or a newer version of one the app already serves, against an existing
   app repo. It runs on a branch: `extend/NAME-REQ` for a new request,
   `revise/NAME-vN` for a newer version of a request it already serves. It
   writes the request's outcome spec and a change plan under
   `spec/requests/REQ/`, adds the request to the app spec's sources, and changes
   no code. Steps 6 to 13 then run unchanged.
3. **Each app repo has a profile, `spec/factory.json`.** It records where new
   methods go, the helpers and fixtures to reuse, the invariants that must stay
   true, and each method and the requests it serves. `render` writes a starter
   profile. `extend` writes one for an existing app that has none. The plan and
   review steps read it, and every change keeps it current.
4. **`app-spec/v2` has `sources`, a list, instead of `source`.** One extension
   can serve several requests. `build-result/v2` does not change: Factory writes
   one result per request that a release satisfies, each with that request's
   `source`, examples and recipe. Capture matches results to requests by
   `source.url`, so it needs no change.

## Alternatives considered

### A factory per extension ("factory of factories")

Each extension, or a template for one, would carry its own copy of the build
process. Rejected:

- **The gates would be copied N times and drift.** Visibility (#145), the
  review-round limit, readiness bound to current evidence (#50) and the
  confirmed publish (#51) are where Factory's quality comes from, and each has
  been fixed several times since it was written (#155, #157, #161). With N
  copies, each fix is N pull requests, and any copy that misses one ships
  without it.
- **What varies between extensions is knowledge, not process.** Where a method
  goes, what to reuse and what must stay true are facts about one repo. A
  profile in that repo is enough to hold them, and it is reviewed with the code
  it describes.
- ADR-001 keeps Capture, Factory and Distribution apart by contract. A factory
  per extension would add one more builder for every extension, each with
  contracts to keep in step.

### A scaffold template per extension

Each extension would have a template, like `puddle-template`, from which changes
are scaffolded. Rejected:

- A template acts once, when a repo is made. An extension is changed in place,
  next to code that exists, and a template can't express "add a method next to
  `run`, using the vault helper".
- A template is a second copy of the extension's layout. It goes stale with
  every change to the extension, and nothing checks it. The profile lives in the
  extension's repo and changes in the same pull request as the code.
- The skeleton that `render` writes is already the one template a new app needs.

## Consequences

**Good:**

- A request that belongs in an existing extension becomes a new version of that
  extension, not a new package. This completes #55's "missing method" case.
- A gate fixed once is fixed for every extension.
- Each extension's builder knowledge is in its repo and is reviewed with its
  code.
- Capture records one release against each request it satisfies, through the
  `build-result/v2` it takes today.

**Trade-offs:**

- `app-spec/v2` is a contract change. Factory is its only reader today, so it
  needs one pull request here, but hand-written specs must move to `sources`
  once v1 is dropped.
- Readiness must check every request an extension serves, not only the one being
  built, so an extension can't break an earlier request's phrases. Builds of a
  large extension take longer.
- The profile is one more file to keep true. Review and readiness have to check
  it, or it goes stale the same way a template would.
- Extensions that Factory did not build have to be adopted first: a starter app
  spec, profile and draft record, which the builder completes.
- `extend` runs only on the `steps` engine at first, as `revise` does. The
  Stagecraft definition (ADR-002) needs an `extend` exit from intake later.
