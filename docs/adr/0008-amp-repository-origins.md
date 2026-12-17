# ADR 0008: Keep Amp projects bound to their origins

## Status

Proposed (2026-12-17), for
[Factory issue 220](https://github.com/puddle-works/puddleworks-factory/issues/220).
Mark chose support for genuine Amp repository origins; merge and publication
remain separate decisions.

## Context

Four agreed requests use Amp-hosted projects. Factory refused their approved
repository URLs because its checkout guard accepted only GitHub. A substitute
GitHub URL would record the wrong repository and bypass the intended connection
between approval and the checkout.

## Decision

Accept Amp project HTTPS URLs as well as the existing GitHub origins. Compare
host and project identity to the checkout's actual origin before rendering and
again in later checks and result recording. Retain the existing protection
against writing to Factory's own checkout.

Use existing Amp projects and branches. Skip GitHub-only creation, secrets, PR,
CI and repository visibility commands for them; bind publication approval to the
pushed branch head instead, and recheck the head, readiness and agreed request
after approval. Take the approved repository URL from the person, not the
checkout. Begin with a clean checkout, stage only the build's files, and check
for sensitive material before pushing. Ask before pushing to a public or
unknown-visibility Amp repository. Record unknown repository visibility as
unchecked, not private. The package's publication approval remains separate.

## Consequences

Amp projects can use the normal Factory stages without a fabricated origin.
Factory does not create Amp projects, change their visibility or merge their
branches. Its origin check confirms the checkout configuration matches the
approved URL; it does not authenticate the remote server or restrict what the
driving agent can do.
