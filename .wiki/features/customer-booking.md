# Customer booking

**Slug:** `customer-booking`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.5 — Booking (BKG)
- Requirement IDs: `BKG-1`–`BKG-11`, `BKG-13`–`BKG-18`
- Out of scope for R1: `BKG-12` (P4, recurring bookings, substitutes, waitlists)
- Related: `XC-7`, `XC-12`, `XC-25` (booker vs attendee, order due parts, cancellation tiers), `NFR-3`, `NFR-4`

## Mockup anchors

- [`screen-booking-calendar`](../../docs/html/files/mockups.html#screen-booking-calendar) — calendar mode, horizontal timeline (BKG-1, BKG-17)
- [`screen-booking-full-day`](../../docs/html/files/mockups.html#screen-booking-full-day) — sold-out day with alternatives (BKG-15, BKG-16)
- [`screen-booking-timeslots`](../../docs/html/files/mockups.html#screen-booking-timeslots) — time slots mode chip grid (BKG-14)
- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout) — summary, add-ons, payment methods (BKG-2, BKG-3)
- [`screen-booking-confirmed`](../../docs/html/files/mockups.html#screen-booking-confirmed) — confirmation with QR and `.ics`
- [`screen-account-bookings`](../../docs/html/files/mockups.html#screen-account-bookings) — upcoming / past bookings (BKG-11)
- [`screen-booking-detail`](../../docs/html/files/mockups.html#screen-booking-detail) — booking detail, cancel with fee (BKG-6)
- [`screen-admin-booking-rules`](../../docs/html/files/mockups.html#screen-admin-booking-rules) — hold time, pay later, fee tiers, deposit rule, modes
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /availability?activity=&date=` — runs of free / booked / past time per resource, prices for the caller's groups (BKG-1)
- `GET /availability/slots?activity=&date=&length=` — start-time chips with assigned resource (BKG-14)
- `GET /availability/days?activity=&from=&to=` — free-time counts per day, nearest alternatives (BKG-15)
- `POST /bookings` — hold (BKG-4); `POST /bookings/:id/cancel` — cancel with fee quote (BKG-6)
- `GET /me/bookings`, `GET /me/bookings/:id/ics` — list, QR, calendar file (BKG-11)
- `POST /watches` — watch a sold-out day / part of it (BKG-16)

## Domain rules

- XC-7 — database refuses overlapping active bookings; app checks are courtesy
- BKG-4 / XC-12 — held booking expires after the configured limit (default 15 min) and frees the slot
- BKG-5 — pay later per activity, per group or per trusted customer; benefit-card bookings are pay later by nature
- BKG-6 — fee tiers by hours before start; refund default to credit
- BKG-7 — N late cancellations / no-shows in a period → booking only while holding the deposit
- BKG-13 — unpaid fees become a receivable; credit never negative; owing blocks online booking
- BKG-10 — one status per booking; every change recorded with who and when
- BKG-14 — chip grid never reshuffles; a time offered only if a court is free for the whole length
- BKG-18 — open-ended lists use a dropdown; chips only for short fixed sets
- PRC-7 — price shown before confirming is the price charged

## Dependencies

- [[resources-opening-hours]] — activities, courts, hours, seasons, granularity
- [[pricing]] — quotes and price snapshots
- [[accounts-sign-in]] — customer identity
- [[platform-foundation]] — exclusion constraint, tenancy

## Open questions

- None open.

## ADRs affecting this feature

- None.

## Seed data requirements

- Tomorrow at Jih: 5 of 6 squash courts fully booked 15–22; court 6 free only 18:30–19:00 (a 30-minute gap) → time slots mode offers 18:30 for length 30 only (BKG-14, BKG-15, BKG-17)
- Day after tomorrow: all Squash courts sold out 7–22 → date chip "plno", nearest free times on other days and Badminton shown as alternatives (BKG-15)
- A customer with 2 late cancellations in the last 90 days, rule N=2 / 90 days, deposit 1 000 CZK, credit 0 → online booking blocked; same customer with 1 200 CZK credit can book (BKG-7)
- A customer owing a 150 CZK no-show fee from an unpaid pay-later booking → online booking blocked until paid (BKG-13)
- A held booking created 16 minutes ago, unpaid → expired, slot free (BKG-4)
- Cancellation tiers 25 % <24 h, 50 % <12 h, 75 % <6 h, 100 % no-show; a prepaid 400 CZK booking cancelled 10 h before → 200 CZK refunded to credit (BKG-6)
- Trusted customer "Jana Dvořáková" allowed pay later on Squash (BKG-5)
- A customer with 3 upcoming and 5 past bookings across statuses (paid, unpaid, completed, cancelled, no-show, expired) (BKG-10, BKG-11)
- A watch on a sold-out Squash evening by two customers; a cancellation e-mails both (BKG-16)
- Seed users: guest (no login), `customer` with Studenti group, `customer` blocked by BKG-7, centre admin for rules; role model from [[accounts-sign-in]]

## Notes

- From platform-foundation: this card lands the XC-7 exclusion constraint (`btree_gist` is already enabled), its concurrency proof on real PostgreSQL (not PGlite), the DST seed bookings, and maps 23P01 to 409.
- From resources-opening-hours, RES-7 to bind (ADR-0038): swap `useClass` of `CLOSURE_IMPACT` in `api/src/catalogue/closures/closure-impact.module.ts` for an implementation under `src/booking/` (global providers only; the binding imports its class file only); `closureSaved` writes one `NotificationOutbox` row per newly affected booking (kind `resource_closure`, `dedupeKey` `resource_closure:<closureId>:<bookingId>`, ids-only payload) and returns the total; never cancel, move or re-status a booking; "affected" as in `closure-impact.port.ts`. Also owned here: the visible surface filter (`ActivityDto.surfaces` longer than 1) and the public home's activity cards ("6 kurtů · dnes 2 volné"); customer availability comes from `AvailabilityService.resolve` with `audience: 'customer'` (ADR-0039). QE asserts a non-zero impact banner.
- Seed lines from resources-opening-hours: two bookings under the seeded Squash Kurt 4 closure (next Wednesday 15:00–18:00, `CATALOGUE_IDS`) are e-mailed once each and none is cancelled (RES-7); Tenis shows the surface filter (3 surfaces), Squash does not (RES-8).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
