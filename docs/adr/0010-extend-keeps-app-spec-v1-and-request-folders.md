# ADR 0010: Extending our extensions keeps app-spec v1 and per-request folders

## Status

Accepted. Proposed on 2026-12-24 for Factory 2026.12.24.5, which was not
published; the owner's manager took decisions Y209 to Y214 for it under the
owner's standing rule for open questions. It shipped in Factory 2026.12.24.8,
published from `main` with the owner's approval of that release.

## Context

Issue #168 (30 November) asked for one Factory that extends our own extensions
when one of them is the natural home for a request, and set out a design:

- a `home` judgment on each `assess` candidate, so the verdict
  `extend-our-extension` follows from the candidates;
- an `extend` method writing each request into `spec/requests/REQ/`, where `REQ`
  is a short name;
- `app-spec/v2`, renaming `source` to a list, `sources`;
- a profile of builder knowledge in each app repo, `spec/factory.json`;
- adoption of an app with no draft record.

The work of 4 December built much of this to a different shape, without naming
the issue:

- `assess` gives `extend-our-extension` only when the builder names the
  extension in an `extend` input, and candidates have no `home`.
- `extend` writes each request into `spec/requests/<request id>/`, keyed by the
  request's own id.
- App-spec v1 gained an optional `requests` list beside `source`, rather than a
  v2.
- `round`, `readiness`, `result`, `visibility` and `planReview` keep records of
  their own for each later request, so each request gets its own
  `build-result/v2`.

Factory is the only reader of app specs. Every app drafted since 4 December has
records in this shape.

## Decision

1. Keep the shape that shipped (Y209): app-spec v1 with `requests`, folders
   named from the request id, and records per request. #168's text is commented
   where it differs.
2. No `app-spec/v2` now (Y210). The issue's reason for v2 was that a v1 reader
   would ignore a new optional field silently, but Factory is the only reader,
   and it reads `requests`. `app-spec.md` keeps v2 for when there is another
   reason, and then removes `workflow_form` too. #168's acceptance line for v2
   is superseded, not met.
3. `assess` takes an optional `home` on each candidate (Y211). With no exact
   fit, the home candidate of ours with the fewest failed checks, then the first
   given, is extended at that method, and `reason` names the checks it failed.
   An exact fit, ours or anyone else's, still wins, because it builds no code.
   Someone else's extension can't be home. An `extend` input must name one of
   the home extensions when there are any; with none, it decides as before.
4. `extend` takes `needsOutOfScope` (Y212): what the request needs that the
   app's out-of-scope list rules out today, as the builder judged it. Code can't
   tell that from the request's text, so the builder names it, and any item
   stops `extend` before it writes anything.
5. `extend` takes `assessment`, the name step 2 recorded the assessment under.
   The change plan then names the closest method, the checks it failed and the
   kind of change. Every plan also lists what must stay compatible and the app's
   invariants.
6. Readiness checks the phrases of every request the app serves, not only the
   request being built (#168). This reverses the earlier rule that a later
   request's readiness checks its own phrases alone.
7. Adoption of an app with no draft record moves to its own issue, #231 (Y213).
   The profile, `spec/factory.json`, comes in a later version on its own (Y214).

## Consequences

- Records written before 2026.12.24.5 are read as before: `home` defaults to
  false in a recorded assessment, and the new `extend` inputs have defaults.
- A builder who knows the request's home no longer has to name the extension;
  one who names it is checked against the candidates.
- A change for a later request that breaks an earlier request's phrase is now
  blocked at readiness, and the blocker names that request's folder. An earlier
  request's phrase whose email the copy hides isn't checked again, since its own
  build checked it through that build's app spec.
- An app built before Factory, or from another swamp repo, still can't be
  extended until #231 is built.
- Until the profile exists, where new code goes and what to reuse are written
  into the change plan by hand.
