# ADR 0023: readiness reads the tests command as sh does, config options included

## Status

Accepted (2026-12-24), for Factory 2026.12.24.7, which was not published;
2026.12.24.8 carries it. It closes what was left of
[puddleworks-factory#147](https://github.com/puddle-works/puddleworks-factory/issues/147).
Numbered 0023 because ADR 0022 is the last one taken.

## Context

Readiness runs the app's tests itself, with the permission flags of the
`deno test` command in the app's `ci.yml` (see `testPermissions` in
`extensions/lib/evidence.ts`). CI runs that command with `sh` from the repo
root. Two gaps were left after 2026.12.24.4:

- Before reading the command, readiness trimmed it with JavaScript's `trim()`.
  That also removes a no-break space (U+00A0) or a byte-order mark (U+FEFF),
  which `sh` keeps as part of a word. With a trailing no-break space,
  `deno test -P=ci -E=HOME` followed by U+00A0 gave readiness `-E=HOME`, while
  CI passed a flag for a variable named `HOME` plus that space. Readiness
  granted more than CI did.
- Readiness noticed `--no-config` and `--config` only to refuse them alongside a
  permission set. Without one, it ran deno without them. When the app's root
  `deno.json` has `test.permissions`, a command with no permission flag then
  fails in readiness ("Test permissions were found in the config file"), though
  CI's `--no-config` or `--config ci.json` runs it fine. This was a false
  blocker.

## Decision

1. Only space, tab and newline are trimmed from the tests command and from a
   step's `run:`. Any other character stays in its word, as in `sh`.
2. `--no-config` (also written `--no-config=…`), `--config <file>`,
   `--config=<file>`, `-c <file>` and `-c=<file>` are passed on to deno as
   written, after the permission flags. readiness's record and log show them.
3. Readiness refuses rather than guess when:
   - the config option is grouped with other short flags (`-qc file`), or the
     file is joined to `-c` (`-cci.json`);
   - the config path is a word the shell would expand (`~/ci.json`, `ci*.json`;
     `$CFG` was already refused);
   - `--config` or `-c` is the last word, so it names no file.
4. A permission set (`-P`) with `--config` or `--no-config` is still refused, as
   before.

## Consequences

- Readiness no longer grants a permission CI doesn't give because of a no-break
  space or byte-order mark. A command that starts with a byte-order mark isn't
  read as `deno test` at all, so its tests run with no permissions, as CI's `sh`
  would fail to find the command.
- An app whose CI points deno at another config file, or at none, now gets the
  same config in readiness.
- A config path relative to the repo root works, since readiness runs deno there
  as CI does. A config file elsewhere on the CI runner isn't on the builder's
  machine, so readiness fails there.
- `deno test -qc ci.json` and `deno test -cci.json`, which deno accepts, are now
  refused. They were previously read but the config not passed on. Writing
  `-q -c ci.json` or `-c ci.json` works.
- A config option's value is a file, never a permission: `deno test -c -A` and
  `deno test --config -A` grant nothing, as in CI.
