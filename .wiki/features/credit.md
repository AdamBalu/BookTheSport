# Credit and deposits

**Slug:** `credit`
**Release:** R1 (P2)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.10 — Credit and deposits (CRD)
- Requirement IDs: `CRD-1`–`CRD-3`, `CRD-5`, `CRD-6`
- Out of scope for R1: `CRD-4` (P8, top-up bonus credit)
- Related: `XC-10` (ledger), `BKG-6` (refunds to credit), `BKG-7` (deposit rule), `BKG-13` (credit never negative)

## Mockup anchors

- [`screen-account-wallet`](../../docs/html/files/mockups.html#screen-account-wallet) — balance, ledger entries, online top-up (CRD-1, CRD-6)
- [`screen-reception-payment`](../../docs/html/files/mockups.html#screen-reception-payment) — top-up state at the desk (CRD-1)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /me/wallet` — balance and ledger entries (CRD-6)
- `POST /me/wallet/top-ups` — online top-up through the gateway (CRD-1)
- `POST /reception/customers/:id/top-ups` — cash or terminal top-up (CRD-1)
- `PUT /admin/settings/credit` — expiry rule, payout allowed (CRD-5)

## Domain rules

- XC-10 / CRD-6 — balance is the sum of ledger entries; never an editable number
- CRD-3 — credit belongs to the centre that received the money
- CRD-2 — credit pays bookings, add-ons, passes and fees, fully or partly
- BKG-13 — credit never goes negative; fees nobody prepaid are a separate receivable
- CRD-5 — expiry by the centre's rule with an e-mail 30 days before; payout is a centre setting

## Dependencies

- [[payments]] — gateway top-ups and desk payments
- [[platform-foundation]] — ledger

## Open questions

- **VAT:**

## ADRs affecting this feature

- None.

## Seed data requirements

- Eva Svobodová at Jih: ledger +1 000 (top-up online), −250 (booking), −120 (add-ons and booking part) = 630 CZK; she has 0 CZK credit at Sever (CRD-3, CRD-6)
- A booking of 400 CZK paid 300 from credit + 100 by card (CRD-2)
- Expiry rule "1 year after last visit": a customer with 500 CZK and last visit 11 months ago → warning e-mail due; one with last visit 13 months ago → expired via a ledger entry (CRD-5)
- A customer with 100 CZK credit attempting to pay a 400 CZK fee from credit → only 100 drawn, 300 remains a receivable (BKG-13)
- Desk top-up of 1 000 CZK cash by `reception` (CRD-1)
- Jih top-up settings: presets 500 / 1 000 / 2 000 / 5 000 CZK, custom amount allowed 100–20 000 CZK → a customer tops up 750 CZK online; at Sever custom amounts are off → only presets are offered (CRD-1)
- Seed users: `customer` (Eva), `reception`, `centre-admin`; role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
