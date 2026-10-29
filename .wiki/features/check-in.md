# Check-in

**Slug:** `check-in`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.8 — Check-in (CHK)
- Requirement IDs: `CHK-0`–`CHK-3`
- Out of scope for R1: `CHK-4` (P6, turnstiles and doors through the local box)
- Related: `XC-25` (attendance per person per day), `BKG-10` (checked in / completed statuses), `BEN-3`, `STU-1`

## Mockup anchors

- [`screen-reception-check-in`](../../docs/html/files/mockups.html#screen-reception-check-in) — camera QR scan, one-action check-in with what needs attention
- [`screen-admin-booking-rules`](../../docs/html/files/mockups.html#screen-admin-booking-rules) — check-in setting (only when needed / off / everyone, self check-in)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `POST /reception/check-ins` `{ qr }` — resolve the code, check in, return unpaid / to-verify items (CHK-2)
- `POST /reception/bookings/:id/check-in` — from the card or calendar, no code (CHK-3)
- `GET /me/bookings/:id/qr` — the booking's QR payload (CHK-1)
- `PUT /admin/settings/check-in` — mode and self check-in (CHK-0)
- `POST /self-check-in` `{ qr }` — entrance tablet (CHK-0)

## Domain rules

- CHK-0 — default "only when needed": unpaid, MultiSport to verify, unverified or expired student claim; others complete by themselves at end
- CHK-0 — "off" means no-shows are marked by hand; "everyone" records attendance for every booking
- CHK-1 — QR identifies the booking without exposing personal data; a code from another centre answers 404 (XC-3)
- XC-25 — check-in writes an attendance record per person per day

## Dependencies

- [[customer-booking]] — bookings, QR codes, statuses
- [[customers]] — check-in from the customer card
- [[platform-foundation]] — tenancy

## Open questions

- None open.

## ADRs affecting this feature

- None.

## Seed data requirements

- Jih in mode "only when needed"; today: 1 paid booking (no desk action, completes by itself at end), 1 unpaid 400 CZK, 1 MultiSport booking with 2 cards, 1 customer claiming student without verification, 1 student with expired status (CHK-0)
- "Sever" in mode "everyone" with 3 bookings today → all three need check-in (CHK-0)
- A centre setting "off" plus a booking past its end with nobody marked → stays confirmed until reception marks no-show (CHK-0)
- A QR code of a Sever booking scanned at Jih → 404 (CHK-1, XC-3)
- Self check-in enabled at Jih; a paid booking self-checked-in via the entrance tablet (CHK-0)
- Seed users: `reception` at Jih with a phone/tablet camera, `customer` with today's booking QR; role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
