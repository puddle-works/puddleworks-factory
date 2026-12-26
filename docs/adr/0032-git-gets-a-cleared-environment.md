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
way; the owner can reverse it with Y384 a or Y384 b. Giving the history check's
local reads the same words is Y377 (a), taken the same way. Y377 (b) was to
document that the history check shows git's own advice and path. Requiring git's
advice line straight after the fatal line is Y392 (a), for
[#243](https://github.com/puddle-works/puddleworks-factory/issues/243), taken
the same way; the owner can reverse it with Y392 b. Leaving Windows git 2.38 and
later, which puts lines about the owner between the two, to show git's own
message is Y394 (a), taken the same way; the owner can reverse it with Y394 b, a
wider match that allows those lines.

The original decisions ship in 2026.12.26.1, one release with ADR 0034. The #241
and #242 changes, including Y377, were built as 2026.12.26.2 under Y386 (a); the
owner can choose Y386 (b), which would supersede Y369, instead. 2026.12.26.2 was
never published (Y406 a, the owner's answer), so they ship first in
2026.12.26.3, with #243 and #244, under Y400 (a); the owner can reverse that
with Y400 b. Decision 2 was narrowed for
[puddleworks-factory#241](https://github.com/puddle-works/puddleworks-factory/issues/241)
(Y366 a): only the history check's `ls-remote` and `fetch` keep global config,
not its local reads. Under Y374 (b), taken by the manager for the owner under
AUTO-REC, those two commands run no hook or `core.fsmonitor` command; the owner
can go back to (a), where they still may, by reverting that change. Under Y379
(a), taken the same way, those two commands also turn off each hook set in
global, XDG or system git config (`hook.<name>.command`), and the check refuses
a checkout whose own config sets one; the owner can choose Y379 b or c instead.
Turning those hooks off through `GIT_CONFIG_KEY_<n>`, so a name with `=` in it
is turned off too, is Y383 (a), pending with the owner; under Y383 (b) the check
would instead refuse to run while a hook's name holds `=`.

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
   `visibility` and `readiness` check, `result`'s tie, `result`'s check of a
   replacement checkout (`targetDir`), and the history check's own local reads
   (its status, log and object reads, #241, Y366 a).
2. The two commands of the history check that reach origin, `git ls-remote` and
   `git fetch`, also get these, each only when it is set: `SSH_AUTH_SOCK`;
   `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY` and `ALL_PROXY`, in upper and lower
   case; `SSL_CERT_FILE` and `SSL_CERT_DIR`. The history check keeps its own
   `GIT_TERMINAL_PROMPT=0` and `GIT_NO_REPLACE_OBJECTS=1`, and these two
   commands read global, XDG and system config as git does (Y351 a, narrowed by
   Y366 a), so an `insteadOf` or credential helper set there still reaches
   origin. They run no hook or `core.fsmonitor` command. The Factory gives just
   these two `-c core.fsmonitor=false` and `-c core.hooksPath=/dev/null` (Y374
   b), which stops hook scripts in a hooks folder, the checkout's own included.
   git 2.55.0 also runs hooks set in git config (`hook.<name>.command` with
   `hook.<name>.event`), which `core.hooksPath` doesn't stop. So before
   `ls-remote`, the check reads
   `git config -z --show-scope --get-regexp '^hook\.'`, whose records are
   `scope`, NUL, then the key, a newline and the value, then NUL, so a hook's
   name is all of the key between `hook.` and its last `.`, even with a space,
   `=`, tab or `.` in it, and even empty, from a `[hook ""]` section, which git
   still runs (#241 review H1); git refuses a name with a newline. For each hook
   set in global, XDG or system config it turns `hook.<name>.enabled` off for
   the two commands through `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>` and
   `GIT_CONFIG_VALUE_<n>`, after any entries the check's environment already
   has, never a `-c` argument, which git splits at its first `=` (#241 review
   F1). A hook set in the checkout's own config (local or worktree) is refused,
   naming the hook and only the checkout's folder name (Y379 a). No hook or
   fsmonitor command then runs anywhere in the history check.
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
   git's own fatal line, or after a newline in it, doesn't count; Y392 a: git's
   advice line, "To add an exception for this directory, call:", straight after
   it, as git prints it after either wording from 2.35.2 on, except on Windows
   from 2.38), and throws "This checkout (NAME) belongs to another user, so
   Factory won't read it. Run Factory as the checkout's owner, or clone it again
   as yourself." NAME is the checkout's folder name, never its full path. The
   root is first resolved to an absolute path against the working folder,
   without reading the filesystem, so `.` and `..` name the folder they stand
   for, trailing slashes are ignored, a symlinked root keeps the link's own
   name, and `/` is named as itself (Y380 a). (Y370 a: in `checkoutGit`, so
   every local read gets it; Y371 a: the exit code and the text, since 128 alone
   covers many errors; Y372 a: the folder name only). Every other git error is
   shown as it was (Y373 a). git may warn about a value in the checkout's own
   config before its fatal line, echoing the value, and a crafted value with a
   newline in it can make that echo the first line that starts "fatal: detected
   dubious ownership…" (#242 review H1). Requiring the advice line straight
   after it (#243, Y392 a) stops that echo counting, since git ends the echo
   with a quote. Three limits remain. A crafted value that echoes the fatal line
   and the advice line, with a line break after it, is still misread, so Factory
   says the checkout belongs to another user when the real reason is different;
   that takes a deliberately crafted checkout, gives only a wrong reason, and
   leaks nothing. On Windows, git 2.38 and later puts lines about the owner
   between the fatal line and the advice line, so there a refusal shows git's
   own message again, with the full path and its `safe.directory` advice, as
   before #242 (Y394 a). And when the checkout's path holds a line break, git's
   fatal line is split, so a real refusal there also shows git's own message,
   with the full path. The history check runs git through its own runner, and
   its local reads use the same match and words, from `otherOwner` in `git.ts`
   (Y377 a). Since #241 (Y366 a) those reads get no global config either, so a
   global `safe.directory` doesn't let the history check read another user's
   checkout: its first read, `rev-parse --is-shallow-repository`, is refused,
   and the check records Factory's sentence, naming the checkout's folder only,
   never git's advice or the full path. Its `git config` read of hooks,
   `ls-remote` and `fetch`, which keep global config, keep git's own words, but
   run only after the local reads have read the checkout. `pushCheck` uses
   neither runner, so git's own words reach it.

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
  still reaches the history check's `ls-remote` and `fetch`, so a credential
  helper or `insteadOf` set there still works for them. Global, XDG and system
  git config don't apply to the local reads (decision 1). That includes
  `safe.directory`, which git honours only in those files, never in the
  checkout's own config. So when the checkout belongs to another user, git
  refuses to read it ("detected dubious ownership in repository"), and the
  Factory says so in its own words (decision 6) instead of git's advice to set
  `safe.directory`, which doesn't help here. Run the Factory as the user who
  owns the checkout, or make a fresh clone as yourself and point the Factory at
  it. Likewise, a file ignored only in global config, such as `.DS_Store` or an
  editor's folder, counts as uncommitted to the local reads, so `round` refuses
  to start, `result`'s clean check refuses a published result, and
  `visibility`'s uncommitted check, which is one of the history check's local
  reads, lists it (#241): ignore it in the checkout's `.gitignore` or
  `.git/info/exclude`, or remove it.
- Tests plant a global config that hides an untracked file, sets
  `core.fsmonitor` and sets `core.hooksPath`: the local reads' clean check still
  sees the file and neither command runs, while the history check still follows
  a global `insteadOf`. Since #241 a test plants a global hook, `core.fsmonitor`
  and `core.excludesFile` for the history check: its local reads run neither and
  see the ignored file, its fetch still follows a global `insteadOf`, and no
  planted hook or fsmonitor command runs, not even during `ls-remote` or the
  fetch (Y374 b). Another plants a hook in global git config on
  `reference-transaction` and makes the fetch start ref transactions: it never
  runs, and both commands get `hook.<name>.enabled=false` as a
  `GIT_CONFIG_KEY_<n>` entry, for names with a space, `=`, a tab or a `.`, and
  an empty one, too, after an entry the environment already gives git, which
  still applies; a hook in the checkout's own config is refused, by each of
  those names (Y379 a, #241 review F1). Another test shows git refuses a hook
  name with a newline. These need git 2.55.0 or newer first on `PATH`; a test
  fails by name on an older git, unless `FACTORY_SKIP_GITHOOKS=1`, which CI sets
  only when the runner's git is older (Y381 b, taken by the manager for the
  owner under AUTO-REC; the owner can choose Y381 a or c instead), and the run
  then lists that test as ignored.
- The test-only Git helpers, and the shell-block runners whose blocks run Git,
  clear their inherited environment (#244), retain `PATH` and the settings each
  test supplies, and use an empty Git home with no global config file. Git still
  reads a fixture checkout's own config. Tests that exercise an intentionally
  supplied config continue to pass it explicitly. Shell-block runners whose
  blocks run no Git keep the inherited environment. The pushCheck tests
  deliberately run the product's own Git, which passes the inherited environment
  through, since that is what they test. The delivery-push test resets only its
  own throwaway fixture (Y390 a, the owner's answer) and runs with the others:
  the shared test Git settings give its Git and bash block a temporary `HOME`
  and `XDG_CONFIG_HOME` and a temporary `GIT_CONFIG_GLOBAL` in place of
  `/dev/null` (Y391 a). With Git config planted in the environment it fails at
  7197f12 and passes with #244.
- ssh finds `~/.ssh` from the password database, not through `HOME`, so an ssh
  key or `~/.ssh/config` still works for the fetch whatever `HOME` is.
- Someone who reaches origin only through `GIT_SSH_COMMAND` or `GIT_ASKPASS` in
  the environment must, for the history check, put that in `~/.gitconfig` or
  `~/.ssh/config` instead.
- A variable git or ssh needs that isn't in the list doesn't reach them; adding
  one is a change to this ADR.
