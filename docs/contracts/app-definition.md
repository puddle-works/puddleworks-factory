# The app definition contract: `puddleworks.dev/app-definition/v1`

An app definition says which settings a packaged app has and which of them are
secret. A setting is a global argument of the app's model type, set once when
the app is set up on a desk, such as a path or an API token. What a person gives
on each run comes from the workflow's inputs instead, so an app definition never
lists run inputs.

[Puddleworks Distribution](https://github.com/puddle-works/puddleworks-distribution/blob/main/docs/contracts/app-definition.md)
owns this contract. A desk's setup reads it to know what to ask for and which
settings go in a vault.

- Factory's copy of the schema, and its check against a type:
  [`extensions/contracts/app_definition_v1.ts`](../../extensions/contracts/app_definition_v1.ts)
- Example, copied unchanged from Distribution:
  [`app-definition.v1.example.json`](app-definition.v1.example.json)

Factory keeps its own copy and shares no code with Distribution
([ADR-001](../adr/ADR-001-three-separate-apps.md)). Both test against the same
example file, so if Distribution changes the example, copy it here again and the
tests show whether Factory's copy still reads it.

## How Factory writes one

`render` writes `NAME.app-definition.json` at the app repo's root for every
build, from the spec's `settings`, with `extension` the package and `workflow`
its entry workflow, and lists it in the manifest's `additionalFiles`, so it
ships in the package. `readiness` blocks publishing when it doesn't match the
type (below), and `result` names it in the build result's `appDefinition`.

The definition is the app's, whichever request is being built. `revise` and
`extend` write no code and no manifest, so they don't write it: their change
plans tell the builder to keep it in step with the app's settings. An app built
before Factory wrote app definitions has none, and `readiness` blocks its next
build until the builder writes one, as below, and lists it in the manifest's
`additionalFiles`. For a later request `readiness` checks the file in that
request's checkout, and its build result names it too.

## Shape

| Field                    | Required | Meaning                                                                 |
| ------------------------ | -------- | ----------------------------------------------------------------------- |
| `apiVersion`             | yes      | Always `puddleworks.dev/app-definition/v1`                              |
| `kind`                   | yes      | Always `AppDefinition`                                                  |
| `extension`              | yes      | Package name of the extension this defines, `@<scope>/<name>`           |
| `workflow`               | no       | The package's workflow to deploy, `@<scope>/<name>`                     |
| `settings`               | yes      | Every setting the app has. An empty list means it has none              |
| `settings[].name`        | yes      | The global argument's name: a lowercase letter, then letters and digits |
| `settings[].description` | yes      | What to set it to, for the person setting the app up                    |
| `settings[].sensitive`   | yes      | `true` for a secret: setup takes a vault key for it, never a value      |

Setting names are unique. A setting has the same shape as one in an app spec's
`specification.settings`.

## The check against the type

`definitionTypeProblems` compares a definition with the type's global arguments,
as `swamp behavior type describe --json` gives them. It is the same check
Distribution's deploy makes once serve has loaded the type, and it names each
problem:

- a listed setting that isn't a global argument of the type
- a setting whose `sensitive` differs from the type's
- a required global argument the definition doesn't list

An optional global argument may be left out.
