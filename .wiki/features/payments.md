# Payments

**Slug:** `payments`
**Release:** R1 (P2)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.9 — Payments (PAY)
- Requirement IDs: `PAY-1`–`PAY-6`
- Cross-cutting owned here: `XC-9` (gateway notifications exactly once), `XC-11` (refunds by permission, logged), `XC-13` (card details never on our servers), `XC-23` (security review before real money)
- Related: `BKG-3`, `BKG-6`, `BKG-13`, `TEN-5` (branded receipts), `ADM-4`

## Mockup anchors

- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout) — card, Google Pay, Apple Pay, bank buttons (PAY-6)
- [`screen-reception-payment`](../../docs/html/files/mockups.html#screen-reception-payment) — cash / terminal at the desk (PAY-2)
- [`screen-reception-daily-payments`](../../docs/html/files/mockups.html#screen-reception-daily-payments) — daily summary by method and staff (PAY-5)
- [`screen-admin-company-payments`](../../docs/html/files/mockups.html#screen-admin-company-payments) — company details, invoice series, gateway connection (ADM-4)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `POST /payments` — start a gateway payment for an order part; returns the hosted page URL (PAY-1, XC-13)
- `POST /payments/comgate/notify` — notification: IP allow-list + merchant secret, then status API confirm, idempotent by transaction id (XC-9)
- `POST /reception/payments` — cash or terminal ledger entry (PAY-2)
- `POST /admin/refunds` — to original method or to credit, with reason (PAY-3, XC-11)
- `GET /payments/:id/receipt.pdf`, `POST /me/invoices` (PAY-4)
- `GET /reception/payments/daily?date=` (PAY-5)

## Domain rules

- PAY-1 — provider-neutral payment layer; Comgate first; money to the centre's own merchant account
- XC-9 — never trust a notification alone; processed exactly once by provider id
- XC-10 — every payment and refund is a ledger entry in the same transaction as its cause
- XC-11 — refunds only with the Refund permission; who, when, how much, why
- XC-18 — per-centre gateway credentials encrypted and replaceable
- PAY-4 — receipt numbering per centre in the centre's series
- Tests run against a mocked Comgate API (MSW); live tests need a Comgate merchant account

## Dependencies

- [[customer-booking]] — orders, holds, fees to charge
- [[centre-administration]] — company details and gateway connection (ADM-4)
- [[platform-foundation]] — ledger, secrets, tenancy

## Open questions

- **First payment gateway.** (resolved: Comgate)
- **VAT:**
- **Hosting and the secret store per environment**

## ADRs affecting this feature

- [ADR-0001 — Stack lock: agent-stack default stacks](../decisions.md#adr-0001--stack-lock-agent-stack-default-stacks) — MSW for the mocked gateway; the Comgate ADR is software-architect's (PAY-1)

## Seed data requirements

- Jih connected to a Comgate test merchant (`test` flag) with encrypted credentials; Sever not connected → online payment not offered (PAY-1, XC-18)
- A held 400 CZK Squash booking paid by card → one ledger entry, booking "confirmed and paid", receipt JIH-2026-000123 (PAY-4)
- The same Comgate notification delivered twice, and one from a non-Comgate IP → one ledger entry; the foreign one rejected (XC-9)
- Desk payments today: 3 cash (1 200 CZK) by `reception`, 2 terminal (700 CZK) by `reception-refund` → daily summary by method and by staff (PAY-2, PAY-5)
- A 400 CZK refund attempted by `reception` without Refund → 403; by `reception-refund` to credit with reason "Zavřený kurt" → logged (XC-11, PAY-3)
- An invoice request with company "Firma s.r.o.", IČO 12345678, DIČ CZ12345678 (PAY-4)
- Seed users: `customer`, `reception`, `reception-refund`, `centre-admin`; role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
