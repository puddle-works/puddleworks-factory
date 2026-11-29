# 0009: Where recipes and workflow-only builds go

## Status

Accepted. Marked "decided" in
[#41](https://github.com/puddle-works/puddleworks-factory/issues/41) ("Where the
recipe goes" and "Scheduled specs"), applied to new apps in
[#67](https://github.com/puddle-works/puddleworks-factory/issues/67)
([PR #85](https://github.com/puddle-works/puddleworks-factory/pull/85), merged
2026-11-05).
[PR #110](https://github.com/puddle-works/puddleworks-factory/pull/110) records
that the external pack is public, "decided by Mark".

## Context

A recipe is a workflow with one read-only method call and a `puddlerouterRecipe`
tag, which `@puddleworks/recipes` uses to answer a typed phrase. Packs are
extensions labelled `puddlerouter-recipe`. Recorded in #67: apps were built for
an agreed phrase, but nothing turned the phrase into a recipe, so typing it
never reached the app.

**Rationale not recorded** for two parts of the decision: why a recipe for one
of our own extensions lives in that extension's repo and package rather than in
a pack, and why the external pack is public. The pack's name is explained: no
existing repo fitted, since `puddlerecipes` is the engine and
`puddlerouter-recipes-github` is GitHub-only.

## Decision

- **Our own extensions** (`@puddleworks/*`, `@mesgme/*`): the recipe workflow
  lives in that extension's repo, in `workflows/`, is listed in its manifest
  with the `puddlerouter-recipe` label, and ships in its next version. There is
  no separate pack.
- **Anyone else's extensions:** the recipe goes into one pack for every external
  recipe, `ORG/recipes-external` (`@puddleworks/recipes-external`), created
  public on first use. The visibility check still runs on it.
- **A scheduled spec** that an existing method fits gets one scheduled workflow
  and no model code: in our extension's repo, or for an external extension in a
  small app repo that holds only the workflow.
- **Every new app** gets a recipe from its spec's `specification.recipe`, in its
  own repo, so the agreed phrases reach it.
- A recipe has 10 s to answer. An app too slow for that keeps one method that
  does every step, and adds a read-only method that answers from the latest
  stored result. This was first decided for one app,
  `@puddleworks/obsidian-task-scan`, on #67, and is now what the README tells
  every builder.

## Consequences

- A change to our own extension's recipe means a new version of that extension.
- `@puddleworks/recipes-external` was first published public from
  puddle-works/recipes-external#1 (recorded in #158).
- The build result carries one recipe only
  ([#150](https://github.com/puddle-works/puddleworks-factory/issues/150)).

## Questions

- Why do our own recipes live with the extension rather than in a pack?
- Why is the external recipes pack public?
