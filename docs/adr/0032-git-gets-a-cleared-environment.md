# ADR 0032: git gets a cleared environment

## Status

Accepted (2026-12-25), for
[puddleworks-factory#237](https://github.com/puddle-works/puddleworks-factory/issues/237).
The manager took decision Y346 (a) for the owner under AUTO-REC; the owner can
still reverse it with Y346 b or Y346 c. Decision 4 is Y350 (c), taken the same
way; the owner can reverse it with Y350 a or Y350 b. Decision 6 is Y370 to Y373
(a), taken the same way for
[#242](https://github.com/puddle-works/puddleworks-factory/issues/242); the
owner can reverse each with its own b. Its match on git's `fatal:` line is Y378
(a), taken the same way; the owner can reverse it with Y378 b. Resolving the
root before naming it is Y380 (a), taken the same way; the owner can reverse it
with Y380 b. Matching only git's first `fatal:` line is Y384 (c), taken the same
way; the owner can reverse it with Y384 a or Y384 b.

It ships in 2026.12.26.1, one release with ADR 0034.

## Context

The Factory runs git in an app's checkout to read what it holds: `round` for the
commit to review and what isn't committed, `visibility` and `readiness` for the
commits a build adds and the repo's whole history, and `result` for the commit
and changes it ties to readiness (ADR 0031). Before #237, all but `result`'s git
ran with the Factory's own environment, so a `GIT_DIR`, `GIT_WORK_TREE` or other
git setting there was git's too. A `GIT_DIR` pointing at another repo made these
checks read that repo: the commit reviewed, the addresses checked and the
history read would not be the checkout's.

Clearing the environment fixes that, but the history check also runs
`git ls-remote origin` and `git fetch origin`, which may need an ssh agent, a
proxy or a CA certificate store given by environment variables.

## Decision

1. Every git the Factory runs to read a checkout gets a cleared environment:
   `PATH`, `HOME`, and `GIT_CEILING_DIRECTORIES` set to the checkout's parent,
   so no repo above it is read (`checkoutEnv` and `checkoutGit` in
   `extensions/lib/git.ts`). They also get `GIT_CONFIG_GLOBAL=/dev/null` and
   `GIT_CONFIG_NOSYSTEM=1` (Y351 a), so git reads the checkout's own config and
   no global, XDG or system config: none can hide a file from the clean check,
   with `core.excludesFile`, or run a command while git only reads, with
   `core.fsmonitor` or a `core.hooksPath` hook. That covers `round`, the commits
   `visibility` and `readiness` check, `result`'s tie, and `result`'s check of a
   replacement checkout (`targetDir`).
2. The history check, which reaches origin, also gets these, each only when it
   is set: `SSH_AUTH_SOCK`; `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and
   `ALL_PROXY`, in upper and lower case; `SSL_CERT_FILE` and `SSL_CERT_DIR`. It
   keeps its own `GIT_TERMINAL_PROMPT=0` and `GIT_NO_REPLACE_OBJECTS=1`, and it
   reads global, XDG and system config as git does, so an `insteadOf` or
   credential helper set there still reaches origin. So does a `core.hooksPath`
   hook or `core.fsmonitor` command set there: git still runs it for the history
   check (Y351 a keeps global config for this check only).
3. No `GIT_*` variable from the environment reaches git, so `GIT_SSH_COMMAND`
   and `GIT_ASKPASS` are dropped too.
4. `pushCheck` keeps the builder's environment, but refuses, before any git runs
   and naming only the variable, while one of `GIT_DIR`, `GIT_WORK_TREE`,
   `GIT_COMMON_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY` or `GIT_NAMESPACE`
   is set (Y350 c, taken by the manager for the owner under AUTO-REC; the owner
   can still reverse it with Y350 a or Y350 b). It checks the push the builder
   is about to run, with their environment, so git must resolve the destination
   as that push will, but with one of these set the push would use another repo,
   work tree, index, object store or refs than the checkout checked. Anything
   else, such as `GIT_SSH_COMMAND`, `GIT_ASKPASS` or `GIT_TRACE`, still reaches
   it. Option (a), the whole environment with nothing refused, was not taken: a
   `GIT_WORK_TREE`, `GIT_INDEX_FILE` or `GIT_NAMESPACE` lets a check pass and be
   recorded for a push that would not come from the checkout. Option (b),
   refusing every `GIT_*` variable, was not taken: it would refuse a builder who
   reaches origin through `GIT_SSH_COMMAND` or `GIT_ASKPASS`, which change how
   the push connects, not what it pushes.
5. Y346 option (b), the same three variables for the history check as for the
   others, was not taken: an ssh remote that needs an agent, or a fetch behind a
   proxy, would fail. Y346 option (c), the whole environment less every `GIT_*`
   variable, was not taken: anything else that changes git's behaviour would
   still reach it.
6. git refuses a checkout owned by another user, and its advice, a global
   `safe.directory`, can't help, because the local reads don't read global
   config. So `checkoutGit` recognises that refusal, git's exit code 128 with
   its first line that starts "fatal: " beginning "fatal: detected dubious
   ownership in repository at '", or older git's "fatal: unsafe repository ('"
   (Y378 a: the start of git's own line; Y384 c: the first "fatal: " line only,
   so a warning before it doesn't hide the refusal, and the phrase echoed inside
   git's own fatal line, or after a newline in it, doesn't count), and throws
   "This checkout (NAME) belongs to another user, so Factory won't read it. Run
   Factory as the checkout's owner, or clone it again as yourself." NAME is the
   checkout's folder name, never its full path. The root is first resolved to an
   absolute path against the working folder, without reading the filesystem, so
   `.` and `..` name the folder they stand for, trailing slashes are ignored, a
   symlinked root keeps the link's own name, and `/` is named as itself (Y380
   a). (Y370 a: in `checkoutGit`, so every local read gets it; Y371 a: the exit
   code and the text, since 128 alone covers many errors; Y372 a: the folder
   name only). Every other git error is shown as it was (Y373 a). One limit
   remains: git may warn about a value in the checkout's own config before its
   fatal line, echoing the value, and a crafted value with a newline in it can
   make that echo the first line that starts "fatal: detected dubious
   ownership…". Factory then says the checkout belongs to another user when the
   real reason is different. It takes a deliberately crafted checkout, gives
   only a wrong reason, and leaks nothing. Also requiring git's "To add an
   exception for this directory, call:" line would be a further behaviour
   change, not taken here (#242 review H1) and tracked in #243. The history
   check and `pushCheck` don't use `checkoutGit`, so this doesn't reach them.
   Every git call of the history check, its local reads as well as its fetch,
   goes through its own runner, which keeps global config, so a global
   `safe.directory` does let it read another user's checkout. Without one, its
   first read, `rev-parse --is-shallow-repository`, fails, and the check records
   git's last line as its reason: the advice to set `safe.directory`, with the
   checkout's full path.

## Consequences

- A git setting in the environment can't point a check at another repo. Tests
  set `GIT_DIR` and `GIT_WORK_TREE` to another repo for `round`, `visibility`,
  the history check, `result`'s tie and its replacement-checkout check, and a
  test checks which variables the history check's git receives, and another
  checks the exact names `checkoutEnv` gives the other reads. For `pushCheck`, a
  test per refused variable checks the refusal names it, not its value, runs no
  git and records nothing, and another checks `GIT_SSH_COMMAND` and
  `GIT_ASKPASS` are still allowed.
- Because `HOME` passes through, the user's global git config (`~/.gitconfig`)
  still reaches the history check, so a credential helper or `insteadOf` set
  there still works for the fetch. Global, XDG and system git config don't apply
  to the local reads (decision 1). That includes `safe.directory`, which git
  honours only in those files, never in the checkout's own config. So when the
  checkout belongs to another user, git refuses to read it ("detected dubious
  ownership in repository"), and the Factory says so in its own words
  (decision 6) instead of git's advice to set `safe.directory`, which doesn't
  help here. Run the Factory as the user who owns the checkout, or make a fresh
  clone as yourself and point the Factory at it. Likewise, a file ignored only
  in global config, such as `.DS_Store` or an editor's folder, counts as
  uncommitted to the local reads, so `round` refuses to start and `result`'s
  clean check refuses a published result, while `visibility`'s uncommitted
  check, which goes through the history check's git, still hides it: ignore it
  in the checkout's `.gitignore` or `.git/info/exclude`, or remove it.
- Tests plant a global config that hides an untracked file, sets
  `core.fsmonitor` and sets `core.hooksPath`: the local reads' clean check still
  sees the file and neither command runs, while the history check still follows
  a global `insteadOf`. The history check also still runs a global
  `core.hooksPath` hook or `core.fsmonitor` command: with a planted global
  config, its fetch ran a global hook. Someone who doesn't want a global hook or
  fsmonitor command to run while the Factory checks history must unset it in
  their global, XDG or system git config.
- ssh finds `~/.ssh` from the password database, not through `HOME`, so an ssh
  key or `~/.ssh/config` still works for the fetch whatever `HOME` is.
- Someone who reaches origin only through `GIT_SSH_COMMAND` or `GIT_ASKPASS` in
  the environment must, for the history check, put that in `~/.gitconfig` or
  `~/.ssh/config` instead.
- A variable git or ssh needs that isn't in the list doesn't reach them; adding
  one is a change to this ADR.
