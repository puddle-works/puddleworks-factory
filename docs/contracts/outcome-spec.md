# The outcome spec contract: `puddleworks.dev/outcome-spec/v1`

An outcome spec records a request once its specification is agreed. It says what
success looks like and who agreed it. It does not say how to build it: it has no
app name, typed inputs, settings or delivery method. Factory reads it to prefill
an [app spec](app-spec.md), and the builder decides the rest.

- Schema and parser:
  [`extensions/contracts/outcome_spec_v1.ts`](../../extensions/contracts/outcome_spec_v1.ts)
- Example: [`outcome-spec.v1.example.json`](outcome-spec.v1.example.json)

This is Factory's copy. Factory only reads outcome specs, so its copy checks
less than a tool that writes them should.

## How Factory uses one

The `@puddleworks/puddleworks-factory-prefill` workflow reads an outcome spec (a
file path, an `https://` URL or inline JSON, as for `spec` in
[app-spec.md](app-spec.md#where-a-spec-can-come-from)) and writes a starter app
spec to `out`:

```bash
swamp workflow run @puddleworks/puddleworks-factory-prefill \
  --input outcomeSpec=$HOME/Downloads/weekly-stock-count.outcome-spec.json \
  --input out=$HOME/weekly-stock-count.app-spec.json
```

It refuses to replace an existing `out`, which may hold the builder's edits,
unless you pass `--input overwrite=true`. It records a `prefill` resource
(`prefill-<name>`) listing what is left to decide (`toDecide`) and what to sort
out first (`warnings`: open questions, no acceptance criteria, an update to an
extension), and which factory builds it (`route`, below).

| App spec field             | From the outcome spec                                             |
| -------------------------- | ----------------------------------------------------------------- |
| `name`                     | Suggested: `request.title` as a slug of at most 40 characters     |
| `title`                    | `request.title`                                                   |
| `specification.purpose`    | `specification.desiredOutcome`; the builder makes it one sentence |
| `specification.outOfScope` | `specification.scope.out`                                         |
| `specification.recordedBy` | `Owner`: a role, since the app's repo goes public                 |
| `specification.recordedAt` | `agreement.agreedAt`                                              |
| `source`                   | `request.url`, `specification.version` and `agreement.specHash`   |
| `specification.inputs`     | Left empty for the builder                                        |
| `specification.output`     | Left blank for the builder                                        |
| `specification.settings`   | Left empty for the builder                                        |
| `specification.recipe`     | `specification.recipe`, without `candidateExtensions`             |
| `delivery.method`          | Left blank for the builder                                        |

The starter is not a valid app spec until the builder fills in the blanks, so it
cannot be built by mistake. Scope in, constraints, assumptions, acceptance
criteria and the requested phrase have no place in an app spec. The
`factory-build` skill keeps both in `spec/` in the app's repo, the outcome spec
in its request's folder, `spec/requests/<request id>/`, and the build plan reads
them there. The outcome spec there is a copy that names nobody, since the app's
repo goes public: emails are blank or hidden, each person and each open
question's asker is named by their role ("Participant" for an asker with none),
and `request.initialDescription` and `request.currentProcess` say "(on the
request's page)". It is still an `outcome-spec/v1`, but it no longer hashes to
`specHash`, which Factory reads from the field.
[app-spec.md](app-spec.md#an-app-changed-by-more-than-one-request) says how an
app that several requests change keeps them apart.

## Shape

| Field                                   | Meaning                                                                                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `format`                                | Always `puddleworks.dev/outcome-spec/v1`                                                                                                         |
| `request`                               | `id`, `title`, `initialDescription`, `currentProcess`, and `url`                                                                                 |
| `request.url`                           | The page where the request was discussed and agreed; an `http` or `https` URL                                                                    |
| `request.requestedPhrase`               | Optional. The phrase the recipe must answer as asked, when a router raised the request                                                           |
| `specification.version`                 | Which agreed version this is; a positive whole number                                                                                            |
| `specification.changeSummary`           | Optional. Why this version differs from the one before, as the revision said; missing on version 1 and on older exports                          |
| `specification`                         | `problemStatement`, `desiredOutcome`, `scope.in`, `scope.out`, `constraints`, `assumptions`, `acceptanceCriteria` (`id`, `text`)                 |
| `specification.kind`                    | Optional. `recipe` (a chat recipe) or `app`; none means `recipe`, as on every spec agreed before kinds                                           |
| `specification.risk`                    | Optional. `low`, `medium` or `high`                                                                                                              |
| `specification.complexity`              | Optional. `small` or `large`                                                                                                                     |
| `specification.security`                | Optional. Security points agreed, as a list of text                                                                                              |
| `specification.approvers`               | Optional. Who must approve, as a list of text                                                                                                    |
| `specification.environment`             | Optional. Where it runs, as text                                                                                                                 |
| `specification.operationalExpectations` | Optional. How it is expected to run, as a list of text                                                                                           |
| `specification.recipe`                  | Optional. `examples` (`phrase`, `answer`), `pieces`, `whenEmpty`, `candidateExtensions`                                                          |
| `specification.change`                  | Optional. `kind`: `new` (a new extension) or `update`, with `extension`, the `@<scope>/<name>` it changes (nested names too); none means unknown |
| `agreement`                             | `agreedBy` (`name`, `email`), `agreedAt`, and `specHash`, which is not empty                                                                     |
| `participants`                          | `name`, `email` and `role` of everyone involved                                                                                                  |
| `openQuestions`                         | `question`, `askedBy`, `askedAt`; empty when nothing is open                                                                                     |
| `exportedAt`                            | When the file was exported                                                                                                                       |

`request.requestedPhrase`, `specification.kind` and `specification.recipe` are
optional, and so are `risk`, `complexity`, `security`, `approvers`,
`environment` and `operationalExpectations`, which Factory keeps but doesn't act
on yet. Factory does not read the requested phrase. It uses the recipe to draft
the app's own recipe and to check each example phrase reaches the app, but not
its `candidateExtensions`. `kind` is `recipe` or `app`, and none means `recipe`.
An `app` spec gets no recipe, even when it has one: `prefill` leaves it out and
warns that it did, and the skill's last step says the outcome owner records an
acceptance test, which releases an app in Capture, not a router test.
`specification.change` is optional too: see
[Which factory builds it](#which-factory-builds-it). All the other fields are
required. A spec with another `format`, including an app spec, is refused by
name.

`agreement.specHash` is the SHA-256 of the specification as agreed: its JSON
with keys sorted at every depth, without `version` and `changeSummary`, which
are added on export. It covers every other field of the specification, those
Factory doesn't know included. Factory works it out again from the spec as it
reads it, and refuses a spec whose hash differs: it was changed after it was
agreed. Export it again rather than editing it.

## Which factory builds it

`specification.change` says whether the request is for a new extension or an
update to one that is already published, and Factory reads it to choose who
builds it ([ADR 0036](../adr/0036-the-spec-says-which-factory-builds-it.md)).
Capture writes it, and `agreement.specHash` covers it like any other field.

| `specification.change`                       | Who builds it                                                                                                                   |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| missing                                      | The main Factory, as before the field: unknown, not new                                                                         |
| `{"kind": "new"}`                            | The main Factory, as a new app                                                                                                  |
| `{"kind": "update", "extension": "@s/name"}` | That extension's own factory, when the model's `ownFactories` lists it; otherwise the main Factory, in the extension's own repo |

The draft model's `ownFactories` setting lists the extensions that have a
factory of their own, each with where it lives (`at`, a repo's or an Amp
project's https URL). It starts empty. An update to a listed extension is handed
there: `prefill` warns and records the place in its `route.factory`, and
`extend` and `revise` stop with the place named and write nothing.

An update to an extension that isn't listed is built by the main Factory in the
extension's own repo, through the skill's **Changing an app for another
request** (or **Revising an app that is already built**, for a request the app
already has). The build is not refused. Factory says clearly that the extension
has no factory of its own yet and records that it needs one:

- `prefill` records a `route` (`change`, `extension`, `factory`,
  `needsOwnFactory`) in its `prefill` resource, and warns that the starter is
  not for a new app.
- `extend`'s change plan, the build plan for an update, opens with **Which
  factory builds it**: the extension has no factory of its own yet and needs
  one. When the spec names another extension than the one being changed, or says
  `new`, the plan says to agree with the user which it is before planning.
- `extend` and `revise` record the same `route` on the request's entry in the
  app's `requests` resource.
- The skill's step 2 passes an update's extension to `assess` as `extend` when
  it is in one of our collectives, and asks the user rather than stop when it
  isn't or `assess` refuses it. Step 13 reports that the extension needs a
  factory of its own.

## Changing the contract

Factory reads this contract but does not write it. Adding an **optional** field
is a v1 change, and Factory ignores fields it does not know. Anything else is
`outcome-spec/v2`, and Factory's copy changes in its own PR.
