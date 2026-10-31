# Benefit cards

**Slug:** `benefit-cards`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-benefit-cards.md](../../docs/superpowers/plans/2026-10-31-benefit-cards.md)
**Design:** [2026-10-31-benefit-cards-design.md](../../docs/superpowers/specs/2026-10-31-benefit-cards-design.md) (API §4.1, seed §9, deviations D1–D7 and gap drawings G-B1–G-B13 §10)

## Spec refs

- §4.12 — Benefit cards (BEN), MultiSport in version 1
- Requirement IDs: `BEN-1`–`BEN-5`
- Out of scope for R1: `BEN-6` (P9, direct partner API integration)
- Related: `BKG-3`, `BKG-5`, `BKG-9`, `BKG-13`, `CAL-7`, `CHK-0`

## Mockup anchors

- [`screen-admin-benefit-cards`](../../docs/html/files/mockups.html#screen-admin-benefit-cards) — providers, play covered per card per activity, monthly report
- [`screen-booking-checkout`](../../docs/html/files/mockups.html#screen-booking-checkout) — choose MultiSport, number of cards, remainder
- [`screen-reception-check-in`](../../docs/html/files/mockups.html#screen-reception-check-in) — "N cards used" confirmation
- [`screen-reception-payment`](../../docs/html/files/mockups.html#screen-reception-payment) — remainder payable when fewer cards are shown
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- Cards never change order lines; coverage is settled only by check-in and reversed only by its undo.
- All coverage figures come from `card-coverage.ts` on the server.
- One provider per booking, one allocation at confirmation; a court owns its share afterwards.
- The use snapshots `minutesPerCard`; later coverage changes never touch it.
- Check-in `off` and benefit cards exclude each other (ADR-0083).
- No card numbers stored.
- A provider is turned off, never deleted (ERD Choice 76); none of the three models is soft-deleted.
- Whether the desk takes a remainder comes from the hold's answer, never from a quote with cards: a quote with nothing left says `pay_later` for a customer who must prepay too.
- "Kolik karet přinesete?" starts at 1; a customer who must prepay starts at the cards that cover the booking (owner delegated).

## Device handoffs

- As [[check-in]]: real camera and scanner at the desk. QE did not run this card at 768 and 1024 px.

## Dependencies

- [[customer-booking]], [[check-in]], [[pricing]], [[platform-foundation]]

## Open questions

- See "Closing notes for the P1 cards (2026-10-31)" in [open-questions.md](../open-questions.md); MultiSport partner API access stays in "Spec generation (2026-10-29)" in [open-questions-archive.md](../open-questions-archive.md).

## ADRs affecting this feature

- ADR-0081, ADR-0082, ADR-0083; also ADR-0014, ADR-0016, ADR-0038, ADR-0042, ADR-0047, ADR-0052, ADR-0053, ADR-0055, ADR-0072.

## Regression specs

- `e2e/web/specs/benefit-cards.spec.ts`; helper `e2e/web/support/benefit.ts`.

## Seed data requirements

- `api/prisma/seed/benefit-cards.seed.ts`, design §9. The second provider is "Firemní benefit" (owner renamed it; student prices live in the price grid, not here). Padel and Badminton get real lists from `seedCoveredSportsPricing`, in `npm run seed` only. C3 ends within 30 minutes of a seed, so the guide's "Karty k dořešení" count moves on.

## Notes

- `.gitignore` un-ignores `src/benefit-cards/coverage/`, which the root `coverage/` hid; jscpd's frozen `**/coverage/**` still skips it.
- A no-show's fee comes from the full price (BKG-13): the fee path has no benefit branch, so "2× MultiSport neověřeno" comes from the panel's `benefit`.
- On a phone the check-in sheet stays after "Odbavit" only when cards left something to pay.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
