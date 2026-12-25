# ADR 0022: result records a published version only when the registry stands behind it

## Status

Accepted (2026-12-24), for Factory 2026.12.24.6, which was not published;
2026.12.24.8 carries it. The manager took Q161-REG (a) for the owner under
AUTO-REC (decision Y226); the owner can still reverse it before that release is
published. Numbered 0022 because other branches hold ADRs up to 0021. Decision
1's fallback to the manifest's version is replaced by
[ADR 0031](0031-a-published-result-needs-a-ready-build.md): a published version
now needs a ready readiness check at that version.

## Context

`result` with `publishedVersion` records the version on the build result and on
the review rounds, and that ends the build: the next change starts again at
round 1. It took any version it was given. The review of 2026.11.13.1 (issue
#161) showed what that allows: after eight rounds, run `result` with a version
that was never pushed, and the next `round` starts a fresh count, so a change
gets past the limit of eight without anyone's yes.

The swamp registry can answer whether a version exists, but not the same way for
every package:

- A **public** package's versions are listed to anyone, without signing in
  (`/api/v1/extensions/<package>/versions`, 20 to a page).
- A **private** package is hidden from anyone outside its collective. Signed in,
  `swamp extension version <package> --json` gives only its latest published
  version, not the list.

## Decision

1. Before `result` records a `publishedVersion` V, V must be the version this
   build is: the one readiness checked since the latest render, or, with no such
   readiness record, the `version:` in the checkout's `manifest.yaml`. Any other
   V, or no version that can be read, is refused. The registry only says that
   some version exists, not that it was published from this build. Then it asks
   the registry.
2. **Public:** V must be in the package's version list exactly, read page by
   page with no login. A package the registry doesn't show to someone not signed
   in is refused too: it isn't published publicly.
3. **Private:** `swamp extension version` must report a latest version at least
   V, compared as numbers part by part (`2026.10.9.1` is below `2026.10.26.1`).
   No published version is refused.
4. **Unreachable or unclear:** no answer in 30 seconds, an answer that can't be
   read, or swamp failing, is refused with "run result again".
5. A refusal records nothing: no build result, and nothing on the review rounds
   or the requests record.
6. Tests use a fake registry (`extensions/lib/registry_testing.ts`) and a fake
   swamp. No test asks the real registry.

## Consequences

- A version that was never pushed can't end a build, so it can't reset the round
  count. Nor can another build's version that is pushed: a build is the version
  readiness checked, or the one its manifest says.
- **For a private package, a version skipped below the latest isn't caught.** If
  2026.12.24.3 is published and 2026.12.24.2 never was, `result` with
  2026.12.24.2 is still recorded, because swamp gives only the latest. Only the
  owner's own check covers that case.
- `result` with a published version now needs the network, and for a private
  package swamp signed in as a member of its collective. Offline it refuses, and
  running it again later is safe.
- One more call to the registry or to swamp each time a published result is
  written.
