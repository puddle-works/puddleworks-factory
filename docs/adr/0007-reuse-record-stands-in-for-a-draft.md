# ADR 0007: A reuse record stands in for a draft on the reuse paths

## Status

Proposed (2026-12-09), for
[puddleworks-factory#183](https://github.com/puddle-works/puddleworks-factory/issues/183).
The owner chose these options on 9 Dec 2026 at 15:29 UTC (RU1 a, RU2 a, RU3 a,
RU4 b). Accepted when the owner merges its pull request. The owner settled RU5,
on readiness, as option (c) on 24 Dec 2026, for
[puddleworks-factory#197](https://github.com/puddle-works/puddleworks-factory/issues/197).

## Context

When the assessment finds that a recipe or scheduled workflow in an extension
that already exists would do the job (`recipe-in-our-extension`,
`recipe-in-pack`, `workflow-in-our-extension`, `workflow-app`), the skill writes
it into that extension's own repo. Factory didn't build that repo, so there is
no Factory draft, and the visibility, round, readiness and result workflows all
stopped with `No draft of "NAME"`. A build into `@puddleworks/capture` needed
about 30 minutes of by-hand work at those four steps, and the Stagecraft
definition took the review round as `kind: unrecorded`.

## Decision

1. **A small `reuse` record stands in for the draft** (RU1 a, RU3 a). The new
   `reuse` method and `@puddleworks/puddleworks-factory-reuse` workflow write it
   once, when the branch's checkout exists: the build's name, the verdict, the
   package, the workflow, the repository, the checkout, the request and its
   source. The same record again changes nothing; a different one under the same
   name is refused.
2. **Visibility, round, publication and result work from it.** Round writes a
   real round record from the publish dry run's review skeleton, so Stagecraft
   no longer takes `kind: unrecorded`. Result writes the build result from the
   record and the recipe that answers the agreed phrases. Publication checks the
   package the recipe or workflow went into (added after the 2026.12.09.1
   release review found step 12 still needed a draft).
3. **The outcome spec and acceptance map stay in the run's scratch folder**,
   outside the repo (RU2 a). Nothing is written into a repo Factory didn't
   build.
4. **Visibility checks the whole repo** (RU4 b), not only the branch's changes,
   as it does for Factory's own apps.
5. **Readiness runs from it too, with every check that applies to any repo**
   (RU5 c): quality, the repo's tests, the review report and its round, the
   acceptance criteria, the visibility checks and the agreed phrases. Two things
   come with an app Factory builds and not with other repos: the app definition
   and the Makefile's targets. Readiness lists both as **not applicable**, in
   its record and its summary, so nobody takes them as checked. The outcome spec
   and acceptance map are read from the scratch folder.
6. **The tests run as the repo's own CI runs them.** Factory's template gives a
   `tests:` input in `ci.yml`; another repo may not. Then readiness takes the
   permissions from the first step that runs `deno test` on `extensions/models`
   as readiness runs it: from the repo root, in bash or sh. A step with a
   working-directory of its own or from its job's or the workflow's
   `defaults.run`, under an `if:` that is `false` (the step's or its job's), or
   in another shell (its own, its job's or the workflow's `defaults.run.shell`,
   or pwsh on a Windows runner) is passed over. When none is left, readiness
   runs the tests with no permissions and its note names each step passed over
   and why. A refusal names the step, not the `tests:` input, when the command
   came from one.

## Consequences

- A reuse build no longer needs workarounds at visibility, round, readiness,
  publication and result.
- The visibility check can fail on problems that were in the repo before the
  build. Its findings name each file, and the skill shows the builder how to
  tell whether the branch touched it; fixing older problems is the user's call.
- A reuse build is ready only when readiness says so, as for an app Factory
  built. There are no by-hand readiness checks left on this path.
- **The step fallback reads `if:` only for a literal false.** A step whose
  condition never holds on a pull request, such as
  `github.event_name == 'release'`, is still taken, and a matrix or `env:` the
  step relies on isn't read.
- **Windows is known only from a literal `runs-on:`.** A label or a list of
  labels naming Windows gives pwsh; a runner picked by a matrix
  (`${{ matrix.os }}`) or by a runner group (`runs-on: { group: …, labels: … }`)
  isn't read, so its shell is taken as bash.
- Readiness runs only the tests under `extensions/models/`. A criterion checked
  by a test elsewhere in the repo needs a manual check in the acceptance map.
- A repo with no tests under `extensions/models/` can't be ready.
- The scratch folder must last until the build is published. Without its outcome
  spec, readiness blocks rather than pass with no criteria.
- The `reuse-` prefix is reserved for Factory's records, so an app can't be
  named with it.
