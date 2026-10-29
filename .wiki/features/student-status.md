# Student status

**Slug:** `student-status`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.13 — Student status (STU)
- Requirement IDs: `STU-1`, `STU-2`
- Out of scope for R1: `STU-3` (P9, online ISIC verification through GTS Alive)
- Related: `PRC-3` (group until a date), `CHK-0` (unverified / expired claim needs the desk), `NOT-2` (expiry e-mail, P2)

## Mockup anchors

- [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card) — verify student dialog (card type, number, expiry)
- [`screen-account-profile`](../../docs/html/files/mockups.html#screen-account-profile) — student status and expiry shown to the customer
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `POST /reception/customers/:id/student-status` `{ cardType, validUntil }` — verify at the desk (STU-1)
- `DELETE /reception/customers/:id/student-status` — revoke
- `GET /me/profile` — includes student status and expiry (STU-2)

## Domain rules

- STU-1 — verified once; nobody asks again until the expiry date
- PRC-3 — student status is membership of the Studenti group until the card's expiry
- XC-14 — store only what is needed (no card photo, expiry and card type only)
- XC-16 — marking status is a staff action on personal data, audited (ADM-5)

## Dependencies

- [[customers]] — the customer card where reception verifies
- [[pricing]] — the Studenti group and its prices
- [[platform-foundation]] — tenancy, audit

## Open questions

- **GTS Alive (ISIC) verification API terms**

## ADRs affecting this feature

- None.

## Seed data requirements

- Eva Svobodová: ISIC verified until 31. 12. 2026 → student price, check-in needs no desk action (STU-1, CHK-0)
- "Ondřej Malý": student status expired 30. 9. 2026 → Všichni price, check-in flags "verify student" (STU-1, CHK-0)
- "Lucie Králová": status expiring in 14 days → expiry e-mail due (STU-2)
- A customer claiming student at booking without verification → flagged at check-in (CHK-0)
- Seed users: `reception` (verifies), `customer` (sees status); role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
