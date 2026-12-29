---
name: factory-build
description: >
  Take an agreed outcome spec (puddleworks.dev/outcome-spec/v1) or a
  puddleworks.dev/app-spec/v1 spec (a file path, an https URL or inline JSON)
  to a published swamp extension in one run: for an outcome spec, check
  whether an existing extension or recipe already does it, then prefill an
  app spec and agree the builder's decisions with the user; generate the
  skeleton in the app's own repo (made from the template repo, with
  both specs kept beside it); build the behaviour test-first; get it through
  the publish checks; have a fresh agent review it against the spec; publish
  it publicly on one yes to a one-screen summary, or privately when the user
  agreed a reason to, and record the result. Triggers on:
  "factory build", "build from spec", "build this extension", "publish this
  extension", "/factory-build <spec>".
---

# Factory Build

Take an agreed spec to a published extension in its own repo, aiming for
about an hour. Quality comes from checks that must pass, not from extra steps.
Where the repo goes and how it is built are settings (see Settings).

## The run at a glance

Do the steps in this order. The stages are those of
`docs/factory-quality-and-gates-plan.md` in the puddleworks-factory repo.

| Step | Stage                   | What happens                                                                  | Stop for the user                      |
| ---- | ----------------------- | ----------------------------------------------------------------------------- | -------------------------------------- |
| 1    | Intake and reuse        | Make sure the factory model exists                                            |                                        |
| 2    | Intake and reuse        | Outcome spec only: check whether an existing extension or recipe already does it | Act on the verdict?                 |
| 3    | Agree and select target | Outcome spec only: prefill an app spec and agree it                           | Every open field; the version changed  |
| 4    | Agree and select target | Make the app's GitHub repo from the template and the `draft/NAME` branch, or use the approved Amp project's checkout | Before creating a repo |
| 5    | Generate and implement  | Generate the skeleton, push it, write the first build result                  |                                        |
| 6    | Generate and implement  | Plan the build, and have the plan reviewed                                    |                                        |
| 7    | Generate and implement  | Build the behaviour test-first                                                |                                        |
| 8    | Validate                | Format, tests, contracts, guardrails and quality all pass                     |                                        |
| 9    | Decide visibility       | Settle public, the normal outcome, before the review                          | Only to propose private, with its reason |
| 10   | Independent review      | A fresh agent reviews it, 8 rounds at most, run without asking; readiness checks nothing is left | A ninth round                         |
| 11   | PR and publication      | Run the checks on the final commit, and open the PR to a GitHub app repo; an Amp branch is pushed by a person | Each Amp push, by hand |
| 12   | PR and publication      | On one yes make the repo public, publish it, check it from outside, and write the build result with who can see it | The one yes, to the named commit; the version changed |
| 13   | Record                  | Record the build result in the tool the spec came from, and report            |                                        |

Three other paths replace part of this run: **Reusing an existing extension**
(after step 2, when the user acts on a reuse verdict), **Revising an app that
is already built** (a newer version of a request that already has an app) and
**Changing an app for another request** (a new request that changes an app
another request built).

**Finished** means the extension is published at the version the readiness
summary names, the build result from step 12 is recorded against the request,
and, for a GitHub repo, the PR is merged once its CI passes (step 13); an Amp
branch is left unmerged. In Capture the request then waits at
Building for its outcome owner: a router test for a recipe spec, an acceptance
test for an app spec (`specification.kind: app`); step 13 says which.

Creating a repo, making it public and pushing to the registry are outward
steps: ask before each one. **Never push to an Amp project yourself**: step 5
says how to show a person the exact push to make (ADR 0026). Making the repo public and publishing the package
are one question, in step 12. Merge the PR yourself, but only once the release is
recorded and its CI passes (step 13); never before publishing.

With the `engine` setting at `steps`, the default, the order is kept by
following these steps, and nothing else enforces it. With `engine` at
`stagecraft`, `@swamp/stagecraft` keeps it: a work item on Factory's definition
(`docs/stagecraft/factory-build.yaml` in the puddleworks-factory repo, ADR-002)
holds the stage, refuses a move whose gates fail, and records every product and
decision. Follow **Driving Stagecraft** below; it does the same steps in its
stages' order. Revisions stay on `steps`; a change for another request has
stages of its own.

Factory reads only the spec. Whoever wrote the spec (a person, another tool)
has already agreed it; Factory does not check approvals.

When /factory-build runs as an hc lead (in a Herdr terminal started from a lead
template), it may hand a separate piece of build work, such as one test file or
a fixture, to a worker:
`hc run --bg --name NAME-w1 --cwd W --label role=worker claude-worker "TASK"`,
one output each, the task naming that output and `$HC_TERMINAL_ID` to report
to. A worker doesn't push or publish. Check its change in `W` with git before
you commit it, and end it with `hc kill` and `hc rm` once its part is done.

## Settings

Read these before step 1, from `factory-build.json` at the root of the swamp
repo you run from (a key it leaves out keeps its default). An argument to
`/factory-build` (`org=acme`) overrides both for that run. With no
`factory-build.json`, the block below stops unless the arguments give
`collective` and either `org` or the approved Amp `repository`. `org`,
`template` and `collective` have no default at all: a `factory-build.json`
without any of them stops too, so no build is made in Puddleworks'
organisation, from its template or under its collective. A build into an Amp
project needs no `org` or `template`: give `repository=` the project's URL,
`https://ampcode.com/@NAMESPACE/PROJECT`, exactly as the person approved it.
It is read from the arguments only, never from `factory-build.json`, so it is
always this run's approval.

| Key          | Default                         | What it sets                                                  |
| ------------ | ------------------------------- | ------------------------------------------------------------- |
| `org`        | none: required                  | GitHub organisation or user that owns each app repo           |
| `template`   | none: required                  | Template repo each app repo is made from                      |
| `secrets`    | `SWAMP_API_KEY`, `SWAMP_SIGNIN_TOKEN` | Org Actions secrets granted to a new repo; `[]` grants none |
| `collective` | none: required                  | Collective the apps are published under (`typeScope`)         |
| `engine`     | `steps`                         | `steps` follows the steps below; `stagecraft` drives a Stagecraft work item (see Driving Stagecraft) |
| `reviewers`  | `subagent`                      | Who reviews in steps 6 and 10: `subagent` starts an `Agent` subagent; `herdr` starts a fresh read-only Herdr reviewer per round and records its verdict in the agent exchange |
| `delivery`   | `pr`                            | How the reviewed head reaches `main` in step 11: `pr` opens a pull request, merged in step 13; `push` fast-forwards `main` to it once the user approves that commit, with no pull request |

```bash
O='{}'   # the arguments given to /factory-build, e.g. O='{"org":"acme"}'
D='{"secrets":["SWAMP_API_KEY","SWAMP_SIGNIN_TOKEN"],
    "engine":"steps","reviewers":"subagent","delivery":"pr"}'
F='{}'; if [ -f factory-build.json ]; then F=$(cat factory-build.json); fi
S=$(jq -es --argjson a "$O" 'select(length == 2) |
    (.[1] | objects) as $o | .[0] * $o * $a |
    def ok($re): type == "string" and test($re);
    select(((has("org") | not) or (.org | ok("^[A-Za-z0-9][A-Za-z0-9-]*$"))) and
      ((has("template") | not) or
        (.template | ok("^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$"))) and
      ((has("collective") | not) or (.collective | ok("^@[a-z0-9-]+$"))) and
      (.engine | IN("steps", "stagecraft")) and
      (.reviewers | IN("subagent", "herdr")) and
      (.delivery | IN("pr", "push")) and
      (.secrets | type == "array" and all(ok("^[A-Za-z_][A-Za-z0-9_]*$"))))' \
  <(echo "$D") <(printf %s "$F")) || {
  W="the arguments (O=)"; [ -f factory-build.json ] && W="factory-build.json or the arguments (O=)"
  echo "$W must be one JSON object, with org a GitHub owner, template owner/repo, collective @name, engine steps or stagecraft, reviewers subagent or herdr, delivery pr or push, and secrets a list of secret names: fix whichever is wrong" >&2; exit 1; }
jq -e '(has("repository") | not) or (.repository | type == "string" and test("^https://ampcode\\.com/@[A-Za-z0-9_-]+/[A-Za-z0-9_.-]+$"))' <<<"$O" >/dev/null || {
  echo "repository= must be the approved Amp repository for this run, https://ampcode.com/@NAMESPACE/PROJECT, as the person approved it; a GitHub repo comes from org" >&2; exit 1; }
APPROVED_REPO=$(jq -r '.repository // empty' <<<"$O")
[ -f factory-build.json ] || jq -e 'has("collective") and (has("org") or has("repository"))' <<<"$O" >/dev/null || {
  echo "no factory-build.json here: ask the user which collective they publish under, and either which GitHub organisation owns their app repos or the approved Amp repository for this run, and write org and collective to factory-build.json (org=, collective= and repository= in the arguments do for one run)" >&2; exit 1; }
jq -e 'has("collective")' <<<"$S" >/dev/null || {
  echo "factory-build.json has no collective: ask the user which collective they publish under and add \"collective\": \"@COLLECTIVE\" to factory-build.json (collective= in the arguments does for one run). There is no default." >&2; exit 1; }
[ -n "$APPROVED_REPO" ] || jq -e 'has("org")' <<<"$S" >/dev/null || {
  echo "factory-build.json has no org: ask the user which GitHub organisation or user owns their app repos and add \"org\": \"ORG\" to factory-build.json (org= in the arguments does for one run). There is no default." >&2; exit 1; }
[ -n "$APPROVED_REPO" ] || jq -e 'has("template")' <<<"$S" >/dev/null || {
  echo "factory-build.json has no template: ask the user which template repo (owner/name) their app repos are made from and add \"template\": \"OWNER/NAME\" to factory-build.json (template= in the arguments does for one run). There is no default." >&2; exit 1; }
ORG=$(jq -r '.org // empty' <<<"$S"); TEMPLATE=$(jq -r '.template // empty' <<<"$S")
SECRETS=$(jq -r '.secrets | join(" ")' <<<"$S"); COLLECTIVE=$(jq -r .collective <<<"$S")
ENGINE=$(jq -r .engine <<<"$S"); REVIEWERS=$(jq -r .reviewers <<<"$S")
DELIVERY=$(jq -r .delivery <<<"$S")
```

Shell variables don't last between Bash calls, so run this block again, from
the swamp repo root (not an app worktree, where it finds no factory-build.json),
at the start of every Bash call that uses `$ORG`, `$TEMPLATE`, `$SECRETS`,
`$COLLECTIVE`, `$ENGINE`, `$REVIEWERS`, `$DELIVERY` or `$APPROVED_REPO`, with the user's `/factory-build` arguments in the first
line every time. If it stops, show the user its message and wait for the file or
the arguments to be fixed. Don't carry on with the defaults.

When it stops because there is no `factory-build.json`, ask the user with
`AskUserQuestion` for the GitHub organisation (or user) that will own each app
repo, the template repo each app repo is made from, and the collective the
apps are published under, offering no answer as the default. Write what they
say to `factory-build.json` at the swamp repo root,
`{"org": "ORG", "template": "OWNER/NAME", "collective": "@COLLECTIVE"}`, and
run the block again. The template must meet the requirements below; Factory
doesn't pick one for them. For a build into an existing Amp project, ask only
for the collective and the project's URL, pass them as `collective` and
`repository` in `O`, and don't invent a GitHub owner.

The template must give each app a `Makefile` with `test`, `contracts-check`,
`guardrails-check` and `publish` targets, and a `contracts.ts`.

Commits in the app repo use the `user.email` step 4 sets there, the builder's
GitHub no-reply address (for an Amp project, the no-reply identity the
checkout already uses), and end with whatever attribution the user's
instructions ask for, naming people by name or a no-reply address only: step
9 refuses any other address in the commits main does not have yet.

## Input

The spec: a file path, an `https://` URL, or the JSON itself. Ask for it if the
user did not give one.

The app repo: each app gets its own repo, `ORG/NAME` on GitHub, made from
`$TEMPLATE`, or an Amp project that already exists, `$APPROVED_REPO`. Factory
supports no other host. `APP` is the absolute path of its checkout: one the
user names, or the one step 4 makes.

Check which kind of spec it is:

```bash
jq -r '.format // .apiVersion' SPEC_FILE   # or: curl -fsSL SPEC_URL | jq -r '.format // .apiVersion'
```

- `puddleworks.dev/outcome-spec/v1`: an agreed request
  (`docs/contracts/outcome-spec.md`). It says what success looks like, not how
  to build it. Do every step: step 2 checks for reuse, and step 3 turns it into
  an app spec.
- `puddleworks.dev/app-spec/v1`: already an app spec
  (`docs/contracts/app-spec.md`). Its `name` is the app name. Skip steps 2
  and 3.

An outcome spec may be for an app that is already built. At version 2 or more
it may be for a request that already has an app: its Capture page lists a build
result with the repo. Or it is a new request that changes an app another
request built, which the request or the user says, or step 2 finds. List the
requests the app already has:

```bash
find APP/spec -name 'outcome-spec.v*.json' -exec jq -r .request.id {} + | sort -u
```

- The export's `request.id` is one of them (the `request.url` may differ):
  follow **Revising an app that is already built** below instead of steps 2 to 5.
- It is none of them, and the request is to change this app: do step 2 with
  `extend`, then follow **Changing an app for another request** below instead
  of steps 3 to 5.

The spec may say which it is, in `specification.change`
(`docs/contracts/outcome-spec.md`, **Which factory builds it**):

```bash
jq -r '.specification.change // {kind: "unknown"} | .kind + " " + (.extension // "")' SPEC_FILE
```

- `unknown`: the spec doesn't say. Carry on as above, as before the field.
- `new`: a new extension, built here by the main Factory.
- `update EXT`: a change to the published extension `EXT`. It belongs to
  `EXT`'s own factory. The model's `ownFactories` setting lists the extensions
  that have one, with where each lives:

  ```bash
  swamp model get puddleworks-factory --json 2>/dev/null | jq -rn --arg e "EXT" \
    '[inputs | .globalArguments.ownFactories // [] | .[] | select(.extension == $e) | .at][0] // "none"'
  ```

  Before step 1 has made the model there is none, and it prints `none`.

  A URL means `EXT` has its own factory there: build nothing here. Tell the
  user the update goes to `EXT`'s factory at that URL, and stop this run;
  extend and revise refuse it too, naming the place. `none` means `EXT` has no
  factory of its own yet, so build it here, in `EXT`'s own repo, as above:
  `APP` is that repo's checkout and `NAME` is `EXT`'s name after the `/`. Don't
  refuse it. Tell the user now that `EXT` has no factory of its own yet, so the
  main Factory builds this update, and that `EXT` needs a factory of its own;
  step 13 says it again.

When what the spec says and what the user says differ (an update to another
extension, or `new` for a request they say changes this app), ask the user
which it is before step 2, rather than choose.

Below:

- `SP` is this run's scratch folder: `$HOME/.factory-build/ID`, where `ID` is
  the outcome spec's `request.id` (`jq -r .request.id` on the file, or on
  `curl -fsSL URL` for a URL), or the app spec's `name`. `mkdir -p` it first and
  always write it absolute. It holds the plan, the review files and each build
  result (`SP/NAME.build-result.json`); never put it in `W`, which the
  visibility check reads in full.
- `DESK` is the swamp repo the router runs in, where `@puddleworks/recipes` is
  installed (usually also where Capture runs); ask the user if they have not
  said. `swamp extension list --repo-dir DESK --json | jq -r '.extensions[].name'`
  must list `@puddleworks/recipes`.
- `NAME` is the app name, `SPEC` is the app spec to build from, `REPO` is the
  app repo's https URL (`https://github.com/ORG/NAME`, or `$APPROVED_REPO` for
  an Amp project), and `W` is the worktree step 4 prints for the build, usually
  `NAME-draft` beside `APP`; for an Amp project, its existing checkout.
- `RQ` is the request's folder in the app's repo, `spec/requests/ID`, with
  `ID` the outcome spec's `request.id`. It holds that request's outcome spec,
  its acceptance map and its change plans; the app keeps one
  `spec/app-spec.json` for every request. A character in the id that isn't a
  lower-case letter, digit, hyphen or underscore is written in the folder's
  name as `~` and its bytes in hex (`a/b` is `a~2fb`, `Ab` is `~41b`), so two
  ids never share a folder, even on a disk that ignores case; Capture's ids
  need none. The name is 120 characters at most, and a character written as
  `~` and hex counts three for each of its bytes. A longer id, and one the
  Factory would hide part of in its records, such as a link with a fragment
  or text that looks like a secret, is refused by the extend workflow, and by
  the revise workflow once the app has a later request; an app with no later
  request is revised whatever its id, and keeps these files in `spec/` when
  the id is too long to name a folder. An app
  built before requests had folders keeps these files in `spec/` itself until
  `revise` or `extend` moves them, and there `RQ` is `spec`. Step 10's round
  record says which it is, as `specDir`.
- The contracts are in `docs/contracts/` in the puddleworks-factory repo.

**When the spec came from Capture**, take Capture's own commands from the
public page [Capture steps for a factory build](https://raw.githubusercontent.com/puddle-works/agent-exchange/main/docs/capture-steps.md),
under `## Capture steps`: `### Get the agreed spec` for the spec itself,
`### Get the spec again to check the version` for steps 3 and 12,
`### Record a build result` for steps 5 and 13 and the reuse paths,
`### Record a router test` and `### Propose a revision`. This skill doesn't
repeat them. Check you can read it before step 1:

```bash
curl -fsSL https://raw.githubusercontent.com/puddle-works/agent-exchange/main/docs/capture-steps.md | grep -q '^## Capture steps' && echo readable
```

If that doesn't print `readable`, stop: tell the user the Capture steps are at
that address, and wait until they can open it or give you the page. Don't guess
Capture's commands. For a spec from another tool, use that tool's own way to
export a request and to record a result.

## Step 1: Make sure the factory model exists

Run swamp from the swamp repo where `@puddleworks/puddleworks-factory` is
installed, the one you run /factory-build from. Check for the model instance:

```bash
swamp model get puddleworks-factory --json 2>&1 | jq -r '.type // .error'
```

`@puddleworks/puddleworks-factory/draft` means it exists.
`Model not found: puddleworks-factory` means create it once:

```bash
swamp model create @puddleworks/puddleworks-factory/draft puddleworks-factory --global-arg "typeScope=\\$COLLECTIVE" --json | jq -r .type
```

Then check that the model publishes under the same collective as the settings.
A model made before Factory 2026.12.24.1 may hold `typeScope` `@puddleworks`,
the old default, even after `factory-build.json` names another collective:

```bash
T=$(swamp model get puddleworks-factory --json 2>/dev/null | jq -r '.globalArguments.typeScope // ""')
[ "$T" = "$COLLECTIVE" ] || {
  echo "the puddleworks-factory model publishes under ${T:-no collective}, but the settings say $COLLECTIVE: run swamp model edit puddleworks-factory and set typeScope: \"$COLLECTIVE\" under globalArguments, or fix collective in factory-build.json, whichever is wrong" >&2; exit 1; }
```

If it stops, show the user the message and wait until one of the two is fixed.

Then check what a first build needs, so nothing is found missing partway
through. Run the Settings block first, put the desk's absolute path in place of
`DESK` (see Input), and leave out the desk's two lines for an app spec with no
`specification.recipe`, which never uses the desk:

```bash
M=""
swamp extension list --repo-dir DESK --json 2>/dev/null | jq -e 'any(.extensions[]; .name == "@puddleworks/recipes")' >/dev/null ||
  M="$M; a desk: DESK must be a swamp repo with @puddleworks/recipes installed (swamp extension pull @puddleworks/recipes there)"
if [ "$REVIEWERS" = herdr ]; then
  if ! command -v hc >/dev/null; then
    M="$M; hc, the Herdr CLI (herdr-core), on the PATH"
  elif ! hc templates 2>/dev/null | grep -Eq '(^|[[:space:]])claude-reviewer([[:space:]]|$)'; then
    M="$M; the claude-reviewer template: install Nightwire's role templates (sh extras/deploy-templates.sh in a Nightwire checkout)"
  fi
  X=${AGENT_EXCHANGE:-$HOME/git/agent-exchange}
  git -C "$X" rev-parse --git-dir >/dev/null 2>&1 ||
    M="$M; the agent exchange: a git checkout at $X, or AGENT_EXCHANGE set to yours"
fi
[ -z "$M" ] || { echo "This build can't start without:${M#;}" >&2; exit 1; }
```

If it stops, show the user what it names and wait until they have set it up,
or, for the Herdr parts, until they set `reviewers` to `subagent`.

A Factory workflow below that prints no status at all didn't run (this has
happened straight after swamp updated itself). Confirm with
`swamp workflow history get WORKFLOW --json | jq -r '[.id, .status, .startedAt // ""] | join(" ")'`,
`WORKFLOW` being its `@puddleworks/...` name, and run it once more. If it prints
nothing again, stop and tell the user, with `swamp --version`.

With `ENGINE` at `stagecraft`, also do **Driving Stagecraft**'s set-up now, and
go on from its stages.

## Step 2: Check whether an existing extension already does it

Do this for an outcome spec, before step 3 and before any repo is made. An app
spec has already been through it; skip to step 4.

Read the outcome spec's desired outcome, scope, inputs it implies and recipe
examples. Decide `DELIVERY`: `packaged_script` if someone asks for it with a
phrase, `scheduled_workflow` if it runs on a timer. Then search, `@swamp/*`
first: `swamp extension search QUERY --json` for the registry,
`swamp behavior type search QUERY --json` for what is installed, and
`swamp behavior type describe TYPE --json` for each likely type's methods. For
each method that might do the job, judge five fit checks, true or false:

- `wholeJob`: it produces the spec's outcome from its inputs. Nothing on the
  spec's out-of-scope list may be added to make it fit.
- `readOnly`: it changes nothing (a recipe runs nothing else).
- `inputs`: each input maps to a method argument as `int`, `repo` or `word`, or
  is fixed in the step.
- `settings`: each setting maps to the extension's model definition, a
  sensitive one by `vault.get(...)`.
- `output`: it can be shown as text with `each`, `template` and `empty`; for a
  schedule, it is the outcome asked for, with nothing added.

For a method of one of our own extensions, also judge `home`: the request falls
within that extension's stated domain (its `spec/app-spec.json` purpose), needs
nothing on its out-of-scope list and breaks none of what it promises. When its
repo has a builder profile, `spec/factory.json`, judge against its `home`
(`for`, and each `never` line) and its invariants too; `assess` takes your
judgment, and never reads the profile itself. A method
that fails a check can still be home: that is the change to make. Leave `home`
out, or false, for anyone else's extension.

Check for a recipe already written too. Recipes are read in `DESK` (its
recipes model is usually named `recipes`), so every recipes command passes both
`--repo-dir DESK` and `--input repoDir=DESK`: without the input, they read
`puddlerouter.yaml` and pull packs in the folder you run from. Refresh the
index of every pack labelled `puddlerouter-recipe`:

```bash
swamp workflow run @puddleworks/recipes-sync --repo-dir DESK --input repoDir=DESK --json | jq -r .status
```

Expect `succeeded`. Then for each phrase in the spec's `recipe.examples`:

```bash
swamp behavior run recipes match --repo-dir DESK --input repoDir=DESK --input "text=PHRASE" --json >/dev/null
swamp data query 'behavior("recipes") && name == "match"' --repo-dir DESK \
  --select content --json | jq -c '.results[0] | {matched, recipeId}'
```

That covers the built-in recipes, every pack and the desk's
`puddlerouter.yaml`. Write one line per phrase to `SP/matches.json`, with
`extension` the one the recipe's tag names:

```json
[{"phrase": "open prs in acme/widgets", "recipe": "github-open-prs", "extension": "@webframp/github"},
 {"phrase": "does this repo have a licence", "recipe": null, "extension": null}]
```

Write the candidates to `SP/candidates.json` (`[]` if the search found nothing):

```json
[{"extension": "@webframp/github", "type": "@webframp/github", "method": "get_repo_info",
  "checks": {"wholeJob": false, "readOnly": true, "inputs": true, "settings": true, "output": false},
  "note": "covers only a named GitHub repo; no file path"},
 {"extension": "$COLLECTIVE/vault-scanner", "type": "$COLLECTIVE/vault-scanner", "method": "run",
  "checks": {"wholeJob": false, "readOnly": true, "inputs": true, "settings": true, "output": false},
  "note": "lists open tasks; the request wants notes by tag", "home": true}]
```

Then record the verdict, with `A` a short lowercase name for the request (the
app name you would suggest in step 3):

```bash
swamp workflow run @puddleworks/puddleworks-factory-assess --input outcomeSpec=OUTCOME \
  --input candidates=SP/candidates.json --input matches=SP/matches.json \
  --input delivery=DELIVERY --input name=A --json | jq -r .status
swamp data query 'behavior("puddleworks-factory") && name == "assessment-A"' \
  --select content --json | jq '.results[0] | {verdict, reason, chosen, matches, candidates: [.candidates[] | {extension, method, owner, failed}]}'
```

Leave out `--input matches=…` when the spec has no recipe examples; with
examples, a phrase with no line in it stops the run. With no exact fit, a
candidate of ours with `home: true` makes the verdict `extend-our-extension`:
the home method with the fewest failed checks, then the first listed, is
`chosen`, and `reason` names the checks it failed. An exact fit, ours or
anyone else's, still wins, since it builds no code. When you know the request
changes one of our own extensions that is already built but no method of it
was a candidate, add `--input extend=$COLLECTIVE/NAME`, with `NAME` that app's
name. For a spec whose `specification.change` is `update EXT` (see Input), add
`--input extend=EXT` when `EXT`'s scope is `$COLLECTIVE` or one the model's
`ourCollectives` lists: the spec says which extension it changes. When it is
outside them, or assess refuses `EXT` because the home candidates name another
extension, don't stop the build: show the user assess's reason, or that `EXT`
isn't in one of our collectives, and ask which extension the request changes,
as Input says for a spec and user that differ. With home candidates, `extend` must name one of them. An extension outside
our collectives (`$COLLECTIVE` and any the model's `ourCollectives` lists) is
refused. Show the user the verdict,
its reason, the recipe each phrase matched and each candidate with the checks it
failed, and ask with `AskUserQuestion` whether to act on it; choosing someone
else's extension over a new build is their call.

- `build-functionality`, or a no to any verdict: go on to step 3.
- A yes to `done`, `recipe-in-our-extension`, `recipe-in-pack`,
  `workflow-in-our-extension` or `workflow-app`: build no app. Follow
  **Reusing an existing extension** below instead of steps 3 to 12.
- A yes to `extend-our-extension`: build no new app. `chosen.extension` is the
  app to change, in its own repo. `chosen.method` is the closest home method,
  or null when the verdict came from `extend` alone, since the method doesn't
  exist yet; `chosen.type` is then that extension's type when one of the
  candidates was a method of it, and null when none was. Follow **Changing an
  app for another request** below instead of steps 3 to 5, passing `A` as its
  `assessment`.

## Step 3: Prefill an app spec from an outcome spec

Skip this for an app spec, except its last part: once the user has agreed the
app spec, take `DIGEST` with `sha256sum SPEC | cut -d' ' -f1`. An app spec given
as a URL or as JSON is saved first, to `SP/app-spec.json` (`curl -fsSL URL -o
SP/app-spec.json`, or write the JSON there), and that file is `SPEC` from then
on, so the digest is of the text step 5 renders.

Let `OUTCOME` be the absolute path of the outcome spec file. If the user gave a
URL or pasted JSON, save it first (`curl -fsSL URL -o SP/outcome-spec.json`, or write the
JSON there) and use that path. Prefill a starter app spec:

```bash
swamp workflow run @puddleworks/puddleworks-factory-prefill --input outcomeSpec=OUTCOME --input out=SP/app-spec.json --json \
  | jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'
```

`succeeded` means `SP/app-spec.json` holds a starter: title, purpose, out of
scope, who agreed it and when, and a `source` linking back to the request,
version and hash. It is **not** buildable yet. `Refusing to replace` means a
starter from an earlier run is there: show it to the user and add
`--input overwrite=true` only if they want to start again.
`is not a valid puddleworks.dev/outcome-spec/v1 spec` lists what is wrong with
the export; fix it where it was written and export again.
`is not the specification agreed` means the export's specification no longer
hashes to its `agreement.specHash`: it was edited after it was agreed. Export it
again from the tool it came from; never edit the file to make it pass.

Read what is left to decide and anything to sort out first:

```bash
swamp data query "behavior(\"puddleworks-factory\") && name == \"prefill-$(jq -r .name SP/app-spec.json)\"" \
  --select content --json | jq '.results[0] | {toDecide, warnings}'
```

If `warnings` lists open questions, show them and ask whether to go on; they are
better answered by whoever agreed the spec first. A warning that an app's
recipe was left out needs nothing: an app spec (`kind: app`) has no recipe. A
warning that the spec updates an extension means build no new app from this
starter: go back to Input's `update EXT` and change `EXT` in its own repo. Then read the whole outcome
spec (problem, desired outcome, scope, constraints, assumptions, acceptance
criteria) and **propose** a value for each `toDecide` field, in one message:

- `name`: short, lowercase, hyphens; the suggested slug is often too long.
  `render` refuses one starting `prefill-`, `build-result-`, `visibility-`,
  `readiness-`, `plan-review-`, `assessment-`, `review-rounds-` or
  `requests-` (the Factory's own records),
  and the recipe engine drops `git-status`, `git-log` and `git-branch`, its own
  recipe ids, which the app's recipe would take.
- `specification.purpose`: one bounded sentence.
- `specification.inputs`: what the person enters each run, each with `name`
  (camelCase), `type` (`string`, `number`, `integer` or `boolean`),
  `description`, and `required: true`, or `required: false` with a `default`.
  If `specification.recipe` has `pieces`, give each piece an input of its name.
  A required text input with no piece means no recipe can reach the app, so
  make it optional if a default will do, and say so if it can't. A required
  number with no piece blocks readiness until it gets one.
- `specification.output`: what one run produces.
- `specification.settings`: what the builder sets once (paths, tokens), each
  with `name` (camelCase), `description` and `sensitive` (true for secrets,
  which are then read with `vault.get()`). Empty is fine.
- `delivery.method`: usually `packaged_script`; `scheduled_workflow` if it runs
  on a timer; `external_app` or `manual_process` mean there is nothing to draft.

Before the user agrees these, check the request is still at the version it was
agreed at. Whoever handed over the spec may have revised it in the tool it came
from since, and that tool then refuses a build result for the old version, after
the whole build. This is the cheapest point to stop. Get the request's outcome
spec again the way you got `OUTCOME`, and save it as
`SP/outcome-spec.latest.json`. From Capture, the Capture steps' `### Get the
spec again to check the version` writes that file; from a URL, fetch it again.
Factory shares no code with that tool, so it reads only what the tool exports.
Then, with `A` the app spec (step 12 runs this again with `W/spec/app-spec.json`):

```bash
A=SP/app-spec.json
jq -nr --slurpfile a "$A" --slurpfile l SP/outcome-spec.latest.json '$a[0].source as $s | $l[0] as $n |
  if $s.version == null then "no agreed version to check against"
  elif $n.specification.version == $s.version and $n.agreement.specHash == $s.specHash
  then "still version \($s.version)"
  else "changed: this build is of version \($s.version) (\($s.specHash[:12])), the request is now at version \($n.specification.version) (\($n.agreement.specHash[:12]))\n" | halt_error(1)
  end'
```

`still version N` means go on. `changed: …`, or a tool that won't export it
because it is no longer agreed, means the request was revised: stop, tell the
user both versions, and ask whether to start again from the new one (step 3
with it as `OUTCOME`) or wait. Don't build the old one. `no agreed version`
means the spec's `source` names none, so there is nothing to check.

Use `AskUserQuestion` for choices with real alternatives, and wait for the user
to confirm or change every field. Do not build on your own guesses. Write the
agreed values into `SP/app-spec.json` (keep `source` as it is), then check it:

```bash
jq -e '.name and .specification.output != "" and .delivery.method != ""' SP/app-spec.json
jq -r '[.. | strings | select(test("[^\\s@<>,;:()]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}[A-Za-z0-9-]*"))] | unique[]' SP/app-spec.json
sha256sum SP/app-spec.json | cut -d' ' -f1
```

The second line prints each text in the app spec that holds an email. The app
spec keeps agreed text as it is (the purpose, title, out-of-scope list, recipe
phrases and recipe answers), and step 5 pushes it before step 9's emails check
looks, so an address there would stay in the branch's history. If it prints
anything other than an example or no-reply address, stop: have the request
reworded in the tool it came from, and start step 3 again from the new export.
The third line prints the SHA-256 of the spec the user just agreed: keep it as
`DIGEST`. Step 5 renders only a spec whose text still has that SHA-256, so if
the app spec changes after this, the user agrees it again and you take
`DIGEST` again.

`NAME` is now the agreed `name`. After step 4, both specs are kept beside the
skeleton, so the build can always be traced back to what was agreed: the app
spec in `W/spec/`, and the outcome spec in its request's folder, `W/RQ`. The app
repo goes public with its whole history, so the copy names nobody: each email is
blank, and each person's name is their role, such as "Owner", also where their
full name is in the text. Whoever asked an open question is named by their
role, or as "Participant" when they have none. The request's own words,
`initialDescription` and `currentProcess`, say "(on the request's page)": they
stay in the tool the request came from (ADR 0030). An email written anywhere
else shows as `(email hidden)`. A copy changed like that no longer hashes to `specHash`, and
nothing needs it to. `specification.recipe` stays as agreed, since a recipe must
answer those phrases. The app spec keeps agreed text as it is, which is why it
was checked for an email above; its `recordedBy` is "Owner".

```bash
mkdir -p W/RQ
jq 'def as_name: (if . == "outcome_owner" then "owner" elif (. // "") == "" then "participant" else . end)
    | gsub("_"; " ") | (.[:1] | ascii_upcase) + .[1:];
  .specification.recipe as $recipe
  | ([.participants[]? | {n: .name, r: (.role | as_name)}] + [{n: .agreement.agreedBy.name, r: "Owner"}]
      | map(.n |= (. // "" | gsub("^\\s+|\\s+$"; ""))) | map(select(.n | test("\\s")))) as $people
  | ([.participants[]? | {n: .name, r: (.role | as_name)}] + [{n: .agreement.agreedBy.name, r: "Owner"}]
      | map(.n |= (. // "" | gsub("^\\s+|\\s+$"; "")))) as $roles
  | (.openQuestions | if . then map(.askedBy // "" | gsub("^\\s+|\\s+$"; "")) else null end) as $asked
  | walk(if type == "string" then reduce $people[] as $p (.; split($p.n) | join($p.r)) else . end)
  | if $recipe then .specification.recipe = $recipe else . end
  | .agreement.agreedBy.name = "Owner" | .agreement.agreedBy.email = ""
  | .participants |= map(.name = (.role | as_name) | .email = "")
  | if $asked then .openQuestions |= [to_entries[] | .key as $i
      | .value + {askedBy: ([$roles[] | select(.n == $asked[$i]) | .r] | first // "Participant")}] else . end
  | .request.initialDescription = "(on the request\u0027s page)" | .request.currentProcess = "(on the request\u0027s page)"
  | walk(if type == "string"
      then gsub("[^\\s@<>,;:()]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}[A-Za-z0-9-]*"; "(email hidden)") else . end)' OUTCOME \
  > W/RQ/outcome-spec.v$(jq -r .specification.version OUTCOME).json
cp SP/app-spec.json W/spec/app-spec.json
```

In step 5, `SPEC` is `W/spec/app-spec.json`.
The build checks it fully: a field left blank fails there with
`is not a valid puddleworks.dev/app-spec/v1 spec`.

## Step 4: Make the app repo and a branch in it

**For an Amp project**, `REPO` is the value of `$APPROVED_REPO`, never the checkout's origin:
Factory compares the approved URL with the actual origin, so taking one from
the other would check nothing. Use the user's existing checkout as `W`. Check
it is the checkout's real root, has `.swamp.yaml` and `draft/NAME` (or the
branch the user approved) checked out, and that
`git -C W status --porcelain --untracked-files=all` prints nothing. If it is
dirty, stop and leave the files as they are. Skip the GitHub lookup, repo
creation, org secrets and `gh` commands below, and don't change the origin.
If the project or its checkout doesn't exist yet, stop and ask the user to
create it: Factory doesn't create Amp projects. Then go on to step 5.

For GitHub, check whether the repo exists:

```bash
gh repo view ORG/NAME --json visibility -q .visibility
```

`PRIVATE` or `PUBLIC` means it exists: use the user's checkout as `APP`, or
clone it (`gh repo clone ORG/NAME APP`). `Could not resolve to a
Repository` means it does not exist yet. Creating a repo is outward-facing, so
**ask first**, naming the repo and where the checkout goes (suggest
`$HOME/dev/NAME`). On yes:

```bash
gh repo create ORG/NAME --template $TEMPLATE --private --clone=false
gh repo clone ORG/NAME APP
if [ -n "$SECRETS" ]; then
  ID=$(gh api repos/ORG/NAME -q .id)
  for N in $(echo "$SECRETS"); do gh api -X PUT orgs/ORG/actions/secrets/$N/repositories/$ID; done
fi
```

The last lines grant the org secrets CI's publish dry run needs (skipped when
`secrets` is empty). They need a token with `admin:org`; on `403`, tell the user
to add the repo under **Repository access** at
`https://github.com/organizations/ORG/settings/secrets/actions` for each secret.
The repo starts private and goes public on the yes in step 12, with its whole
history, pull requests and CI logs: write nothing in it that can't be public.
Make every commit in it name the
builder by their GitHub no-reply address, never a real one (worktrees share
this setting):

```bash
git -C APP config user.email "$(gh api user --jq '"\(.id)+\(.login)@users.noreply.github.com"')"
git -C APP config user.email
```

Expect `<digits>+<login>@users.noreply.github.com`. If `git -C APP log`
says `does not have any commits yet`, GitHub is still copying the template:
wait a few seconds, delete `APP` and clone again.

GitHub writes the repo's first commit itself, before that setting applies,
naming the account that ran `gh repo create` with the address in its settings.
Check it now, while replacing it is cheap (Factory issue #230):

```bash
git -C APP log --format='%ae%n%ce' origin/main | sort -u | grep -v -E '@users\.noreply\.github\.com$|^noreply@github\.com$|^$' | awk -F@ 'NF > 1 { print "…@" $NF; next } { print "an address with no domain" }'
```

Nothing printed means only GitHub's no-reply addresses. An address that only
contains "noreply" still prints. If a domain prints, the commit
names a real address, and making the repo public in step 12 publishes it; the
visibility check shows it only as a `history-to-see` signal, since the commit is
already on `main`. Tell the user, by domain only and never in a record, and
point them to "Keep my email addresses private" at
https://github.com/settings/emails. Offer to replace the commit before anything
else is pushed: on yes, run
`git -C APP commit --amend --no-edit --reset-author` and
`case "REPO" in https://github.com/*) ;; *) echo "not GitHub: a person pushes (step 5)" >&2; false ;; esac && git -C APP push --force-with-lease origin HEAD:main`.
Nothing else is in the
repo yet, so nothing is lost. If they say no, say it again in step 12's
question.

Make the branch with a plain `git worktree add`, beside the checkout, unless
`draft/NAME` already exists. It may exist on `origin` only (a fresh clone), as
a local branch with no worktree, or in a worktree already. A worktree whose
folder was deleted, and a branch origin has deleted, don't count:

```bash
git -C APP fetch origin --quiet --prune
git -C APP worktree prune
L='/^worktree /{p=substr($0,10)} $0=="branch refs/heads/draft/NAME"{print p}'
P=$(git -C APP worktree list --porcelain | awk "$L"); KIND=re-draft
if [ -z "$P" ]; then
  if git -C APP show-ref --verify --quiet refs/heads/draft/NAME; then
    git -C APP worktree add -q ../NAME-draft draft/NAME
  elif git -C APP show-ref --verify --quiet refs/remotes/origin/draft/NAME; then
    git -C APP worktree add -q --track -b draft/NAME ../NAME-draft origin/draft/NAME
  else
    KIND=new; git -C APP worktree add -q -b draft/NAME ../NAME-draft origin/main
  fi || { echo "could not make the draft/NAME worktree: tell the user" >&2; exit 1; }
  P=$(git -C APP worktree list --porcelain | awk "$L")
fi
[ -n "$P" ] || { echo "no worktree is on draft/NAME: tell the user" >&2; exit 1; }
if git -C APP show-ref --verify --quiet refs/remotes/origin/draft/NAME; then
  git -C "$P" merge -q --ff-only origin/draft/NAME || {
    echo "could not fast-forward draft/NAME to origin/draft/NAME (git says why above): tell the user, and never force-push" >&2; exit 1; }
fi
echo "$KIND $P"
```

The path it prints is `W`. `new` is a new branch. `re-draft` means the branch
was there already: this is a re-draft. Reuse it as `W`, skip the clean-up
below, and pass `overwrite=true` in step 5 only if the user agrees to replace
the files. If it stops, show the user its message and wait; if `../NAME-draft`
is a folder that isn't a worktree, ask them whether to move it aside.

On a new branch, remove the template's placeholders so the draft replaces them,
and give the repo its own swamp `repoId`:

```bash
git -C W rm -q --ignore-unmatch manifest.yaml README.md extensions/models/example.ts \
  extensions/models/example_test.ts workflows/workflow-example.yaml 'swamp-extension-review/*.json'
{ head -1 W/contracts.ts; printf '\n// Maps each model instance a workflow reads with data.latest(...) to its type and the data names it writes.\nexport const CONTRACTS: Contracts = {};\n'; } > SP/contracts.ts
mv SP/contracts.ts W/contracts.ts
(cd W && swamp repo init --force --tool claude >/dev/null)
git -C W add -A
git -C W commit -q -m "Remove the template placeholders"
```

`contracts.ts` keeps the template's `Contracts` import (and so its
puddle-tooling version) and loses the example entry. `swamp repo init --force`
only rewrites its own managed section of `CLAUDE.md`; the template's "Puddle
repo" section stays.

**Where you write.** From here on, change files only in `W` and `SP`, commit and
push only from `W`, and only to `draft/NAME` on `REPO`. Never edit, commit or
push in the Factory's own checkout, even to fix something you find in it: tell
the user, and leave Factory changes to separate work they ask for. Use `W`'s
real path (`W=$(realpath W)`): `render`, `visibility` and `readiness` refuse a
path through a symlink, a folder inside the checkout, a checkout of any repo
but `REPO`, and the Factory's checkout. They check only what they themselves
read and write, so these rules are yours to keep everywhere else.

## Step 5: Generate the skeleton

```bash
swamp workflow run @puddleworks/puddleworks-factory-build --input spec=SPEC --input specDigest=DIGEST --input targetDir=W --input repository=REPO --input branch=draft/NAME --json \
  | jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'
```

For inline JSON, the digest must be of the text exactly as passed, and
`$(cat FILE)` drops the file's last newline. Pass the file's path when you can;
otherwise `S=$(cat spec.json)`, take `DIGEST` with `printf %s "$S" | sha256sum`,
and pass `--input "spec=$S"`. The draft's
manifest and `ci.yml` say `visibility: public`, the normal outcome; nothing is
public until the yes in step 12. The skeleton goes in the root of `W`: the extension, its test
and the workflow under `extensions/models/` and `workflows/`, plus
`manifest.yaml`, `README.md`, `LICENSE` and a marked app section in `CLAUDE.md`
(added, or replaced on a re-draft). GitHub drafts include
`.github/workflows/ci.yml`; non-GitHub drafts include `factory-test.json`
instead, listed in the manifest. An existing `LICENSE`,
`.github/workflows/ci.yml` or `factory-test.json` is kept. If the spec has a `specification.recipe` that one method
call can answer, it also writes `workflows/workflow-NAME-recipe.yaml`, lists it
in the manifest and adds the `puddlerouter-recipe` label. Set its `each.line`
during the build, as the `CLAUDE.md` section says; readiness blocks until you do.
If it can't be answered that way, there is no recipe file and that section says
why. If the spec has a `source`, the draft copies its `url` and `version` into the
recipe tag; leave them as they are.

The draft also writes a starter builder profile, `spec/factory.json`, unless
the checkout has one, which it keeps (puddleworks-factory#232). Its one method,
`run`, serves the request of the highest-version outcome spec in `W`, step 3's copy, or
none when there is none. Complete it during the build, as the Factory's
`docs/contracts/factory-profile.md` says: each method you add, with the
requests it serves; `readOnly` as the method really is; the helpers to reuse
and the test fixtures; and an invariant for each rule a change must keep, each
with a test. Readiness can't tell whether you completed it, only whether it
is wrong: it must parse, every
path it names must be in `W` without a symlink, and every request of the app
must be in some method's `serves`, and no other. A profile that is a symlink,
binary, over 512 KB or a folder, or an outcome spec whose `request.id` can't be
read, blocks too. Each problem starts `spec/factory.json` and blocks. A missing profile blocks
when the draft record lists `spec/factory.json`, as it does for every app the
draft wrote one for (`is missing, but this app's draft wrote one`). An app
drafted before has none in its record and isn't blocked for it; readiness's
summary says `Builder profile: none`. The profile workflow writes it one: see
**Writing a builder profile for an app nobody is extending**.

A recipe calls one method and has 10 s to answer (the router gives up at 15 s).
Keep one method that does all the entry point's steps by calling the code
directly; never start `swamp` on the same instance from a method, which waits on
its own lock until it fails. If that is too slow, or a step belongs to another
extension, point the recipe at a method that answers from the latest stored
result. Only a required input of free text means no recipe. Add `effects-read`
to the manifest's labels only if the method changes nothing at all: the recipe
then answers without asking, and readiness runs it to time it; otherwise time it
yourself on something safe.

`succeeded` means the files are written. On `failed`, tell the user what the
message says in plain words and stop:

| Message contains                                        | Meaning                                        | What unblocks it                                        |
| ------------------------------------------------------- | ---------------------------------------------- | ------------------------------------------------------- |
| `is not a valid puddleworks.dev/app-spec/v1 spec`       | The spec breaks the contract; each rule listed | Fix the spec where it was written                       |
| `is not JSON or YAML`                                   | The spec text does not parse                   | Fix the file, or quote the inline JSON                  |
| `Could not read` / `returned 404` / `only fetched over` | The spec could not be read                     | Check the path or URL; URLs must be `https://`          |
| `is a folder, not a spec file` / `isn't a regular file, so it can't be read as a spec` | `SPEC` is a folder, a named pipe or a symlink that loops, not the spec file | Pass the spec file's path |
| `has no swamp workflow to draft`                        | Delivery is `external_app` or `manual_process` | Nothing to draft; this skill does not apply             |
| `Refusing to overwrite files that already exist`        | A draft is already on this branch              | Re-run with `--input overwrite=true` if the user agrees |
| `does not look like an app repo checkout`               | `targetDir` has no `.swamp.yaml`               | Point it at the app repo worktree from step 4           |
| `the Factory's own checkout` / `inside the Factory's checkout` / `the Factory's own repo` | `targetDir` is the Factory, not the app | Point it at the app repo worktree from step 4; never draft into the Factory |
| `is a checkout of …, not …` / `has no GitHub or Amp origin` | `targetDir`'s origin is not `REPO`         | Use the checkout of the approved `REPO`; ask before changing what was approved |
| `goes through a symlink or '..'` / `is not the root of a git checkout` / `is a symlink` | `targetDir` is not the checkout's real root, or a draft path leads out of it | Pass `realpath W`; remove the symlink                   |
| `checked out, not draft/NAME`                           | Another branch is checked out in `W`           | `git -C W switch draft/NAME`                            |
| `is a folder in the checkout, where the draft writes a file` | A folder sits where a draft file goes, such as `spec/factory.json` | Move it out of the way, then render again |
| `manifest.yaml is a folder in the checkout` | `W/manifest.yaml` is a folder, where the app's manifest goes; nothing was written | Move the folder out of the way, then render again |
| `manifest.yaml in the checkout isn't a regular file` / `can't be read` | `W/manifest.yaml` is a named pipe, a symlink that loops or leads nowhere, or not readable; nothing was written | Put the manifest file there, or move it out of the way, then render again |
| `The manifest.yaml … above the checkout can't be read` | A folder above `W` has a `manifest.yaml` you can't read, so `W` can't be shown to be outside the Factory | Make it readable or move it, then render again |
| `repository "…" … Pass the plain https URL` | `repository` is not https, has a login, a query or fragment, or no path | Pass `REPO`, e.g. `https://github.com/ORG/NAME` |
| `must be a GitHub or Amp repository URL` | `REPO` is on another host | Factory builds only into GitHub repos and Amp projects |
| `has changed since it was approved` | `SPEC`'s SHA-256 isn't `DIGEST`: it was edited after the user agreed it, or an inline spec lost its last newline | Show the user what changed and have them agree it again; for inline JSON, pass the file's path |
| `specDigest must be` | `DIGEST` is missing or isn't 64 lower-case hex characters | Take it again as step 3 says |

**Before the first commit, search for names.** The repo goes public with every
commit, so a name pushed now can only be removed by rewriting the branch. Write
the list to `SP/names.txt`, outside the checkout, one a line, `#` for a comment,
and never commit it or show it in a report: the owner's full name, handles and
usernames, and every person, client and team the request, its spec or its talk
names. Give full names. A first name alone is worth a line of its own only if it
isn't also an ordinary word or part of the product's name.

```bash
command grep -vE '^[[:space:]]*(#|$)' SP/names.txt \
  | sed -E -e 's/[[:space:]._-]+/ /g; s/^ | $//g; s/[][\^$*+?(){}|]/\\&/g; s/ /[[:space:]._-]*/g' \
  -e '/^$/d; s/.*/(^|[^[:alnum:]])(&)([^[:alnum:]]|$)/' > SP/names.grep
command grep -rniE -f SP/names.grep --exclude-dir=.git --exclude-dir=.swamp W || echo "no names"
```

`no names` means go on. It finds a name joined by a hyphen, dot or underscore
too, but not one split over two lines: step 9's check does, after the push, so
look for those in text you wrapped. The repo's own owner in its URL is fine. For
any other line, write "the owner", a role or a made-up name in its place, and
search again. In text the user agreed (the app spec's purpose, title, out-of-scope list
or recipe), don't change it yourself: have the request reworded in the tool it
came from, and start step 3 again from the new export, as for an email.

Then commit the skeleton untouched (with `spec/` when it came from an outcome
spec), so review can tell generated code from written code:

```bash
git -C W add -A
git -C W commit -q -m "draft: generated skeleton for NAME"
case "REPO" in https://github.com/*) ;; *) echo "not GitHub: a person pushes (step 5)" >&2; false ;; esac &&
  [ "$(swamp behavior run puddleworks-factory pushCheck --input name=NAME --input branch=draft/NAME \
    --input head="$(git -C W rev-parse HEAD)" --input destination="$(git -C W remote get-url --push --all origin)" \
    --json | jq -r .status)" = succeeded ] &&
  git -C W push -u origin draft/NAME
```

Every push block in this skill opens the same way: the `case` line, with
`REPO` written in as you write in `W` and `NAME`, stops it unless `REPO` is a
GitHub repo, and `pushCheck` then checks the branch, the head
and Git's effective push URL against the approved repo, and that no push
refspec or mirror is set. A checkout whose origin is the approved repo but
whose push goes somewhere else (a `pushurl` or a URL rewrite) pushes nothing.
Run the block as it is; don't take the push line out of it.

**For an Amp project, don't run that block.** Stage only the files the build
wrote or changed, by name, never `git add -A` or a whole folder you haven't
looked through, here and in every later commit, then commit. Never push to the
project yourself (ADR 0026). Before each push a person makes, run step 9's
visibility workflow on the commit with `RV=unknown` and `D=public`, which reads
its whole history, and stop unless `canBePublic` is true with no `problems`.
Then record the exact push with `pushCheck`, which compares the checkout,
branch, head and Git's own push destination (`pushurl` and URL rewrites
included) with the approved project. First print the full commit with
`git -C W rev-parse HEAD` and keep it as `PUSH_HEAD`, written in like `NAME`,
since a shell variable would be gone by the next Bash call:

```bash
swamp behavior run puddleworks-factory pushCheck --input name=NAME \
  --input branch=draft/NAME --input head=PUSH_HEAD --input destination=REPO.git --json | jq -r .status
```

On `succeeded`, show the person the project, the branch, the full commit and
the command, `git -C W push origin PUSH_HEAD:refs/heads/draft/NAME`, which names
the remote branch so no push setting can send it elsewhere, and ask them to push it
themselves. When they say it is pushed, check the project has that commit,
then carry on:

```bash
[ "$(git -C W ls-remote origin refs/heads/draft/NAME | cut -f1)" = PUSH_HEAD ] && echo pushed
```

A failed `pushCheck` says what differs: fix it, or ask the user; never push
some other way. Amp projects get no GitHub PR and no GitHub CI.

Then write the build result (`puddleworks.dev/build-result/v2`, see
`docs/contracts/build-result-v2.md` in the puddleworks-factory repo), so whoever
handed over the spec can see where the build went. The repository is the one
the draft was built with:

```bash
swamp workflow run @puddleworks/puddleworks-factory-result --input name=NAME \
  --input buildRef=draft/NAME --input out=SP/NAME.build-result.json --json | jq -r .status
```

Expect `succeeded`. `No draft of "NAME" has been rendered` means the generate
step above did not run on this swamp repo's `puddleworks-factory` model.

This is the first build result, not the last. If the spec came from Capture,
record it there now, as step 13 says, so the request shows Building while you
build.

## Step 6: Plan the build

Read the app section of `W/CLAUDE.md` (purpose, inputs, settings, output, out
of scope), the spec, the skeleton under `W/extensions/models/` and
`W/workflows/`, and `W/manifest.yaml`. If it came from an outcome spec, also
read `W/RQ/outcome-spec.v*.json`: its acceptance criteria are what "done"
means, so each one becomes a test or a verification step, and its constraints
and assumptions are scope lines. Write a short plan to `SP/plan.md`:

- **What to build**, within the spec: the behaviour that replaces the `run`
  stub, and the shape of `ResultSchema.items`.
- **Tests to write first**, one or more per acceptance criterion. They call
  `run` directly with working settings (a temp directory, a fake server). The
  generated tests and their `SETTINGS` placeholders stay as they are.
- **Scope lines**: do not rename, add or remove inputs or settings; do not add
  anything on the out-of-scope list, new permissions, or secrets the settings
  do not name. Search before building (`swamp extension search`).

If the behaviour cannot be built within these limits, or the spec leaves a
choice open that changes what the user gets, stop and ask; do not build on a
guess.

Then have the plan reviewed by an agent that didn't write it. Start it with the
`Agent` tool, `subagent_type: "general-purpose"` (never `fork`, which carries
this conversation), with `SPEC`, `RQ` and `SP` filled in:

```text
Review a build plan before anything is built. You did not write it; judge it
only by the spec. Read SP/plan.md, SPEC, and W/RQ/outcome-spec.v*.json (the
highest version) when there is one. Change no file.

Does the plan meet the spec: every acceptance criterion has a test or a
verification step, nothing is on the out-of-scope list, no input or setting is
renamed, added or removed? Is it a good plan? Start your reply with PASS or
CONCERNS on a line of its own, then say why in under 200 words.
```

With `REVIEWERS` at `herdr`, the reviewer is a fresh read-only Herdr terminal
instead, one for each plan review. This session must run in a Herdr terminal
itself: if `$HC_TERMINAL_ID` is empty, stop and tell the user to start
/factory-build from one, or to set `reviewers` to `subagent`. Write the prompt
above to `SP/plan-prompt.txt`, followed by these lines, with `C` the commit the
plan is for (`git -C W rev-parse HEAD`, in full) and `LEAD` the value of
`$HC_TERMINAL_ID`:

```text
You are a Herdr reviewer: the candidate is commit C in W. Write no file. Send
your whole reply to LEAD with hc send, quoting it with a here-document so its
quotes survive: hc send LEAD "$(cat <<'EOF' ... EOF)".
```

`N` is the plan review's number: 1 for the first, 2 for the next, and so on.
Set it in each block below, since it doesn't last between Bash calls, so each
review gets its own reviewer and verdict file and keeps the earlier ones. Then
start it, and wait for its reply:

```bash
N=1   # 2 for the next plan review, and so on
hc run --bg --name "NAME-plan-r$N" --cwd W --label role=reviewer claude-reviewer "$(cat SP/plan-prompt.txt)"
hc wait --children any
```

If `hc run` printed `"first_message": {"sent": false`, the reviewer is waiting
at a dialog, often Claude Code's folder-trust prompt: run `hc read NAME-plan-rN`
and tell the user what it waits for. Never answer a trust prompt for them.
`hc wait` ends on the reviewer's message or when it stops; if it only checks
in, run it again. The message is the reply: write it to `SP/plan-review.txt` as below. Then record
the verdict in the agent exchange, `$AGENT_EXCHANGE`, else `~/git/agent-exchange`
(as an hc lead on a brief, use the id and project the brief names in place of
`factory` and `NAME`). `verdict: PASS` for a reply that starts PASS,
`verdict: FAIL` for one that starts CONCERNS or FAIL:

```bash
N=1   # this plan review's number, as above
R=PASS   # or FAIL
X=${AGENT_EXCHANGE:-$HOME/git/agent-exchange}
V=$X/workspaces/factory/out/NAME/NAME-plan-r$N-verdict.md
[ -e "$V" ] && { echo "$V is an earlier review's verdict: use the next N" >&2; exit 1; }
mkdir -p "$(dirname "$V")"
{ echo "verdict: $R"; echo; echo "commit: C"
  echo "plan: sha256:$(sha256sum SP/plan.md | cut -d' ' -f1)"; echo; cat SP/plan-review.txt; } > "$V"
git -C "$X" add "$V" && git -C "$X" commit -q -m "factory: NAME plan verdict $N"
```

Each verdict is its own new commit, by whatever author the user's instructions
ask for there. Never amend or rewrite the exchange's history, and put no
credentials in a record or a prompt. Then end the reviewer: `hc kill
NAME-plan-rN`, then `hc rm NAME-plan-rN`.

Write its reply to `SP/plan-review.txt` and record it, with `VERDICT` as `pass`
or `concerns` from the reply's first line:

```bash
swamp workflow run @puddleworks/puddleworks-factory-plan-review --input name=NAME \
  --input plan=SP/plan.md --input verdict=VERDICT --input response=SP/plan-review.txt --json | jq -r .status
```

If the agent can't be started or gives no verdict, record `verdict=failed` with
the reason in the response file, or `verdict=pending` with none to review later;
neither stops the build. The review is advisory: show the user the verdict and
any concerns, and change the plan only if they agree. A review counts only for
the plan as it is now, so each change needs a new one:

```bash
swamp data query "behavior(\"puddleworks-factory\") && name == \"plan-review-NAME\"" \
  --select content --json | jq -r --arg h "sha256:$(sha256sum SP/plan.md | cut -d' ' -f1)" \
  '.results[0] | if .planHash == $h then .verdict + ": " + .response else "no review of this plan yet" end'
```

Then carry straight on.

## Step 7: Build it test-first

Work in `W`. For each test in the plan: write it, run `make test` and see it
fail for the right reason, then write the code that makes it pass. If the tests
need Deno permissions (`--allow-read` and so on), add the same flags to the
"Test it" command in `W/README.md`, the `test` target of `W/Makefile` if it has
one, and the `deno test` lines of `W/.github/workflows/ci.yml`, so they all run
the same tests. A non-GitHub draft has no `ci.yml`: put the flags in
`W/factory-test.json`'s `testPermissions` list instead, one flag a string,
which readiness runs the tests with. Named permission sets (`-P`) are refused
there, since their config may not ship in the package.

When `run` is written, take the skeleton's placeholders out of its model file:
the module comment's sentence saying `run` is a stub, the `TODO(draft)` line,
and `items: z.array(z.unknown())`, which gets the type of the spec's output.
Readiness blocks while any of them is left.

Then run the workflow once for real, as `W/README.md` says (create the model
instance, then `swamp workflow run <entryPointRef>`), with settings that work
on this machine. If a setting needs a credential the user has not given, ask
for it or skip the run, and say which in the report. The instance it creates in
`W/models/` stays out of the commit: the skeleton's `.gitignore` lists
`/models/`. If `git -C W status` shows it anyway, the template's `.gitignore`
was replaced; put the line back rather than commit the instance.

```bash
git -C W add -A
git -C W commit -q -m "Build the NAME behaviour"
```

## Step 8: Get it through the checks

```bash
cd W
swamp extension fmt manifest.yaml
make test
make contracts-check
make guardrails-check
swamp workflow validate ENTRY_POINT_REF
swamp extension quality manifest.yaml --json \
  | jq '{percentage, gateFailures, provisional: [.factors[] | select(.status == "provisional") | .id]}'
```

`ENTRY_POINT_REF` is the full `@<collective>/<slug>` name from `W/README.md`;
the `model not found` warning from `validate` is expected in a fresh worktree.
Each must pass, with no `gateFailures` and every factor earned except the
`provisional` ones: fix the code (JSDoc on exports, a README, the licence)
until it is. A provisional factor, such as `repository-verified`, is awarded
only by the registry at push, so the local percentage stays below 100 (87%
with that one) however good the code is. The skeleton's code is generated
already formatted, so `fmt` changes only what you wrote in step 7. Commit what changed,
as in step 7, with the message `Get NAME ready to publish`.

## Step 9: Settle public or private

**Public is the normal outcome, and you don't ask about it here** (this repo's
ADR 0008). Tell the user in one line that NAME will be public, that they are
asked once, in step 12, before anything is public, and that saying private now
saves a review round later. Then go on. The manifest's visibility is part of
the content hash the review is of, so it is settled now, before step 10.

**First read who can see the package now:**

```bash
PV=$(swamp extension visibility $COLLECTIVE/NAME --json 2>/dev/null | jq -r '.after // "absent"')
echo ${PV:-absent}
```

`PV` is `public`, `private` or `absent` (the registry has no such package, as
for every first build; an empty answer is `absent` too). `D` is the decision,
`public` or `private`, and `MV` is what the manifest says:

- **`D` is `public`** unless the user agreed a private one, as below.
- **`PV` = `public`: Private is not on offer.** An earlier version is public,
  and the registry refuses a private push of a public package (swamp's
  publishing reference says it answers a conflict; this was not seen on a real
  push). If the user doesn't want this version public, the only other choice is
  not to publish it.
- **`PV` = `private`:** an earlier version was kept private. Ask whether its
  reason still holds, as a proposal for private, below. On no, `D` is `public`.

`MV` is the same as `D`: set `visibility:` to it in `W/manifest.yaml` and
`W/.github/workflows/ci.yml` when they say something else, and commit it. The
one exception is a build begun before this rule, below.

### Proposing private

Private is the exception. Propose it only for a reason that is about this
extension, such as one client's systems in its method names, never because
"it can go public later" or "to try it first". Ask with `AskUserQuestion`,
**Public** first and recommended unless that reason is a strong one, and put
all three of these in the question itself:

1. why this extension should be private;
2. how long it stays private;
3. what would make it public.

Say also what private means: only members of `$COLLECTIVE` can pull it, and a
copy someone has already pulled keeps working after they leave. The choice is
the outcome owner's: if the user isn't the owner, ask them to get the answer.
Spec wording such as "our team" (the `audience` signal) is something to raise,
not a reason by itself. A failed check is something to fix, not a reason
either: a private app is held to the same required checks. On a yes to private,
pass the three answers below. A user who asks for private unprompted is asked
for whichever of the three they didn't say.

### Run the checks

A public decision also looks for names, in the files and the whole history.
The list is `SP/names.txt`, written as step 5 says; add anyone the build has met
since. The author and committer names of commits, and the repo's own owner in
its URL, are not refused.

```bash
QJ=$(cd W && swamp extension quality manifest.yaml --json)
Q=$(jq .percentage <<<"$QJ"); PQ=$(jq '.ifProvisionalEarned.percentage // 0' <<<"$QJ")
RV=$(gh repo view ORG/NAME --json visibility -q .visibility | tr A-Z a-z)   # Amp: RV=unknown
swamp workflow run @puddleworks/puddleworks-factory-visibility --input name=NAME \
  --input quality=$Q --input provisionalQuality=$PQ --input repoVisibility=$RV \
  --input decision=D --input namesFile=SP/names.txt --json | jq -r .status
swamp data query 'behavior("puddleworks-factory") && name == "visibility-NAME"' \
  --select content --json | jq '.results[0] | {decision, commit, canBePublic, problems, checks, findings}'
```

For an Amp project, set `RV=unknown` instead of the `gh repo view` line,
unless the person has checked who can see the project: the record then says
its visibility wasn't checked, and a public decision reads the whole history.
Its `repo-visibility` line is for information and blocks nothing, so tell the
person in the publish question that nobody has checked who can see the
project.

For `D` = `private` leave `namesFile` out, and add the three answers:
`--input privateReason="..." --input privateUntil="..." --input publicWhen="..."`.
They are kept in the record and shown in the summary, so name no one in them.

This is **step 9's visibility workflow**: later steps run it again, always with
the same inputs and `RV` read again. Run it from the swamp repo from step 1,
like the other Factory workflows. The method reads every text file in `W` (not
`.git`, `.swamp`, `node_modules`, or skills the manifest doesn't ship), and the
author, committer and trailers of each commit in `W` that `origin/main` does not
have yet. For a public decision it fetches every branch, tag and pull request
from origin and reads every version of every file and every commit message in
them, since all of it goes public with the repo; in a repo that is public
already, only what its default branch lacks. It changes nothing in `W`, and
everything in `W` must be committed first.

| Check              | Role     | Fails when                                                                   |
| ------------------ | -------- | ---------------------------------------------------------------------------- |
| `licence`          | required | No `license:` in the manifest, or no `LICENSE` file                          |
| `repository`       | required | No `https://` `repository:` in the manifest                                  |
| `quality`          | required | Quality below 100%, even with the registry's provisional points              |
| `secrets`          | required | A key or token is in the files (its text is never shown)                     |
| `emails`           | required | An email in the files or new commits, except example, no-reply, tool ones    |
| `internal-details` | required | Home paths, internal hosts or private IPs in the files, tests included       |
| `history`          | required | Public only: any of those three in an earlier version, a message or a branch  |
| `names`            | required | Public only: a name in `SP/names.txt` is in the files or the history          |
| `history-to-see`   | signal   | Public only: old test code, or an address on a commit pushed earlier     |
| `secrets-in-tests` | signal   | Something like a key or token is in test code                                |
| `audience`         | signal   | The spec's `specification` says it is internal, confidential, for "our team" |
| `repo-visibility`  | info     | The GitHub repo and the manifest disagree; decides nothing                   |

Go on only with `canBePublic` true and `problems` empty. Fix a failed check
whichever visibility was chosen, the way step 7 does, then run step 8's checks
and this again:

- `secrets`, or a secret in `history`: tell the user to rotate it first. Look at
  each `secrets-in-tests` and `history-to-see` finding: most are made-up
  fixtures, and a real one is a failed check. Show the user the addresses in
  `history-to-see`, since they go public too.
- `emails` and `internal-details`: use `example.com` addresses, `~`, `*.example`
  hosts and documentation IPs such as `192.0.2.1` in fixtures and docs. A commit
  finding names the commit and where (`commit abc1234 (author)`): set
  `user.email` as in step 4.
- `names`: write "the owner", a role or a made-up name, in `W/spec/` too. If it
  is in text the user agreed, ask them.
- `history`: a later commit doesn't remove it. Amend or rebase commits that are
  not on `origin` yet. For anything already on `origin`, on any branch, stop and
  ask the user: rewriting what is pushed is their decision, and a repo made
  afresh is the other way out. **Rewriting a pushed branch**, below, does it for
  a branch of this build.

A secret's text shows as `(hidden)` and a name's as `(name hidden)`. Never show
a finding's line yourself, by opening the file: it may hold a secret that no
pattern knows. If a check says it did not read some files, tell the user which:
none of them was checked.

`make publish VISIBILITY=MV` runs `scripts/publish.sh` from the shared
`puddle-tooling` repo, at the URL and tag `W/puddle.mk` names (`TOOLING_URL`,
`TOOLING_REF`), and `ci.yml`, which the Factory drafted, calls that repo's
`publish.yml`, which runs the same script. The script takes `public` or
`private`, refuses one that the manifest doesn't say too, and never passes it
to swamp as a flag. Never pass `--visibility` to `swamp extension push`.

### Rewriting a pushed branch

For a name or an address in commits that only this build's own branch has, with
nothing of it on `origin/main`. Ask first, naming the branch and what is found:
it replaces the branch on `origin`, and pull requests from it follow. Say too
that GitHub may still show the replaced commits, by their ID or from a pull
request, once the repo is public, and that no check here can see them. Offer the
surer way beside it: a repo made afresh, with the old one kept private.

On a yes to the rewrite, stay on the build's branch, or switch to it: with a
commit checked out instead, `B` is empty and the push stops. Clean the files,
commit, then squash the branch onto main and check that nothing outside
`spec/` changed:

```bash
B=$(git -C W branch --show-current); OLD=$(git -C W rev-parse HEAD)
git -C W fetch -q origin
git -C W reset -q --soft "$(git -C W merge-base HEAD origin/main)"
git -C W commit -q -m "Build NAME"
git -C W diff --stat "$OLD" HEAD
case "REPO" in https://github.com/*) ;; *) echo "not GitHub: a person pushes (step 5)" >&2; false ;; esac &&
  [ "$(swamp behavior run puddleworks-factory pushCheck --input name=NAME --input branch="$B" \
    --input head="$(git -C W rev-parse HEAD)" --input destination="$(git -C W remote get-url --push --all origin)" \
    --json | jq -r .status)" = succeeded ] &&
  git -C W push --force-with-lease="$B" origin "$B"
```

The diff must be empty. `spec/` doesn't ship, so when only files there were
cleaned the content hash, and so the review, still hold. Run the workflow above
again on the new commit. A name in a commit message goes too, since the squash
has one message of its own. If a check still names a commit, another branch,
tag or pull request on `origin` has it: ask the user. Never do this to `main`.

### A build begun before this rule

Until this Factory version every first push was private, so a build under way
may have a manifest that says private, and a review of it. Keep both; changing
the manifest would need another review round.

Its branch was pushed with people's names in `spec/`, which were kept then, so
expect `names` to fail. Before the workflow below, write `SP/names.txt`, make
the copy in `W/RQ` again with step 3's command, set `recordedBy` in
`W/spec/app-spec.json` to "Owner", search as step 5 does, and rewrite the branch
as above. No new version or review round is needed for that: neither file ships.
If the names are on `origin/main` already, stop and ask the user: they stay in
the public history unless the app gets a repo made afresh.

- **Not pushed yet:** `D` is `public` and `MV` stays `private`. Run the workflow
  above with `decision=public`, the names file, and
  `--input privateReason="Begun when every first push was private" --input privateUntil="Until the yes in step 12" --input publicWhen="That yes"`.
  Step 12's one yes then covers the private push and making it public after it.
- **Already pushed private, and the owner not asked yet:** clean the
  build's branch as above. The package came from the old commit, so check that
  `git -C W diff --stat PUBLISHED HEAD -- . ':!spec'`, with `PUBLISHED` that old
  commit, is empty: the new commit then ships the same thing. If it isn't, the
  branch has moved on since: stop and ask the user. Run the same workflow on
  it, and ask step 12's question once, for the new commit. Then run its
  commands, `commit` and `buildRef` included, for that commit and without `make publish`.
- **Drafted but not at step 9 yet:** follow this step as it is, and set the
  manifest and `ci.yml` to public.

## Step 10: Have a fresh agent review it

You built it, so you do not review it. A fresh agent that has seen none of the
build reads only the spec and the repo, writes the review report, and maps each
acceptance criterion to the tests that check it. It changes no code.

**Up to 8 rounds, publish included.** You run them without asking the user:
start a round, fix what it finds, and start the next, until the review is clean
and readiness passes. You decide when the work is ready; the user is asked only
to publish, in step 12, and never to merge. Every round starts through the
`round` workflow, which counts it for the build and refuses a ninth. The limit
covers the whole build: steps 11 and 12, a late change of visibility and a new
version all count against the same eight. Only a publish ends the build. A
round reviews what ships as it is at one commit, named by its content hash, so
settle everything first. Commit, then run the full publish dry run:

```bash
git -C W add -A && git -C W commit -q -m "Get NAME ready for review" || true
(cd W && make publish VISIBILITY=MV DRY_RUN=1)
```

If that made a commit, run step 9's visibility workflow again: its answer is for
one commit. The dry run must stop on nothing but `adversarial-review-report`. Fix every other
warning before round 1, the way step 7 does, and commit: a `deno-command` or
other safety warning (mark an intended one with a `swamp-quality-ignore`
comment and, for GitHub, name it in `ci.yml`'s `accepted-warnings:`, as the
README says; a non-GitHub draft has no list of accepted warnings), a
missing upgrade entry, quality. If the version is already published, choose the
next one now (`swamp extension version manifest.yaml`), with its upgrade entry.
Then ask for the round, from the swamp repo from step 1:

```bash
swamp workflow run @puddleworks/puddleworks-factory-round --input name=NAME --json \
  | jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'
swamp data query 'behavior("puddleworks-factory") && name == "review-rounds-NAME"' \
  --select content --json | jq '.results[0].latest | {kind, round, file, base, changed, skeleton, previous}' > SP/review.json
jq -r '.kind + " " + (.round | tostring) + " " + .file' SP/review.json
```

`failed` names what to do, and starts no round:

- `Commit these`: commit them, and ask again.
- `Fix what the publish dry run says`: fix each warning it lists, commit, and
  ask again. The same dry run would stop the publish.
- `Round 9 would pass the limit`: what ships changed after round 8. Undo the
  change, or ask the user with `AskUserQuestion` whether to have one more round,
  saying why (the blockers, or the change). Only on yes, run the round again
  with `--input grant=true`. Each round past eight needs its own yes.

`succeeded` prints the kind:

- `committed 0`: a complete report for this exact content is already
  committed, and this build has had no round yet. No round; go to step 11.
  Once the build has a round, a report committed without one counts for
  nothing, and a version bump doesn't carry it over: never write or copy a
  report to get past the limit.
- `carried 0`: only the version changed since the last committed review, so
  the workflow wrote that review to the new report path (`.file`). No round;
  commit it with `spec/`, and go to step 11.
- `review N`: round `N` starts. The same content asked for again is the same
  round, and isn't counted twice.
- For a version already published, with only `spec/` changed since (the
  record was brought up to the agreed spec after the publish, see **Back to
  ready after a publish**): round answers with the round that version was
  published from, as the same content asked for again. It records nothing
  and counts nothing, and its report is already committed; check it with
  readiness, as below. Content an earlier round of that version reviewed,
  but that wasn't published, gets no answer. If a shipped recipe tag names
  another spec version than its own request's record, or a request not on
  record, round fails instead, naming the file and saying what ships must
  change: choose the next version and take it through a round as usual.

For a round, start the reviewer. Leave an earlier round's uncommitted report
where it is: the round workflow reads it into `.previous`, then removes it.
Start the reviewer with the `Agent` tool, `subagent_type: "general-purpose"`. Never
`fork`: a fork carries this conversation, which is exactly what the reviewer
must not see. Fill in `W`, `SPEC`, `RQ` and `SP`, and send this as the prompt
(`RQ` is the round record's `specDir`). Whichever
tool starts the reviewer, `Agent` or, with `REVIEWERS` at `herdr`, `hc`, the
round limit above is what holds.

```text
You are the adversarial reviewer of a swamp extension before it is published.
You did not build it; judge it only by the spec and the repo.

Repo: W (a git worktree; do not commit, push or change any code or spec).
Spec: SPEC, and every file in W/spec/. The agreed request is
W/RQ/outcome-spec.v*.json (the highest version) when there is one.
Read nothing else outside W except SP/review.json.

1. Run `make test` in W, and read the code, tests, workflow, manifest and
   README.
2. Load the swamp skill and follow its
   references/extension/references/adversarial-review.md: the mechanical
   checks, then every dimension in the skeleton.
   If SP/review.json has a .base, this is round 2: an earlier reviewer gave
   .previous, and only the files in .changed have changed since. Review the
   change (`git -C W diff BASE`, with BASE the .base), judge again each
   dimension it touches and each issue in .previous, and keep .previous's
   verdict and note for the others, saying "carried from round 1".
3. Check the build stays within the spec: inputs and settings as the spec names
   them, nothing on the out-of-scope list, no permissions or secrets the
   settings do not name.
4. For each acceptance criterion in the outcome spec, read the test bodies and
   list the tests that really check it (a matching name is not enough). If no
   test does, check it yourself if you can (for example run the workflow as
   W/README.md says) and record it in "manual" as {"check": what you ran and
   saw, "by": "independent reviewer", "passed": true or false} (a role or a
   name in "by", never an email); otherwise leave
   "manual" out. A check that can only run on the published version (the
   desk pulling the release, say) is {"check": what to run, "by": who will,
   "after": "publish"}, with no "passed": readiness lists it without blocking,
   and the build result waits for it. Write a path under your home with ~, as
   the visibility check reads this file. Write W/RQ/acceptance.json, one
   entry per criterion:
   {"criteria": [{"id": "AC1", "tests": ["exact Deno.test name"]}]}
   Skip this step if there is no outcome spec. In round 2, keep the earlier
   map and change only what the diff touches.
5. Write the .skeleton from SP/review.json to W/ followed by its .file, with
   reviewedAt set to now and every dimension's verdict set to pass, na or
   issue, each with a note saying what you checked. Leave none pending.

Reply in under 300 words: each issue verdict, each scope problem, each
criterion with no test or manual check, and anything else the builder must fix.
Say "no findings" if there are none.
```

With `REVIEWERS` at `herdr`, start a fresh Herdr reviewer for each round, never
the last round's, as step 6 does: this session must be in a Herdr terminal
(`$HC_TERMINAL_ID` set), or stop and say so. Write the prompt above to
`SP/review-prompt.txt`, followed by these lines, with `C` the commit you just
committed (`git -C W rev-parse HEAD`, in full) and `LEAD` the value of
`$HC_TERMINAL_ID`:

```text
You are a Herdr reviewer: the candidate is commit C in W, and you can't write
files. In steps 4 and 5, put what you would write in your reply instead: the
acceptance map and the review report, each as one JSON block after the path it
goes to. The 300 words don't count those blocks. Start your reply with PASS or
FAIL on a line of its own: FAIL if there is any issue verdict, scope problem,
or criterion with no test or manual check. Send all of it to LEAD with hc send,
quoting it with a here-document: hc send LEAD "$(cat <<'EOF' ... EOF)".
```

`N` is the round the workflow started, read from `SP/review.json` in each
block, so round 2 gets its own reviewer and verdict file and keeps round 1's:

```bash
N=$(jq -r .round SP/review.json)
hc run --bg --name "NAME-r$N" --cwd W --label role=reviewer claude-reviewer "$(cat SP/review-prompt.txt)"
hc wait --children any
```

If `hc run` printed `"first_message": {"sent": false`, run `hc read NAME-rN`
and tell the user what it waits for, as step 6 says. From the reply, write the
acceptance map to `W/RQ/acceptance.json` and the report to `W/` followed by
its `.file`, exactly as given. Then record the verdict in the exchange
(`$AGENT_EXCHANGE`, else `~/git/agent-exchange`), as step 6 does, as
`workspaces/factory/out/NAME/NAME-r$N-verdict.md`: `verdict: PASS` or
`verdict: FAIL` as the reply's first line says, then `commit: C`, then the
reply without its JSON blocks (in `SP/review-reply.txt`):

```bash
N=$(jq -r .round SP/review.json)
R=PASS   # or FAIL
X=${AGENT_EXCHANGE:-$HOME/git/agent-exchange}
V=$X/workspaces/factory/out/NAME/NAME-r$N-verdict.md
[ -e "$V" ] && { echo "$V exists: round $N already has a verdict, and it stays" >&2; exit 1; }
mkdir -p "$(dirname "$V")"
{ echo "verdict: $R"; echo; echo "commit: C"; echo; cat SP/review-reply.txt; } > "$V"
git -C "$X" add "$V" && git -C "$X" commit -q -m "factory: NAME review verdict $N"
```

End the reviewer with `hc kill NAME-rN`, then `hc rm NAME-rN`.

When it replies, check what it wrote:

```bash
F=$(jq -r .file SP/review.json)
swamp workflow run @puddleworks/puddleworks-factory-readiness --input name=NAME --input review=$F --json | jq -r .status
swamp data query 'behavior("puddleworks-factory") && name == "readiness-NAME"' \
  --select content --json | jq -r '.results[0] | .ready, .summary'
```

Run it from the swamp repo from step 1. It changes nothing in `W`, and gives the
same answer for the same files. When the spec has a recipe, it also sends each
phrase through `@puddleworks/recipes` in a throwaway swamp repo (so it needs
network access), loads the app to see the recipe's method exists, and, only if
the manifest says `effects-read`, runs and times the app for each phrase;
`Recipe:` in the summary says how that went. `false` lists the blockers (the
first six; `.blockers` has them all). Fix each as below, then run this step
again:

- `The review report could not be read`, or it is for another name or version:
  just run it again.
- `Review issue, <dimension>`, or a dimension with no verdict: fix the issue.
- `<id> is not in RQ/acceptance.json`, or `<id> has no test and no manual
  check`: write the test the criterion needs.
- `names a test that is not in any *_test.ts`: the reviewer misnamed it.
- `is not for the content as it is now`, or `No review round is recorded for
  this content`: what ships changed after the review (readiness compares the
  checkout's content hash with the report's). Commit, and ask for a round as
  above; never rename the report.
- `after round 8, which froze it`: what ships changed after the last round the
  build may have. Undo the change (the blocker names the `git diff`), or ask the
  user for another round, as above.
- `test failed`, `<id>'s test "..." failed`, `did not run`, or `tests could
  not be run`: readiness runs the tests itself; fix the code or the test.
- `Quality gate: ...` or `client points; earn ...`: earn the factors it names,
  as step 8 does.
- `maps <id> more than once`, `more than one verdict`, or a manual check that
  `doesn't say who did it` or `did not pass`: the reviewer fixes the map or report.
- `The visibility check has not run`, was of another commit, or has a failed
  check or a problem: do what it says, and run step 9's workflow again.
- `each.line is still the draft's`: set it in the recipe's tag, as the app's
  `CLAUDE.md` says, and commit.
- `The recipe does not answer "<phrase>"`: widen the tag's `pattern`, or fix what
  the detail says. Never drop a phrase to pass.
- `No recipe answers the phrases`, or the manifest lacks the file or the
  `puddlerouter-recipe` label: put them back, or, if the draft wrote none, write
  the recipe by hand as the app's `CLAUDE.md` says, or change the spec. Only an
  input of free text means no recipe: then delete the file so `Recipe: none`
  says why.
- `The entry point ... has N steps`, `The recipe took ... s` or `did not
  finish`: point the recipe at one method that does them all, or at one that
  answers from the latest stored result, as the app's `CLAUDE.md` says.
- `The recipe "..." calls the method`: fix the recipe's `methodName`, or put the
  method back.
- `The recipe could not be checked`: swamp or the network failed, not the app.

`true`, with no scope problems in the reply, means go on to step 11. Otherwise
fix each finding the way step 7 does (test first), run step 8's checks and the
dry run above, commit with the message `Fix review findings for NAME`, and, if
any file changed, run step 9's visibility workflow again. Then ask for the next round and start a **new** agent; never
send the fix back to the old one. Round 2 and later review only what changed
since the round before. After round 8, change nothing that ships: tests,
`spec/`, `ci.yml`, `puddle.mk` and `contracts.ts` may change, since they don't
move the hash. If it is still not ready after eight rounds, stop and show the
user the blockers; another round needs their yes.

## Step 11: Open the PR

```bash
cd W
make publish VISIBILITY=MV DRY_RUN=1
```

Expect `dry run only; nothing was pushed`, after the tests, `deno check`,
`fmt --check`, the quality gate and a dry run with no warnings. Step 10 already
had it clean but for the review, so nothing else should show. A
`declares visibility` error means step 9's change was not committed; an
`adversarial-review` warning means what ships changed after the review: undo
it, or ask for a round as step 10 says, which counts against the same eight.
Commit the report and the criteria map. This is the commit that will be
published and, for a public decision, asked about:

```bash
git -C W add swamp-extension-review/ spec/
git -C W commit -q -m "Review NAME for publishing"
```

Run step 9's visibility workflow again on it, before it is pushed. Only with
`canBePublic` true, no `problems` and, for a public decision, `commit` the one
`git -C W rev-parse HEAD` prints, push it and open the PR to the app repo. For
an Amp project, have the person push it as step 5 says, with `pushCheck` on
this commit, and open no PR:

```bash
case "REPO" in https://github.com/*) ;; *) echo "not GitHub: a person pushes (step 5)" >&2; false ;; esac &&
  [ "$(swamp behavior run puddleworks-factory pushCheck --input name=NAME --input branch=draft/NAME \
    --input head="$(git -C W rev-parse HEAD)" --input destination="$(git -C W remote get-url --push --all origin)" \
    --json | jq -r .status)" = succeeded ] &&
  git -C W push -u origin draft/NAME &&
  gh pr create --repo ORG/NAME --head draft/NAME --base main \
  --title "Build NAME" --body-file SP/pr.md
```

The PR's title, body and comments and its CI logs go public with the repo, and
no check reads them: write them as public text, with nothing from
`SP/names.txt`. `SP/pr.md` says what was built, how it was tested (and whether step 7's real
run happened), the visibility and why, and that a fresh agent reviewed it in
how many rounds (readiness's `Review:` line says which round, or that the
review was carried or committed), then gives the readiness `summary` in a code
block, and ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
It names no one, and gives no email: write "the owner" or a role. CI runs the same dry run, so it is green only with the report committed.

With `DELIVERY` at `push` there is no PR. For an Amp project, whatever
`DELIVERY` says, the person makes every push, as step 5 says, and nothing goes
to `main` from here; leave out both `pullRequest` and `pushedCommit` in steps 12
and 13. For GitHub, push `draft/NAME` as above, so CI
runs on the head, but don't run `gh pr create`. Show the user the head
(`git -C W rev-parse HEAD`) and readiness's summary, and ask them to approve
that exact commit going to `main`. Only on their yes, fast-forward `main` to it:

```bash
git -C W fetch -q origin main
git -C W merge-base --is-ancestor origin/main HEAD   # main must be behind HEAD
case "REPO" in https://github.com/*) ;; *) echo "not GitHub: a person pushes (step 5)" >&2; false ;; esac &&
  [ "$(swamp behavior run puddleworks-factory pushCheck --input name=NAME --input branch=draft/NAME \
    --input head="$(git -C W rev-parse HEAD)" --input destination="$(git -C W remote get-url --push --all origin)" \
    --json | jq -r .status)" = succeeded ] &&
  git -C W push origin HEAD:main
```

A plain push only fast-forwards: never force it. If `main` has moved on, or the
push is refused, stop and tell the user, and push nothing more. The delivery
is then the commit's URL, `https://github.com/ORG/NAME/commit/SHA` with the full
SHA: give it as `pushedCommit=COMMIT_URL` wherever steps 12 and 13 give
`pullRequest=PR_URL`, and never both. Readiness then says `Pushed commit:`
where it would say `PR:`.

## Step 12: Publish, once the user confirms

Publishing is outward-facing, and a public package can never go private again.
Check readiness once more, now with the PR and the
commit that would be published. For an Amp project, leave out
`--input pullRequest=PR_URL`, and check first, with step 5's `ls-remote`
line, that the project's branch is at that commit:

```bash
F=$(jq -r .file SP/review.json)
swamp workflow run @puddleworks/puddleworks-factory-readiness --input name=NAME --input review=$F \
  --input pullRequest=PR_URL --input commit=$(git -C W rev-parse HEAD) --json | jq -r .status
swamp data query 'behavior("puddleworks-factory") && name == "readiness-NAME"' \
  --select content --json | jq -r '.results[0] | .ready, .summary'
```

Then check the request is still at the agreed version: get its outcome spec
again into `SP/outcome-spec.latest.json`, and run step 3's check with
`A=W/spec/app-spec.json`. This is the last point to stop before anything is pushed to the registry. On
`changed: …`, don't publish: tell the user both versions and stop, as the build
is of a version that is no longer agreed. Updating it to the new version is a
new build. Skip this for an app spec with no `source`.

Ask only if readiness says `true` and the request is still at its version. Show
the `summary` exactly as it is, in a code block: the package and version, the
visibility, for private its reason, how long and what would make it public, the
PR and commit, the review's verdicts, each acceptance criterion with its tests,
and anything to look at before a yes. `VERSION` is the version in it.

**Ask one question.** With `AskUserQuestion`, for `D` = `public`: publish
`$COLLECTIVE/NAME` VERSION publicly from this commit on `draft/NAME` (give
the full commit ID), before the PR is merged, and make the GitHub repo `ORG/NAME`
public with its whole history, pull requests and CI logs. Say that this can't be
undone: the package can never go private again, and a problem found later needs a
new version. Name each `history-to-see` address by its domain (an Initial
commit from step 4 included): it goes public with the history. When the repo or
the package is public already, say so in place of that part. For `D` = `private`: publish it privately from that commit, with
the reason, how long, and what would make it public in the question. For an
Amp project, name the project and its pushed branch in place of the PR, and say
that Factory doesn't change who can see the project: name who can (step 9's
`RV`) instead of making it public. `COMMIT` below is the full commit ID the
question names.

The yes must come from a named person, the outcome owner or someone who has the
owner's answer: `PERSON` below is their name. On no, publish nothing. If they
want it private instead, go back to step 9: the manifest changes, so step 10
needs a round. **There is no second question**: on yes, do everything below
straight away, from the swamp repo from step 1.

**First, for `D` = `public`, make the repo public**, so that the registry can
verify it at the push. Skip this for an Amp project:

```bash
[ "$(gh repo view ORG/NAME --json visibility -q .visibility)" = PUBLIC ] ||
  gh repo edit ORG/NAME --visibility public --accept-visibility-change-consequences
```

**Then publish:**

```bash
(cd W && make publish VISIBILITY=MV)
```

Expect `published $COLLECTIVE/NAME@VERSION (HASH)`.

**The yes is to that commit.** If a step fails without changing a file, such as
a network error, run it again: the yes still holds. If a file has to change,
push nothing more to the public repo: fix it in `W`, repeat from step 10 with
step 9's workflow on the new commit, and ask this question again, for the new
commit. Tell the user straight away if the repo is public and the package isn't.

**Then make sure of it, from outside.** A push that says public sends the
registry nothing about it, so a new package gets the collective's default: the
publication workflow sets it, and checks that someone not signed in sees it.
For `D` = `public`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-publication --input name=NAME \
  --input decision=public --input approvedBy="PERSON" \
  --input commit=COMMIT --json | jq -r .status
```

It refuses, and changes nothing, unless step 9's workflow passed for a public
decision on that same commit. For `D` = `private` it only checks:

```bash
swamp workflow run @puddleworks/puddleworks-factory-publication --input name=NAME \
  --input decision=private --json | jq -r .status
```

Expect `succeeded`. For public the workflow runs
`swamp extension visibility $COLLECTIVE/NAME --set public --yes`, then asks
`https://swamp-club.com/api/v1/extensions/$COLLECTIVE/NAME` with no login,
expecting 200 for public and 404 for private; the registry has 30 seconds to
answer. On `failed`, read its record
(`swamp data query 'behavior("puddleworks-factory") && name == "publication-NAME"'
--select content --json`) and tell the user each problem. A package that is
public without a public decision is one of them: stop, and tell them. A
problem that says the registry did not answer or could not be asked, or that
swamp did not finish, also says whether the package may already be public: run
the workflow again, which is safe. `is not there any more` means `W` is gone,
and nothing was set: run it again with `--input targetDir=DIR`, any folder that
exists, since swamp only asks the registry from there.

**Then write the build result**, with the visibility the package now has,
which the publication record holds as `after`, and the commit the yes was to,
even if `W` has moved on since. For an Amp project, leave out
`--input pullRequest=PR_URL`:

```bash
V=$(swamp data query 'behavior("puddleworks-factory") && name == "publication-NAME"' \
  --select content --json | jq -r '.results[0].after')
swamp workflow run @puddleworks/puddleworks-factory-result --input name=NAME \
  --input buildRef=COMMIT --input pullRequest=PR_URL \
  --input publishedVersion=VERSION --input publishedVisibility=$V \
  --input out=SP/NAME.build-result.json --json | jq -r .status
```

Expect `succeeded`. Write it whether the publication workflow succeeded or
failed: the version is in the registry either way, and the result's
`published.visibility` is who can see the package now, not how it was pushed.
So it is `public` after a public publication, and for a package that was
already public (a revision, or another request, of a public app): never record
`private` for a package that is public. If `V` is `null`, swamp gave no answer
about the package, and the result refuses it: run the publication workflow
again first. The result needs the readiness check at the start of this step,
the one with the PR and the commit, to be the latest check since
the render, at `VERSION`, ready, with a content hash: if it says there is no
such check, that the version isn't the one readiness checked, or names
blockers, the build that was published wasn't the one readiness passed.
`buildRef` must be the commit `W` is at, as readiness checked it, and `W` must
not change after readiness: the result refuses changes in `W` that commit
doesn't hold, untracked files included, but for the review report and the
acceptance map, and scores it again with
`swamp extension quality` and refuses a different content hash. Tell
the user, and record nothing by hand. The result asks the registry before it records the version: a
public package must list it, and for a private one `swamp extension version`
must report a latest version at least as new (a version skipped below the
latest isn't caught). If it says the registry doesn't list the version, or that
the latest is older, the push didn't publish it: check the `make publish`
output, and record nothing by hand. If it says the registry couldn't say, run
the result's two commands again. The result's `buildRef` is the commit that was reviewed and
published, not `draft/NAME`, which can move or go once the PR is merged. It
names the app definition (`appDefinition`), and `SP/NAME.app-definition.json`
is written beside it.

When readiness listed criteria under `After publishing:`, the result refuses
until they have run, naming them: the package is published, and nothing is
recorded yet. `jq -r .status` shows only `failed`; to see the names, run the
result's `swamp workflow run` command again ending
`| jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'`.
Run each check on the published version as its `check` says. Then have a fresh
agent that didn't build it (with `REVIEWERS` at `herdr`, a fresh Herdr
reviewer, as in step 10) read what you ran and saw, and give each criterion's
entry with `"passed": true` or `false`, a `check` saying what was run and seen,
a `by` and `"version"` the version published, keeping `"after": "publish"`;
tell it to write a path under your home with ~, as in step 10. Write its
entries into `W/RQ/acceptance.json` exactly as given, and don't commit them
yet. On all passed, run only the result's two commands again, with
`buildRef` the published commit: the result checks every criterion readiness
listed for that version, so an entry that is gone, says `false`, lacks `check`
or `by`, or names another version still refuses. Once it is written, commit
RQ/acceptance.json on draft/NAME and push it to the PR (for an Amp project,
have the person push it, as step 5 says); `spec/` doesn't ship,
so the published package is unchanged. With `DELIVERY` at `push`, on a GitHub
repo and never for an Amp project, there is no PR: push `draft/NAME`, then
fast-forward `main` to the new commit, but only if
it is the one commit after `origin/main`, sits directly on it (so not a merge
that brings other commits along) and changes nothing but `RQ/acceptance.json`
(with `RQ` filled in):

```bash
case "REPO" in https://github.com/*) ;; *) echo "not GitHub: a person pushes (step 5)" >&2; false ;; esac &&
  git -C W fetch -q origin main &&
  git -C W merge-base --is-ancestor origin/main HEAD &&
  [ "$(git -C W rev-parse HEAD^)" = "$(git -C W rev-parse origin/main)" ] &&
  [ "$(git -C W diff --name-only origin/main HEAD)" = "RQ/acceptance.json" ] &&
  [ "$(git -C W rev-list --count origin/main..HEAD)" = 1 ] &&
  [ "$(swamp behavior run puddleworks-factory pushCheck --input name=NAME --input branch=draft/NAME \
    --input head="$(git -C W rev-parse HEAD)" --input destination="$(git -C W remote get-url --push --all origin)" \
    --json | jq -r .status)" = succeeded ] &&
  git -C W push origin HEAD:main
```

The user approved the published head, not anything after it, so if a check
fails, push nothing to `main` and tell the user what else the commit holds or
that `main` has moved on. Step 11's rules hold too: never force, and if the
push is refused, stop and tell the user. A pass counts only for the version it
names, so the next version's readiness lists the check again. On a fail, record nothing and tell the
user: what was published doesn't meet that criterion, and fixing it is a new
version.

`make publish` never passes `--yes`; the clean dry run is its gate. If it stops,
nothing is recorded: read what it lists, fix it, and repeat from step 10 (the
report must match the new hash), and ask again. A push that stops on a conflict, or on
`Registry did not confirm private publication`, was a private push of a
package that is public: check with step 9's command, and if so, set
`visibility: public` as step 9 says, tell the user what that means, and repeat
from step 10, with step 12's question again. That round counts against the build's eight, so
step 10 refuses a ninth without the user's yes. A version that is already
published needs a new `version:` in the manifest; if nothing else that ships
changed, step 10 carries the review over instead of starting a round. If the publish
worked but the result did not (`Pass publishedVersion and publishedVisibility
together` means one was left out), run only the result's two commands again,
before committing anything in `W`.

## Step 13: Report

Step 12 wrote the build result. If the user stopped before publishing, write
it now with the PR but nothing published, so it still points at the branch.
With nothing published, the result doesn't need a ready readiness check.
For an Amp project, leave out `--input pullRequest=PR_URL`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-result --input name=NAME \
  --input buildRef=draft/NAME --input pullRequest=PR_URL \
  --input out=SP/NAME.build-result.json --json | jq -r .status
```

The last step is to record the file against the request, in the tool the spec
came from. Factory doesn't call that tool; the builder runs its own method,
which for Capture is the Capture steps' `### Record a build result`. Give the
user the file's full path (`echo SP/NAME.build-result.json`, with `SP`
absolute), because Capture reads a relative path from its own repo, not this
one. Record the result from step 5 and the one from step 12 the same way.

Capture finds the request from the result's `source.url`, and refuses a result
whose `source.version` and `source.specHash` aren't the agreed version's. A
build from a hand-written app spec has no `source`, so it can't be recorded in
Capture at all: say so to the user, rather than treating it as a failure. If
Capture refuses the version, the request was revised during the build; tell the
user, and don't edit the result to fit.

Recording the published result doesn't release the request. What does
depends on the outcome spec's kind, which an older spec leaves out:

```bash
jq -r '.specification.kind // "recipe"' OUTCOME
```

- `recipe`: once published, the build result carries the recipe from the
  checkout's tag (`recipe`: its `id`, the agreed phrases readiness found it
  answers, and its `empty`; with several recipe workflows, `recipes`, each with
  the phrases its pattern matches), and Capture checks those against the agreed
  spec, exactly. Then the request's outcome owner, not you, installs the
  published version on their own desk, sends each agreed phrase through
  puddlerouter, and records what happened with Capture's `record_router_test`
  (the Capture steps' `### Record a router test`). Until they do, Capture keeps
  the request at Building. If the result's log said it left out the recipe,
  Capture can't release it either: tell the user why.
- `app`: the app has no recipe, so the result's log saying it left out the
  recipe is expected, and Capture refuses a router test of it. Instead the
  request's outcome owner, not you, tries the published version against each
  agreed acceptance criterion and records how each came out, `passed` or
  `failed`, with Capture's `record_acceptance_test` (Capture's README,
  `### A spec for an app, not a recipe`). Until every criterion passes, Capture
  keeps the request at Building.

Tell the user: the package and version, its visibility and why (for private,
that a copy already pulled keeps working after someone leaves the collective), the PR (which
they merge), the build result file and whether Capture took it, how long the
run took, and anything skipped (the real run, a check). For a spec whose
`specification.change` is `update EXT`, when `ownFactories` doesn't list `EXT`
(a listed one stopped at Input), say that `EXT` has no factory of its own yet, so the main Factory built this update in `EXT`'s own repo, and that
`EXT` needs a factory of its own. The build result's
`examples` come from the last readiness check, and each passed one's `detail`
says whether the app ran: say if a recipe's answers were not tried for real,
and if `Recipe: none`, say why. For a request in Capture, say what the outcome
owner must record before the request is Released: for a recipe, a test of the
phrases through puddlerouter; for an app, an acceptance test of the published
version against each agreed acceptance criterion.

For an Amp project there is no PR to merge: tell the user the branch is left
unmerged in the project, and don't say GitHub CI ran. Otherwise, **merge the
PR**, once its CI passes on the head that was published, and
only after the build result is recorded. Check first what a merge runs in the
app repo's CI: the template's `publish` job is a dry run, so a merge pushes
nothing. Where the repo's CI does publish on merge (a release by pull request),
the merge is the publish, and only the user's publish approval covers it.

```bash
gh pr checks PR_URL                      # every check pass
gh pr merge PR_URL --merge --match-head-commit HEAD
```

`HEAD` is the head that was published (`git -C W rev-parse HEAD`). A failing or
pending check, or a head that moved, means don't merge: tell the user. Then
remove `W` and the `draft/NAME` branch, local and remote, after
`git -C W log --oneline origin/main..HEAD` prints nothing once fetched.

With `DELIVERY` at `push`, step 11's push was the delivery, so there is no PR to
merge, and the result above takes `pushedCommit=COMMIT_URL` instead of
`pullRequest=PR_URL`. Tell the user the commit rather than a PR. Remove `W` and
`draft/NAME`, local and remote, once `main` holds the head:

```bash
git -C W fetch -q origin main
git -C W merge-base --is-ancestor HEAD origin/main && echo "main holds it"
```

## Driving Stagecraft

Follow this instead of the step order above when `ENGINE` is `stagecraft`, for
an outcome spec or an app spec. Revising an app that is already built stays on
the steps. Changing an app for another request has exits of its own, `extend`
from `intake` and `existing-extend` from `target`, below. Each stage below does the work of the steps it names, with their
commands, checks and stops; what changes is who keeps the order. A work item on
the `factory-build` factory holds the stage, refuses a move whose gates fail,
and records every product and every person's decision.

Load the `stagecraft` skill (pulling `@swamp/stagecraft` installs it) and drive
by its `references/driving.md`: read `status`, `dispatch`, do the stage's work,
record each product, `advance`. Copy the three `expected…` inputs from the last
write's `expect:` line into every write except `record_outcome`,
`record_checkpoint` and `record_usage`. Record a payload from a file in `SP`,
never inline: `payload=@SP/FILE.json` is the one input where the leading `@` is
meant, since swamp reads the payload from that file. Never add
`--literal-inputs` to that command: it takes the `@` as text. `dispatch` prints the schema of
each product the stage records; a payload that breaks it is kept as feedback,
so fix it and record it again.

With `REVIEWERS` at `herdr`, send the dispatched `plan-review` and `code-review`
prompts to a fresh Herdr reviewer the same way steps 6 and 10 do: it replies
with what it would write, and you write the files the prompt names (for
`code-review`, the review report, `RQ/acceptance.json` and the findings file)
and record its verdict in the exchange.

The `plan-review` prompt asks only for a findings file, which holds no verdict,
so after step 6's Herdr lines add these to it:

```text
Start your reply with PASS or FAIL on a line of its own: FAIL if any finding is
critical or high. Then give the findings file as one JSON block.
```

Write the reply to `SP/plan-review.txt`, record the JSON block as the
`plan-review` artifact, and take the exchange verdict from the reply's first
line, never from the findings yourself. This block reads it and writes the
verdict file in the same Bash call, as step 6's does but with no verdict to
type; set `N` as step 6 says:

```bash
N=1   # this plan review's number: 2 for the next, and so on
R=$(head -n 1 SP/plan-review.txt | tr -d '\r' | sed 's/[[:space:]]*$//')
case "$R" in
  PASS) ;;
  FAIL|CONCERNS) R=FAIL ;;
  *) echo "the reply's first line is not PASS or FAIL: ask a fresh reviewer again, and don't choose the verdict" >&2; exit 1 ;;
esac
X=${AGENT_EXCHANGE:-$HOME/git/agent-exchange}
V=$X/workspaces/factory/out/NAME/NAME-plan-r$N-verdict.md
[ -e "$V" ] && { echo "$V is an earlier review's verdict: use the next N" >&2; exit 1; }
mkdir -p "$(dirname "$V")"
{ echo "verdict: $R"; echo; echo "commit: C"; echo; cat SP/plan-review.txt; } > "$V"
git -C "$X" add "$V" && git -C "$X" commit -q -m "factory: NAME plan verdict $N"
```

Then end the reviewer as step 6 does.

### Set up, once per swamp repo

Do this in step 1, after the factory model exists, from the swamp repo you run
`/factory-build` from:

```bash
swamp extension list --json | jq -r '.extensions[] | select(.name == "@swamp/stagecraft") | .version'
```

Anything but `2026.11.11.1`, or nothing: run
`swamp extension pull @swamp/stagecraft@2026.11.11.1`. Then make the tracker and
the factory, and write the definition this Factory ships into the factory
(again on every run, so it follows a Factory update; a work item keeps the copy
it started on):

```bash
DEF=$(find .swamp/pulled-extensions/@puddleworks/puddleworks-factory/files -name factory-build.yaml | head -1)
[ -n "$DEF" ] || { echo "this Factory does not ship its Stagecraft definition: use engine steps" >&2; exit 1; }
swamp behavior get factory-board --json 2>/dev/null | jq -e .id > /dev/null ||
  swamp behavior create @swamp/stagecraft/tracker factory-board --global-arg prefix=fb --json > /dev/null
swamp behavior get factory-build --json 2>/dev/null | jq -e .id > /dev/null ||
  swamp behavior create @swamp/stagecraft/factory factory-build --global-arg tracker=factory-board --json > /dev/null
F=models/@swamp/stagecraft/factory/factory-build.yaml
{ sed '/^globalArguments:/,$d' "$F"; echo 'globalArguments:'; echo '  tracker: factory-board'
  sed 's/^/  /' "$DEF"; echo 'methods: {}'; } > "$F.new" && mv "$F.new" "$F"
swamp behavior run factory-build validate 2>&1 | grep "factory 'factory-build' is valid"
```

Expect `factory 'factory-build' is valid: 21 stages (…), 1 warning(s), 23 saved
scenario(s) passed`. 21 and 23 are the stages and saved scenarios the
definition file holds, counted from it, so validate has to pass every scenario.
The one warning is the plan loop of Stagecraft's own example, kept as written. Anything else, or no line: stop and show the user the
output.

### Start, or carry on

The work item's key is `ID`, the scratch folder's name, in lower case:

```bash
KEY=$(echo ID | tr A-Z a-z)
swamp behavior run @swamp/stagecraft/work-item status "$KEY" 2>&1 | grep -E "at stage '|has not started"
```

`… active at stage 'S' cycle N` means the run was started before: carry on at
that stage, whatever `SP` holds. `the work item has not started` means start
it, with the request's title:

```bash
swamp behavior run @swamp/stagecraft/work-item start "$KEY" --input factory=factory-build \
  --input "title=TITLE"
```

A work item keeps the definition it started on. If it was started before a
Factory update added a stage or a route it now needs, that move is refused.
Tell the user; only on the user's word, reset it onto the definition written
above, with the three `expected…` inputs. It starts again at `intake` in a new
era, so record each stage's products again from what `SP` already holds:

```bash
swamp behavior run @swamp/stagecraft/work-item reset "$KEY" --input confirm=reset --input repin=true \
  --input expectedStage=S --input expectedCycle=N --input expectedEra=E --input onBehalfOf=USER
```

The user can watch it on the studio's Board: `swamp behavior create
@swamp/stagecraft/studio studio --json` once, then `swamp behavior run studio
serve`, which prints the page's address.

### Each stage

| Stage                                    | Do                                                                                                                                                   | Record                                                                                                                                                                                                                     | Who decides                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `intake`                                 | Steps 2 and 3, up to writing `SP/app-spec.json`. For an app spec, no assessment is run. On a yes to `extend-our-extension`, no app spec is prefilled: the spec is the outcome spec                                                                 | `assessment` (the assessment record's `verdict`, `reason`, `chosen`; `build-functionality` for an app spec), the user's `reuse-choice` (`extend` for a yes to `extend-our-extension`), `spec` (`name`, the absolute path of `SP/app-spec.json`, its `sha256sum`; for `extend`, the app's `NAME`, the absolute path of `OUTCOME` and its `sha256sum`)    | `reuse-approval`, `extend-approval`, `spec-approval`                              |
| `record-existing`                        | The `done` path of **Reusing an existing extension**                                                                                                   | `build-result`                                                                                                                                                                                                             |                                                                |
| `target`, `create-repo`                  | Step 4. For a repo that exists, make the worktree before recording `target`; otherwise record its path and make it in `create-repo`. For `extend`, the repo must exist: make the `extend/NAME-SHORT` worktree and run the extend workflow, as **Changing an app for another request** says, then take `existing-extend`, which goes to `plan`. For `reuse`, once the checkout exists, record the build with the reuse workflow, as **Reusing an existing extension** says. For an Amp project, record its approved URL and existing checkout with `exists` true; `create-repo` is refused for it | `target` (`repository` as `REPO`, `checkout` as `W`, `branch`, `exists`, `route`: `build`, `reuse` or `extend`), `repo-created`, and for `extend`, `extended` (`name`, `request` as `ID`, `specDir` as `RQ`)                                                                                                                          | `repo-creation`                                                |
| `generate`                               | Step 5: run `@puddleworks/puddleworks-factory-build` with exactly the inputs `dispatch` printed, then the rest of step 5                             | `draft` (`status` and `runId`, the run's `.id` from `swamp workflow run --json`)                                                                                                                                           |                                                                |
| `plan`, `plan-review`                    | Step 6's plan, as the `plan` artifact. Its plan review is the `plan-review` stage, a dispatch: send its prompt as printed, not step 6's               | `plan`, then the reviewer's `plan-review` file                                                                                                                                                                              | `plan-approval`, or `revise` with the user's `plan-feedback`   |
| `implement`                              | Step 7, and any fix a later stage sends back                                                                                                          | `change-summary` with the full SHA you committed and `manifestVersion`; after a revision, `revised-spec` first (below)                                                                                                     |                                                                |
| `check`                                  | Step 8                                                                                                                                                | `checks`, and `quality`: the output of `swamp extension quality manifest.yaml --json` plus `commit`                                                                                                                       |                                                                |
| `visibility`                             | Step 9. Public is recorded without asking, and takes `decided`; a private one the user agreed takes `decided-private`. A failed required check, or a manifest that doesn't say the choice, takes `change` back to `implement` | `package-visibility` (`extension`, and `before`: `PV`), `visibility-recommendation` (with `commit` and `canBePublic`), `visibility-choice` (`visibility`; for private also `reason`, `until` and `publicWhen`), `manifest-visibility` (`commit`, `visibility`: `MV`, and `readyToProceed`, below)                                                                                                     | `private-approval`, only for private                           |
| `round`                                  | Step 10 up to the round workflow                                                                                                                      | `round`: the round record's `.latest` round plus `name`, `record` (the record's own name), its `specDir` and `request` when it has them, and `outcome` (`review`, `skip` for `carried` or `committed`, `refused` with the workflow's `message`)                                                              | A ninth round (below)                                          |
| `code-review`                            | Step 10's review. Send the dispatched prompt as printed, not step 10's; the reviewer writes the review report, `RQ/acceptance.json` and the findings file | The reviewer's `code-review` file, and its usage with `record_usage`                                                                                                                                                       | `release-approval`: show the findings and the round            |
| `pr`                                     | Step 10's readiness, then step 11, then step 12's first readiness check and its one question. For an Amp project, step 11's `pushCheck` instead, recorded as `push-request`, and the person pushes by hand: `approved` is refused for it, so finish with the steps above | `visibility-check` (step 11's visibility record: `commit`, `decision`, `canBePublic`), `pull-request` (`commit` is `change-summary`'s, `head` the commit you pushed), or with `DELIVERY` at `push`, `push` instead (`branch` `main`, `commit`, `head`, and `url` the commit's URL, after step 11's yes), `readiness` (for `head`), and, only if it is ready, `publish-request` with readiness's `summary` and `pullRequest` or `pushedCommit`; on a yes to public, `public-go-ahead` (`by`, their name, and `head`) | `publish-approval`: step 12's one question, with `publish-request` and the summary |
| `pre-publish`                            | Step 12's readiness on `head`, the PR's head and the spec version check. Publish nothing                                                              | `publish-check`, with `passed` true only if all three hold                                                                                                                                                                 |                                                                |
| `release`                                | Below                                                                                                                                                 | `release`                                                                                                                                                                                                                  |                                                                |
| `publication`                            | Below. Only for a public decision                                                                                                                     | `publication`                                                                                                                                                                                                              |                                                                |
| `record`                                 | Step 12's result workflow, then step 13                                                                                                               | `capture-record`                                                                                                                                                                                                           |                                                                |

A decision is the user's: run `approve` or `decline` for its gate, with
`--input onBehalfOf=<the user>`, only on their word for that decision, given
after you showed them what they decide on. A private `visibility-choice`,
`public-go-ahead`, `reuse-choice` and `plan-feedback` are their words, recorded by you. A `(manual)` exit, such as
`rework` from `pr`, also needs their word, with `--input confirm=true`.

**`readyToProceed`**, in `manifest-visibility`, says two things at once. It is
`true` only when `W/manifest.yaml` and `ci.yml` say the visibility chosen and
every required check of step 9 passes. It is `false` when either fails, even
when the manifest says the choice: a public choice with a failed `secrets` check
is `false`, and `change` takes it back to `implement`.

**A request revised during the build.** The work item's spec is what the `pr`
stage's gate compares the publish request's `specDigest` with, and the file
`code-review` gives the reviewer, so it must follow a revision. Both read
`revised-spec` when the work item has one, and intake's `spec` otherwise. Once
the revise workflow has run, take the work item to `implement`: `revise` from
`code-review`, `rework` from `pr` (both manual, so on the user's word), or carry
on when it gets there from an earlier stage. There, before `change-summary`,
record `revised-spec` at `implement`, with the revised app spec's absolute path
and its `sha256sum` (`W/spec/app-spec.json`, or `OUTCOME` for `extend`), and
the same `name` as `spec`. `implement` doesn't declare `spec`: Stagecraft
refuses a definition where two stages declare one artifact name (#246). Then
check, review and ask as usual: the publish request names that digest, and one
that still names the old spec is refused.

**A ninth review round.** Run rounds up to the eighth without asking, as step
10 does. When the round workflow says `Round 9 would pass the limit`, ask the
user as step 10 does. On yes, give it twice: `grant_override`
with `--input kind=cycle --input stage=code-review` and their words as `note`,
then the round workflow again with `grant=true`. Factory's count is the one that
holds; if the two disagree (after a `reset`, say), follow Factory's.

**Release.** `release` is Stagecraft's example stage, so its printed prompt is
generic: publish exactly the approved request instead, as step 12 does after its
yes. With `publish-request`'s `head` and `version`, from `W` checked out at
`head`: for `D` = `public` make the repo public, then run
`(cd W && make publish VISIBILITY=MV)`. The yes at `pr` covers both, so don't
ask again. Never pass `--visibility` or `--yes`, and don't merge the PR yet:
step 13 merges it once `record` is done. If a file has to change, push nothing
more and take `rework`. Record `release`, with `D` `publish-request`'s
`visibility`, the user's decision, and `MV` the same:

```json
{"via": "registry-push", "commit": "<change-summary's commit>", "head": "<publish-request's head>",
 "version": "VERSION", "visibility": "MV", "decision": "D",
 "url": "https://swamp-club.com/extensions/COLLECTIVE/NAME"}
```

`commit` is the reviewed commit, which the example's gate checks; `head` is
what `record` checks against the approval, and `visibility` is how it was
pushed, which must be what was approved. For `D` = `private`, take `released`,
to `record`. For `D` = `public`, take `make-public`, to `publication`.

**Publication.** Only for a public decision, and nothing is asked. Run step 12's
publication command for `D` = `public`, with `approvedBy` exactly the name in
`public-go-ahead` and `commit` the approved `head`, and record the `publication`
record (`swamp data query 'behavior("puddleworks-factory") && name ==
"publication-NAME"' --select content --json | jq '.results[0]'`) as
`publication`. `published` needs both to match, the registry's answer 200 and no
problems. On `failed`, tell the user each problem and run it again, which is
safe; `rework` (manual) is theirs to choose. If `make publish` stops, nothing was
published: record nothing, tell the user what it lists, and take `rework` back
to `implement` on their word. The work item ends at `done` (or `reused`, or
`abandoned`).

**Record.** Write step 12's build result with `publishedVisibility`
`publish-request`'s `visibility`, which the `recorded` gate checks; after a
publication that is the record's `after`. For `D` = `private` there was
no `publication` stage, so run step 12's private check first: if it fails
because the package is public, stop and tell the user (`rework`, manual),
rather than record `private` for a package that is public.
Once `recorded` takes it to `done`, merge the PR as step 13 says, or with
`DELIVERY` at `push`, remove the branch as it says, since there is no PR.

**A work item started before this rule** keeps its definition: follow the
prompts and gates it prints, which keep the manifest private, push private and
ask for a second yes. If it hasn't passed `generate` yet, pass
`--input visibility=private` to the build workflow as well as its printed
inputs, since the draft is public now. Run step 9's workflow as for a build
begun before this rule, on the head it publishes too: the publication workflow
needs it, and `commit`. Clean its names there while it is in `implement`, before
`check`; if it is further on, take `rework` on the user's word. The content
hash doesn't change, so the round workflow counts no new round. It answers with
the one it has, so if that was a review, the item goes through `code-review` and
its approval once more.

**At the end**, save the work item's timeline and metrics beside the run's log:

```bash
swamp behavior run @swamp/stagecraft/work-item summary "$KEY" > SP/stagecraft-summary.md
```

## Reusing an existing extension

Follow this instead of steps 3 to 12 when the user said yes to a reuse verdict
in step 2. For `done` nothing is built, so write the build-result/v2 by hand
(`docs/contracts/build-result-v2.md`), with `source` copied from the outcome
spec: `url` from `request.url`, `version` from `specification.version`,
`specHash` from `agreement.specHash`. For a recipe or a scheduled workflow, a
reuse record stands in for Factory's draft, as below.

### `done`: a recipe already answers every phrase

Build nothing. Write a build-result/v2 for the extension that already does it:
`extension` the package the recipe calls, `entryPointRef` the recipe's
workflow, `repository` and `path` that package's repo and the recipe file,
`buildRef` its published commit, `published` its version and visibility, and
`examples` from running `match` and `execute` on each phrase in `DESK`, with
both flags as in step 2, and `recipe` the matched recipe's `id` and `empty` from
its tag with the phrases it answered. Capture releases only when
`recipe.phrases` holds each agreed phrase, compared as plain strings. So fill
`recipe.phrases` from the outcome spec, not from the tag, including a recipe
whose tag has only a `pattern` and no phrase list: each agreed
`recipe.examples[].phrase`, copied exactly as the outcome spec writes it, for
which `match` in `DESK` returned `matched: true` with that recipe's `id`. Never
add a phrase that wasn't checked; leave out one that didn't match. If you leave
out any agreed phrase, tell the user Capture won't release on this result. If
that recipe's `empty` isn't the agreed `whenEmpty`, exactly, Capture won't
release on it: say so, rather than editing either. Save it
as `SP/NAME.build-result.json` and record it, as step 13 says, as the outcome
owner or a builder on the request. Then tell the user the recipe, the
extension, and links to it on `https://swamp-club.com/extensions/EXTENSION`
and in its git repo.

### A recipe or a scheduled workflow for an existing method

Write one workflow and no model code:

| Verdict                     | Write                                    | Where                               |
| --------------------------- | ---------------------------------------- | ----------------------------------- |
| `recipe-in-our-extension`   | a recipe for `chosen.method`             | `chosen.extension`'s own repo       |
| `recipe-in-pack`            | a recipe for `chosen.method`             | `ORG/recipes-external`              |
| `workflow-in-our-extension` | a scheduled workflow for `chosen.method` | `chosen.extension`'s own repo       |
| `workflow-app`              | a scheduled workflow for `chosen.method` | a new `ORG/NAME` that holds only it |

For `recipe-in-pack`, check the pack exists with
`gh repo view ORG/recipes-external --json visibility -q .visibility`. On
`Could not resolve to a Repository`, this is the first external recipe: make
the pack the way step 4 makes an app repo (ask first, then `gh repo create`
from `$TEMPLATE` with the secrets), but **public**, unlike an app: pass
`--public` in place of `--private`. Remove the template's placeholders, and give
it a `manifest.yaml` named `$COLLECTIVE/recipes-external` with
`visibility: public` (and the same in `ci.yml`), the `puddlerouter-recipe`
label, a README with an empty recipe table, and only `workflows:` (no models).
Step 9's visibility check still runs on it, and a failed required check still
stops it going public.

A recipe is a workflow with one `model_method` step and a `puddlerouterRecipe`
tag, like `workflows/workflow-github-open-prs.yaml` in the `puddlerecipes`
repo's `packs/github/`. On a branch of that repo: add it under `workflows/`,
list it in `manifest.yaml`, add the `puddlerouter-recipe` label if it is
missing, and add a row to the README's recipe table. Run its `make test`,
`make contracts-check` and `make guardrails-check`, run the workflow by hand
against a model definition of the extension, and for a recipe run
`@puddleworks/recipes` `match` and `execute` in `DESK` with each phrase in the
spec. An extension outside puddlerouter's default allowlist (`@swamp/*`,
`@mesgme/*`, `@webframp/*` and `@puddleworks/*`, whoever's collectives count as
ours) also needs an `allow:` entry in the user's
`puddlerouter.yaml`: say so, and don't edit it.

**Record the build once**, as soon as the branch's checkout `W` exists. Factory
didn't build that repo, so it has no draft; this record stands in for one, and
nothing is written into `W`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-reuse --input name=NAME \
  --input verdict=VERDICT --input "extension=\\$EXTENSION" --input "entryPointRef=\\$ENTRY" \
  --input repository=REPO --input targetDir=W --input outcomeSpec=OUTCOME --input specDir=SP --json \
  | jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'
```

Set the shell variables `EXTENSION` to the package the workflow goes into and
`ENTRY` to the workflow's name first; each starts with `@`, so the command
escapes it. `NAME` is the name the build result and its records carry: the app
spec name step 3 would have suggested. It copies the outcome spec, with roles in
place of people's names, without email addresses and with the request's own
words left on its page, to
`SP/outcome-spec.vN.json`; `SP` is where the reviewer writes the acceptance map
too, so wherever steps 10 to 13 say `W/RQ`, use `SP`. `already has a reuse
record` means the name was used for another build: pick another.

Then do steps 9 to 13 against that repo, asking before creating a repo, opening
the PR and publishing. The visibility, round, readiness, publication and result
workflows take `NAME` and work from the record:

- **Step 9's visibility check reads the whole repo**, not only this branch's
  changes, so it can fail on something that was there before. Each finding
  names its file: `git -C W log --oneline origin/main..HEAD -- FILE` shows
  whether this branch touched it. Tell the user which findings were already
  there; fixing those is the user's call, not this build's. A public repo's
  history is checked only for what this branch adds.
- **Step 10's round records a real round**, from the publish dry run's review
  skeleton, with `SP` as the request's folder.
- **Readiness runs as in steps 10 and 12**, with every check that applies to any
  repo. Before it, run step 9's visibility workflow again on the PR's head: for
  a public decision readiness needs `history` and `names` to have passed on the
  commit checked out. The summary says
  `Not applicable` for the app definition, the builder profile and the
  Makefile's targets, which only an app Factory built has: show the user that
  line with the rest, and don't add any of them to the repo. `specDir/` in a blocker is `SP`. Readiness runs only the
  tests under `extensions/models/`: for a criterion checked by a test elsewhere,
  such as `W/tests/`, run it, and have the reviewer write a manual check that
  names it in `SP/acceptance.json` instead of listing it under `tests`.
- **With no `W/Makefile`, `make publish` isn't there.** Use the repo's own
  publish and dry-run commands, as its docs say, in its place.
- **Step 12's result workflow writes the build-result/v2** from the record:
  `extension`, `entryPointRef`, `repository` and `source` come from it, and
  `recipe` from the recipe that answers the agreed phrases.

## Revising an app that is already built

For a newer version of a request that already has an app (see Input), don't
draft a new skeleton, which would replace the finished code: change the app on
a branch, from a change plan. Make the branch from the app's `main`, as step 4 does, but name it
`revise/NAME-vN` (`N` is the export's `specification.version`), and use its
worktree as `W`. Skip the template clean-up. Then, from the swamp repo of step 1:

```bash
swamp workflow run @puddleworks/puddleworks-factory-revise --input name=NAME \
  --input outcomeSpec=OUTCOME --input targetDir=W --json \
  | jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'
```

`succeeded` means it wrote `W/RQ/outcome-spec.vN.json` and
`W/RQ/change-plan.vN.md`, and brought `W/spec/app-spec.json`'s `source`,
out-of-scope list and recipe phrases and answers up to version `N`, as agreed.
Search `W` for names as step 5 does before you commit. In an app built before
requests had folders, it first moved the request's
files from `W/spec/` into `W/RQ`, as plain renames. Both copies hide emails,
so a plan that says something it can't show changed may be an address:
compare the two versions in the tool the request came from. It changes no code,
tests, manifest or docs. On `failed`: `is for request` means the export is for
a request the app doesn't have, so follow **Changing an app for another
request** below; `already meets version` means the app is at that version or
newer; `is recorded at version` … `is missing` means `W` holds that version's
outcome spec with no record or change plan of it, left by a stopped run or
written by hand, so delete the file it names and run revise again; `No draft` means this swamp repo's model didn't build the app, so run it
from the one that did; `is not the specification agreed` means the export was
edited after it was agreed, so export it again rather than edit it. `is not finished`, `already has version`, `request.id`
… `can't be used as it is`, `request.id` … `is too long` and `Rename it (git
mv` mean what they do in that section's table.

Move a checkout to a newer version only this way, never by editing
`W/spec/app-spec.json`'s `source` by hand: the build result takes its version
from the draft record, which only revise brings up, and Capture refuses a
result at a version that isn't the agreed one. Round and readiness refuse a
checkout that disagrees with the record (messages start `NAME's draft record`):
its app spec names another version or `specHash`, or has no `source` while the
record has one, or the other way round; or the newest outcome spec in the
request's folder is another version or `specHash` than the record's. Run
revise with that version's outcome spec, or put back what the record holds.

**Back to ready after a publish.** If a version `P` was published while the
draft record was still at an older version of the spec than `W` held, and
nothing that ships has changed since it was published, bring the records
back to ready at `P` without a new version (ADR 0029). Work in the build's
own checkout `W`, never a throwaway worktree: revise would record the other
checkout, and the visibility check would then say it is for another
checkout.

1. Run revise with the agreed version's export and `targetDir` set to `W`.
   It fails with `is recorded at version` … `is missing`: delete the file it
   names, and run revise again. It records the version with its change plan
   and rewrites `W/spec/app-spec.json`. Commit `spec/`.
2. Run round. It answers with the round `P` was published from (step 10). If
   it fails with `names version` or `names a request`, a shipped recipe tag
   says another spec version than its request's record, or a request not on
   record: what ships must change, so choose the next version and build it as
   usual. If it fails with `Choose the next version` alone, `W` isn't the
   content `P` was published from.
3. Run readiness as step 10 does, with `review` set to that round's `.file`,
   and fix what it finds without changing what ships.
4. Run result as step 12 does, with `publishedVersion=P` and the visibility
   the package has now. It refuses unless step 3's readiness is ready at `P`.
   It checks the registry has `P`, and writes the build
   result at the agreed version with its recipe and examples. Record it as
   step 13 says.

A newer version of a later request, one that **Changing an app for another
request** added, is revised the same way. Its entry in
`W/spec/app-spec.json`'s `requests` is brought up to version `N` instead of
`source`, and it is again the request being built, with its own records.

Before anything is committed, check the app spec for an email, as step 3 does,
and stop the same way if it prints one:

```bash
jq -r '[.. | strings | select(test("[^\\s@<>,;:()]+@[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)*\\.[A-Za-z]{2,}[A-Za-z0-9-]*"))] | unique[]' W/spec/app-spec.json
```

Then commit what it wrote untouched, so the diff shows it:

```bash
git -C W add spec/
git -C W commit -q -m "Take NAME to spec version N"
```

Show the user the plan. If it changes inputs, settings, output or delivery,
agree them with the user and write them into `W/spec/app-spec.json`, as step 3
does. Then do step 6 with the plan as its starting point, and steps 7 to 13,
changing the finished code only where the plan says. Update the app's section
of `W/CLAUDE.md` and `W/README.md`, and give the manifest a new `version:`.
Wherever a step says `draft/NAME`, use the revision branch. The build result
names version `N` and its hash, which is what Capture checks.

Two things from step 5's draft are the app's, and the revise workflow doesn't
write them:

- **The app definition.** Keep `W/NAME.app-definition.json` in step with the
  app's settings, as the plan says. An app built before the Factory wrote one
  has none, and readiness blocks until it is there: write it as the Factory's
  `docs/contracts/app-definition.md` says, from `W/spec/app-spec.json`'s
  `settings`, and add it to `additionalFiles` in `W/manifest.yaml`.
- **The package's visibility.** Step 9 reads it, as `PV`. A push doesn't change
  it. A public package can only stay public: the manifest and `ci.yml` say
  `visibility: public` from before the review rounds, the version is public the
  moment step 12 pushes it, and the build result records `public`. A private
  one stays private while the reason it was kept so holds.

### Proposing a revision from the build side

If building shows the agreed spec has to change, propose the change in Capture
rather than building past it. Get the request's spec again, as step 3 does, into
`SP/outcome-spec.latest.json`, edit that file's `specification`, and propose it
with the Capture steps' `### Propose a revision`, giving that file's **absolute**
path and a one-sentence reason. Never start from `W/RQ/outcome-spec.vN.json`:
its emails show as `(email hidden)`, which Capture would take as the new text. Capture proposes it to
the outcome owner as version `N+1`; once they agree and it is exported, revise
the app from that export as above.

## Changing an app for another request

For a new request that changes an app another request built (see Input, and
step 2's `extend-our-extension`), don't draft a skeleton, which would replace
the finished code, and don't revise, which is for a request the app already
has: change the app on a branch, from a change plan. `NAME` is the app's name,
`ID` this request's `request.id`, and `RQ` its folder, `spec/requests/ID`.

Make the branch from the app's `main`, as step 4 does, but name it
`extend/NAME-SHORT` (`SHORT` is a few words for the request, lowercase with
hyphens), and use its worktree as `W`. Skip the template clean-up. Then, from
the swamp repo of step 1:

Before running it, compare what the request needs with the app's out-of-scope
list in `W/spec/app-spec.json`. If it needs anything on it, pass each item, as
written there, in `needsOutOfScope` (for example
`--input 'needsOutOfScope=["Writing to the vault"]'`): the run then stops and
writes nothing, and you agree with the user taking each item off, or narrowing
the request, before running it again without them. Pass step 2's `A` as
`assessment` when there was one:

```bash
swamp workflow run @puddleworks/puddleworks-factory-extend --input name=NAME \
  --input outcomeSpec=OUTCOME --input targetDir=W --input assessment=A --json \
  | jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'
```

`succeeded` means it wrote `W/RQ/outcome-spec.vN.json`, with every email
removed, each person's name their role and the request's own words left on its
page, as step 3's copy has them, and `W/RQ/change-plan.vN.md`, which sets what the request asks beside
what the app is today; listed the request in `W/spec/app-spec.json`'s
`requests`; and recorded it as the request being built. Search `W` for names as
step 5 does before you commit. In an app built before
requests had folders, it also moved the first request's files from `W/spec/`
into that request's folder, as plain renames. It changes no code, tests,
manifest or docs.

For an app with no builder profile, it also wrote a starter
`W/spec/factory.json`, serving the app's first request and every request in
its app spec, this one too, and listed it in the draft record, so readiness
needs it from now on. Commit the starter on its own, as the branch's first
commit, then complete it as step 5 says before you plan: the change plan's
`## The builder profile` lists its values as unfinished. For an app that has a
profile, extend leaves it as it is, and that section quotes where new code
goes, what to reuse and its invariants; add this request to the `serves` of
each method that does what it asks.

On `failed`:

| Message contains                              | Meaning                                                | What unblocks it                                                |
| --------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------- |
| `which NAME was built for`                    | The export is for the request the app was built for    | Follow **Revising an app that is already built**                |
| `already has version`                         | The records or `W` hold another version or spec of it  | A revision: run the revise workflow, as the message says        |
| `is already being changed for request`        | An earlier run did this; nothing is left to do         | Carry on from the change plan                                   |
| `is not finished`                             | The build in hand is open, and the message says why    | Record its publish (step 12's result), or leave it: see below   |
| `is for request` … `can't be moved`           | A file left in `W/spec/` is another request's          | Move it to that request's folder, or remove it                  |
| `can't be built in this checkout`             | `W` holds another request's unpublished work           | Start on a branch from the app's `main`, without that work      |
| `request.id` … `can't be used as it is`       | The Factory would hide part of the id in its records   | A new export, or an app of its own: the message says which      |
| `request.id` … `is too long`                  | The id is past 120 characters as a folder's name       | A new export, or an app of its own: the message says which      |
| `Rename it (git mv`                           | The first request's folder isn't named from its id     | Rename it as the message says, commit, run it again             |
| `No draft`                                    | This swamp repo's model didn't build the app           | Run it from the one that did, or adopt the app: see below       |
| `starter`                                     | Adopting an app with no `spec/app-spec.json`           | Complete the starter and agree it: see below                    |
| `spec/app-spec.json` (missing, or not valid)  | The app's own spec can't be read or brought up to date | Fix it in `W`, then run it again                                |
| `rules out today`                             | `needsOutOfScope` listed something                     | Agree it with the user, change the app spec, run it again       |
| `No assessment can be read`                   | `assessment` names no record                           | Use step 2's `A`, or leave `assessment` blank                   |
| `not to extend NAME`                          | The assessment is of another app, or another verdict   | Use this request's assessment for this app                      |
| `manifest.yaml is a folder in the checkout`   | `W/manifest.yaml` is a folder; nothing was written     | Move the folder out of the way, then run it again               |
| `manifest.yaml in the checkout isn't a regular file` / `can't be read` | `W/manifest.yaml` is a named pipe, a broken symlink, or not readable | Put the manifest file there, then run it again |

**Adopting an app this model never drafted.** One of our extensions built
before Factory, or from another swamp repo, has no draft record here, so
extend says `No draft`. If the request still belongs in it, ask the user
whether to adopt it, naming the app and its repo. Only on their yes, run the
same command with `--input adopt=true` (with `targetDir=W`, which adoption
needs). Extend then writes its draft record from `W/manifest.yaml` (name,
version, repository, visibility) and `W/spec/app-spec.json`, says in it where
each field came from, and carries on as for any app. If `W` has no
`spec/app-spec.json`, it writes a starter there from the manifest and README,
records nothing and stops with `starter`. Fill the starter in with what the
app does today, from its code and README, and show it to the user as step 3
does. On their yes, set `recordedBy` and `recordedAt` to theirs, delete the
`starter` line, commit it on the branch, and run extend again with
`adopt=true`. Steps 6 to 13 then run as for any later request.

When the spec has a `specification.change`, the change plan opens with
`## Which factory builds it`. For an update to this app, it says the app has no
factory of its own yet, so the main Factory builds the update here, and that it
needs one. For an update to another extension, or a spec that says `new`, it
says to agree with the user which it is: do that before planning.

Commit what it wrote untouched, so the diff shows it:

```bash
git -C W add spec/
git -C W commit -q -m "Take NAME to request ID"
```

Show the user the plan. With an assessment, its **Where the change goes** names
the closest method, the fit checks it failed and what that makes the change: a
new method, a new input or a broader output; without one, write those in.
**Compatibility** lists today's inputs and settings, which keep their names and
behaviour: a new required setting, or a new required input on an existing
method, is breaking, so agree it with the user. **Invariants** lists what the
app must never do, from its out-of-scope list; step 6's plan names a test for
each. Readiness checks the phrases of every request the app serves, not only
this one's, so the change can't break an earlier request. If the request changes the app's purpose, inputs,
settings, output, out-of-scope list or delivery, agree each change with the
user and write it into `W/spec/app-spec.json`, as step 3 does; something the
request puts in scope may be on the app's out-of-scope list today. The request's
phrases stay in its outcome spec: `specification.recipe` in the app spec is the
first request's. Then do step 6 with the plan as its starting point, and steps
7 to 13, changing the finished code only where the plan says. Each phrase the
request agreed needs a recipe that answers it: a recipe workflow of its own for
a new method, listed in the manifest, or a wider pattern on one that is there.
Update the app's section of `W/CLAUDE.md` and `W/README.md`, and give the
manifest a new `version:`. Wherever a step says `draft/NAME`, use the extend
branch.

From here the request has records of its own, so wherever a step reads a record
named for the app, read this request's: `plan-review-NAME.ID`,
`visibility-NAME.ID`, `review-rounds-NAME.ID`, `readiness-NAME.ID`,
`build-result-NAME.ID` and `publication-NAME.ID` (an id that needs it is
written as in `RQ`). The app definition and the package's visibility are the
app's, as **Revising an app that is already built** says. The
workflows take `name=NAME` as before and find the request themselves:

```bash
swamp data query 'behavior("puddleworks-factory") && name == "requests-NAME"' \
  --select content --json | jq -r '.results[0].building'
```

It prints `ID`. So the request gets its own eight review rounds in step 10, the
reviewer maps its acceptance criteria in `W/RQ/acceptance.json`, readiness
checks its criteria and its phrases, and the build result names it as `source`
and carries the recipes that answer its phrases, which is what Capture checks.
The records of the request the app was built for are not changed. In step 12's
version check, compare with this request's entry rather than `source`: write
`($a[0].requests[] | select(.id == "ID")) as $s` in place of `$a[0].source as
$s`.

To go back to a request the app already has, run
`@puddleworks/puddleworks-factory-revise` with its export: at a newer version
it revises, and at the version the app already meets it only makes that request
the one being built again.

**One request is built at a time.** The request being built is one pointer for
the app, not something the checkout says, and round, readiness and result file
what they find under it. So give each request a branch of its own from the
app's `main`, in a worktree that holds no other request's unfinished work, and
finish or set aside one build before turning to another. The Factory refuses
what it can tell is wrong:

- `extend` refuses while the build in hand is open, `is not finished`: it has
  a review round since its last publish, or, for the request the app was built
  for, no published build result is recorded or the app was drafted or revised
  after the last one, or, for a later request, it `has not been published` at
  the version recorded. Its message gives the two ways out. If that build is
  published, record it with step 12's result workflow, `publishedVersion` and
  `publishedVisibility` included, and run extend again. If it will not be
  published, ask the user with `AskUserQuestion` whether to leave it, saying
  what is left; only on yes, run extend again with `--input leave=true`, the
  user's yes to leaving that one build. What was left, and that it was not
  published, is kept under `left` in `requests-NAME`. This works too when the
  left build's branch is gone and when the app was built from an app spec
  alone, where there is no request to turn back to.
- The revise workflow refuses the same way, with the same two ways out and the
  same `--input leave=true` on the user's yes, when it would turn to another
  request than the one being built while that build is open. Revising the
  request being built is never refused for this.
- `extend` and the revise workflow refuse, with `leave=true` too, a `W` that
  holds another later request that `has not been published`: the request
  `can't be built in this checkout`, where round, readiness and result would
  refuse. Use a branch from the app's `main` without that request's work.
- Round and result refuse, and readiness blocks, when the request being built
  is a later one and `W` doesn't hold its outcome spec at the version and hash
  recorded (`has no outcome spec of it`, `holds version`, `is not the one
  recorded`): `W` is another request's checkout, or the wrong branch.
- They do the same when `W` holds a later request that `has not been
  published` and isn't the one being built: `W` is that request's work, and the
  pointer was turned away from it.

The last two messages say how to turn to the right request with the revise
workflow; the others say their own way out.

The Factory can't tell the rest, so check it yourself. Before step 10's round,
and again before step 12, the `requests-NAME` query above must print this
branch's request (`null` for the request the app was built for). It can be
wrong with nothing refused in two cases:

- `extend` ran in a checkout where a patch had started: a build with no request
  and no revision of its own, on an app already published, with no review round
  and no build result yet. Nothing recorded says it is open. Its work is then in
  this request's branch: start again on a branch from `main`.
- `W` is another build's checkout and also holds the request being built,
  because that request was published and merged. A build with no request of its
  own, such as a patch, is filed under the request last built; to file it under
  another, turn to that one with the revise workflow first.

With `ENGINE` at `stagecraft`, this is the `extend` exit from `intake` and the
`existing-extend` exit from `target` in **Driving Stagecraft**.

## Writing a builder profile for an app nobody is extending

An app drafted before the Factory wrote builder profiles has no
`spec/factory.json`, and gets one from `extend` only when a request changes it.
To give it one without a request (puddleworks-factory#234), make a branch from
the app's `main` as step 4 does, named `profile/NAME`, use its worktree as `W`,
and from the swamp repo of step 1 run:

```bash
swamp workflow run @puddleworks/puddleworks-factory-profile --input name=NAME \
  --input targetDir=W --json \
  | jq -r '.status + " " + ([.jobs[].steps[] | select(.status=="failed") | .error] | join(" | "))'
```

`succeeded` with `git -C W status --short spec/factory.json` printing
`?? spec/factory.json` means it wrote the starter `extend` writes, serving
every request of the app (each outcome spec's `request.id` in `W` and each
request in `W/spec/app-spec.json`'s `requests`), and listed it in the draft
record, so readiness needs it from now on. Commit it on its own, then complete
it as step 5 says before the branch goes back to `main`: readiness checks it in
the app's next build.
`succeeded` with nothing to commit means `W` already had a usable profile,
which it kept as it is, writing and recording nothing; if readiness would
still block it, the run's log says so, and readiness names what to fix. It
never changes the app's code, tests, manifest or docs, and records no request.

On `failed`:

| Message contains                              | Meaning                                                           | What unblocks it                                          |
| --------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------- |
| `can't be used as a builder profile`          | `W/spec/factory.json` is a folder, a symlink, not JSON or not v1  | Fix or move it as the reasons under it say; nothing was written |
| `No draft`                                    | This swamp repo's model didn't build the app                      | Run it from the one that did, or adopt the app: see below |
| `starter`                                     | Adopting an app with no `spec/app-spec.json`                      | Complete the starter and agree it, as for extend          |
| `spec/app-spec.json` (missing, or not valid)  | The app's own spec can't be read, so no starter can be made       | Fix it in `W`, then run it again                          |
| `manifest.yaml is a folder in the checkout`   | `W/manifest.yaml` is a folder; nothing was written                | Move the folder out of the way, then run it again         |
| `manifest.yaml in the checkout isn't a regular file` / `can't be read` | `W/manifest.yaml` is a named pipe, a broken symlink, or not readable; nothing was written | Put the manifest file there, then run it again |
| `appeared while profile was running`          | Something made `W/spec/factory.json` while it ran; it was kept   | Run it again: it then keeps that profile or says what is wrong |

Adopting works as for extend: only on the user's yes, run it with
`--input adopt=true` and `targetDir=W`. The draft record is written from
`W/manifest.yaml` and `W/spec/app-spec.json`, then the starter, unless `W`
already has a usable profile, which is kept.
