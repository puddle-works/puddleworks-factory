# The app spec contract: `puddleworks.dev/app-spec/v1`

The app spec is what Factory builds from. Anything can write one: a person or
another tool can write it by hand, and Factory prefills one from an agreed
[outcome spec](outcome-spec.md). Factory reads no other data, only these shapes.

- Schema and parser:
  [`extensions/contracts/app_spec_v1.ts`](../../extensions/contracts/app_spec_v1.ts)
- Example: [`app-spec.v1.example.json`](app-spec.v1.example.json)

This is Factory's copy. Any tool that reads or writes the spec can test against
the same example file.

## Where a spec can come from

The `@puddleworks/puddleworks-factory-build` workflow takes one `spec` input:

| `spec` starts with | Read as                                    |
| ------------------ | ------------------------------------------ |
| `{`                | Inline JSON                                |
| `https://`         | Fetched; JSON or YAML                      |
| `http://`          | Refused: specs are only fetched over HTTPS |
| anything else      | A file path; JSON or YAML                  |

## Shape

| Field                    | Required | Meaning                                                                                                                                                                                                        |
| ------------------------ | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apiVersion`             | yes      | Always `puddleworks.dev/app-spec/v1`                                                                                                                                                                           |
| `kind`                   | yes      | Always `AppSpec`                                                                                                                                                                                               |
| `name`                   | yes      | Slug (lowercase letters, digits, hyphens). Becomes the app name, the extension type suffix and the model instance name (`<name>-model`)                                                                        |
| `title`                  | yes      | One line a person reads                                                                                                                                                                                        |
| `specification`          | yes      | Purpose, typed inputs, output, out of scope, settings, who recorded it (`recordedBy`: a name, never an email) and when                                                                                         |
| `delivery.method`        | yes      | One of `packaged_script`, `scheduled_workflow`, `external_app`, `manual_process`, or the deprecated `workflow_form`. Only `packaged_script`, `scheduled_workflow` and `workflow_form` have a workflow to build |
| `delivery.entryPointRef` | no       | Workflow name, or `<scope>/<slug>`. Defaults to `name`                                                                                                                                                         |
| `reusabilityNote`        | no       | Why the result is reusable beyond the one case that asked for it                                                                                                                                               |
| `source`                 | no       | Where the spec was agreed: `url` (http or https), and optionally the agreed `version` and `specHash`. With several requests, the one the app was first built for                                               |
| `requests`               | no       | Each later request that changed the app, oldest first: its `id`, and the same `url`, `version` and `specHash` as `source`. Each id once                                                                        |

Each input is either `required: true` with no default, or `required: false` with
a default of its own type. Input and setting names are unique. `parseAppSpec`
checks these rules as well as the shape and returns each broken rule as a
sentence.

### `specification.recipe`

Optional. The phrases agreed for the app, so that they can reach it:

| Field               | Required | Meaning                                                                             |
| ------------------- | -------- | ----------------------------------------------------------------------------------- |
| `examples[].phrase` | yes      | What someone types. 1 to 500 characters, at most 50 examples                        |
| `examples[].answer` | yes      | What the answer shows, in plain words                                               |
| `pieces[].name`     | no       | What a phrase passes on. The name of the app's input it goes to, each one different |
| `pieces[].shape`    | no       | `int`, `repo` (`owner/name`) or `word`. A number in the phrase, and so on           |
| `whenEmpty`         | no       | What the answer says when there is nothing to show                                  |

The draft turns these into a recipe workflow when one method call can answer
them: each required input has a piece, each piece has an input of a matching
type, and the phrases show where each piece goes. Otherwise it writes no recipe
and says why, and the spec is still valid. A `word` piece always needs its
pattern written by hand, because a phrase can't show which word it is.

Pieces of one shape fill in the order listed, so `from 1 to 2` with pieces
`from` and `to` passes 1 to `from`. Phrases with two such pieces must use the
same words, since the draft can't tell a reworded phrase from a swapped one.

No recipe passes readiness only when a required input of type `string` has no
piece, which means it takes free text. A required number with no piece blocks:
give it a number piece. For any other reason readiness blocks, until you write
the recipe by hand or change the spec.

When a spec has a `source`, the build links back to it: the drafted app's
`CLAUDE.md` and `README.md` say "Spec: [where it was agreed](url), version N,
hash `…`", the draft resource records it, and the build result carries it.
`http://` is allowed in `source.url` because the page where a spec was agreed
may be on a local server; it is only a link and is never fetched.

A drafted recipe also carries the `url` and `version` in the recipe's tag, so
the recipe engine can say which request a recipe answers. The engine takes only
`https`, or `http` on `127.0.0.1` or `localhost`, with no user name or password,
so any other `source.url` stays out of the tag.

### An app changed by more than one request

An app is first built for one request, and a later request may change it rather
than start a new app. The app keeps one spec, `spec/app-spec.json`, and each
request keeps its own files in the app's repo:

```text
spec/app-spec.json
spec/requests/<request id>/outcome-spec.vN.json
spec/requests/<request id>/acceptance.json
spec/requests/<request id>/change-plan.vN.md
```

- `source` is the request the app was first built for. A newer version of that
  request updates it; a later request never replaces it.
- `requests` lists each later request, oldest first, with its `id`. The
  Factory's `extend` adds a request to it, and a newer version of that request
  updates its entry. In the folder's name, any character of the request id that
  isn't a lower-case letter, digit, hyphen or underscore is written as `~` and
  its bytes in hex, so two ids never share a folder, even on a disk that ignores
  case. A folder's name is 120 characters at most, and a character written as
  `~` and hex counts three for each of its bytes. `extend`, and `revise` once
  the app has a later request, refuse an id that is longer, and one the
  Factory's records would not keep as it is given: one it hides part of, such as
  a link with a fragment or text that looks like a secret. An app with no later
  request is revised whatever its request's id; when the id is too long to name
  a folder, that request's files stay in `spec/`.
- `specification` describes the app as a whole: its purpose, inputs, settings,
  output and what is out of scope. A later request that changes any of them has
  the change agreed and written here.
- `specification.recipe` holds the phrases the first request agreed. A later
  request's phrases, and what it answers when there is nothing to show, are in
  its own outcome spec. Readiness checks the phrases of the request being built,
  and that request's build result carries the recipes that answer them.

`render` reads `source` and `specification` and ignores `requests`. An app built
before requests had folders keeps its first request's files in `spec/` itself
(`spec/outcome-spec.vN.json`, `spec/acceptance.json`) and is still read there;
`extend` and `revise` move them into that request's folder.

### Deprecated: `workflow_form`

`workflow_form` promised a form that people fill in to run the app. An app needs
nothing of its own for that: Distribution's web app has a run form for any
workflow on a swamp serve, at `/workflows/@collective/name/runs/new`, built from
the workflow's `inputs` schema, and `swamp serve` itself can neither show a form
nor start a run. So a `workflow_form` app is really one you run with a command,
which is what `packaged_script` is.

A v1 spec with `workflow_form` still parses. Factory drafts it exactly as
`packaged_script` (the user guide gives a one-line command) and notes in the
drafted README that the method is deprecated. Prefill and the factory-build
skill no longer offer it. It will be removed in `app-spec/v2`, when there is a
v2 for another reason.

## Changing the contract

- Adding an **optional** field is a v1 change. Readers must ignore fields they
  do not know.
- Renaming, removing or tightening a field, or adding a required one, is a new
  version (`app-spec/v2`). Writers then emit v2 and readers accept both until
  every reader has moved. Each app's copy changes in its own PR.
