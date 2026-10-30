# Reception calendar

**Slug:** `reception-calendar`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.6 — Reception calendar (CAL)
- Requirement IDs: `CAL-1`–`CAL-7`
- Related: `BKG-8` (book for a customer, move), `BKG-9` (no-show), `BKG-17` (reception day view layout), `RES-7` (closure flags), `NFR-2`, `NFR-5`

## Mockup anchors

- [`screen-reception-calendar`](../../docs/html/files/mockups.html#screen-reception-calendar) — day view, courts as columns, hover card
- [`screen-reception-calendar-full`](../../docs/html/files/mockups.html#screen-reception-calendar-full) — fully booked day, colour only where action is needed (CAL-7)
- [`screen-reception-week`](../../docs/html/files/mockups.html#screen-reception-week) — week view per resource (CAL-5)
- [`screen-reception-new-booking`](../../docs/html/files/mockups.html#screen-reception-new-booking) — booking from an empty slot, walk-in (CAL-3, BKG-8)
- [`screen-reception-booking-detail`](../../docs/html/files/mockups.html#screen-reception-booking-detail) — all actions: move, cancel, no-show, pay
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /reception/calendar?activity=&date=` — bookings, closures, statuses for one day (CAL-1)
- `GET /reception/calendar/week?resource=&week=` — week per resource (CAL-5)
- `GET /reception/bookings/:id/summary` — hover-card data (CAL-2; a logged view, XC-16)
- `POST /reception/bookings`, `POST /reception/bookings/:id/move` — create, move with re-price and settlement (CAL-3, BKG-8)
- `POST /reception/bookings/:id/no-show` (BKG-9)
- Live updates stream (SSE or websocket) for incoming bookings (CAL-4)

## Domain rules

- CAL-7 — paid is neutral; colour only for unpaid (amber, Kč), MultiSport to verify (MS), no-show (red); past faded
- CAL-4 / NFR-2 — day loads under 1 s, others' changes visible within 5 s
- BKG-8 — move recalculates price and settles the difference
- BKG-14 — staff screens always use the calendar mode
- XC-7 — a move or drag onto an occupied range is refused by the database
- NFR-5 — full keyboard use; works on desktop and tablet (CAL-6)

## Dependencies

- [[customer-booking]] — booking model, statuses, rules
- [[customers]] — customer picker, hover details
- [[platform-foundation]] — tenancy, live update transport

## Open questions

- None open.

## ADRs affecting this feature

- None.

## Seed data requirements

- Today at Jih Squash: all 6 courts booked 15–22 with mixed statuses — 30 paid (neutral), 4 unpaid (amber), 2 MultiSport to verify, 1 no-show earlier today, 6 checked in; bookings before now faded (CAL-1, CAL-7)
- Squash court 4 closure today 15–18 over 2 bookings → flagged on the calendar (RES-7)
- One booking whose customer is a student until 31. 12. 2026, owes 150 CZK and has the note "Platí vždy hotově" → hover card shows all of it (CAL-2)
- An empty slot on court 2 tomorrow 9:00–10:00 to create a walk-in booking "Petr Novák, +420 777 123 456" (CAL-3, BKG-8)
- A booking at 300 CZK moved from Po 9:00 to Po 18:00 (400 CZK band) → 100 CZK difference due (BKG-8)
- Tenis court 1 week view with 12 bookings across 7 days (CAL-5)
- Seed users: `reception` at Jih, `reception` at Sever (must not see Jih); role model from [[accounts-sign-in]]

## Notes

- Seed line from resources-opening-hours: the two bookings under the seeded Squash Kurt 4 closure (next Wednesday 15:00–18:00, not today) show as blocked by a closure, derived from the closures `AvailabilityService.resolve` reports, never stored (ERD Choice 35, ADR-0038); RES-8 attribute icons in the columns read the resource attributes.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
