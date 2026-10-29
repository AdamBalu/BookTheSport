# Resources and opening hours

**Slug:** `resources-opening-hours`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.3 — Resources and opening hours (RES)
- Requirement IDs: `RES-1`–`RES-5`, `RES-7`, `RES-8`
- Out of scope for R1: `RES-6` (P4, combined / split resources)

## Mockup anchors

- [`screen-admin-resources`](../../docs/html/files/mockups.html#screen-admin-resources) — activities, courts, attributes, granularity, add-ons
- [`screen-admin-opening-hours`](../../docs/html/files/mockups.html#screen-admin-opening-hours) — weekly hours, exceptions, closures, seasons
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /activities`, `POST /admin/activities` — activities with slot length, lengths offered, horizon, booking modes (RES-4)
- `GET /admin/resources`, `POST /admin/resources` — courts, attributes, activities served (RES-1, RES-8)
- `PUT /admin/opening-hours` — weekly hours per centre / resource (RES-2)
- `POST /admin/closures` — exception or resource closure with reason; returns affected bookings (RES-2, RES-7)
- `GET /admin/activities/:id/add-ons`, `POST …` — add-ons with price (RES-5)

## Domain rules

- RES-1 — a resource can serve several activities, each with its own prices
- RES-3 — a resource is bookable only within its season
- RES-4 — staff are not limited by the booking horizon
- RES-7 — closing over existing bookings never auto-cancels; bookings flagged, customers e-mailed
- RES-8 — surface filter only when an activity has more than one surface; attributes shown as icons with tooltips
- XC-26 — changes effective-dated; a resource in use is archived, not deleted

## Dependencies

- [[platform-foundation]] — tenancy, effective-dated configuration (XC-26)

## Open questions

- None open.

## ADRs affecting this feature

- None.

## Seed data requirements

- "Sportcentrum Jih" activities: Squash (6 courts, slot 30 min, lengths 30/60/90/120, horizon 14 days), Badminton (4 courts), Padel (2 courts, slot 30, lengths 60/90), Tenis (4 courts: Kurt 1–2 antuka outdoor with floodlights, Kurt 3 koberec indoor, Kurt 4 beton indoor; slot 60), Beach volejbal (2 courts, season 1. 5.–30. 9.) (RES-1, RES-3, RES-4, RES-8)
- Tenis has 3 surfaces → surface filter shown; Squash has one → no filter (RES-8)
- Opening hours Po–Pá 7–22, So–Ne 8–22; public holidays 8–20 (incl. 17. 11. and 24.–26. 12.); centre closed 1. 1. (RES-2)
- Squash court 4 closed for repair next Wednesday 15–18 with reason "Oprava podlahy" over 2 existing bookings → both flagged, customers e-mailed, none cancelled (RES-7)
- Beach volejbal date in October → no availability; date in June → bookable (RES-3)
- Add-ons: Squash racket hire 50 CZK, balls 30 CZK; Tenis ball basket 40 CZK; no stock kept (RES-5)
- A multi-purpose resource "Hřiště" serving Tenis and Nohejbal with different prices (RES-1)
- Seed users: centre admin (manages), reception (sees closure flags); role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
