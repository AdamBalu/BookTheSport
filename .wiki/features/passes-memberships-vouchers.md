# Passes, memberships and vouchers

**Slug:** `passes-memberships-vouchers`
**Release:** R1 (P3)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.11 — Passes, memberships and vouchers (PAS, MEM, VOU)
- Requirement IDs: `PAS-1`–`PAS-3`, `MEM-1`, `MEM-2`, `VOU-1`–`VOU-3`
- Related: `XC-10` (money as ledger), `XC-26` (sold products keep their terms), `PRC-3` (membership grants a group), `BKG-3`
- Later than R1: automatic membership renewal with a stored card (MEM-2 follow-up); family members using a pass (PAS-3, P4)

## Mockup anchors

- [`screen-account-passes`](../../docs/html/files/mockups.html#screen-account-passes) — passes, membership, vouchers with what is left
- [`screen-admin-products`](../../docs/html/files/mockups.html#screen-admin-products) — pass, membership, voucher and discount-code definitions
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /products`, `POST /admin/products` — passes, memberships, voucher types (PAS-1, MEM-1, VOU-1)
- `POST /orders` — buy a product online or at the desk (PAS-2, VOU-1)
- `GET /me/entitlements` — passes, membership, vouchers with remaining uses / value (PAS-3)
- `POST /vouchers/redeem` `{ code }` — rate-limited per account and address (VOU-3)
- `POST /admin/discount-codes` (VOU-2)

## Domain rules

- PAS-2 — a pass covers whole uses of the matching service; a longer booking draws more uses
- MEM-1 — a membership grants a customer group, optionally a longer horizon or free hours per period
- MEM-2 — version 1 renewal is manual with an e-mail reminder
- VOU-1 — a partly used voucher keeps its remaining value
- VOU-3 — long random strings; repeated failed attempts blocked for a time
- XC-10 — uses and values are ledger entries
- XC-26 — products in use are archived, never deleted; sold items keep their terms

## Dependencies

- [[payments]] — buying products online and at the desk
- [[pricing]] — membership grants a group; discount codes evaluated by the pricing engine
- [[credit]] — combined payment methods at checkout
- [[platform-foundation]] — ledger

## Open questions

- **VAT:**

## ADRs affecting this feature

- None.

## Seed data requirements

- Pass "Mix 8" = 5× Squash 60 min + 1× sauna + 2× Tenis, valid 6 months, 1 800 CZK; Eva holds one with 3 squash uses left (PAS-1, PAS-3)
- A 90-minute Squash booking paid by pass draws 2 uses (PAS-2)
- An expired pass with 2 uses left → not offered at checkout (PAS-1)
- Membership "Členství roční" 4 800 CZK grants Členové + 21 days horizon instead of 14; one expiring in 7 days → reminder e-mail (MEM-1, MEM-2)
- Gift voucher 1 000 CZK with 400 CZK used → 600 left (VOU-1)
- Discount code `JARO20` 20 % off Badminton, valid March, 50 uses, 49 used (VOU-2)
- 10 wrong voucher codes from one account in 5 minutes → blocked for a time (VOU-3)
- A pass product edited after sale (price 1 800 → 2 000) → sold passes unchanged (XC-26)
- Seed users: `customer`, `reception` (desk sale), `centre-admin` (products); role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
