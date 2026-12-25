# ADR 0030: the spec copy leaves the request's words on its page

## Status

Accepted (2026-12-25), for
[puddleworks-factory#233](https://github.com/puddle-works/puddleworks-factory/issues/233),
split out of #225. It takes option (a) of the question about it (Y342 a).

It ships in 2026.12.25.2, one release with ADRs 0024 to 0031 (Y345 a).

## Context

An app's repo keeps a copy of each agreed outcome spec in its request's folder,
`spec/requests/<request id>/outcome-spec.vN.json`. The repo goes public
([ADR 0008](0008-public-on-one-yes.md)) with its whole history, so the copy
names nobody. Each participant's and the agreeing person's email is blank and
their name is their role ("Owner"), a full name in any text becomes the role,
and an email in text shows as "(email hidden)". `revise`, `extend` and `reuse`
write the copy with `withoutPeople`, and step 3 of the factory-build skill
writes the same copy with jq when a build starts.

Two things still got through:

- `request.initialDescription` and `request.currentProcess`: the requester's own
  words, including how they work today, kept as written apart from full names
  and emails. A one-word name, or the name of someone who isn't a participant,
  stayed in them.
- `openQuestions[].askedBy`: the asker's name, which changed only when it was a
  participant's name of two or more words.

Nothing in Factory reads those fields from the copy. The change plan compares
only the specification, and revise, round and readiness read the version and
`specHash` from their fields. The request's page, `request.url`, keeps all of
it.

Other options were:

- (b) Keep the text and also replace one-word names, as whole words, outside the
  recipe. That leaves how someone works in the repo, and changes agreed text
  wherever a name is also an ordinary word.
- (c) Keep only the fields Factory reads. The copy would then no longer be an
  `outcome-spec/v1`, so every reader of it would change.

## Decision

The copy keeps what Factory reads and leaves the request's own words on its page
(Y342 a):

- `request.initialDescription` and `request.currentProcess` say "(on the
  request's page)".
- Each open question's `askedBy` is the asker's role: a participant's role when
  the name, trimmed, is a participant's, "Owner" when it is the agreeing
  person's, and "Participant" otherwise. The question itself is copied as
  before. Both names are trimmed of the whitespace jq's `\s` matches, so the two
  copies agree, and an asker with no name is "Participant". When two people
  share a name, the first match wins: participants in listed order, then the
  agreeing person. A participant's full name in text is trimmed and found the
  same way before it is replaced.
- Everything else is as before. `withoutPeople` and step 3's jq change together,
  and a test checks that they give the same copy.

The copy is still an `outcome-spec/v1`: both fields are still strings. Copying a
copy changes nothing more.

## Consequences

- A copy written from now on holds no requester's description of their work, and
  no asker's name, whatever form the name takes.
- Copies already committed are not rewritten, and revise doesn't touch an older
  version's copy. A builder who wants an older copy changed edits it by hand,
  and a pushed history is cleaned as step 5 of the skill says.
- One-word names and names of people who aren't participants can still be in the
  specification's own text, which is the agreed text. The names check before the
  first push and the visibility check still look for them.
- Someone reading the repo who wants the request's background follows
  `request.url` to its page.
- No data migration: records don't hold the copy, and the copy's shape is
  unchanged.
