# 0015: The factory-build skill works outside Puddleworks, through settings

## Status

Accepted. Asked for in
[#37](https://github.com/puddle-works/puddleworks-factory/issues/37) and
[#65](https://github.com/puddle-works/puddleworks-factory/issues/65), and built
in [PR #76](https://github.com/puddle-works/puddleworks-factory/pull/76), merged
on 2026-11-04.

## Context

Recorded in #65: the skill ships in the public package but only worked inside
Puddleworks. It hard-coded the `puddle-works` GitHub organisation, the template
repo, Orca and its worktree folder, the organisation's Actions secrets, and the
commit author. Until then the skill said at the top that it was Puddleworks' own
procedure.

## Decision

- The skill reads `org`, `template`, `secrets`, `collective` and `worktrees`
  from an optional `factory-build.json`, with the Puddleworks values as
  defaults, so a default run is unchanged. The Settings section is the only
  place the organisation is written.
- Granting secrets is skipped when none are named.
- A plain `git worktree` is used when Orca is not installed.
- Commits use the machine's own git config, not a fixed author or trailer.

## Consequences

- Anyone can build with their own organisation and template, if the template has
  the `make` targets and `contracts.ts` the README lists.
- Package tests keep Puddleworks values out of the rest of the skill.
- A later `engine` setting was added the same way
  ([0020](0020-stagecraft-is-opt-in-behind-engine.md)).
