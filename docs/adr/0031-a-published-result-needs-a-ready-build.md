# ADR 0031: a published result needs a ready build

## Status

Proposed (2026-12-25), for
[puddleworks-factory#235](https://github.com/puddle-works/puddleworks-factory/issues/235),
until decision Y341 is answered or taken. It takes the issue's first question as
yes and keeps its second as settled. How the check is tied to the result's
`buildRef` (the issue's third question, Q235-TIE) is decided separately.
Numbered 0031 because #233 holds 0030.

## Context

`result` with `publishedVersion` records the version on the build result and on
the review rounds, and Capture records that result against the request. It never
read whether readiness found the build ready. The confirm review of #225 part 2
showed the gap: after the way out of a publish, readiness reported
`ready: false` ("No review round is recorded for this content"), and `result`
with the published version still wrote a build result at the new spec version.
Capture would then record content no review round covers.

The only check of the version was ADR 0022's decision 1: the version readiness
checked since the latest render, or else the `version:` in the checkout's
manifest. A build no readiness check had seen could still be recorded as
published.

## Decision

1. `result` with `publishedVersion` V reads the latest readiness check of the
   build being recorded (the later request's, when one is being built). It
   refuses, and records nothing, when:
   - there is no check since the latest render or adoption;
   - the check is of another version than V;
   - the check isn't ready, naming its blockers (the first three, and how many
     more);
   - the check records no content hash.
2. The manifest-version fallback of ADR 0022's decision 1 goes: with no ready
   check, nothing says the published build was ready.
3. A result with no `publishedVersion` reads no readiness, as before. Step 13
   still writes one with the pull request and nothing published when the user
   stops before publishing.
4. Each refusal says what to run, then "run this again. Nothing was recorded."

## Consequences

- A build readiness didn't pass can't be recorded as published, so Capture can't
  record it against a request. The republish case from #235 is refused, and the
  build result from the earlier publish stays.
- Every published result now needs readiness to have run on the build since its
  latest render. A builder who publishes without step 10's readiness has to run
  it before recording the result.
- After-publishing checks are read only from that ready check, since an older
  check can no longer get a version through.
- Tests record a ready check with `readyInHand` (in
  `extensions/lib/target_testing.ts`) where they are about something else.
