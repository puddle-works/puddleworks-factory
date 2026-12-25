# ADR 0024: deliver a build by pull request or by a push to main

## Status

Accepted (2026-12-25), for Factory 2026.12.25.1, which was not published; it
ships in 2026.12.25.2 (Y345 a). It closes
[puddleworks-factory#228](https://github.com/puddle-works/puddleworks-factory/issues/228).

## Context

Factory delivered every build the same way: step 11 pushed `draft/NAME` and
opened a pull request, readiness and the build result took its URL as
`pullRequest`, the Stagecraft `pr` stage required `pull-request` evidence, and
step 13 merged the PR once the build result was recorded.

Some owners don't use pull requests. Once they approve the exact reviewed
commit, it goes to `main` as a fast-forward. In the 2026-12-21 build of
`@puddleworks/extension-drift` the lead recorded the commit's URL as
`pullRequest` everywhere, so the records said "PR" for something that was not
one, and step 13's merge had to be skipped by hand.

## Decision

`factory-build.json` gains `delivery`: `pr`, the default, keeps everything as it
was; `push` delivers by pushing.

- With `push`, step 11 still pushes `draft/NAME`, so CI runs on the head, but
  opens no pull request. It shows the owner the head and asks them to approve
  that commit going to `main`. Only on their yes does it fast-forward `main`
  (`git push origin HEAD:main`, after checking `main` is behind the head). It
  never force-pushes; if `main` has moved, it stops.
- Readiness and the result take `pushedCommit`, the commit's `https://` URL,
  where they took `pullRequest`, never both. Readiness's summary says
  `Pushed commit:` with the whole URL, and the build result carries
  `pushedCommit`, an optional v2 field an older reader ignores.
- Stagecraft's `pr` stage records `push` (`branch` `main`, `commit`, `head`,
  `url`) instead of `pull-request`; its gates take exactly one of the two, and
  the publish request names `pushedCommit` instead of `pullRequest`.
- Step 12's after-publish acceptance commit has no PR to go to. It is pushed to
  `draft/NAME` and fast-forwarded to `main` without asking the owner again,
  because its commands check both its history and its content, chained to the
  push: it is the only commit after `origin/main`, its first parent is
  `origin/main`, and it changes only the request's `acceptance.json` under
  `spec/`, which doesn't ship. A merge with another parent, an extra commit or
  any other change stops it, so nothing unreviewed reaches `main` this way.
- Step 13 has nothing to merge. It removes `draft/NAME` once `origin/main` holds
  the head.

## Consequences

An owner who ships without pull requests gets records that say what happened.
The push to `main` comes before the publish question, as the PR did, so `main`
can hold a head that is never published if the owner then says no; that is the
same as an unmerged PR being left open, but it is on `main`. The owner's yes to
the push is asked in words and not recorded as its own approval in Stagecraft;
the `push` evidence is recorded only after it. Stagecraft's saved scenarios were
not run in this orb (no Stagecraft runner); the tests read the definition's
structure.
