# Pricing

**Slug:** `pricing`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.4 — Pricing (PRC)
- Requirement IDs: `PRC-1`–`PRC-10`
- Out of scope for R1: `PRC-11` (P4, group price excluded for recurring bookings)
- Related: `XC-8`, `XC-25` (discount rules beside the grid), `XC-26`

## Mockup anchors

- [`screen-admin-price-lists`](../../docs/html/files/mockups.html#screen-admin-price-lists) — price grid (day sets × bands × groups), surcharges, preview
- [`screen-admin-customer-groups`](../../docs/html/files/mockups.html#screen-admin-customer-groups) — groups, validity, join rules
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /admin/price-lists?activity=`, `POST /admin/price-lists` — grid with validity range and VAT rate (PRC-1, PRC-2, PRC-8)
- `GET /admin/customer-groups`, `POST /admin/customer-groups` — groups, permanent or until a date (PRC-3)
- `POST /admin/price-lists/:id/preview` — what a group pays for a slot (PRC-9)
- `POST /quotes` — server-side quote for a booking request; the only price the client shows (XC-8)

## Domain rules

- XC-8 / ARC-1 — every price computed on the server
- PRC-4 — several groups → the lowest applicable price
- PRC-5 — a booking across bands priced per slot, each by its band
- PRC-6 — surcharges by condition (time, resource attribute)
- PRC-7 — booking stores a price snapshot with its make-up; later changes never touch it
- PRC-8 / NFR-9 — CZK or EUR, VAT-inclusive, minor units
- PRC-10 — any number of bands per day set
- XC-26 — price lists and groups effective-dated; in-use ones archived, not deleted

## Dependencies

- [[resources-opening-hours]] — activities, resources and their attributes
- [[platform-foundation]] — money type, effective dating

## Open questions

- **Centrum Viktoria padel price tables:**
- **VAT:**

## ADRs affecting this feature

- None.

## Seed data requirements

- Squash price list (valid 1. 9. 2026–31. 8. 2027, VAT 21 %) with bands Po–Pá 7–15 / 15–22 and So–Ne 8–22, groups Všichni / Studenti / Členové: 300 / 220 / 240, 400 / 400 / 320, 360 / 360 / 300 CZK per hour — students cheaper only on weekday mornings (PRC-2)
- A customer in both Studenti and Členové booking Po 9:00 pays 220, Po 18:00 pays 320 (PRC-4)
- Squash Po 14:30–15:30 priced 150 + 200 = 350 CZK for Všichni (PRC-5)
- Indoor tennis winter list (1. 10.–30. 4.) with three bands 7–15 / 15–21 / 21–22 and a summer list (1. 5.–30. 9.) for outdoor antuka (PRC-1, PRC-10)
- Floodlight surcharge 50 CZK/h after 19:00 on outdoor antuka courts only (PRC-6)
- Public holiday day set for 17. 11. with its own row (PRC-2)
- A confirmed booking at 300 CZK; then the price list changes to 350 → the booking still shows 300 and its snapshot (PRC-7, XC-26)
- "Sportcentrum Sever" priced in EUR (PRC-8)
- Group Studenti with a member valid until 31. 12. 2026; on 1. 1. 2027 the member pays the Všichni price (PRC-3)
- Seed users: centre admin (edits, previews), customer in two groups; role model from [[accounts-sign-in]]

## Notes

- Seed line from resources-opening-hours: the multi-purpose Hřiště (serves Tenis and Nohejbal) needs a different price per activity (RES-1); the PRC-2 holiday row reads `AvailabilityService.publicHolidays` (centre `public_holiday` exceptions; 17. 11. 2026 is seeded); the add-on VAT rate is this card's (PRC-8).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
