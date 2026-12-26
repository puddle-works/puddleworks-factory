# ADR-002: Stagecraft runs the Factory's stages

## Status: Accepted

Decided by the owner on 2026-11-09, for
[#47](https://github.com/puddle-works/puddleworks-factory/issues/47). This
replaces the default in
[factory-quality-and-gates-plan.md](../factory-quality-and-gates-plan.md),
"Engine decision", which was to build Factory-native gates.

Amended on 2026-12-09 by [ADR 0006](0006-claude-runs-review-rounds.md): a build
has up to eight reviews, run without asking, not two.

Amended by the owner on 2026-11-12: the definition is now a copy of Stagecraft's
own example with Factory's stages added. See
[Amendment: built on Stagecraft's example](#amendment-built-on-stagecrafts-example).

## Context

The build workflow only renders a draft. The order of stages, the rework loops
and the approvals live in the factory-build skill's prose, so a driving agent
can skip a stage, and nothing counts the rounds of review. The plan said to
adopt `@swamp/stagecraft` if the design turned out to need a stored stage graph
with transitions, bounded loops, a journal and approvals bound to what was
approved. #47's own acceptance criteria ask for all four, plus refusing writes
made from an out-of-date view. Building them in Factory would rebuild
Stagecraft.

The worry was overhead, especially too much adversarial review. Stagecraft runs
only the stages and gates a definition declares, so that is a choice in the
definition, not in the engine.

## Decision

- `@swamp/stagecraft` owns stage order, loop limits, the journal and approvals.
  The Factory lifecycle is a Stagecraft factory definition,
  [docs/stagecraft/factory-build.yaml](../stagecraft/factory-build.yaml).
- The definition was lean: one independent review stage and no plan review,
  allowing three reviews in all before a person must grant another. A person
  decided at the same points as the skill: acting on the reuse assessment, the
  spec, creating a repo, visibility and publishing. The amendment below replaces
  this with Stagecraft's example and two reviews.
- Intake takes its exits from the assess verdicts of #41 and #55: `build` for
  `build-functionality` or a declined reuse, `reuse` for a recipe or scheduled
  workflow on an existing method (no draft is generated), and `already-done`
  when an existing recipe answers every phrasing (nothing is built).
- Factory's own methods keep the checks Stagecraft cannot make, and fail closed
  inside the method that acts:
  - confining writes to the approved app checkout (#48);
  - binding readiness to complete, current evidence taken from swamp's run
    records (#50). Stagecraft records what the driver reports, such as a
    workflow's `runId`, without checking it.
- The definition is data written against Stagecraft's published types. No
  Stagecraft source is copied into Factory, which stays MIT; the Swamp extension
  exception covers definitions. ADR-001's file contracts are unchanged.

## Fit check

Stagecraft's own `validate` method (schema, graph analysis and saved scenarios)
passes the definition with 0 warnings and 6 of 6 saved scenarios. It was run
through Stagecraft's fake swamp from `swamp-club/swamp-extensions` at
`fac5d641b46ffb1247e909d44da9a0174ef9ff15` (`@swamp/stagecraft` 2026.11.05.3);
later runs, below, used the swamp CLI. The scenarios show that:

- the spec, repo-creation and publish approvals each block until given;
- the fourth review is refused until a person grants an override;
- a commit that was already checked cannot be submitted again;
- the visibility choice carries over through rework;
- after rework, an earlier publish approval no longer counts, and checks and
  review run again on the new commit;
- a PR for an older commit, or a release with another visibility, is refused;
- an `already-done` verdict builds nothing and needs the person's yes;
- a new external recipes pack must be created public, and skips the draft.

What needed working around:

- Only the stage that declares a product can record it, so changing the commit
  after the PR goes back to implement by a manual `rework`.
- Evidence counts only in the pass it was recorded in, so the visibility stage
  reads the person's choice with a CEL gate to carry it over.
- `target` and `repo-created` carry a `route` (`build` or `reuse`), and a CEL
  gate checks it against intake's decision. Without it, Stagecraft cannot prove
  the build and reuse exits exclusive.

## Approvals (#51)

Stagecraft records each decision with its principal, time and a digest of every
product recorded before it; a changed product voids it, a decline blocks until
the person approves again, and none carries over to a later pass. The definition
adds what that does not cover:

- `reuse` and `already-done` need `reuse-approval`. The person's recorded
  `reuse-choice` alone is the agent's record, not their decision.
- The person approves a `publish-request` naming the commit, version,
  visibility, PR and spec digest, each checked against the reviewed commit, the
  visibility choice and the approved spec. Visibility is approved there, with
  the publish, so it is asked once.
- Right before anything is pushed, `publish` records a `publish-check`
  (readiness, the PR head, the spec version). `released` refuses a check of
  another commit, a moved PR or a release unlike the request; a failed check
  goes back to `pr` by a manual `stopped`, where the approval must be given
  again.
- `generate` passes the approved spec digest to `render`, which refuses a spec
  file changed since. This one runs inside Factory, where Stagecraft cannot see.
- The only review exception is a cycle override, which Stagecraft records as a
  person's grant. Publishing approval is never approval to merge.

Saved scenarios `approvals-voided-and-declined` and `publish-approval-guarded`
exercise a changed spec, target and publish request, declines, a missing check
and a moved PR. The definition passes `validate` under the swamp CLI with
`@swamp/stagecraft` 2026.11.05.3: 0 warnings, 8 of 8 scenarios. `publish-check`
is recorded by the driving agent, so it is evidence of the check, not proof; the
external commands themselves (`gh repo create`, `gh repo edit`, `make publish`)
are run by the agent and are not gated inside Factory.

## Amendment: built on Stagecraft's example

Decided by the owner on 2026-11-12. Stagecraft ships
`build-swamp-extension.yaml` (plan, plan-review, implement, check, code-review,
release), its own process. A definition cannot extend another, so
`factory-build.yaml` is now a copy of that example from `@swamp/stagecraft`
2026.11.11.1, with Factory's stages added and the example's stages kept as
written. A diff against the example shows only these changes to its stages:

- `plan` is no longer the initial stage; Factory's `intake` is.
- `check`'s two passed exits go to Factory's `visibility`, not `code-review`.
- `code-review` allows eight reviews (`maxCycles: 8`, two before ADR 0006). Its
  prompt adds the round number, the app checkout, the spec and the report path;
  round 1 reviews the whole repo and round 2 only `git diff` from round 1's
  commit. It also injects `spec` and `round`. `accept` goes to Factory's `pr`.
- `release`'s `released` goes to Factory's `record`.

Factory adds `intake`, `record-existing`, `target`, `create-repo` and `generate`
before `plan`, and `visibility`, `round`, `pr`, `pre-publish`, `record` and
`reused` after `check`. So the example's plan review with `plan-approval`, its
quality waiver, its `release-approval` and its `duplicate` exit are now part of
every build; Factory's `publish-approval` still binds the head, version,
visibility, PR and spec digest.

Factory's round workflow (`@puddleworks/puddleworks-factory-round`, the
`review-rounds-NAME` record) keeps the review count: eight per build until a
publish, across versions, with a review carried over when only the version
changed. `code-review`'s `maxCycles` mirrors it, the `round` stage's `carried`
exit skips `code-review` for a carried or committed review, and a ninth review
needs the person's yes as both a cycle override for `code-review` and
`grant=true` to the round workflow. Factory's record wins when the two disagree,
as after a `reset`.

Fixes to the earlier definition:

- `generate` passes `branch`, so render checks the checkout is on `draft/NAME`.
- `visibility` runs the visibility workflow on every pass and asks again only
  when its recommendation changed; a manifest that does not say the chosen
  visibility goes back to implement.
- Readiness that is not ready on the PR's head goes back to implement without a
  person (`not-ready`), and a failed check right before publishing goes back to
  `pr` on its own (`stopped`), where the person approves again.
- `record-existing` records a build-result/v2.

`validate` under the swamp CLI with `@swamp/stagecraft` 2026.11.11.1: 20 stages,
1 warning (the example's own plan loop is bounded only by the default cycle
limit) and 12 of 12 saved scenarios. Four of the earlier scenarios carry over;
the others are replaced by ones that walk the example's stages.

## Amendment: a route for changing a built app

A new request may change an app another request built (the `extend` method, and
the `extend-our-extension` assess verdict). The definition gives that a route of
its own rather than a second definition:

- `intake` gains the exit `extend` to `target`, on the verdict, the person's
  `reuse-choice` of `extend` and their `extend-approval`. No app spec is
  prefilled: the `spec` artifact is the request's outcome spec, under the app's
  name, so the spec digest that `publish-approval` binds is the request's.
- `target` gains the exit `existing-extend` to `plan`, for a repo that exists,
  once `extended` is recorded (the app, the request and its `specDir`, after the
  extend workflow ran in the checkout). `generate` is never reached on this
  route: `existing` refuses the choice, and so does `create-repo`, since an app
  to change must have a repo.
- `round` records which record the round is in and its `specDir`, and
  `code-review` and `pr` read the request's outcome spec and acceptance map
  there, so a later request is reviewed against its own criteria.

The route joins the others at `plan`, so it goes through the private-first
release and the `publication` stage that
[ADR 0004](0004-private-first-publish-and-app-definition.md) added.

`validate` under the swamp CLI with `@swamp/stagecraft` 2026.11.11.1: 21 stages
with ADR 0004's `publication`, the same 1 warning and 15 of 15 saved scenarios
(`extend-built-app` and `extend-declined` are this route's).
`.github/scripts/stagecraft-drive.sh` drives a second work item down the route
with the real `extend` method.

A later version of a package that is already public is pushed public, by the
amendment to ADR 0004: the visibility stage records `package-visibility`, and
the release stage has a third exit, `released-public`, that the gates take only
for such a package. `validate` then gives 21 stages, the same 1 warning and 17
of 17 saved scenarios (`public-package-later-version` and
`public-push-needs-a-public-package` are new).

The visibility stage sends a failed required check back to `implement` whatever
the choice, since readiness holds a private app to the required checks too
(#207). `validate` then gives the same 1 warning and 18 of 18 saved scenarios
(`private-choice-with-failing-check-goes-back` is new).

## Amendment: public on one yes

[ADR 0008](0008-public-on-one-yes.md) replaces the private-first release:

- `visibility` records public without asking (`decided`). A private choice
  carries its reason, how long and what would make it public, and needs the
  person's `private-approval` (`decided-private`).
- `pr` records `visibility-check`, the checks run on the head before it is
  pushed, and asks the one question: `publish-approval`, with the person's name
  and the head in `public-go-ahead` when it is public.
- `release` makes the repo public and pushes with the approved visibility.
  `make-public` leads to `publication`, which has no approval of its own;
  `released-public` is gone.

`validate` gives 21 stages, the same 1 warning and 18 of 18 saved scenarios
(`public-on-one-yes`, `manifest-follows-the-choice` and
`public-needs-checks-and-a-yes-on-the-head` replace three of the earlier ones).

## Amendment: the spec follows a revision

A request revised during a build kept version 1's app spec as the work item's
`spec`, because only `intake` declared it (#226). The `pr` gate then compared
the publish request with a spec the build no longer was of, and `code-review`
pointed reviewers at the old file. `implement`, the stage every way back from
`code-review` and `pr` re-enters, declared `spec` too, so the lead recorded the
revised app spec there before the next `change-summary`, and the gate and the
review prompt read the latest `spec`. Since #246 (below), `implement` declares
`revised-spec` instead, and the gate and the prompt read it when it was
recorded. The definition file now holds 19 saved scenarios, counted from the
file. The new one, `spec-revised-before-publish`, records a second spec at
`implement` and expects a publish request that names the first to be refused.

Corrected for
[#246](https://github.com/puddle-works/puddleworks-factory/issues/246) (Y409 a):
Stagecraft refuses a definition that declares one artifact name in two stages
("artifact names are unique across the definition"), so it refuses the
definition as published in 2026.12.25.2 and 2026.12.26.1, and the unpublished
2026.12.26.2 build. `implement` now declares `revised-spec`, with `spec`'s
schema, instead of `spec`. The `pr` gate and the `code-review` prompt read
`revised-spec` when it was recorded and `spec` otherwise, and the saved scenario
records `revised-spec`. A package test checks that no artifact name is declared
by two stages; the signed-in Stagecraft validate of the exact head stays with
the release check (Y408).

## Amendment: delivery by push

With `delivery: push` (ADR 0024) the `pr` stage records `push` evidence instead
of `pull-request`, and its first gate takes exactly one of them. A push URL must
be `.../commit/<head>` of the head it pushed. Two saved scenarios walk this
branch: `delivered-by-push` refuses a push URL of another commit, then goes on
to publication and the build result as `new-build-to-record` does, and
`pr-and-push-refused` records both and stays at `pr`. The definition file now
holds 21 saved scenarios, counted from the file.

## Amendment: Amp projects

[ADR 0026](0026-amp-repository-origins.md) lets a build use an existing Amp
project:

- `target` accepts an Amp project's URL, recorded as the person approved it.
- `create-repo` is refused for one: Factory creates GitHub repos only.
- `pr` records the exact push Factory's `pushCheck` matched, as `push-request`,
  for a person to make by hand, and `approved` is refused for a non-GitHub
  target. Such a build finishes with the skill's steps.

Two saved scenarios show it, `amp-project-is-not-created` and
`amp-push-is-held`. The definition file now holds 23 saved scenarios, counted
from the file. They have not been run on this change yet.

## Consequences

- Users pull `@swamp/stagecraft` alongside Factory, and the factory-build skill
  becomes a Stagecraft driver. That rewrite waits for the other skill changes in
  flight, to avoid conflicts.
- The happy path is about 45 agent CLI calls (dispatch, record, advance per
  stage), none of which need a person. The amendment's plan, plan-review and
  round stages add about 10 more, and two person stops (`plan-approval` and
  `release-approval`).
- Factory depends on an extension that changes fast. Its definition format is at
  schemaVersion 5; Stagecraft upgrades older definitions on read.
- Locally the agent and the person run as one principal, so no approval can show
  which of them gave it. This holds for any local engine. Separate tokens under
  `swamp serve` could show it, and are untested.
- Still to do for #47: run the definition under the swamp CLI, the integration
  tests for retries, interruption and concurrency, and migrating existing
  drafts. #52 proves the whole path.
