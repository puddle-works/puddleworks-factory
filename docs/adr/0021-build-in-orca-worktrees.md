# 0021: Each app is built in an Orca worktree, or a git worktree without Orca

## Status

Accepted. Built in
[PR #58](https://github.com/puddle-works/puddleworks-factory/pull/58), merged on
2026-10-30; the git fallback came with
[PR #76](https://github.com/puddle-works/puddleworks-factory/pull/76)
([0015](0015-the-skill-works-outside-puddleworks.md)). Open
[PR #163](https://github.com/puddle-works/puddleworks-factory/pull/163)
(2026-11-28) proposes to supersede this: "Factory no longer builds in Orca."

## Context

**Rationale not recorded**, both for building in Orca and for PR #163's move
away from it. Orca is the worktree manager Puddleworks builds in.

## Decision

- Step 4 of the skill registers the app's checkout as an Orca project and makes
  the `draft/NAME` branch in a new Orca worktree, always with `--no-parent`, so
  Orca never picks a parent from where it was run.
- With `worktrees` at `git`, or when Orca is not installed, it uses a plain
  `git worktree add` beside the checkout.

## Consequences

- A builder with Orca gets each build as its own Orca project.
- If PR #163 is merged, the `worktrees` setting is ignored, the skill always
  uses `git worktree add`, and the README and skill stop naming Orca.

## Questions

- Why was Orca chosen for build worktrees, and why is it being dropped?
