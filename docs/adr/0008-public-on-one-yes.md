# ADR 0008: A new extension goes public on one yes, asked before its first push

## Status

Accepted (2026-12-22), decided by the owner. It replaces decision 4 of
[ADR 0004](0004-private-first-publish-and-app-definition.md) ("The first push is
always private") and that ADR's `released-public` exit. ADR 0004's other
decisions stay, and so does what its amendment says about a package that is
already public.

## Context

ADR 0004 pushed every new package private, then asked a second time to make it
public. Its reason was that a public package can never go private, and that the
owner often decides after trying the published version. In practice nearly every
extension went public, so the private push added a question and a step and
changed nothing: the owner was asked twice for the same thing, and private
looked like the normal choice.

What the private push did protect was the time to look before anything was seen.
The checks that look can run before the push instead, and most of them were
still done by hand: nothing in Factory read the git history or looked for
people's names, though both go public with the repo.

## Decision

1. **Public is the normal outcome.** The draft's manifest and `ci.yml` say
   `visibility: public`, and Factory recommends public whenever the required
   checks pass. Spec wording such as "our team" is shown to a person and decides
   nothing. The GitHub repo is still created private.
2. **Private is the exception, with a reason.** A private decision needs three
   things: why this extension, how long it stays private, and what would make it
   public. The question to the owner says all three, the `visibility` record
   keeps them, and readiness blocks a private manifest without them.
3. **It is settled before the code review.** The review is of the content hash,
   and the manifest's visibility is part of it, so the first push needs no extra
   round.
4. **One question covers the repo and the package.** It comes after the review
   and every check, names the exact commit, and says that it can't be undone. On
   a named person's yes the repo is made public, the package is pushed, and
   `publication` makes sure of it. The yes is to that commit: a changed file
   means the checks and the question again.
5. **The checks come first, in code.** For a public decision the `visibility`
   method also requires `history` (no secret, address or internal detail in any
   version of any file, and no secret or internal detail in any commit message,
   on any branch, tag or pull request) and `names` (none of the names in a list
   kept outside the repo). Readiness needs them on the commit to be published,
   and `publication` refuses without them.
6. **`publication` stays, as the last check.** A push that says public sends the
   registry nothing about visibility, so a new package follows its collective's
   default. `publication` sets it public, needs `approvedBy` and the commit, and
   asks the registry with no login: it must answer 200.

## Consequences

- One yes instead of two, and nothing is public before it.
- The owner no longer tries a new extension before it is public. A problem found
  later needs a new version, and what was published stays published.
- The repo is public at the first push, so the registry can verify it then. If
  the push fails, the repo is public and the package is not there yet: the same
  commit is pushed again, or, when a file has to change, nothing more is pushed
  to it until the checks and the question are done again.
- An address on a commit that is already pushed is shown, not refused, unless
  the build's own branch adds that commit. GitHub writes the first commit of a
  repo made from a template with the account's own address setting, so refusing
  it would block every new app.
- Spec copies in an app's repo name nobody. `prefill`, `revise`, `extend`,
  `reuse` and the skill write roles, such as "Owner", in place of the people a
  request names, before the first push, since a later commit doesn't remove a
  name from the history. Capture's own record keeps the names.
- One repo is public before that yes: a new pack for recipes of other people's
  extensions, which holds nothing but recipes and is asked about when it is
  made.
- The names check finds only the names it is given, as written or joined with
  other punctuation. A pull request's text and CI logs are not read.
- `visibility` and `readiness` now fetch from origin, for a public decision.
- In the Stagecraft definition the person approves a private choice at
  `visibility` (`private-approval`) and everything else at `pr`; `release`
  pushes what was approved, and `publication` has no approval of its own.
- A build begun under the old rule keeps its private manifest and its review. It
  gives the rule it began under as its reason, and goes public on the same one
  yes. Its pushed branch holds the names the old skill kept, so that branch is
  rewritten first, with the owner's agreement; `spec/` doesn't ship, so the
  review still holds. GitHub may still show the replaced commits, which no check
  here can see, so the owner is told that and offered a repo made afresh
  instead. A Stagecraft work item keeps the definition it started on.
