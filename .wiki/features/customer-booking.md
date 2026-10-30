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
- [`screen-booking-timeslots`](../../docs/html/files/mockups.html#screen-booking-timeslots) — time slots mode chip grid (BKG-14)
- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout) — summary, add-ons, pay at reception (BKG-2, BKG-3)
- [`screen-booking-confirmed`](../../docs/html/files/mockups.html#screen-booking-confirmed) — confirmation with QR and `.ics`
- [`screen-account-bookings`](../../docs/html/files/mockups.html#screen-account-bookings) — upcoming / past bookings (BKG-11)
- [`screen-booking-detail`](../../docs/html/files/mockups.html#screen-booking-detail) — booking detail, cancel with fee (BKG-6)
- [`screen-admin-booking-rules`](../../docs/html/files/mockups.html#screen-admin-booking-rules) — hold time, pay later, fee tiers, limit, court limit
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — booking-first centre home with sport tiles
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## ADRs affecting this feature

- ADR-0052 (constraint, hold expiry, court limit), ADR-0053 (settlement port), ADR-0054 (optional sign-in), ADR-0055 (policy versions, fixed fees), ADR-0056 (free time), ADR-0057 (tenant cron), ADR-0058 (test customers); ADR-0038 (closure impact binding), ADR-0039 (resolver), ADR-0042 (constraint mapping).

## Binding invariants

- The database refuses overlapping active bookings (`booking_no_overlap`); app checks are courtesy.
- A stale hold is expired for every reader, and every insert path expires it first; `BookingHoldsExpireTask` sweeps every minute.
- Live held courts per customer ≤ the effective court limit (`effectiveCourtLimit`: centre default raised by group overrides valid on the date of play); a new hold never releases another. The limit is an abuse cap, never one court per customer.
- Lines and due parts are immutable from confirmation and priced only by `quote()`; the price shown is the price charged (PRC-7).
- "Paid", "owed", "credit" and refunds come only through `SETTLEMENT`.
- Another customer's booking answers 404.
- Fees come from the booking's own policy version; the previewed fee is the charged fee.
- One definition of free time (`free-time.ts`) feeds every customer screen and the home tiles.
- Closures never cancel, move or re-status a booking; they write one outbox row per newly affected booking (`BookingClosureImpact`).
- Customer copy promises only what v1 does: pay at reception, no online payment, credit or refunds; e-mails are written to the outbox, not sent.

## Open questions

- See "Customer booking follow-ups (2026-10-30)" in [open-questions.md](../open-questions.md).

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
- Reassigned: the deposit/credit and refund-to-credit lines → credit; the ledger seed → the first money card.

## Notes

- The calendar is the product's most important screen (owner): vertical below 1280 px or on coarse pointers, horizontal above; drag to select, right-click to remove; the summary floats bottom-right from 1280 px and folds on short viewports.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
