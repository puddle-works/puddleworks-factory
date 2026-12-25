# The builder profile contract: `puddleworks.dev/factory-profile/v1`

A builder profile says what a builder needs to know about one app before
changing it: what the extension is the home for and what never belongs in it,
its methods and the requests each one serves, where new code goes, what to
reuse, which test data there is, and what must stay true whatever changes. It
lives in the app's repo as `spec/factory.json`, beside `spec/app-spec.json`, and
holds nothing the app spec already says, such as the app's name, purpose or
settings.

Factory owns this contract.

- The schema and its check:
  [`extensions/contracts/factory_profile_v1.ts`](../../extensions/contracts/factory_profile_v1.ts)
- Example, for the app spec example's app:
  [`factory-profile.v1.example.json`](factory-profile.v1.example.json). That
  app's example has no outcome spec, so the request id in its `serves` is a
  placeholder.

## Who reads it

The profile informs the builder; it decides nothing on its own. The builder will
judge a request against the profile's `home` once the change plan reads the
profile; `assess` takes `home` as an input, as today
([ADR 0028](../adr/0028-a-builder-profile-contract.md)).

`render` writes a starter profile with the rest of the draft, unless the
checkout has one, which it keeps. The starter's `home` is the app spec's purpose
and its out-of-scope lines as "Never …"; its one method, `run`, has the drafted
model, workflow and recipe, is read-only when there is a recipe, and serves the
request of the highest-version outcome spec in the checkout, or none.
`newMethods` sits beside the drafted model; `reuse` and `fixtures` are empty;
the invariants come from out of scope, each secret setting, and one line that
existing methods, inputs, settings and workflows keep their names and behaviour.
The builder completes it.

`readiness` checks a profile that is in the checkout (see **The check**), and a
reuse build lists it as not applicable. A missing profile blocks when the app's
draft record lists `spec/factory.json`, since `render` wrote one. An app drafted
before that has none in its record: it passes, and readiness's summary says
`Builder profile: none`.

`extend` writes the same starter for an app that has no profile, serving the
app's first request and every request in its app spec, the new one too, and
lists it in the draft record, so readiness needs it from then on. It never
overwrites a profile. Its change plan has a section on the profile: for a
starter it has just written, it says to complete the profile before planning and
lists its values as unfinished; for a profile the app already had, it quotes
`newMethods`, `reuse`, `fixtures` and `invariants`, and says to add the request
to the right methods' `serves`. A separate method that writes a starter for an
app nobody is extending is a follow-up.

## Shape

| Field                 | Required | Meaning                                                                     |
| --------------------- | -------- | --------------------------------------------------------------------------- |
| `apiVersion`          | yes      | Always `puddleworks.dev/factory-profile/v1`                                 |
| `kind`                | yes      | Always `FactoryProfile`                                                     |
| `extension`           | yes      | The package, `@<scope>/<name>`                                              |
| `home.for`            | yes      | What the extension is the home for, in a sentence                           |
| `home.never`          | yes      | What never belongs in it, one line each. May be empty                       |
| `methods`             | yes      | Every method the app has today. At least one                                |
| `methods[].name`      | yes      | The method's name on the model: a lowercase letter, then letters and digits |
| `methods[].model`     | yes      | The model file that defines it                                              |
| `methods[].workflow`  | no       | The workflow that runs it                                                   |
| `methods[].recipe`    | no       | The recipe workflow that routes phrases to it                               |
| `methods[].readOnly`  | yes      | `true` when it changes nothing outside its own data                         |
| `methods[].serves`    | yes      | The id of each request it serves (see below)                                |
| `newMethods.model`    | yes      | Where a new method's model code goes                                        |
| `newMethods.workflow` | yes      | Where its workflow goes                                                     |
| `newMethods.tests`    | yes      | Where its tests go                                                          |
| `reuse`               | yes      | Code to use rather than write again: `path` and `what` it is. May be empty  |
| `fixtures`            | yes      | Test data a change's tests can use: `path` and `what` it is. May be empty   |
| `invariants`          | yes      | What must stay true whatever changes: `id` and `text`. Each needs a test    |

A request's id in `serves` is the one its spec gives: the outcome spec's
`request.id` for the request the app was built for, and `requests[].id` in
`spec/app-spec.json` for a later one. It is not the name of a folder, since the
first request of an older app has none and a folder name can escape characters
of the id.

Every path is relative to the app repo's root: never absolute (no leading `/`
and no drive letter such as `C:`), never through `..`, never the root itself
(empty, or only `.` and `/`, such as `./.`), with no backslash, no NUL, no
leading `-` (which git would read as an option) and no spaces at either end. A
folder may end in `/`. Method names are unique, and so are invariant ids. A
request may be served by more than one method.

A field the contract doesn't name is refused rather than dropped, so a misspelt
field, or a fact copied from the app spec, shows up as a problem.

## The check

`parseFactoryProfile` reads parsed JSON and gives the profile, or a list of
problems in plain language, each naming where it is, such as
`methods.0.model: must be a path inside the app repo: relative, with no .. and no backslash, no drive letter, not the repo root, no leading -, no NUL and no spaces at either end`.
It checks the profile's own shape only. Readiness also checks it against the
checkout: every path it names must be there, reached without a symlink, and a
path ending in `/` must be a folder. Every request of the app (each outcome
spec's `request.id` and each id in `spec/app-spec.json`'s `requests`) must be in
some method's `serves`, and `serves` must name no other; an outcome spec whose
`request.id` can't be read (not JSON, or no id, or an empty one) is named. A
profile that is a symlink, even one that leads nowhere, binary or over 512 KB
isn't read, and blocks as such; so does a folder at `spec/factory.json`. Each
problem starts `spec/factory.json` and blocks.
