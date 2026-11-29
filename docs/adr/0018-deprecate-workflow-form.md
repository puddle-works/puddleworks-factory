# 0018: The workflow_form delivery method is deprecated and drafted as packaged_script

## Status

Accepted. Decided in
[#42](https://github.com/puddle-works/puddleworks-factory/issues/42) and built
in [PR #43](https://github.com/puddle-works/puddleworks-factory/pull/43), merged
on 2026-10-27.

## Context

Recorded in #42: `delivery.method: workflow_form` promises a form that people
fill in to run the app, but nothing provides one. Puddleworks had no UI, and
`swamp serve`'s dashboard has no input form and no command that starts a run. So
a `workflow_form` app is really an app run with a command, which is what
`packaged_script` already is. Removing an enum value is a tightening under the
app-spec contract's own rules.

## Decision

- In `app-spec/v1`, `workflow_form` is deprecated, not removed. A spec that uses
  it still parses, and is drafted as `packaged_script`.
- Factory stops offering it: in prefill, the skill and the example spec.
- It is removed in `app-spec/v2`, whenever there is a v2 for another reason.
  There is no v2 just for this.

## Consequences

- On-demand apps have two routes: a command (`packaged_script`), or a recipe
  when an existing extension fits exactly
  ([0008](0008-assess-reuse-before-building.md)).
- Stored drafts keep the method from the spec, so no data migration is needed.
