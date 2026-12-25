# ADR 0025: extend adopts an app with no draft record

## Status

Accepted (2026-12-25), for Factory 2026.12.25.1, which was not published; it
ships in 2026.12.25.2 (Y345 a). It answers the two open questions of
[puddleworks-factory#231](https://github.com/puddle-works/puddleworks-factory/issues/231),
split out of #168.

## Context

`extend` changes an app for another request, from the draft record this swamp
repo's Factory model wrote when it drafted the app. One of our extensions built
before Factory, or from another swamp repo, has no such record, so `extend`
refused it, and its requests fell to building something new.

#168 described adopting such an app from its repo, and left two questions open:

1. What stands in for the draft's checkout, version and render time when Factory
   never rendered the app: the checkout and the manifest's version (1A), or a
   separate adopted-app record (1B)?
2. Does adoption need the user's yes recorded, as `leave` does?

## Decision

**1A: the draft record itself holds the adoption.** With no draft record,
`extend` writes one from the checkout:

- `targetDir` is the checkout given as `targetDir`, which adoption requires;
- `name`, `version`, `repository` and `visibility` come from `manifest.yaml`,
  whose name must be the app's under the model's `typeScope`, and the checkout
  must be a clone of that repository;
- `entryPointRef` and `source` come from `spec/app-spec.json`, which must be a
  valid app spec for the same name;
- `renderedAt` is absent, since nothing was rendered. `adopted` holds when it
  was adopted, the manifest's version then, and `from`, which names where each
  field came from.

Every method that reads a draft reads an adopted one the same way. Where a
render time matters, the adoption time stands in for it. An adopted app has no
Factory build in hand, so it is never refused as an open build for want of a
published build result. Its later requests have records of their own, as any
app's do.

**With no `spec/app-spec.json`, a starter.** `extend` writes one on the branch
from the manifest's description and the README. It leaves `output`,
`recordedBy`, `recordedAt` and the delivery method empty and adds a `starter`
line. It records nothing and stops. The builder completes it with what the app
does today and agrees it with the user, as for any spec. `extend` refuses it
while the `starter` line is there or it isn't a valid app spec.

**Q2: yes.** Adoption needs `adopt=true`, the user's yes, as leaving an open
build needs `leave=true`. Without it, `extend` refuses an app with no draft
record and says how to adopt it. The yes is recorded in the draft record's
`adopted`, and the run logs it, as `leave` keeps what was left in the requests
record and logs it.

## Consequences

- One of our apps built anywhere can be changed for a new request through the
  same steps 6 to 13 as an app Factory drafted, after one yes and, at most, an
  agreed starter spec.
- The draft record's `renderedAt` is now optional. Every record written before
  has it, so none needs migrating, and the viewer shows "Adopted" with the
  adoption time for an adopted app.
- A separate adopted-app record (1B) would have needed every method that reads a
  draft to read a second record too. 1A keeps one record, at the cost of a field
  that is absent for adopted apps.
