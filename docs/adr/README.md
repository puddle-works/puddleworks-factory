# Architecture decision records

Each record says what was decided, why (where the reason is recorded), and what
follows from it. ADR-001 to ADR-003 keep their original file names; later
records are numbered `NNNN-title.md`, starting at 0004. Where a reason was not
recorded, the record says "rationale not recorded" and lists the question.

| No.                                                                | Decision                                                                           | Status                               |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------ |
| [ADR-001](ADR-001-three-separate-apps.md)                          | Puddleworks is three separate swamp applications                                   | Accepted                             |
| [ADR-002](ADR-002-stagecraft-runs-the-stages.md)                   | Stagecraft runs the Factory's stages                                               | Accepted                             |
| [ADR-003](ADR-003-web-ui-is-preact-on-the-server.md)               | A web UI is Preact rendered on the server                                          | Accepted                             |
| [0004](0004-each-app-in-its-own-repo.md)                           | Each app is drafted into its own repository                                        | Accepted                             |
| [0005](0005-one-run-to-publish-visibility-last.md)                 | One run from spec to published extension, with visibility decided last             | Accepted                             |
| [0006](0006-independent-review-and-readiness-before-publishing.md) | A fresh agent reviews each build, and a readiness check comes before publishing    | Accepted                             |
| [0007](0007-check-every-build-as-public.md)                        | Every build is checked as if it will be public                                     | Accepted                             |
| [0008](0008-assess-reuse-before-building.md)                       | Check for an existing extension before building anything                           | Accepted                             |
| [0009](0009-where-recipes-and-workflows-go.md)                     | Where recipes and workflow-only builds go                                          | Accepted                             |
| [0010](0010-two-review-rounds-per-build.md)                        | At most two review rounds per build, publish included                              | Accepted                             |
| [0011](0011-publish-with-known-review-issues.md)                   | A release may ship with known review issues, recorded and tracked                  | Accepted, per release                |
| [0012](0012-build-result-v2-owner-tests-the-router.md)             | build-result/v2 carries the published recipe; the request's owner tests the router | Accepted                             |
| [0013](0013-confine-factory-writes-to-the-app-checkout.md)         | Factory writes only into the approved app checkout                                 | Accepted                             |
| [0014](0014-every-client-quality-factor.md)                        | Every quality factor that can be checked before publishing must be earned          | Accepted                             |
| [0015](0015-the-skill-works-outside-puddleworks.md)                | The factory-build skill works outside Puddleworks, through settings                | Accepted                             |
| [0016](0016-review-the-build-plan.md)                              | Each build plan is reviewed against the agreed spec, as advice                     | Accepted                             |
| [0017](0017-revise-built-apps-from-a-change-plan.md)               | A revised spec updates the built app through a change plan                         | Accepted                             |
| [0018](0018-deprecate-workflow-form.md)                            | workflow_form is deprecated and drafted as packaged_script                         | Accepted                             |
| [0019](0019-publish-factory-publicly-under-mit.md)                 | Factory is published publicly, under MIT, in @puddleworks                          | Accepted                             |
| [0020](0020-stagecraft-is-opt-in-behind-engine.md)                 | Stagecraft is used only when the engine setting asks for it                        | Accepted                             |
| [0021](0021-build-in-orca-worktrees.md)                            | Each app is built in an Orca worktree, or a git worktree without Orca              | Accepted; PR #163 would supersede it |
