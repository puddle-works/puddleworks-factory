# ADR 0027: CI gives Swamp credentials to what this repository's writers run, never to forks

## Status

Accepted (2026-12-25), for
[Factory issue 220](https://github.com/puddle-works/puddleworks-factory/issues/220),
in 2026.12.25.2, once the owner answered Y318. Numbered 0027 because ADR 0026 is
the last one taken.

## Context

Factory's CI runs three steps that need the Swamp credentials, `SWAMP_API_KEY`
and `SWAMP_SIGNIN_TOKEN`: the quality gate, the sandbox dry run and the
Stagecraft drive. They used to run in the same job as the tests on every push to
main and every pull request, after installing Swamp with
`curl … install.sh | sh`, a script fetched at run time and run unread.

An earlier draft for issue 220 moved them into a job of their own, run only on
pushes, and limited one branch's pushes to a single person by checking
`github.actor` against their username. That check named a person in a public
repository, and it protected little: anyone who can push to a branch here can
also change `ci.yml` on that branch and run what they like. It also meant pull
requests no longer had those three checks before merge.

GitHub doesn't give a pull request from a fork the repository's secrets on the
`pull_request` trigger. `pull_request_target` would, running in the base
repository's context.

## Decision

The three steps run in an `integration` job, after the tests pass, for:

- a push to main, and
- a pull request whose head branch is in this repository
  (`github.event.pull_request.head.repo.full_name == github.repository`).

The trust boundary is write access to this repository: what its writers push
already decides what CI runs. The job never runs for a pull request from a fork,
and the workflow has no `pull_request_target` trigger. Both jobs check out the
pull request's head commit, not GitHub's merge commit, so the checks are of the
commit that would be published.

Swamp is a pinned release, `v20261225.092239.0-sha.e92d2cec`, downloaded over
HTTPS and checked against the SHA-256 its release's published `checksums.txt`
lists for `swamp-linux-x86_64`. Moving to a newer Swamp means changing the URL
and the SHA-256 together, from that release's `checksums.txt`.

## Consequences

No person is named in the workflow, and pull requests from branches here get the
quality gate, the sandbox dry run and the Stagecraft drive again before merge. A
fork's pull request gets the tests and the format check only; a maintainer
re-runs it from a branch here when it needs the rest.

A writer to this repository can still run code with the credentials, as before.
Narrowing that further would need a GitHub environment with required reviewers,
an admin settings change this decision doesn't make.

Swamp no longer updates itself in CI. A Factory change that needs a newer Swamp
has to move the pin in the same change.
