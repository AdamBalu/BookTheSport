# Passes, memberships and vouchers

**Slug:** `passes-memberships-vouchers`
**Release:** R1 (P3)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-passes-memberships-vouchers.md](../../docs/superpowers/plans/2026-10-31-passes-memberships-vouchers.md)
**Design:** [2026-10-31-passes-memberships-vouchers-design.md](../../docs/superpowers/specs/2026-10-31-passes-memberships-vouchers-design.md) (API §7, seed §12, deviations D1–D7 and gap drawings G-V1–G-V14 §13, calls §17, accountant and lawyer §19)
**Risk:** high for api tasks on money, permissions, personal data and migrations; medium for V2 and the web tasks

## Spec refs

- §4.11 — Passes, memberships and vouchers (PAS, MEM, VOU)
- Requirement IDs: `PAS-1`–`PAS-3`, `MEM-1`, `MEM-2`, `VOU-1`–`VOU-3`
- Related: `XC-10`, `XC-26`, `XC-27`, `PRC-3`, `BKG-3`, `CUS-2`, `CUS-3`
- `PAS-2` amendment (after P3): with Rezervace off, every service of a pass is drawn at the desk ([centre modules design §6](../../docs/superpowers/specs/2026-11-02-centre-modules-design.md), `CHK-5`, ADR-0148)
- Later than R1: automatic membership renewal with a stored card (MEM-2 follow-up); family members using a pass (PAS-3, P4)

## Mockup anchors

- [`screen-account-passes`](../../docs/html/files/mockups.html#screen-account-passes) — passes, membership, vouchers with what is left
- [`screen-admin-products`](../../docs/html/files/mockups.html#screen-admin-products) — pass, membership, voucher and discount-code definitions
- [`screen-voucher-pdf`](../../docs/html/files/mockups.html#screen-voucher-pdf), [`screen-email-membership`](../../docs/html/files/mockups.html#screen-email-membership) — G-V13, G-V14
- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout), [`screen-reception-customer-card`](../../docs/html/files/mockups.html#screen-reception-customer-card), [`screen-reception-payment`](../../docs/html/files/mockups.html#screen-reception-payment)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- Remaining uses and remaining value are sums of entries, and never go past zero.
- A holding is unique per order line; fulfilment never posts twice and never without its order.
- A voucher's code exists only in its PDF; it never reaches a column, log, audit value, snapshot or export.
- Every route taking a code goes through the gate; failures commit on their own.
- Nothing is posted for a tender before the money arrives; a live gateway payment reserves by columns only.
- A reversal reads the booking's entries.
- `RefundsService` never sees pass money; voucher money returns to the voucher, or to credit if expired, never as cash.
- Sold items keep their terms; products archive. Archiving stops new sales and online bookings, never the use of value already sold: `usedThroughBooking` decides for every draw path (ADR-0160).
- A pass's refundable value is what its paid, unplayed uses are worth; goodwill carries none, and a played court's use never turns into money.
- A draw on a court goes by the date of play (ADR-0130).
- A customer sees products only where the centre has them (`CentreContextDto.offers`); their own holdings stay visible whatever it says.
- Import step landed (V12, the data-migration plan's I16). An imported holding ends with a void, never a refund: `POST /reception/{passes,vouchers,memberships}/:id/void/imported` (ADR-0154); imported vouchers are listed under the customers list (G-V15). Voucher hashes are keyed (ADR-0155).
- A group row is managed by a membership when `membership_id` is set.

## Decisions recorded

- Design §17 calls 1, 3, 4, 5, 6 are domain rules here; §17 as a whole is the architect's, overrulable. Deviation (owner): `screen-account-passes` reads "Uplatníte na recepci." under a service not booked online.
- A hold already enforced the horizon for every customer, so §15 case 1 was wrong and V4 added no check.
- Membership mail copy: "{name} končí {date}" (DV1), because the seed names the product "Členství roční"; V11 follows the drawing unless the owner reverses it.

## Before go-live

- Accountant §19.1, A1–A9. Lawyer §19.2, L1–L7. Hosting: the `products-work` entry; encrypting voucher PDFs at rest before go-live. XC-23's review gains voucher codes, the gate and the void routes.

## Dependencies

- [[payments]], [[pricing]], [[credit]], [[platform-foundation]]

## Open questions

- Design §19. Running items in [open-questions.md](../open-questions.md): "Money cards in progress (2026-10-31)", "Money cards, carried over (2026-11-01)".

## ADRs affecting this feature

- ADR-0105, ADR-0106, ADR-0107, ADR-0108, ADR-0109, ADR-0110, ADR-0111, ADR-0126, ADR-0130, ADR-0131, ADR-0148, ADR-0154, ADR-0155, ADR-0160; also ADR-0005, ADR-0010, ADR-0034, ADR-0046, ADR-0057, ADR-0060, ADR-0064, ADR-0091, ADR-0094.

## Seed data requirements

- `api/prisma/seed/products.seed.ts`, design §12.

## Regression specs

- `e2e/web/specs/customer-passes.spec.ts`, `desk-passes.spec.ts`, `checkout-tenders.spec.ts`, `admin-products.spec.ts`, `product-start-date.spec.ts`, `void-gateway.spec.ts`.

## Notes

- Done by owner decision, 2026-11-01, without a final clean run, a requirement walk or a review of the start date: ADR-0131 says what was and wasn't verified.
- The ERD's `CodeAttempt`, `Product.validityDays`, `ProductStatus.draft` and `PassUse.actorAccountId` are replaced as design §6.3.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
