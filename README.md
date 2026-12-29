# puddleworks-factory

Builds, tests and validates a swamp extension from a spec. The spec can be a
file, an https URL or inline JSON, and anyone can write one.

| Takes in                                                                                                  | Puts out                                                               |
| --------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| an `app-spec/v1`: what to build                                                                           | the extension's files and a `build-result/v2`                          |
| an `outcome-spec/v1`: what success looks like only                                                        | a starter `app-spec/v1` for you to finish                              |
| an `outcome-spec/v1` for an app that is already built: a newer version of its request, or another request | that request's spec and a change plan in the app's repo, to build from |

The contracts, each with an example, are in
[`docs/contracts/`](https://github.com/puddle-works/puddleworks-factory/tree/main/docs/contracts):

- [outcome-spec.md](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/outcome-spec.md):
  an agreed request that says what success looks like and who agreed it, but not
  how to build it
- [app-spec.md](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/app-spec.md):
  what Factory builds from
- [build-result.md](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/build-result.md):
  what a build produced and where it is
- [app-definition.md](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/app-definition.md):
  which settings a built app has and which are secret, for setting it up on a
  desk (Distribution owns this one; Factory keeps a copy)
- [factory-profile.md](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/factory-profile.md):
  what a builder needs to know before changing an app (its home, methods, where
  new code goes, what to reuse, its invariants), kept in the app's repo as
  `spec/factory.json`. Readiness checks a profile that is there: it parses,
  every path in it is in the checkout, and every request of the app is served by
  some method. `render` writes a starter for the builder to complete, and
  `extend` writes one for an app that has none, as `profile` does for an app
  nobody is extending; readiness blocks when it is gone. `extend`'s change plan
  quotes a profile the app already had. An app drafted before that has none,
  isn't blocked for it, and its readiness summary says so

Why Factory keeps its own copies of these contracts, and shares no code with the
other Puddleworks apps, is recorded in
[ADR-001](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/ADR-001-three-separate-apps.md).

## How it works

```mermaid
---
config:
  flowchart:
    rankSpacing: 80
    padding: 24
---
flowchart LR
    intake["Intake and reuse"]
    agree["Agree and select target"]
    implement["Generate and implement"]
    validate["Validate"]
    visibility["Decide visibility"]
    review["Independent review"]
    publish["PR and publication"]
    record["Record"]

    intake --> agree --> implement --> validate
    validate --> visibility --> review --> publish --> record
```

1. **Intake and reuse**: read the spec and check it against its contract. For an
   outcome spec, `assess` records whether an existing extension method or recipe
   already does the job, so a recipe or workflow for it is written instead of a
   new app, or nothing is built. A request that changes an app already built
   goes to that app, not to a new one.
2. **Agree and select target**: from an outcome spec, prefill an app spec and
   agree its open choices; make the app's own repo and a draft branch in it.
3. **Generate and implement**: generate a starter app that passes its own tests,
   then build the behaviour test-first.
4. **Validate**: format, tests, contracts, guardrails and quality all pass.
5. **Decide visibility**: public is the normal outcome. A private extension is
   the exception, and needs a reason, how long, and what would make it public.
   It is settled here, before the review.
6. **Independent review**: a reviewer that didn't build it checks it against the
   spec, and readiness checks that nothing is left.
7. **PR and publication**: a pull request to the app's repo or, with `delivery`
   set to `push`, a fast-forward of `main` to the reviewed commit once the owner
   says yes to it; then one question once everything has passed. On a named
   person's yes the repo goes public and the package is published, and the
   registry is checked from outside.
8. **Record**: a build result says where the build went and what was published.

These are the stages in
[the quality and gates plan](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/factory-quality-and-gates-plan.md#lifecycle-and-gates),
which says what each must have before the next. Today the `factory-build` skill
keeps them in order, and each Factory method checks what it needs before it
acts.
[ADR-002](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/ADR-002-stagecraft-runs-the-stages.md)
chose `@swamp/stagecraft` to run the stages. Its definition, a copy of
Stagecraft's `build-swamp-extension.yaml` example with Factory's stages added,
ships in the package. With the skill's `engine` setting at `stagecraft`, a
Stagecraft work item keeps the stages; at `steps`, the default, the skill's
steps do, and you don't need Stagecraft to build.

## What is in the package

| Kind     | Name                                           | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------- | ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Model    | `@puddleworks/puddleworks-factory/draft`       | `render` reads a spec and writes the extension, its tests, a workflow, the manifest, the app docs, a CI workflow and a starter builder profile; `profile` writes that starter for an app that has none; `planReview` records a review of the build plan; `visibility` checks the files, the history and the names before it goes public, and keeps the reason when it is to stay private; `round` starts and counts each review round, eight at most, which the builder's agent runs without asking; `readiness` checks the review before publishing, against a fresh quality score and test run of the checkout, and the app definition against the type, and the builder profile when there is one; `publication` makes a published package public, or checks it is not; `pushCheck` checks the exact push about to be made, by a person to an Amp project or by the skill to GitHub |
| Model    | `@puddleworks/puddleworks-factory/web`         | `serve` shows every app by stage, and each app's records, on a read-only page on 127.0.0.1                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Model    | `@puddleworks/puddleworks-factory/gate`        | `check` says whether a build is ready at one approved commit, and records it with every blocker; `latest` answers from that record                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Workflow | `@puddleworks/puddleworks-factory-assess`      | Runs `assess`: before anything is built, records whether an existing extension method or recipe already does what an outcome spec asks, and so whether to write a recipe or workflow for it, build nothing, extend one of our own extensions, or build an app                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Workflow | `@puddleworks/puddleworks-factory-prefill`     | Runs `prefill`: turns an `outcome-spec/v1` into a starter `app-spec/v1`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Workflow | `@puddleworks/puddleworks-factory-build`       | Runs `render` on the `puddleworks-factory` instance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Workflow | `@puddleworks/puddleworks-factory-revise`      | Runs `revise`: takes an app already built to a newly agreed version of a request's spec, writing the new spec and a change plan into that request's folder, never the code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Workflow | `@puddleworks/puddleworks-factory-extend`      | Runs `extend`: changes an app already built for another request, writing that request's spec and a change plan into a folder of its own and recording it as the request being built, never the code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Workflow | `@puddleworks/puddleworks-factory-profile`     | Runs `profile`: writes a starter builder profile, `spec/factory.json`, for an app that has none and that nobody is extending, and lists it in the app's record; a usable one already there is kept as it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Workflow | `@puddleworks/puddleworks-factory-visibility`  | Runs `visibility`: checks the built app's repo and its history before it goes public, or keeps the reason it stays private                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Workflow | `@puddleworks/puddleworks-factory-publication` | Runs `publication`: after the push, on the yes a named person gave to that commit, makes sure the package is public and checks the registry from outside; for private, checks it is not public                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Workflow | `@puddleworks/puddleworks-factory-reuse`       | Runs `reuse`: for a recipe or workflow written into a repo Factory didn't build, records what stands in for a draft, so `visibility`, `round` and `result` work without one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Workflow | `@puddleworks/puddleworks-factory-plan-review` | Runs `planReview`: records a review of the build plan against the spec, with the plan's hash, so it stays with that version of the plan                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Workflow | `@puddleworks/puddleworks-factory-readiness`   | Runs `readiness`: scores and tests the checkout itself, checks the review report is for its current content hash and that each acceptance criterion's tests passed, and writes a one-screen summary                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Workflow | `@puddleworks/puddleworks-factory-round`       | Runs `round`: starts a review round once the publish dry run is clean but for the review, counts it against the limit of eight, and carries the last review over a change that only bumps the version, and after a publish answers with the published version's round when only `spec/` changed                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Workflow | `@puddleworks/puddleworks-factory-result`      | Runs `result`: writes a `build-result/v2` for the last draft of a spec, with what was published                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Workflow | `@puddleworks/factory-readiness-gate`          | Runs `check`: Factory's visibility and readiness assessments at the approved commit, with the checks around them, as one ready or blocked record                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Workflow | `@puddleworks/factory-readiness-gate-recipe`   | Runs `latest`, for the phrase "readiness for" and an app's name: the last answer recorded, without running a check                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Skill    | `factory-build`                                | Takes a spec to a published extension: check for reuse, agree the spec, make the app repo, generate, build test-first, check, settle visibility, publish on one yes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

## Use

Install the package and create the model instance once, with your own collective
in place of `@YOUR-COLLECTIVE`. Keep the backslash, because swamp otherwise
reads a value starting with `@` as a file to load:

```bash
swamp extension pull @puddleworks/puddleworks-factory
swamp model create @puddleworks/puddleworks-factory/draft puddleworks-factory --global-arg 'typeScope=\@YOUR-COLLECTIVE'
```

`typeScope` is the collective each app is published under: it starts the app's
model type, manifest name and workflow name. It is required and has no default.
swamp accepts a model created or saved without `typeScope`, so every method
checks it; swamp itself rejects a malformed value. Every method of a model
without a usable `typeScope` stops before it reads, writes or calls anything,
with a message saying how to add it. `swamp extension push` refuses a package
named for a collective you are not a member of. `assess` counts an extension as
one of our own, to write a recipe in its repo or to extend it, when its
collective is the model's `typeScope` or one the model's `ourCollectives` lists.
`ourCollectives` defaults to none, so another team's extensions, Puddleworks'
included, are external. To count another collective of yours, add
`--global-arg 'ourCollectives:json=["@YOUR-OTHER-COLLECTIVE"]'` when you create
the model.

Until 2026.12.24.1, `typeScope` defaulted to `@puddleworks`, Puddleworks' own
collective, and an instance made before 2026.12.09.1 was given `@puddleworks`
and `@mesgme` as its own when it upgraded. If you upgrade from an earlier
version and never set `typeScope`, every method stops until you add it. Run
`swamp model edit puddleworks-factory` (or your model's name) and add
`typeScope: "@YOUR-COLLECTIVE"` under `globalArguments`, or add that line to the
model's file, `models/@puddleworks/puddleworks-factory/draft/<name>.yaml`.
(`--global-arg` only works when a model is created.) A model the
`/factory-build` skill made before may hold `typeScope: "@puddleworks"`, the old
default; the skill now stops when it differs from your `collective`, and you fix
it the same way. An instance that upgrades now gets no other collectives. One
that was given `@puddleworks` and `@mesgme` by the old upgrade loses them when
it upgrades to 2026.12.24.2: the upgrade removes `ourCollectives` when it is
exactly `["@puddleworks", "@mesgme"]`, the list the old upgrade wrote, and keeps
any other list, the same two in another order included, as your own choice. If
you want those collectives as your own, add them back with `swamp model edit`
after upgrading; the upgrade runs once and doesn't remove them again
([ADR 0009](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0009-typescope-has-no-default.md)).

### Before your first build

A first `/factory-build` needs three more things. The skill checks each before
it starts and stops, naming what is missing, rather than finding out partway
through:

- **`factory-build.json`** at the root of the swamp repo you run from, with at
  least your GitHub organisation, your template repo and your collective:
  `{"org": "acme", "template": "acme/app-template", "collective": "@acme"}`. A
  build into an existing Amp project needs only the collective, with the
  project's URL as `repository=` for that run (below). None of the three has a
  default, so the skill stops and names the one that is missing, rather than
  making your app repo in Puddleworks' organisation, from its template, or
  publishing under its collective. The template must give each app the
  `Makefile` targets and `contracts.ts` the skill names. The other settings have
  defaults (the table below).
- **A desk**: a swamp repo where `@puddleworks/recipes` is installed
  (`swamp extension pull @puddleworks/recipes` there), usually the one the
  router runs in. Step 2 uses it to find a recipe that already answers the
  request, and readiness uses it to check the app's recipe answers each agreed
  phrase. An app with no recipe doesn't need one.
- **With `reviewers` set to `herdr` only**: Herdr's `hc` CLI on the `PATH`, the
  `claude-reviewer` role template (install Nightwire's templates with
  `sh extras/deploy-templates.sh`), and a git checkout of the agent exchange at
  `$AGENT_EXCHANGE`, else `~/git/agent-exchange`, where each review's verdict is
  committed. The default, `subagent`, needs none of these.

### From an outcome spec

Run `/factory-build <path to the outcome spec>` in Claude Code. It uses these
settings, read from `factory-build.json` at the root of the swamp repo you run
from (a key you leave out keeps its default, except `org`, `template` and
`collective`, which are required; an argument such as `org=acme` overrides for
one run):

| Key          | Default                                   | What it sets                                                                                                                                                                                               |
| ------------ | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `org`        | none: required                            | GitHub organisation or user that owns each app repo                                                                                                                                                        |
| `template`   | none: required                            | Template repo each app repo is made from                                                                                                                                                                   |
| `secrets`    | `["SWAMP_API_KEY", "SWAMP_SIGNIN_TOKEN"]` | Your org's Actions secrets granted to a new repo (by name, from `org`); `[]` grants none                                                                                                                   |
| `collective` | none: required                            | Collective the apps are published under                                                                                                                                                                    |
| `engine`     | `steps`                                   | `steps` follows the skill's steps; `stagecraft` drives a Stagecraft work item (see ADR-002 above)                                                                                                          |
| `reviewers`  | `subagent`                                | Who reviews in steps 6 and 10: `subagent` starts an `Agent` subagent; `herdr` starts a fresh read-only Herdr reviewer per round and records its verdict in the agent exchange                              |
| `delivery`   | `pr`                                      | How the reviewed head reaches `main`: `pr` opens a pull request, merged once the build result is recorded; `push` fast-forwards `main` to it once you approve that commit, with no pull request (ADR 0024) |

```json
{
  "org": "acme",
  "template": "acme/app-template",
  "secrets": [],
  "collective": "@acme"
}
```

Your template needs a `Makefile` with `test`, `contracts-check`,
`guardrails-check` and `publish` targets, and a `contracts.ts`. The skill first
checks whether an existing extension or recipe already does what the outcome
spec asks, and asks you whether to use it. To build a new app, it prefills an
app spec, asks you to confirm the name, inputs, output, settings and delivery,
uses an existing approved Amp project or makes the app's GitHub repo from your
`template` if it does not exist yet (asking first), makes the `draft/NAME`
branch (in a new git worktree for GitHub), writes both specs to `spec/` there
(the outcome spec in `spec/requests/<request id>/`), and generates the draft. It
then builds the behaviour test-first, gets it through the checks (tests,
contracts, guardrails, quality 100%), has a fresh agent that has not seen the
build review it against the spec, opens a PR to a GitHub app repo, and publishes
it publicly on your one yes to a one-screen summary. It asks about a private one
only with a reason. For an Amp project it skips the GitHub PR and CI steps,
leaves the branch unmerged and stops before every push (below). Aim for about an
hour. To prefill by hand instead:

```bash
swamp workflow run @puddleworks/puddleworks-factory-prefill \
  --input outcomeSpec=https://raw.githubusercontent.com/puddle-works/puddleworks-factory/main/docs/contracts/outcome-spec.v1.example.json \
  --input out=$HOME/weekly-stock-count.app-spec.json
```

Fill in the blanks the run lists (see
[outcome-spec.md](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/outcome-spec.md)),
then build from that file.

#### New extension or update

An outcome spec can say whether the request is for a new extension or an update
to one that is already published, in `specification.change`. The tool the spec
came from records it when the request is agreed. Factory uses it to decide who
builds the request:

- **No `change`** (every spec agreed before the field): Factory works as it
  always has, and you or the skill's reuse check decide.
- **`new`**: the main Factory, this one, builds a new app.
- **`update` to an extension with a factory of its own**: that factory builds
  it. You list these extensions yourself, in the draft model's `ownFactories`
  setting (below). Factory builds nothing for them: prefill tells you where the
  update goes, and `extend` and `revise` stop and name the place.
- **`update` to any other extension**: the main Factory builds the update in the
  extension's own repo, the way it changes any app that is already built (see
  [Change an app that is already built](#change-an-app-that-is-already-built)).
  It doesn't refuse the build. It tells you the extension has no factory of its
  own yet and needs one: in prefill's warnings and its record's `route`, at the
  top of the change plan, and in the skill's final report.

`ownFactories` starts empty, so until you add an extension, every update is
built by the main Factory. To add one, run
`swamp model edit puddleworks-factory` and add an entry under `globalArguments`,
with the extension and the https address of the repo or Amp project where its
factory lives:

```yaml
ownFactories:
  - extension: "@your-collective/stock-count"
    at: "https://github.com/your-org/stock-count"
```

Each extension may be listed once.

If the spec says one thing and you know another, such as an update to a
different extension, the skill and the change plan ask you which it is before
anything is planned
([ADR 0036](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0036-the-spec-says-which-factory-builds-it.md)).

### From an app spec

Build from a spec on disk, at an https URL, or inline. `targetDir` is a checkout
of the app's own repo and `repository` is its https URL. `specDigest` is the
SHA-256 of the spec a person approved, taken when they approved it; here
`DIGEST` stands for it:

```bash
# When the person approves spec.json, its SHA-256 is DIGEST:
sha256sum $HOME/specs/spec.json | cut -d' ' -f1

swamp workflow run @puddleworks/puddleworks-factory-build \
  --input spec=$HOME/specs/spec.json --input specDigest=DIGEST \
  --input targetDir=$HOME/dev/obsidian-puddle-scanner \
  --input repository=https://github.com/example/obsidian-puddle-scanner

swamp workflow run @puddleworks/puddleworks-factory-build \
  --input spec=https://example.com/specs/scanner.json --input specDigest=DIGEST \
  --input targetDir=$HOME/dev/obsidian-puddle-scanner \
  --input repository=https://github.com/example/obsidian-puddle-scanner

# Inline JSON is hashed exactly as passed, and $(cat) drops the last newline,
# so DIGEST is the SHA-256 of the same text:
S=$(cat $HOME/specs/spec.json); printf %s "$S" | sha256sum | cut -d' ' -f1
swamp workflow run @puddleworks/puddleworks-factory-build \
  --input "spec=$S" --input specDigest=DIGEST \
  --input targetDir=$HOME/dev/obsidian-puddle-scanner \
  --input repository=https://github.com/example/obsidian-puddle-scanner
```

For a spec at a URL, `DIGEST` is the SHA-256 of the text that URL serves.

A spec URL may carry a login or token: the Factory fetches with it, and stores,
logs and shows the URL without it. Swamp itself keeps workflow inputs as given
in its run records under `.swamp/`, so prefer a spec URL that needs no token, or
download the spec and pass the file.

`targetDir` must be the real path of the root of a checkout or worktree of the
app's own swamp repo: it has a `.swamp.yaml`, its git origin is `repository`,
and with `--input branch=…` it has that branch checked out. A path through a
symlink or `..`, a folder inside a checkout, a checkout of another repo, and the
Factory's own checkout, or anything inside it, are refused before anything is
written. So is a draft file whose path inside the checkout is a symlink or a
folder, and a checkout whose `manifest.yaml` is a folder, isn't a regular file
(a named pipe, or a symlink that loops or leads nowhere) or can't be read:
render, and every other method that checks a checkout, says so by name, without
the checkout's path, before anything reads it, and writes nothing. Above the
checkout, such a `manifest.yaml` is passed over, but one that can't be read is
refused, saying how many folders up it is. A spec argument that is a folder, or
isn't a regular file, is refused in plain words too. The draft goes in its root:
the extension and its test in `extensions/models/`, the workflow in
`workflows/`, and `manifest.yaml`, `README.md`, `LICENSE`, an app section in
`CLAUDE.md` and a starter builder profile, `spec/factory.json`. GitHub drafts
include `.github/workflows/ci.yml`; non-GitHub drafts include
`factory-test.json` instead. An existing `LICENSE`, `.github/workflows/ci.yml`,
`factory-test.json` or `spec/factory.json` is kept, and the rest of `CLAUDE.md`
is left alone. `.gitignore` gets a `/models/` line, after the template's own, if
it hasn't one: running the app for real creates its model instance there, with
settings for that machine, so `git add -A` leaves it out and `round` isn't
stopped by it. `extensions/models/` is still committed. A spec that breaks the
contract writes nothing and lists every broken rule. Existing files are kept
unless you pass `--input overwrite=true`. A spec whose text no longer matches
`specDigest`, the SHA-256 of the spec a person approved, writes nothing: it
isn't the spec they approved. Without `specDigest`, nothing is written either.
The drafted package says `visibility: public`, the normal outcome;
`--input visibility=private` drafts a private one. Nothing is public until a
person says yes, once it is built (below).

`visibility` and `readiness` run the same checks on the checkout they read,
against the repository the draft was rendered for, so a later check can't be
pointed at another repo or at the Factory. These checks bind what the Factory's
own methods read and write. They do not confine the agent that drives a build:
its own edits, `git` and `gh` commands run with whatever the agent's tools
allow. Run the build from the app's checkout with its tools limited to that
checkout, and change the Factory itself only as separate work.

If the spec has a `specification.recipe`, the phrases agreed for the app, and
one method call can answer them, the draft also writes
`workflows/workflow-NAME-recipe.yaml`, lists it in the manifest and adds the
`puddlerouter-recipe` label, so `@puddleworks/recipes` can route those phrases
to the app once it is published. The builder sets its `each.line`, the one thing
the draft can't know. If they need free text, there is no recipe, and the app's
`CLAUDE.md` and the readiness summary say why.

A recipe calls one method and has 10 s to answer, so an app with several steps
keeps one method that does them all, in process. One too slow for that, or with
a step from another extension, adds a method that answers from the latest stored
result, and points the recipe at it. A method that changes nothing can say so:
`effects-read` in the manifest's labels lets the recipe answer without asking
first.

Once it is built and passes its checks, commit everything and run the visibility
checks. `quality` is
`swamp extension quality manifest.yaml --json | jq .percentage` in the app repo,
`provisionalQuality` is `.ifProvisionalEarned.percentage` from the same output
(0 when nothing is provisional), and `repoVisibility` is the GitHub repo's
(`public` or `private`), or `unknown` for an Amp project nobody has checked.
Some quality points, such as a verified public repository, are provisional: only
the registry awards them, at push. The quality check passes when either
percentage is 100.

```bash
swamp workflow run @puddleworks/puddleworks-factory-visibility \
  --input name=obsidian-puddle-scanner --input quality=87 --input provisionalQuality=100 \
  --input repoVisibility=private --input decision=public --input namesFile="$PWD/names.txt"
swamp data query 'behavior("puddleworks-factory") && name == "visibility-obsidian-puddle-scanner"' \
  --select content --json | jq '.results[0] | {decision, commit, canBePublic, problems, checks, findings}'
```

`namesFile` lists the people, clients and teams the repo must not name, one a
line, in a file outside the app's checkout; its names are never recorded or
shown. A decision to stay private is `decision=private`, without `namesFile`,
and with all three of `privateReason`, `privateUntil` and `publicWhen`.

Every app is checked as if it will be public, since a private repo can be made
public later. It can be public only when the licence, repository, quality,
secrets, `emails` and `internal-details` checks pass (`canBePublic`), and
readiness holds a private app to the same checks. `emails` refuses any address
in the files, tests included, and in the author, committer and trailers of each
commit that origin's main does not have yet. Documentation addresses
(`example.com`, `.example`, `.invalid`, `.test`), no-reply addresses and the
coding tools' own addresses are allowed. To list those commits, visibility and
readiness run `git log` in the checkout as a subprocess, without a shell. A git
that gives no answer in 60 seconds is stopped, and the check fails and says so.
A commit's finding names it and where, like `commit abc1234 (Co-authored-by)`:
set `git config user.email` to your GitHub no-reply address, then amend or
rebase the commits main doesn't have yet. `internal-details` refuses home paths,
internal hosts and private IPs. Spec wording that says it is for one team is
shown for you to look at, and decides nothing. Secret-looking values in test
code (`*_test.*`, `test_*`, `tests/`, in a source file) are still scanned but
reported as their own `secrets-in-tests` signal for a person to look at, since
most are fixtures and real secrets do get pasted into tests. Other files in
those places, like `tests/.env`, count as config, so they fail `secrets`.

Going public takes the repo's whole history with it, so a public decision needs
two more checks to pass. `history` looks for the same secrets, addresses and
internal details in every version of every file and every commit message on
every branch, tag and pull request, and `names` looks for the names in
`namesFile`, in the files and the history. In a repo that is public already they
read only what its default branch lacks. To do that, visibility and readiness
run `git` in the checkout and fetch from origin, which stores no branch or tag.
Every check that reads the checkout with `git` gives it only what it needs,
never your whole environment, so a `GIT_DIR` or similar setting can't make it
read another repo, except `pushCheck`, which checks the push you are about to
run and so gives git your environment, as that push will, but refuses while
`GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE`,
`GIT_OBJECT_DIRECTORY` or `GIT_NAMESPACE` is set. For the history check's fetch,
git also gets an ssh agent, proxy settings and where your CA certificates are
([ADR 0032](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0032-git-gets-a-cleared-environment.md)).
Old test code and addresses on commits other than this branch's new ones are
listed as `history-to-see`, for a person to look at. That includes the Initial
commit GitHub writes when `gh repo create --template` makes the repo, which
names the account's address unless it keeps it private: the skill checks that
commit straight after making the repo, offers to replace it before anything else
is pushed, and names any address left, by domain, in the publish question. The
text of a pull request and its CI logs are not read.

The history check's fetch and `ls-remote` read your global git config, so an
`insteadOf` or credential helper set there still works, but no hook
(`core.hooksPath`) or `core.fsmonitor` command runs during them, neither a
global one nor the checkout's own. A hook set in your global or system git
config (`hook.<name>.command`) is turned off for them too, even one whose name
holds a space, `=`, tab or `.`, or is empty (a `[hook ""]` section). A hook set
in the checkout's own git config makes the history check refuse, naming the
hook: remove it from the checkout's config, then run the check again. The other
checks that read the checkout with `git` use only the checkout's own git config,
not your global or system config, so a setting there can't hide a file from them
or run a command. That means your `safe.directory` setting doesn't apply to
them: if the checkout belongs to another user, git refuses to read it, and,
whether your git is new or old, and even if git warns about something first, the
check fails with "This checkout (NAME) belongs to another user, so Factory won't
read it", naming only the checkout's folder. Two cases show git's own message
instead, with the full path: on Windows with git 2.38 or later, because git adds
lines about the owner to its message, and when the checkout's path contains a
line break. Factory recognises git's message by its text, so a checkout whose
own git config is deliberately crafted to imitate it, with a line break after
git's "To add an exception…" line, can make Factory say the checkout belongs to
another user when something else went wrong; nothing leaks, only the reason is
wrong. The history check's own reads of the checkout are the same, so
`visibility` and `readiness` say this too, and a global `safe.directory` doesn't
help them either. Run the Factory as the user who owns the checkout, or clone it
again as yourself. It also means a file ignored only in your global git config,
such as `.DS_Store` or an editor's folder, counts as uncommitted, so `round`
won't start, `result` refuses a published result and `visibility` lists it:
ignore it in the checkout's `.gitignore` or `.git/info/exclude`, or remove it
(ADR 0032).

The manifest and `.github/workflows/ci.yml` must say what was decided before the
review, since the review is of the content hash and the manifest's visibility is
part of it
([ADR 0008](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0008-public-on-one-yes.md)).

Before publishing, have someone other than the builder review it, in at most
eight rounds without further approval. Commit everything first, then start each
round with `round`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-round \
  --input name=obsidian-puddle-scanner
swamp data query 'behavior("puddleworks-factory") && name == "review-rounds-obsidian-puddle-scanner"' \
  --select content --json | jq '.results[0].latest | {kind, round, file, base, changed}'
```

A round starts only when the publish dry run has nothing but the review left to
fix, and the version isn't published yet, so publishing can't need another
round. A warning a GitHub app accepts on purpose is named in `ci.yml`'s
`accepted-warnings:`, as the publish job takes it. An Amp project accepts none:
every dry-run warning blocks its round, even with a `ci.yml` in its checkout.
`kind` is `review` for a round, with `round` its number; round 2 names the round
before in `base`, the files changed since in `changed` (an acceptance map
committed with the fixes included), and the round before's report in `previous`.
That report is never committed, since the fixes change its content hash, so
`round` reads it and then removes it from the checkout; a committed report is
left alone. The skill runs rounds up to the eighth without asking you, fixing
what each finds; you are asked only to publish. A ninth round fails until you
agree and it is run with `--input grant=true`, and each one after needs a yes of
its own
([ADR 0006](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0006-claude-runs-review-rounds.md)).
The same content again is the same round. After a version is published, the next
version is a new build: `result` with `publishedVersion` records the version on
the rounds, and the count starts again after it. If that publish left the draft
record behind the agreed spec, and only `spec/` changed since, the app can be
made ready again at the published version: in the build's own checkout, delete
the outcome spec `revise` names when it refuses, run `revise` again, commit
`spec/`, and `round` answers with the round that version was published from
instead of refusing, records nothing and counts nothing. readiness counts it,
and `result` with `publishedVersion` set to that version writes the build result
at the agreed spec version. That holds only while `version-exists` is the dry
run's one blocker, the checkout is the exact content that round reviewed (not an
earlier round of the same version), and each shipped recipe tag names its own
request at the spec version that request is recorded at; otherwise `round` names
the files that name another version, or a request not on record, and asks for
the next version
([ADR 0029](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0029-back-to-ready-after-a-publish.md)).
A change that only bumps the version (the manifest's `version:`, a behavior's
`version:` and a no-op upgrade to it) is `carried`: `round` writes the last
committed review to the new report path, once the content hash with the bump
undone is the one that review was for. To check that it starts `git` and `swamp`
as subprocesses, without a shell, and copies the checkout to a temporary
directory. `committed` means a complete report for this exact content is already
committed, and the build has no round yet. Once it has one, a committed report
that no recorded round is of counts for nothing: it is not a round, a bump
doesn't carry it over, and the count goes on; `round` says so in its log. A
build is the rounds since the last publish, of any kind, `carried` included.
Rounds already on record still count as recorded, even a `committed` one
recorded before 2026.11.13.1 with no review behind it (the bypass #155 closed):
readiness passes its content and a bump can carry it over.

For a round, write the review report from the publish dry run's skeleton, and
map each acceptance criterion in the request's outcome spec
(`spec/requests/<request id>/outcome-spec.v*.json`) to the tests that check it
in `acceptance.json` beside it. The round's record says which folder, as
`specDir`; in an app built before requests had folders it is `spec/` itself
(`{"criteria": [{"id": "AC1", "tests": ["a Deno.test name"]}]}`; when no test
can check one, give it
`"manual": {"check": "what was run and seen", "by": "who", "passed": true}`
instead). A manual check that can only run on the published version says
`"after": "publish"` and has no `passed` yet: readiness lists it under
`afterPublish` rather than blocking, and `result` with `publishedVersion`
refuses until the map says it passed on that version: each one readiness listed
for that version, and each one the map marks, needs `"passed": true` with its
`check`, its `by` and `"version"` the version published. A criterion readiness
listed stays listed by the next readiness check of the same version until it
passes, even if the map no longer marks it, and the result refuses it when the
map is missing. The result relies on readiness having checked the version
published, as step 12 of the skill does; with no readiness of that version, it
checks only the criteria the map marks. Then check nothing is left. `review` is
the report's path, from the dry run:

```bash
swamp workflow run @puddleworks/puddleworks-factory-readiness \
  --input name=obsidian-puddle-scanner \
  --input review=swamp-extension-review/_puddleworks_obsidian-puddle-scanner-HASH.json
swamp data query 'behavior("puddleworks-factory") && name == "readiness-obsidian-puddle-scanner"' \
  --select content --json | jq -r '.results[0] | .ready, .summary'
```

It is ready when the report matches the manifest's name and version with no
`issue` or `pending` verdict, a round is recorded for the content as it is now,
every criterion has a test that exists or a manual check, and every required
visibility check passes, whatever the manifest's visibility. It runs the app's
tests itself, with swamp's deno and the permission flags of `ci.yml`'s
`deno test` command (the `tests:` input, or, with none, the first step that
tests `extensions/models`), logs those flags, and gives up after five minutes,
stopping every process still in the tests' process group, one that ignores the
request to stop included. A process that left the group, such as one started
with `setsid`, is not stopped. **It passes on that command's `--no-config` or
`--config <file>`** (also `-c <file>` and `--config=<file>`), so its deno reads
the same config as CI's. A config option grouped with other short flags (`-qc`),
a file joined to `-c` (`-cci.json`) or a config path the shell would expand is
refused. It reads the command as `sh` does: only spaces, tabs and newlines
separate words, so a no-break space or a byte-order mark stays part of its word
(`-E=HOME` followed by a no-break space grants nothing for `HOME`)
([ADR 0023](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0023-readiness-reads-the-tests-command-as-sh-does.md)).
**With no `tests:` input, a step counts only if CI runs it as readiness does**:
from the repo's root and in bash or sh. A step with its own `working-directory`,
or under a job's or the workflow's `defaults.run.working-directory`, one whose
`if:` is `false`, and one run in another shell (`shell: pwsh`, say, or a Windows
runner's default) is passed over. Windows is recognised only from a `runs-on:`
written out as a label or a list of labels: a runner picked by a matrix
(`runs-on: ${{ matrix.os }}`) or by a runner group isn't read, so its shell is
taken as bash. Variables set with `env:` aren't read either. Any other `if:` is
taken as holding. When every such step is passed over, readiness runs the tests
with no permissions and says which steps it passed over and why. The app's own
model files must have nothing left from the skeleton: the sentence calling `run`
a stub, `TODO(draft)`, or result `items` still typed `z.unknown()`. The README
the skeleton writes, which ships in the package, names `CLAUDE.md` without
linking to it, and leaves out a spec address only this machine or network can
open (localhost, 0.x, a private or shared block such as 10.x or 100.64.x, a
link-local address, the local-use NAT64 block 64:ff9b:1::/48, a `.local` name or
a name with no dot, also when written as IPv6, including behind the NAT64 prefix
64:ff9b::, or with a trailing dot), keeping the version and hash; `CLAUDE.md`,
which doesn't ship, keeps the link.

Other IPv6 forms that carry an IPv4 address, such as SIIT (`::ffff:0:a.b.c.d`)
and 6to4 (`2002::`), and `fe81::` to `febf::` count as public.

Once round 2 is recorded, anything that ships is frozen: a later change blocks
until it is undone or the user grants another round. The summary fits on one
screen: confirm publishing against it. The record hides email addresses in the
criteria, the checks done by hand, the review's notes and the blockers. Only the
agreed example phrases keep theirs, since the build result reports each phrase
exactly.

Write the build result once the draft is pushed. Add `pullRequest` once the pull
request is open or, with `delivery` set to `push`, `pushedCommit` instead: the
URL of the reviewed commit on `main`, `.../commit/<full hash>`, which readiness
takes too. Add `publishedVersion` with `publishedVisibility` once it is
published. **A published result needs a ready build:** the latest readiness
check since the latest render must be at that version, ready, and must record
the content hash it checked. The check must also be of what `buildRef` names:
the checkout readiness checked must be at that commit, with nothing changed on
top of it but the review report and acceptance map a reviewer writes, and
`result` scores it again with `swamp extension quality`, whose content hash must
be the one readiness recorded. Otherwise `result` names what is missing, the
check's blockers, or what differs, and records nothing, so a build no review
round covers, or one changed after readiness, can't be recorded as published
([ADR 0031](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0031-a-published-result-needs-a-ready-build.md)).
A result with no `publishedVersion`, for a build the user stopped before
publishing, reads no readiness and is written as before. `result` then asks the
registry, and records nothing when it doesn't stand behind the version
([ADR 0022](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0022-result-checks-the-registry.md)).
For a public package the version must be in the registry's public list of
versions, exactly. For a private one, which only its own collective can see,
`swamp extension version`, signed in as you, must report a latest version at
least as new. **For a private package, a version that was skipped below the
latest isn't caught:** swamp reports only the latest, so the check can't see a
gap under it. When the registry can't be reached or gives an answer that can't
be read, `result` records nothing and says to run it again.
`publishedVisibility` is not how it was pushed: it is who can see the package
once the publication step below has run, `public` after a public decision is
carried out or for a package that was already public. Write the published result
after that step. Then `buildRef` is the commit it was published from, not the
branch, which can move or go once the pull request is merged. When the spec has
a recipe, readiness has already sent each phrase through the recipe engine, in a
throwaway swamp repo so your checkout stays as it is, and the result reports how
each went. To do that it starts `swamp` as a subprocess, without a shell, and
needs network access. It shows a phrase reaches the app, and that the method the
recipe calls exists. It runs the app only if the manifest says `effects-read`,
to block a recipe slower than 10 s; any other app isn't run, and the summary
says its speed wasn't timed. Before timing, it sets up the instance the recipe
uses, copying its settings from the app's own instance under `models/`. If the
app has a required setting and no instance there gives it a value, the summary
names that setting and says speed wasn't timed. If you have checked the answers
too, pass your own, for example
`--input 'examples:json=[{"phrase":"which notes need a request","passed":true}]'`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-result \
  --input name=obsidian-puddle-scanner \
  --input buildRef=draft/obsidian-puddle-scanner \
  --input out=$HOME/obsidian-puddle-scanner.build-result.json
```

Once published, the result carries the recipe the build published, as its
`puddlerouterRecipe` tag says (`recipe`: its `id`, its `empty` answer and the
agreed phrases found answered). When the app publishes several recipe workflows,
it carries `recipes` instead: each recipe with the agreed phrases its pattern
matches, as puddlerouter matches them. If a phrase is matched by no recipe or by
two, the result leaves the recipes out and logs why.
[build-result-v2.md](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/contracts/build-result-v2.md)
says how.

An outcome spec for an app (`specification.kind: app`) gets no recipe, even if
it has phrases: `prefill` leaves the recipe out and warns that it did, and the
result logs that it has none. Such a request is released once its outcome owner
has tried the published version against each acceptance criterion, not on a test
of phrases through puddlerouter.

The build result names the app's definition (`appDefinition`), and `result`
writes a copy of it beside `out`. `render` writes that file,
`NAME.app-definition.json`, at the root of the app's repo and ships it in the
package: it lists every setting from the spec, and whether it is secret, so a
desk that pulls the package knows what to ask for when it sets the app up.
Readiness blocks publishing when the file is missing, isn't shipped, or
disagrees with the type's global arguments as swamp loads them.

One yes covers all of it: publishing that exact commit, and making the app's
GitHub repo public. Ask for it once readiness passes, since it can't be undone.
Then make the repo public, push the package, and make sure the registry shows
it, passing the name of the person who said yes and the commit they said yes to:

```bash
swamp workflow run @puddleworks/puddleworks-factory-publication \
  --input name=obsidian-puddle-scanner --input decision=public --input approvedBy="Priya Shah" \
  --input commit=0123456789abcdef0123456789abcdef01234567
```

It refuses, and changes nothing, unless the last visibility check was for a
public decision, of that commit, and passed. A push that says public sends the
registry nothing about visibility, so a new package follows its collective's
default until this step. It runs
`swamp extension visibility <package> --set public --yes`, then asks
`https://swamp-club.com/api/v1/extensions/<package>` with no login: 200 means
public, 404 private. For a private decision it sets nothing and checks for
the 404. A package public without a public decision fails the run. The registry
has 30 seconds to answer. If it doesn't, or swamp doesn't finish, the run fails
with a problem that says whether the package may already be public, and the
record is still written; running it again is safe. swamp runs in the checkout of
the build. When that is gone, as after its pull request is merged, the run
refuses before anything is set: pass `targetDir`, any folder that exists, since
swamp only asks the registry from there. The record's `after` is the visibility
to give the build result. Where a package is shared privately, sharing means
adding someone to the collective, and a copy someone already pulled keeps
working after they leave it.

A later version of a package that is already public can only be public. The
registry refuses a private push of a public package, and a push never changes a
package's visibility, so it is public the moment it is pushed. The skill reads
the package's visibility with `swamp extension visibility <package> --json`
first, and doesn't offer private then.

A build begun when every first push was private keeps its private manifest and
its review: run the visibility checks with `decision=public` and that as the
`privateReason`. The one yes then covers the private push and making it public.

Factory's Stagecraft definition (`docs/stagecraft/factory-build.yaml`, run by
the Swamp team's `@swamp/stagecraft` extension) follows the same order. Its
visibility stage records public without asking, and needs a person's approval
and the three-part reason for private. Its `pr` stage needs the visibility
checks to have passed on the pull request's head, and asks the one question. Its
release stage makes the repo public and pushes with the approved visibility, and
for a public decision the `publication` stage passes only when Factory's
`publication` workflow ran with the name and the commit from that yes and the
registry shows the package public. A work item keeps the definition it started
on.

The last step is to record the file against the request, in the tool the spec
came from. Factory doesn't call that tool; the builder runs the tool's own
method for it. Record the first result too, written once the draft is pushed, so
the request shows the build is under way. A tool that matches a result to its
request by `source`, version and spec hash can't take a build from a
hand-written app spec, which has no `source`.

### Building into an Amp project

Factory builds into a GitHub repo or into an Amp project,
`https://ampcode.com/@NAMESPACE/PROJECT`, and no other host
([ADR 0026](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0026-amp-repository-origins.md)).
Pass the project's URL as `repository` and its checkout as `targetDir`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-build \
  --input spec=$HOME/specs/spec.json --input specDigest=DIGEST \
  --input targetDir=$HOME/dev/behavior-upgrade-check \
  --input repository=https://ampcode.com/@puddleworks/behavior-upgrade-check \
  --input branch=draft/behavior-upgrade-check
```

Give the URL the person approved, not one read from the checkout: Factory checks
that the checkout's origin names that same project, here and at every later
step, and a GitHub URL can't stand in for it. With `/factory-build`, pass it as
`repository=` with your `collective=`; no `org` or `template` is needed. The
project and its checkout must already exist, and the checkout must be clean.
Factory doesn't create Amp projects, change who can see them, open pull requests
or merge.

The draft gets `factory-test.json`, listed in the manifest, in place of a GitHub
CI workflow. Put the Deno permission flags the app's tests need in its
`testPermissions` list, such as `["--allow-read"]`: readiness runs the tests
with exactly those. Named permission sets aren't accepted, since their config
may not ship with the package.

**Factory never pushes to an Amp project; a person does.** Before each push, run
the visibility checks with `decision=public` and `repoVisibility=unknown` (or
the project's real visibility, once someone has checked it), which reads the
whole history. Then record the exact push:

```bash
swamp behavior run puddleworks-factory pushCheck \
  --input name=behavior-upgrade-check --input branch=draft/behavior-upgrade-check \
  --input head=FULL_COMMIT \
  --input destination=https://ampcode.com/@puddleworks/behavior-upgrade-check.git
```

It checks that the checkout is on that branch at that commit, that Git would
push it to that project, taking `pushurl` and URL rewrites into account, and
that no push refspec or mirror setting could send it to another branch. It
records the request, keeping only the destination's host and path, but doesn't
push. The person then pushes it themselves, naming the remote branch in full:
`git push origin FULL_COMMIT:refs/heads/draft/behavior-upgrade-check`. A check
made just before a push can't stop Git's settings changing afterwards, so run it
each time. The skill runs the same check before every push it makes to a GitHub
repo, with the checkout's own push URL as `destination`, so a GitHub checkout
that would push somewhere else pushes nothing.

`repoVisibility=unknown` means nobody has checked who can see the project. The
record says so in its `repo-visibility` line, which is for information and
blocks nothing. Publishing then works as for GitHub, with the branch and its
full commit in place of a pull request. Readiness and the build result refuse
`pullRequest` and `pushedCommit` for an Amp project, since nothing goes to its
`main` from Factory. In Stagecraft, an Amp build stops at `pr` with the push
recorded, and is finished with the skill's steps.

### Reuse an existing extension

When the check finds that a recipe or scheduled workflow in an extension that
already exists would do the job
([ADR 0007](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0007-reuse-record-stands-in-for-a-draft.md)),
nothing new is drafted: the skill writes the recipe or workflow into that
extension's own repo, on a branch. Factory didn't build that repo, so it has no
Factory draft. Record the build once, right after you make the branch, and
`visibility`, `round`, `readiness` and `result` then work from that record as
they do for an app Factory built:

```bash
swamp workflow run @puddleworks/puddleworks-factory-reuse \
  --input name=standup-recipe --input verdict=recipe-in-our-extension \
  --input 'extension=\@puddleworks/capture' --input 'entryPointRef=\@puddleworks/capture-standup' \
  --input repository=https://github.com/puddle-works/puddleworks-capture \
  --input targetDir=$HOME/w/capture-standup --input outcomeSpec=$HOME/sp/outcome.json \
  --input specDir=$HOME/sp
```

- **Nothing is added to the repo.** The agreed outcome spec, and the acceptance
  map the reviewer writes, stay in the run's scratch folder (`specDir`), outside
  the checkout.
- **The visibility check looks at the whole repo**, not only this branch's
  changes. In an older repo it can fail on something that was there before this
  build: its findings name each file, and `git log` on that file shows whether
  this branch touched it.
- **Readiness runs every check that applies to any repo.** It lists the app
  definition, the builder profile and the Makefile's targets as
  `Not applicable`, since only apps Factory built have them, and checks
  everything else as usual. The outcome spec and acceptance map come from the
  scratch folder, so keep it until the build is published. The repo needs tests
  under `extensions/models/`: readiness runs only those.

## Change an app that is already built

An app keeps one `spec/app-spec.json`, and each request keeps its own files in a
folder of the app's repo:

```text
spec/app-spec.json
spec/requests/<request id>/outcome-spec.vN.json
spec/requests/<request id>/acceptance.json
spec/requests/<request id>/change-plan.vN.md
```

The app's repo goes public with its whole history, so the outcome spec it keeps
is a copy that names nobody. Each person's email is blank and their name is
their role, such as "Owner", also where their full name is in the text, and
whoever asked an open question is named by their role, or as "Participant". An
email anywhere else shows as `(email hidden)`. The request's own words, its
first description and how the requester works today (`initialDescription` and
`currentProcess`), say "(on the request's page)": they stay in the tool the
request came from, and nothing in Factory reads them
([ADR 0030](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0030-the-spec-copy-leaves-the-requests-words-on-its-page.md)).
Copies committed before that keep what they had.

A newer agreed version of a request the app already has is a revision. `revise`
writes the new outcome spec and `change-plan.vN.md`, which says what changed and
what it affects, into that request's folder:

```bash
swamp workflow run @puddleworks/puddleworks-factory-revise \
  --input name=obsidian-puddle-scanner \
  --input outcomeSpec=$HOME/exports/outcome-spec.v2.json \
  --input targetDir=$HOME/dev/obsidian-puddle-scanner-revise
```

Only `revise` moves the build's records to the new version. For the request an
app was built for, `round` and `readiness` refuse a checkout that disagrees with
the build's record about which version it is of, and say to run `revise`: when
`spec/app-spec.json` names another version or spec hash, or names none while the
record does (or the other way round), or when the newest outcome spec in the
request's folder is another version than the record's, or the same version
agreed with another spec hash. A later request has its own check, against the
version its record holds.

Another request that changes the same app is an extension of it. `extend` writes
that request's outcome spec, copied as `revise` copies it, and a change plan
that sets what the request asks beside what the app is today, into a folder of
its own, and lists the request in `spec/app-spec.json`'s `requests`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-extend \
  --input name=obsidian-puddle-scanner \
  --input outcomeSpec=$HOME/exports/send-orders.outcome-spec.v1.json \
  --input targetDir=$HOME/dev/obsidian-puddle-scanner-send-orders \
  --input assessment=send-orders
```

`extend` works on an app this swamp repo's Factory drafted. One of our apps
built before Factory, or from another swamp repo, can be adopted on the user's
yes: run `extend` with `adopt=true` and `targetDir` set to the app's checkout.
Factory then writes the app's record from its `manifest.yaml` and
`spec/app-spec.json`, noting where each part came from. An app with no
`spec/app-spec.json` gets a starter one, from its manifest and README, and
`extend` stops until it is filled in and agreed
([ADR 0025](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0025-extend-adopts-an-app-with-no-draft-record.md)).

An app built before Factory wrote builder profiles has no `spec/factory.json`
until a request changes it. `profile` writes the starter `extend` writes for an
app with none, without a request, and lists it in the app's record, so readiness
checks it and needs it from then on:

```bash
swamp workflow run @puddleworks/puddleworks-factory-profile \
  --input name=obsidian-puddle-scanner \
  --input targetDir=$HOME/dev/obsidian-puddle-scanner-profile
```

The starter serves every request of the app: the request of each outcome spec in
the checkout, and each request listed in `spec/app-spec.json`. Complete it on a
branch of the app's repo, as the builder completes one `render` wrote. A usable
profile already there is kept as it is, and nothing is written or recorded; if
readiness would still block it, `profile` says so and readiness names what to
fix. A `spec/factory.json` that is a folder, a symlink, not JSON or not a
`factory-profile/v1` profile is refused with readiness's reason, and nothing is
written. `profile` checks the checkout as the other methods do before it writes
anything. Like `extend`, it adopts one of our apps this swamp repo's Factory
never drafted only with `adopt=true`, on the user's yes, and `targetDir` set to
its checkout, and then writes the starter, or keeps a usable profile already
there
([ADR 0034](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0034-a-profile-method-for-an-app-nobody-is-extending.md)).

`assess` points here on its own
([ADR 0010](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0010-extend-keeps-app-spec-v1-and-request-folders.md)).
When the builder marks a candidate method of one of our own extensions as the
request's `home` (the request belongs in that extension, even though the method
fails some fit checks), and nothing fits exactly, the verdict is
`extend-our-extension`. It chooses the home method with the fewest failed
checks, then the one listed first, and says which checks it failed: those are
what the change must fix. An exact fit anywhere still wins, because it needs no
new code.

`assessment` names that assessment. The change plan then says which method is
closest, which checks it failed, and whether the change is a new method, a new
input or a broader output. Without it, the plan asks the builder to write that
in. Every change plan also lists today's inputs and settings, which must keep
their names and behaviour (a new required one is a breaking change, for the user
to agree), and what the app must never do, from its out-of-scope list, each
needing a test.

If the request needs something the app rules out today, list it in
`needsOutOfScope` (for example
`--input 'needsOutOfScope=["Writing to the vault"]'`). `extend` then stops,
names each item and writes nothing, so the change is agreed with the user first.

Neither drafts a skeleton or touches the code, tests, manifest or docs: work
from the change plan, on a branch of the app's repo, then run the visibility
check, the review rounds, readiness, the result and the publication step as for
a first build. That includes `NAME.app-definition.json`: it is the app's, so the
plan tells the builder to keep it in step with the settings, and to write it for
an app built before Factory wrote one, which readiness otherwise blocks. The
package keeps the visibility it has, so a new version of a public package is
public, and is pushed so, as said above. `extend` refuses the request the app
was built for, and a newer version of a request it already has: those are
revisions. `revise` refuses a request the app doesn't have.

`extend` records its request as the one being built, and that request then has
records of its own: `round`, `readiness`, `result`, `visibility` and
`planReview` read and write `review-rounds-NAME.REQUEST`,
`readiness-NAME.REQUEST`, `build-result-NAME.REQUEST`, `visibility-NAME.REQUEST`
and `plan-review-NAME.REQUEST`, and `publication` writes
`publication-NAME.REQUEST`, where `REQUEST` is the request's id, with any
character that isn't a lower-case letter, digit, hyphen or underscore written as
`~` and its bytes in hex, so two ids never share a folder or a record, even on a
disk that ignores case. Written that way an id may be 120 characters at most,
and a character written as `~` and hex counts three for each of its bytes.
`extend`, and `revise` once the app has a later request, refuse a longer id, and
one the records would not keep as it is given, such as a link with a fragment or
text that looks like a secret. An app with no later request is revised whatever
its request's id; when the id is too long to name a folder, that request's files
stay in `spec/`. Both refuse a first request's folder that is not named this
way. It has its own eight review rounds, readiness checks its acceptance
criteria, its map and its phrases, and the phrases of every other request the
app serves, so the change can't break an earlier one (a failure names that
request's folder), and its build result names it as the `source` and carries the
recipes that answer its phrases. The records of the request the app was built
for keep the app's own names (`readiness-NAME`) and are not changed. Which
request is being built is in `requests-NAME`; `revise` for another of the app's
requests makes that one the request being built again.

One request is built at a time, and `round`, `readiness` and `result` file what
they find under it, so each request needs a branch and checkout of its own.
`extend` refuses while the records say the build in hand is open: it has a
review round since its last publish, no published build result is recorded for
the request the app was built for, the app was drafted or revised after the last
one, or the later request in hand has not been published. Record the publish
with `result` first, or, for a build that will not be published, run `extend`
with `leave=true`: the user's yes to leaving it, kept under `left` in
`requests-NAME`. `revise` refuses the same way, and takes the same `leave=true`,
when it would turn to another request than the one being built. Both refuse a
checkout that holds another later request never published, and a request given
at another version or spec hash than the records hold: `extend` always, `revise`
when it only turns to that request. `revise` also refuses a version below the
one on record, which a checkout that holds an older version can't tell. Given
the spec on record there, the same version and hash, it is the same build:
`revise` keeps what was recorded as published of it, and the draft's time, so
the build doesn't read as open again. If a stopped run's change plan was deleted
since, `revise` says which outcome spec to delete before running it again.
`round` and `result` refuse, and `readiness` blocks, a checkout that doesn't
hold the outcome spec of the later request being built, at the version and hash
recorded, and one that holds a later request never published that isn't the one
being built. What they can't tell, such as a patch built in a checkout that also
holds the request last built, is for the builder to check: the factory-build
skill says how.

A move into the first request's folder that stopped part way, with some of its
files in the folder and some still in `spec/`, is finished the next time
`extend` or `revise` runs; until then `round` and `result` refuse and
`readiness` blocks, naming the files.

An app built before requests had folders keeps its first request's files in
`spec/` itself (`spec/outcome-spec.vN.json`, `spec/acceptance.json`). It is
still read there, and `extend` and `revise` move those files into the request's
folder with plain renames.

## Check a build at one commit

`readiness` checks a checkout, and leaves some things to the builder: that the
checkout is the commit that was approved, that the commit can go to `main`, and
that the request wasn't revised meanwhile. The `gate` behavior checks those too,
and gives one answer, ready or blocked. Create it once, in the swamp repo you
ask from:

```bash
swamp behavior create @puddleworks/puddleworks-factory/gate factory-readiness-gate
```

It has two settings. `factoryRepo` is the swamp repo that holds the build's
records, as an absolute path or one that starts with `~/`; leave it out when
that is the repo the gate is in. `captureSpec` is the name of the
`@puddleworks/capture-spec` behavior in the gate's own repo,
`capture-spec-model` unless you set it; only the agreed spec check needs one.
The repo that holds the records needs this package at 2026.12.24.8 or later to
assess a reuse build.

Then give it the app and the whole commit ID:

```bash
swamp workflow run @puddleworks/factory-readiness-gate \
  --input app=obsidian-puddle-scanner \
  --input commit=0123456789abcdef0123456789abcdef01234567 \
  --input captureNumber=42
```

| Check        | Blocks when                                                                                                                                                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| commit       | The checkout isn't clean, hides an edit from `git status` (assume-unchanged or skip-worktree), has a file git ignores under `extensions/` or `workflows/`, or isn't at the commit; or origin's `main`, asked then, isn't an ancestor of it |
| pull request | Given as `pullRequest`: it isn't in the build's repo, or its head isn't the commit                                                                                                                                                         |
| agreed spec  | Asked for with `captureNumber`, the request's number: the spec agreed now isn't the version and hash the build was made for, or the request isn't agreed, building or released                                                             |
| visibility   | Factory's `visibility`, run then, fails a required check or can't finish                                                                                                                                                                   |
| readiness    | Factory's `readiness`, run then at that commit, has a blocker or can't finish                                                                                                                                                              |

Every check runs even when an earlier one blocks, so the record lists all there
is to fix. The first three are read again after the assessments, which take
minutes and run the app's tests. A command that fails, times out or gives an
answer that can't be read blocks, and so does an assessment whose record isn't
from this run, this checkout and this commit. An app Factory has no draft of is
looked up as a reuse build.

The rest is optional. `targetDir` is the checkout, when it isn't the one in the
build's record. `review` is the review report, when it isn't the one in
`swamp-extension-review/` for the content as it is. The visibility decision, the
reasons for private and the names file are those last recorded for the build;
`decision`, `privateReason`, `privateUntil`, `publicWhen` and `namesFile`
replace them. With no decision given or recorded, the gate blocks and says so.

The answer is kept as `gate-` and the app's name, with home paths, emails and
secrets taken out. "readiness for obsidian-puddle-scanner", sent to
puddlerouter, answers from it: ready or blocked, the commit, each blocker, and
which of the two optional checks weren't asked for. It runs no check itself. An
app never checked gets "No readiness check has been run for that app yet."

The gate starts `swamp`, `git` and `gh` as subprocesses, without a shell. It
never pushes, publishes or merges, and calls no model. `check` changes only
Factory's own records and its own, and fetches the commit `main` is at into the
checkout when it isn't there, moving no branch. Readiness runs the app's tests,
so use it only on code you would run. Because `check` writes records, the
package doesn't carry the `effects-read` label; to have puddlerouter answer the
phrase without asking first, list `@puddleworks/puddleworks-factory/gate latest`
under `reads:` in the desk's `puddlerouter.yaml`
([ADR 0035](https://github.com/puddle-works/puddleworks-factory/blob/main/docs/adr/0035-a-gate-at-one-approved-commit.md)).

## See what the Factory has done

The `web` model serves a read-only page on 127.0.0.1. Create it once and run it
until Ctrl-C:

```bash
swamp behavior create @puddleworks/puddleworks-factory/web factory-viewer
swamp behavior run factory-viewer serve --input port=3003
```

Then open <http://127.0.0.1:3003/>. Leave out `port` to have it pick a free one;
the run logs the address. It shows the draft behavior named
`puddleworks-factory`; set `draft` on `factory-viewer` to show another.

`/` lists every app under the stage its records put it at, in Factory order,
newest first. These are the stages in How it works that the page reads a record
for: Validate leaves none, and the page doesn't show the assessment that Intake
and reuse writes. Each card's badge says what its records show. Agreeing and
publishing are marked as waiting on you:

| Group                   | Badge              | When                                                            |
| ----------------------- | ------------------ | --------------------------------------------------------------- |
| Agree and select target | To decide          | prefilled, no draft yet                                         |
| Generate and implement  | Drafted            | a draft, no visibility check since                              |
| Decide visibility       | Visibility checked | a visibility check, no readiness check since                    |
| Independent review      | Blocked            | the latest readiness check has blockers, for the builder to fix |
| PR and publication      | Ready to publish   | the latest readiness check passed, and nothing published yet    |
| Record                  | Published          | the build result records what was published                     |

Record means the build result has `published`, not just that there is a build
result: `result` is first run when the draft is pushed, before it is published.

A record older than the app's newest draft doesn't count, so a new draft puts
the app back at Generate and implement, even after a release, until the later
steps run again. A readiness check older than the newest visibility check
doesn't count either. An app being changed for a later request shows that
request's visibility check, readiness check and build result, and is back at
Generate and implement when `extend` records the request.

`/apps/<name>` shows one app: its stages (prefill, draft, visibility, readiness,
pull request, published), then each record in that order, with links to the
outcome spec, the repo, the pull request and, once published, the package on the
registry. Every record stays listed, even one a new draft has replaced, and the
step done most recently is marked as current. A record not written yet shows as
not started. The page reloads when the data changes.

The page only reads. It has no forms or buttons and no JSON API: the pages are
rendered on the server, and the event stream it reloads on says only that
something changed. Read the records themselves with `swamp data query`, as
above, and change them through the draft behavior's methods and the workflows.
It answers only on 127.0.0.1, only to GET, and refuses another Host, Origin or
site, under a strict content security policy.

## Development

```bash
$(swamp doctor extensions --json | jq -r .denoPath) fmt --check
$(swamp doctor extensions --json | jq -r .denoPath) test -A --permit-no-files
swamp extension quality manifest.yaml
```

The tests run the skill's shell blocks in bash and in zsh, so install both, with
git 2.55.0 or newer first on `PATH`, and jq. An older git fails the test
`test helpers: the git first on PATH is 2.55.0 or newer, so hooks set in git
config are tested`
by name, since it can't run hooks set in git config. `FACTORY_SKIP_GITHOOKS=1`
skips that test on purpose, and the run lists it as ignored; CI sets it only
when the runner's git is older than 2.55.0. Without zsh, the test
`package: zsh is installed, so the skill's
shell blocks are tested in it` fails
by name. `FACTORY_SKIP_ZSH=1` skips the zsh variants on purpose, and the run
lists that test as ignored; CI sets it only when it couldn't install zsh.

The test Git helpers, and the shell-block runners whose blocks run Git, clear
inherited settings, including Git config supplied through environment variables
(#244). They retain `PATH`, use an empty Git home with no global config file and
pass through settings a test supplies on purpose; a checkout's own config still
applies. Shell-block runners whose blocks run no Git keep the inherited
environment. The pushCheck tests are a deliberate exception: they run the
product's own Git, which passes the inherited environment through, because that
is what they test. The delivery-push test resets only its own throwaway fixture
(Y390 a) and runs with the others: the shared test Git settings give its Git and
bash block a temporary home with no global config file, and its runner clears
the inherited environment, so Git config planted in the environment no longer
reaches it.

## Licence

[MIT](LICENSE)
