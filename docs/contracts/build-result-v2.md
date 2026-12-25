# The build result contract: `puddleworks.dev/build-result/v2`

v2 is [v1](build-result.md) with two changes, agreed for factory#78 and
capture#27:

- **The build result carries the recipe it published** (`recipe`, or `recipes`
  when it published several), so the tool the spec came from can compare the
  recipes' phrases and empty answers with the agreed spec, exactly.
- **Router evidence is no longer in the build result.** v1's
  `examples[].recipeId` and `examples[].router` are gone. Whether a phrase is
  answered through puddlerouter is tested by the request's outcome owner, on
  their own desk, and recorded where the request lives (in Capture,
  `record_router_test`). A builder doesn't report it.

Everything else is as in v1, with `apiVersion` set to
`puddleworks.dev/build-result/v2`. `examples[].passed` is the builder's own
check, as readiness or the builder found it.

`source` is the request the build is for. An app may be changed for a later
request than the one it was built for
([app-spec.md](app-spec.md#an-app-changed-by-more-than-one-request)); that
build's result names the later request as `source`, and its `recipe` or
`recipes` answer that request's phrases.

- Schema and parser:
  [`extensions/contracts/build_result_v2.ts`](../../extensions/contracts/build_result_v2.ts)
- Example: [`build-result.v2.example.json`](build-result.v2.example.json), and
  one with several recipes:
  [`build-result.v2.recipes.example.json`](build-result.v2.recipes.example.json)

## `recipe`

Optional: the first results of a build have no published recipe yet. A reader
that releases a request needs it.

| Field            | Required | Meaning                                                                                     |
| ---------------- | -------- | ------------------------------------------------------------------------------------------- |
| `recipe.id`      | yes      | The `id` in the recipe's `puddlerouterRecipe` tag. 1 to 200 characters                      |
| `recipe.phrases` | yes      | The agreed phrases the recipe answers, each exactly as in the spec. 1 to 50, of 500 at most |
| `recipe.empty`   | yes      | The tag's `empty`: what the recipe answers when there is nothing to show. Never blank       |

A reader compares them as plain strings, with no case folding: `recipe.phrases`
must hold every phrase of the agreed recipe (it may hold more), and
`recipe.empty` must equal the agreed `whenEmpty`. A blank empty answer is
refused, so a recipe with nothing to say when it finds nothing can't be
reported, and the agreed spec must say what that answer is.

## `recipes`

Optional, added to v2 for puddleworks-factory-szj (Capture #228): the recipes a
build published when it published several, 2 to 20. Each is the same shape as
`recipe` (`recipes[].id`, `recipes[].phrases`, `recipes[].empty`), and each id
is in the list once.

- `recipe` and `recipes` are never both present. A writer uses `recipe` when the
  build published one recipe, so a reader older than `recipes` keeps working,
  and `recipes` when it published several.
- Each listed recipe's `phrases` are the agreed phrases that recipe answers,
  exactly as in the spec. A recipe that answers no agreed phrase isn't listed.
- A reader releases only when every agreed phrase is in some listed recipe's
  `phrases`, and every listed recipe's `empty` equals the agreed `whenEmpty`.
- An older reader drops `recipes` as an unknown field and reports the recipe as
  missing, as it did before. There is no new `apiVersion`.

## `appDefinition`

Optional: the file name of the app's [app definition](app-definition.md),
`NAME.app-definition.json`. It ships in the package, and Factory writes a copy
beside the build result file. Left out, with a warning in the log, when the
checkout has none or it isn't valid. A reader that doesn't know the field
ignores it.

## `pushedCommit`

Optional, added to v2 for puddleworks-factory#228: the `https://` URL of the
reviewed commit, for a build delivered by pushing that commit to the default
branch rather than by a pull request (`"delivery": "push"` in
`factory-build.json`). It is never given with `pullRequest`. A reader that
doesn't know the field ignores it, as it ignores a missing `pullRequest`.

## Moving from v1

Writers emit v2 once every reader accepts it, and readers accept v1 and v2 until
every writer has moved. A v1 result carries no `recipe`, so a reader that needs
one can't release on it. Capture reads v2 from `@puddleworks/capture`
2026.11.10.1, and Factory's `result` writes v2 from then on.

## How Factory fills in `recipe` or `recipes`

The `@puddleworks/puddleworks-factory-result` workflow adds them only to a
published result (`publishedVersion` given). It reads the recipe workflows in
the checkout the latest readiness check ran on (the draft's, if none ran since
the draft): each workflow the manifest lists with a `puddlerouterRecipe` tag,
and the one the draft wrote. Each recipe's `id` and `empty` are its tag's. The
phrases are the agreed phrases that check (or the examples passed in) found
answered.

- **One recipe workflow:** it goes in `recipe`, with every phrase found
  answered.
- **Several:** each phrase found answered goes to the recipe whose tag's
  `pattern` matches it the way puddlerouter does: the whole phrase, as
  `^(?:pattern)$`, in any case. A recipe that matches no such phrase isn't
  listed. The rest go in `recipes` or, if only one is left, in `recipe`.

It leaves the recipe out, and logs why, when there is no recipe workflow, one
can't be read or its tag has no `empty`, no phrase was found answered, two
recipes have the same `id`, more than 20 recipes answer a phrase, or, with
several recipes, a phrase found answered is matched by no recipe or by more than
one. Readiness blocks a recipe whose tag has no `empty`.
