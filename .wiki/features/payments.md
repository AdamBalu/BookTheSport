# Payments

**Slug:** `payments`
**Release:** R1 (P2)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-payments.md](../../docs/superpowers/plans/2026-10-31-payments.md)
**Design:** [2026-10-31-payments-design.md](../../docs/superpowers/specs/2026-10-31-payments-design.md) (API §4, seed §9, deviations D1–D7 and gap drawings G-P1–G-P10 §10, ADM-4 §2.10)
**Risk:** high

## Spec refs

- §4.9 — Payments (PAY)
- Requirement IDs: `PAY-1`–`PAY-6`
- Cross-cutting owned here: `XC-9`, `XC-11`, `XC-13`, `XC-23`; also `XC-10`, `XC-18`
- Related: `BKG-3`, `BKG-5`, `BKG-6`, `BKG-13`, `BEN-2`, `TEN-5`, `NOT-2`, `ADM-4` (tasks P2-T1–T3 run here)

## Mockup anchors

- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout) — card, Google Pay, Apple Pay, bank buttons (PAY-6)
- [`screen-payment-return`](../../docs/html/files/mockups.html#screen-payment-return) — back from the gateway (G-P2)
- [`screen-reception-payment`](../../docs/html/files/mockups.html#screen-reception-payment) — cash / terminal at the desk (PAY-2)
- [`screen-reception-daily-payments`](../../docs/html/files/mockups.html#screen-reception-daily-payments) — daily summary (PAY-5)
- [`screen-reception-refunds`](../../docs/html/files/mockups.html#screen-reception-refunds) — refunds to check (G-P4)
- [`screen-account-payments`](../../docs/html/files/mockups.html#screen-account-payments) — Moje platby (G-P6)
- [`screen-admin-company-payments`](../../docs/html/files/mockups.html#screen-admin-company-payments) — company, series, gateway (ADM-4, G-P7)
- [`screen-billing-documents`](../../docs/html/files/mockups.html#screen-billing-documents), [`screen-email-payments`](../../docs/html/files/mockups.html#screen-email-payments) — documents and mails (G-P8, G-P9)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- All money is integer minor units; the ledger is append-only and zero-sum per transaction, written with its cause.
- A balance is a query; `OrderDuePart.amountMinor` is a plan.
- No external call in a transaction.
- A notification decides nothing; the status response does, including amount and test flag.
- A refund after an ambiguous result is never re-sent.
- Card details never reach our servers; gateway secrets never leave `gateway-account`.
- Receipts hold no customer name; an issued invoice stays as issued until `retainUntil`.
- No free text on an append-only row.
- Settling money never requires a live profile.
- Live mode is refused until `PAYMENTS_LIVE_ALLOWED`. Going live is one-way, and test money pays for nothing real after it (ADR-0126).
- A desk booking falls due at its end (ADR-0129). A document renders when asked for, never "not ready" (ADR-0128).
- `src/` holds no fake-aware branch and never imports `test/mocks/fake-comgate/`; the terminal stays unconnected, so no copy promises one.
- Imported documents are the ones with neither payment nor refund, listed after the native pages (ADR-0162); their row is the native `.py-pay` row (deviation, no frame).

## Owner decisions (delegated, 2026-10-31)

- "Zadáno" is for gateway refunds only; cash, terminal and credit refunds read "Vráceno". "Moje platby" stays a row in Profil, no fourth tab. The credit refund mail reads "na váš kredit u {centre}". A write-off's "Poznámka" is dropped in W3: no mutable row holds it.
- For T7: no receipt mail on `payment_too_late`, only the refund mail. The chosen benefit cards must survive the gateway redirect (plan check).
- The live copy keeps refreshing, api and web together, with `COMGATE_*` set.

## Before go-live

- First contact with a real Comgate account, XC-23's review (S1), real wallets on real devices, hosting, accountant: see the first-live list in [open-questions.md](../open-questions.md) and the plan's "Owner handoffs".

## Dependencies

- [[customer-booking]], [[centre-administration]] (ADM-4), [[platform-foundation]]

## Open questions

- Design §16 and §17. Running items in [open-questions.md](../open-questions.md): "Money cards in progress (2026-10-31)", "Money cards, carried over (2026-11-01)".

## ADRs affecting this feature

- ADR-0091, ADR-0092, ADR-0093, ADR-0094, ADR-0095, ADR-0096, ADR-0097, ADR-0098, ADR-0125, ADR-0126, ADR-0128, ADR-0129, ADR-0131, ADR-0162; also ADR-0001, ADR-0005, ADR-0025, ADR-0028, ADR-0046, ADR-0052, ADR-0053, ADR-0055, ADR-0057, ADR-0060, ADR-0063, ADR-0064, ADR-0068, ADR-0069, ADR-0122.

## Seed data requirements

- `api/prisma/seed/ledger.seed.ts`, `billing.seed.ts`, `payments.seed.ts`; design §9.

## Regression specs

- `e2e/web/specs/payments-*.spec.ts`, `void-gateway.spec.ts`; helper `e2e/web/support/payments.ts`.

## Notes

- Done by owner decision, 2026-11-01, without a final clean run: ADR-0131 says what was and wasn't verified.
- ERD Choices 89–97; the `BillingDocument` row replaced; `Payment` no longer has `orderId`.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
