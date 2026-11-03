# Customer booking

**Slug:** `customer-booking`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

LOCKED plan: [2026-10-30-customer-booking.md](../../docs/superpowers/plans/2026-10-30-customer-booking.md) · design: [2026-10-30-customer-booking-design.md](../../docs/superpowers/specs/2026-10-30-customer-booking-design.md) (binding; §18 multi-court supersedes the parts it names) · how to try it: [testing guide](../../docs/testing-guide.md)

## Spec refs

- §4.5 — Booking (BKG)
- Requirement IDs: `BKG-1`–`BKG-11`, `BKG-13`–`BKG-18`
- Out of scope for R1: `BKG-12` (P4, recurring bookings, substitutes, waitlists)
- Related: `XC-7`, `XC-12`, `XC-25`, `NFR-3`, `NFR-4`, `PRC-7`

## Mockup anchors

- [`screen-booking-calendar`](../../docs/html/files/mockups.html#screen-booking-calendar) — calendar mode (BKG-1, BKG-17)
- [`screen-booking-full-day`](../../docs/html/files/mockups.html#screen-booking-full-day) — sold-out day with alternatives (BKG-15, BKG-16)
- [`screen-booking-timeslots`](../../docs/html/files/mockups.html#screen-booking-timeslots) — Časy: count-button rows and the court map, frames T1–T29 (BKG-14)
- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout) — summary, add-ons, pay at reception (BKG-2, BKG-3)
- [`screen-booking-confirmed`](../../docs/html/files/mockups.html#screen-booking-confirmed) — confirmation with QR and `.ics`
- [`screen-account-bookings`](../../docs/html/files/mockups.html#screen-account-bookings) — upcoming / past bookings (BKG-11)
- [`screen-booking-detail`](../../docs/html/files/mockups.html#screen-booking-detail) — booking detail, cancel with fee (BKG-6)
- [`screen-booking-order`](../../docs/html/files/mockups.html#screen-booking-order) — a multi-court order, G44 (ADR-0151)
- [`screen-admin-booking-rules`](../../docs/html/files/mockups.html#screen-admin-booking-rules) — hold time, pay later, fee tiers, limit, court limit
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — booking-first centre home with sport tiles
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## ADRs affecting this feature

- ADR-0052 (constraint, hold expiry, court limit), ADR-0053 (settlement port), ADR-0054 (optional sign-in), ADR-0055 (policy versions, fixed fees), ADR-0056 (free time), ADR-0057 (tenant cron), ADR-0058 (test customers), ADR-0122 (hold grace), ADR-0094 (money in flight); ADR-0038 (closure impact binding), ADR-0039 (resolver), ADR-0042 (constraint mapping), ADR-0135, ADR-0137, ADR-0151, ADR-0156.

## Binding invariants

- The database refuses overlapping active bookings (`booking_no_overlap`); app checks are courtesy.
- A stale hold is expired for every reader, and every insert path expires it first; `BookingHoldsExpireTask` sweeps every minute.
- Live held courts per customer ≤ the effective court limit (`effectiveCourtLimit`: centre default raised by group overrides valid on the date of play); a new hold never releases another. The limit is an abuse cap, never one court per customer.
- Lines and due parts are immutable from confirmation and priced only by `quote()`; the price shown is the price charged (PRC-7).
- "Paid", "owed", "credit" and refunds come only through `SETTLEMENT`.
- Another customer's booking answers 404.
- One order is one card and has one booker; `GET /me/orders` pages by order (ADR-0151). "Dluh" is past due only (ADR-0156).
- Fees come from the booking's own policy version; the previewed fee is the charged fee.
- One definition of free time (`free-time.ts`) feeds every customer screen and the home tiles.
- Closures never cancel, move or re-status a booking; they write one outbox row per newly affected booking (`BookingClosureImpact`).
- Customer copy promises only what the system does at that moment; online payment, credit and refunds join it as their cards ship.
- The cancel sheet lists every part whenever a refund goes more than one way (card, credit, the old-system money's line), from the preview's `refundSplit`.
- A hold survives a reload: `pagehide` shortens it to 30 s, a read of the order restores it, and a confirmation in flight still wins (ADR-0122).
- **Časy:** each time is one row with one count button; a tap swaps it for that time's court chips in place. One row open per picker, except that a row holding a chosen court stays open; one free court shows the chip directly; a full time reads "Plno". The selection rules and the hold request are unchanged.
- **Court map:** always on in Časy, for any activity with two or more courts. From 1000 px one floating window (open by default in Časy, a 64 px minimised button in Kalendář, remembered per device per mode); below that the map above the rows, then one sticky strip of the same toggles. Picks narrow every row, several at once, and are kept in the link as `pick`; Kalendář shares them.
- **Sport:** one big dropdown inside the h1 at the top left; a centre with one sport keeps a plain h1. Open-ended lists are dropdowns, never chips.
- **Home:** the public home fits any number of activities: from 1280 px one or two fill the height beside the photo, an odd count's last tile takes the whole row, and from about nine the photo stops at 660 px; 4 and 6 keep their geometry.

## Open questions

- See "Customer booking follow-ups (2026-10-30)" and "UI left over from this session (2026-10-31)" in [open-questions.md](../open-questions.md).

## Dependencies

- [[resources-opening-hours]], [[pricing]], [[accounts-sign-in]], [[platform-foundation]]

## Seed data requirements

- Tomorrow at Jih: 5 of 6 squash courts fully booked 15–22; court 6 free only 18:30–19:00 → time slots offer 18:30 for length 30 only (BKG-14, BKG-15, BKG-17)
- Day after tomorrow: all Squash courts sold out 7–22 → "plno", nearest free times and Badminton as alternatives (BKG-15)
- `test-customer-limited` at the late-cancel limit; `test-customer-debt` owing a 150 CZK no-show fee → online booking blocked (BKG-7, BKG-13)
- Cancellation tiers 25 % <24 h, 50 % <12 h, 75 % <6 h, 100 % no-show (BKG-6)
- `test-customer-trusted` (Jana Dvořáková) allowed pay later on Squash (BKG-5)
- A customer with upcoming and past bookings across statuses (BKG-10, BKG-11)
- A watch on a sold-out Squash evening by two customers (BKG-16)
- Two bookings under the seeded Squash Kurt 4 closure, each notified once, none cancelled (RES-7)

## Notes

- A price read answers "no price" and only a write refuses (ADR-0137). Every wait shows the rally or the dots, in a button too, with a second click blocked (design-language §5.5, ADR-0135).
- The calendar is the product's most important screen (owner): vertical below 1280 px or on coarse pointers, horizontal above; drag to select, right-click to remove; the summary floats bottom-right from 1280 px and folds on short viewports.
- Design §18.7 and G7, G32, G33, G36 are superseded by the Časy rows above; the plan's running notes record it, the design was not edited. The row height animation is a noted exception to design-language §5.
- "Dnes" in the picker is not in the mockup (owner, 2026-10-31). Kalendář has no court map; Časy keeps it (owner, 2026-11-01).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
