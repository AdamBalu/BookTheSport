# Benefit cards

**Slug:** `benefit-cards`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.12 — Benefit cards (BEN), MultiSport in version 1
- Requirement IDs: `BEN-1`–`BEN-5`
- Out of scope for R1: `BEN-6` (P9, direct partner API integration)
- Related: `BKG-3`, `BKG-5` (pay later by nature), `BKG-9`, `BKG-13`, `CAL-7` (MS mark), `CHK-0`

## Mockup anchors

- [`screen-admin-benefit-cards`](../../docs/html/files/mockups.html#screen-admin-benefit-cards) — providers, play covered per card per activity, monthly report
- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout) — choose MultiSport, number of cards, remainder
- [`screen-reception-check-in`](../../docs/html/files/mockups.html#screen-reception-check-in) — "N cards used" confirmation
- [`screen-reception-payment`](../../docs/html/files/mockups.html#screen-reception-payment) — remainder payable when fewer cards are shown
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /admin/benefit-providers`, `PUT /admin/benefit-providers/:id` — enable, coverage per activity (BEN-1)
- `POST /quotes` with `benefitCards: { provider, count }` — covered part and remainder (BEN-2)
- `POST /reception/bookings/:id/benefit-cards/confirm` `{ used }` (BEN-3)
- `GET /admin/reports/benefit-visits?provider=&month=` (BEN-5)

## Domain rules

- BEN-1 — coverage per activity, e.g. 30 min squash or 15 min padel per card
- BEN-2 — remainder paid online, or at the desk if the activity allows pay later
- BEN-3 — fewer cards presented → the rest becomes payable
- BEN-4 — a benefit-card booking not checked in is a no-show (BKG-7, BKG-9)
- BKG-13 — its fee is a share of the full court price at the customer's own group rate
- XC-8 — coverage and remainder computed on the server

## Dependencies

- [[customer-booking]] — checkout, pay later, no-show rules
- [[check-in]] — card verification at the desk
- [[pricing]] — remainder and fee at the group rate
- [[platform-foundation]] — tenancy

## Open questions

- **MultiSport partner API access**
- **"Student confirmations" at Centrum Viktoria:**

## ADRs affecting this feature

- None.

## Seed data requirements

- Jih enables MultiSport: Squash 30 min per card, Padel 15 min per card, Tenis not covered (BEN-1)
- A 60-min Squash booking Po 10:00 (300 CZK) with 2 MultiSport cards → fully covered; with 1 card → 150 CZK remainder (BEN-2)
- Today: a MultiSport booking for 2 cards where reception confirms only 1 used → remainder payable (BEN-3)
- Yesterday: a MultiSport booking never checked in → no-show; fee at the customer's Všichni rate share (BEN-4, BKG-13)
- A second provider "Studentské potvrzení" with 2 units per hour on Badminton (BEN-1)
- Last month: 37 MultiSport visits on Squash, 12 on Padel → monthly report totals (BEN-5)
- Seed users: `customer` with MultiSport, `reception`, `centre-admin`; role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
