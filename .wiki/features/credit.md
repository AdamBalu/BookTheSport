# Credit and deposits

**Slug:** `credit`
**Release:** R1 (P2)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-credit.md](../../docs/superpowers/plans/2026-10-31-credit.md)
**Design:** [2026-10-31-credit-design.md](../../docs/superpowers/specs/2026-10-31-credit-design.md) (API §4, seed §10, deviations and gap drawings §11, accountant and lawyer §16)
**Risk:** high

## Spec refs

- §4.10 — Credit and deposits (CRD)
- Requirement IDs: `CRD-1`–`CRD-3`, `CRD-5`, `CRD-6`
- Out of scope for R1: `CRD-4` (P8, top-up bonus credit)
- Related: `XC-10`, `BKG-6`, `BKG-7`, `BKG-13`; `MOD-1`, `MOD-4`, `MOD-5`: Kredit is a module ([centre-modules](centre-modules.md), [design §5](../../docs/superpowers/specs/2026-11-02-centre-modules-design.md))

## Mockup anchors

- [`screen-account-wallet`](../../docs/html/files/mockups.html#screen-account-wallet) — balance, entries, online top-up (CRD-1, CRD-6)
- [`screen-reception-payment`](../../docs/html/files/mockups.html#screen-reception-payment) — top-up at the desk (CRD-1)
- [`screen-admin-products`](../../docs/html/files/mockups.html#screen-admin-products) — credit settings
- [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card), [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout), [`screen-reception-daily-payments`](../../docs/html/files/mockups.html#screen-reception-daily-payments), [`screen-billing-documents`](../../docs/html/files/mockups.html#screen-billing-documents), [`screen-email-payments`](../../docs/html/files/mockups.html#screen-email-payments)
- Gap frames carry `data-gap` ids `G-KC1`–`G-KC10` (the design's G-K1–G-K10), because check-in already holds G-K1–G-K21.
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- A balance is a query; nothing edits it; no staff action creates credit without money, except the restore of an expiry.
- Credit is per profile, per centre.
- Everything that takes credit down locks the account first and reads `available`.
- Nothing is posted for a gateway top-up or credit draw before `PAID`.
- Credit money returns to credit, never to a tender.
- No expiry without a sent warning for the current date; a warning from before the date last moved doesn't count, and `lapsesOn` is the one date (ADR-0127).
- A debt draws `min(available, debt)`; an unpaid booking draws `min(spendableOnline, outstanding)`, so the deposit stays protected until something is owed.
- An erasure moves no credit.
- Test credit does not survive going live.
- Copy states only what the centre's settings make true.
- With Kredit off, a credit-bound refund still lands on credit, and switching on gives it back (ADR-0150).
- Import step required (data-migration design §7.7): the `credit_balances` step posts `occurredAt = as_of` (credit design §8.5).

## Owner decisions

- The architect's calls in design §15.1 were delegated by the owner on 2026-10-31. The owner may overrule D-K1, D-K4 and D-K6 (the Kredit figure returns to the card and list).
- Replacing D-K1 for the balance only: on the wallet the figure sits in a card on `balance-gradient`; "no KPI tiles" stands for every other stat. With the credit tile shown, the method tiles stack full width at every width. The balance sits on the tile's label line, so every tile is one icon line and one label line (2026-11-01). On a phone the G-KC1 dock is one slim row; the G-KC2 done page is one 420 px column with no particles, shared by every return result (`ReturnLayout`); success pages carry no document link, which stays in "Moje platby" and the mail.

## Before go-live

- Accountant and lawyer §16: Q3 before a centre turns expiry on, Q1 and Q2 before real top-ups, Q14 for a Slovak centre. Hosting: `credit-expiry` entry. A centre's terms (Q15).

## Dependencies

- [[payments]], [[platform-foundation]]

## Open questions

- Design §16 and §18. Running items in [open-questions.md](../open-questions.md): "Money cards in progress (2026-10-31)", "Money cards, carried over (2026-11-01)".

## ADRs affecting this feature

- ADR-0099, ADR-0100, ADR-0101, ADR-0102, ADR-0103, ADR-0104, ADR-0125, ADR-0126, ADR-0127, ADR-0131, ADR-0150, ADR-0153, ADR-0156; also ADR-0005, ADR-0046, ADR-0053, ADR-0057, ADR-0060, ADR-0064, ADR-0091, ADR-0094, ADR-0097.

## Seed data requirements

- `api/prisma/seed/credit.seed.ts`, design §10.

## Regression specs

- `e2e/web/specs/credit-*.spec.ts`.

## Notes

- Done by owner decision, 2026-11-01, without a final clean run or a requirement walk: ADR-0131 says what was and wasn't verified.
- ERD Choices 98–102.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
