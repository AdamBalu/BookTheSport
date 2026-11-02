# Reception calendar

**Slug:** `reception-calendar`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-30-reception-calendar.md](../../docs/superpowers/plans/2026-10-30-reception-calendar.md)
**Design:** [2026-10-30-reception-calendar-design.md](../../docs/superpowers/specs/2026-10-30-reception-calendar-design.md)
**Testing guide:** [docs/testing-guide.md](../../docs/testing-guide.md) ("Reception calendar")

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

## Binding invariants

- Every booking write goes through the booking module under XC-7; desk create and move expire stale holds first; races answer 409, never 404.
- From confirmation, order lines are append-only; a move appends a reversal and a new revision; the charge part is re-planned only by a move; "paid", "owed" and refunds only through `SETTLEMENT`.
- The shown fee is the charged fee; flagged (closure, outside hours) cancellations are free and strike-free; waivers are the centre admin's; refunds need the Refund permission.
- Desk paths never apply online eligibility, the staff block or the court limit; they take the profile share lock.
- A booking outside the day's hours stays on the grid, so reception can act on it (plan P1).
- Hover card and panel are logged views (coalesced); the grids are not; no personal data in URLs, events, outbox payloads, stamps or logs.
- The hover card opens after 150 ms. The blocks on screen are prefetched while idle through `POST /reception/bookings/summaries`, which writes no `hover_view`; the card a person sees still reads the logged `GET …/summary`, so a row means "shown". The panel is never prefetched (ADR-0123).
- Live updates through the stamp; every write that changes a booking's look touches the booking row. Grid rows key by `startsAt`, never by minute, because DST days repeat or skip minutes.
- Paid is neutral; colour only for unpaid, no-show and other action needed (CAL-7). The unpaid mark is the centre's own currency sign.

## Dependencies

- [[customer-booking]] — booking model, statuses, rules
- [[customers]] — customer picker, hover details
- [[platform-foundation]] — tenancy, live update transport

## Open questions

- Tracked in `.wiki/open-questions.md`, "Reception calendar follow-ups (2026-10-31)". Hover prefetch and XC-16 are on the lawyer's list there.

## ADRs affecting this feature

- ADR-0066, ADR-0067, ADR-0068, ADR-0069, ADR-0070, ADR-0071, ADR-0123 (supersedes ADR-0070's prefetch line); also ADR-0037, ADR-0038, ADR-0039, ADR-0042, ADR-0043, ADR-0053, ADR-0061.

## Regression specs

- `e2e/web/specs/reception-calendar.spec.ts`, `reception-new-booking.spec.ts`, `reception-move.spec.ts`, `reception-fees.spec.ts`; helper `e2e/web/support/reception.ts`.

## Seed data requirements

- `api/prisma/seed/reception.seed.ts`: today's Squash 15:00–22:00 with 36 bookings (4 unpaid), a morning with 6 checked in and 1 no-show (after 12:00), a live hold lasting 14 minutes, Karel's 300 Kč Monday booking with a 400 Kč target, Tenis Kurt 1's week with 12 bookings, and tomorrow's Kurt 2 9:00 kept free.
- The two bookings under the seeded next-Wednesday Squash Kurt 4 closure are flagged. MultiSport rows moved to [[benefit-cards]].

## Notes

- With nothing left to pay on a booking, the panel's button names the other debt, and the dialog lists everything due to the payer, so its total can exceed that debt; one caption says what is overdue and what falls due later (owner; plan notes). An ended unpaid booking stays `confirmed_unpaid` under `when_needed`: intended (check-in design §2.4).

- Seed line from resources-opening-hours: the two bookings under the seeded Squash Kurt 4 closure (next Wednesday 15:00–18:00, not today) show as blocked by a closure, derived from the closures `AvailabilityService.resolve` reports, never stored (ERD Choice 35, ADR-0038); RES-8 attribute icons in the columns read the resource attributes.

- CAL-7's "accent outline" for cards to verify is now a dashed caution frame, because the accent ring means selected and a centre's accent may itself be yellow; the spec's sentence is an open question. On day and week the page passes the shells' `sidebarMainMaxWidth` to fill the window, and half-hour rows grow from 28 to at most 56 px (owner, 2026-11-01).

- **Closing check (2026-10-31).** Full gate on the feature's last code: api 1889 of 1892 (the 3 failures were stale site specs, fixed afterwards and passing alone), web 863 of 865 (2 timeouts under load, passing alone), mobile green, jscpd under its threshold. The e2e workspace's `verify` only lists specs; a full Playwright run across all specs has not been done since many cards landed. Open items are in `.wiki/open-questions.md`.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
