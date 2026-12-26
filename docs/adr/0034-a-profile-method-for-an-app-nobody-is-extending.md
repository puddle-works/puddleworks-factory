# ADR 0034: a profile method writes the starter for an app nobody is extending

## Status

Accepted (2026-12-25), as the manager's AUTO-REC choices Y352 a to Y358 a on
[puddleworks-factory#234](https://github.com/puddle-works/puddleworks-factory/issues/234).
The owner can undo any of them with "Y352 b" to "Y358 b". Y354 a replaces the
issue's Direction for `serves`, which named the newest outcome spec's request.
The write of the starter follows Y361 a (2026-12-25), which applies until the
owner decides Y361; "Y361 b" would only turn a profile that appears during the
run into the kept outcome, instead of a refusal.

The profile method ships in 2026.12.26.1, one release with the original
decisions in ADR 0032.

## Context

[ADR 0028](0028-a-builder-profile-contract.md) gave every app a builder profile,
`spec/factory.json`: `render` writes a starter for a new app, and `extend`
writes one for an app that has none. An app built before that, which nobody is
extending, has none until a request changes it. Readiness doesn't block it (Y337
a), but its builder knowledge stays unwritten. Y339 a made a method that writes
the starter on its own a follow-up, which #234 tracks.

#234 settled the method's shape: it writes the starter `extend` writes, never
replaces a profile, and lists the file in the draft record as `extend` does. It
left open what the method does for an app with no draft record, which requests
the starter serves, and what counts as a profile already there.

## Decision

**A `profile` method on the draft model, and a workflow that runs it**, write
the starter into the checkout when it has no `spec/factory.json`, and list it in
the draft record, so readiness checks it and needs it from then on. The checkout
is checked as the other methods check it (#220's recheck and #236's and #238's
manifest checks) before anything is written. It never touches the app's code,
tests, manifest or docs, and records no request.

- **An app with no draft record is refused unless `adopt=true` (Y352 a).** With
  it, and `targetDir` the app's checkout, the app is adopted as `extend` adopts
  it ([ADR 0025](0025-extend-adopts-an-app-with-no-draft-record.md)), with the
  same refusals, including a starter app spec and a stop when the checkout has
  none. Then the starter is written.
- **The starter serves every request readiness checks (Y354 a):** each outcome
  spec's `request.id` in the checkout's spec folders and each id in the app
  spec's `requests`. With no outcome spec, it serves the app spec's requests
  alone. The issue's Direction, the newest outcome spec's request only, would
  leave out the first request of an app whose later request has a higher
  version, and readiness would then block on it.
- **A profile that is a folder, a symlink, not JSON or not `factory-profile/v1`
  is refused with readiness's own reason (Y353 a)**, and nothing is written or
  recorded.
- **A profile that parses as `factory-profile/v1` is usable, even when readiness
  blocks it (Y355 a)**, such as for a path that isn't in the checkout or a
  request in no method's `serves`. It is kept, nothing is written or recorded,
  and the method says readiness will name what to fix.
- **A usable profile the draft record doesn't list stays unlisted (Y356 a).**
  The method changes nothing, the record included. Readiness checks a profile
  that is there whether or not it is listed.
- **With no draft record, `adopt=true` and a usable profile, the app is still
  adopted (Y357 a)**, since `adopt=true` is the user's yes to adopting it. The
  profile is kept and the method says so.
- **The starter is never written over a profile that appeared since the check
  (Y361 a).** It is written only if no file is there by then. If one appeared
  while the method ran, it is left as it is, nothing is written or recorded, and
  the method says
  `spec/factory.json appeared while profile was running;
  nothing was written, run profile again.`
- **There is no open-build check (Y358 a).** Unlike `extend`, the method doesn't
  refuse while the build in hand is open: it writes only `spec/factory.json` and
  changes no request's record, so nothing is filed under another request.

## Consequences

- An older app can get its profile without a request and without a mass
  migration, one app at a time.
- Once the method writes a starter, readiness needs it, as for an app `render`
  drafted. An app the method hasn't been run on is not blocked, as before.
- The starter's values are guesses until the builder completes them, as for
  `render`'s and `extend`'s starters, and readiness can't tell whether they were
  completed.
- A profile readiness blocks is left for the builder to fix, since the method
  can't know the builder's own values. A profile the builder added by hand stays
  unlisted, so removing it later doesn't block readiness.
- `extend`'s adoption and the method share one path, so their refusals stay the
  same; each names the method to run again.
