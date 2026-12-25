# ADR 0026: Build into approved Amp projects, and let a person push

## Status

Accepted (2026-12-25), for
[Factory issue 220](https://github.com/puddle-works/puddleworks-factory/issues/220),
in 2026.12.25.2. Numbered 0026 because ADR 0025 is the last one taken; an
earlier draft of this decision was numbered 0008, which ADR 0008 (public on one
yes) now holds. The owner chose to support genuine Amp project origins. The
manager ruled to keep ADR 0008's one-yes flow and add only what Amp needs, and
to keep the stop before any push to a non-GitHub host: Factory records the push
and a person makes it.

## Context

Some agreed requests are built in Amp-hosted projects,
`https://ampcode.com/@NAMESPACE/PROJECT`, not GitHub repos. Factory refused
them: every check that a checkout is the approved repo accepted only a GitHub
origin. The workaround was to render into a scratch checkout with a made-up
GitHub origin, so the build result could be written. That records the wrong
repository and cuts the link between what a person approved and the checkout
Factory writes to.

Three things don't carry over from GitHub:

- Factory can't create an Amp project, grant it secrets, open a pull request,
  run its CI or change who can see it.
- Git can push somewhere other than the fetch origin (`pushurl`, URL rewrites),
  so checking the origin says nothing about where a push goes.
- An earlier draft accepted any HTTPS host. The skill and the Stagecraft
  definition only knew GitHub and Amp, so a GitLab repo could pass the checkout
  check and then be looked up on GitHub.

## Decision

Factory supports GitHub repos and Amp projects, and no other host. The
checkout's origin must name the same host and project as the URL the person
approved, before `render` writes anything and again in `visibility`, `round`,
`readiness` and `result`. Any other host is refused with a message that says so.

For an Amp project:

- The approved URL comes from the person, never from the checkout: the skill
  reads it only from this run's arguments. The checkout must already exist and
  be clean. Factory doesn't create the project or change its origin.
- The draft gets `factory-test.json`, listed in the manifest, in place of a
  GitHub `ci.yml`. Its `testPermissions` are the explicit Deno flags readiness
  runs the app's tests with. Named permission sets are refused, since their
  config may not ship in the package. There is no list of accepted warnings.
- Who can see the project may be unchecked: `repoVisibility=unknown`. The record
  says the lookup was skipped, never that the project is private; that line is
  for information and blocks nothing. A public decision then reads the whole
  history, as for a private repo.
- **Factory never pushes to it.** The `pushCheck` method compares the checkout,
  branch, full commit and Git's own push destination
  (`git remote
  get-url --push --all origin`, which applies `pushurl` and URL
  rewrites) with the approved project, refuses a checkout with a push refspec or
  mirror set for origin, and records the request, with the destination as its
  host and path (`github.com/OWNER/NAME`), never the raw URL. The skill shows
  that request to a person with a push command that names the remote branch in
  full, `git push origin PUSH_HEAD:refs/heads/draft/NAME`, with the full commit
  written in. The person pushes by hand, and the skill checks the project has
  the commit before carrying on. Before each such push the visibility checks run
  with a public decision, so the whole outgoing history is read.
- There is no PR, no GitHub CI, no merge and no push to `main`: `readiness` and
  `result` refuse `pullRequest` and `pushedCommit` for it. The publish question
  names the branch and full commit instead of a PR, and says Factory doesn't
  change who can see the project. The build result names that commit, not the
  checkout's HEAD at the time.
- In Stagecraft, `create-repo` is refused for an Amp target, and `pr` records
  `push-request` and stops: `approved` is refused for a non-GitHub target, so
  such a build finishes with the skill's steps.

Every push the skill makes itself, to a GitHub repo, is guarded the same way.
Each push block stops unless the approved URL is on GitHub, then runs
`pushCheck` with the checkout's effective push URL as the destination. A GitHub
checkout whose `pushurl` or URL rewrite points at an Amp project, or anywhere
other than the approved repo, therefore pushes nothing. Stagecraft's hold at
`approved` reads only the approved URL in the `target` evidence; the push
destination itself is checked by `pushCheck`, in the skill.

A result written from a checkout other than the recorded one (`targetDir`), on
any host, must name the full commit as `buildRef`, have it checked out and have
no uncommitted changes, so the files it reads are that commit's.

## Consequences

Builds into Amp projects use the normal stages with their real repository, and
the workaround is no longer needed. The skill's instructions and push blocks
leave every push to an Amp project to the person, so a misconfigured remote or
an unscanned history can't leave the machine without someone seeing the exact
push first.

`pushCheck` is a check made just before the person pushes. It doesn't push,
approve a push, or stop the Git config changing afterwards. Factory's origin
checks compare configuration with the approved URL; they don't authenticate the
server, and they don't confine what the driving agent can do with its own tools.

A Stagecraft work item can't take an Amp build past `pr`. Lifting that, or
letting Factory push to Amp itself, needs a new decision. Adding another host
also needs one: its URL rules, its pull requests and its visibility differ.
