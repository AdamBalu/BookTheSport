# Pricing

**Slug:** `pricing`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.4 — Pricing (PRC)
- Requirement IDs: `PRC-1`–`PRC-10`; `XC-8`, `XC-26`; the reserved discount stage of `XC-25`
- Out of scope for R1: `PRC-11` (P4, group price excluded for recurring bookings)
- Moved: the `PRC-7` booking snapshot to [[customer-booking]] (the engine's result is the snapshot contract; verified there)

## Mockup anchors

- [`screen-admin-price-lists`](../../docs/html/files/mockups.html#screen-admin-price-lists) — Ceníky: price grid, surcharges, preview; gap states G1–G8
- [`screen-admin-customer-groups`](../../docs/html/files/mockups.html#screen-admin-customer-groups) — Skupiny zákazníků: groups, validity, join rules; gap states G9–G10
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Plan

- Design: [../../docs/superpowers/specs/2026-10-30-pricing-design.md](../../docs/superpowers/specs/2026-10-30-pricing-design.md); its "surcharge weekdays non-empty" (§2.4, §3, §6.2) is superseded by ADR-0048 and ERD Choice 42
- LOCKED plan with implementation notes: [../../docs/superpowers/plans/2026-10-30-pricing.md](../../docs/superpowers/plans/2026-10-30-pricing.md)
- Regression specs: `e2e/web/specs/admin-customer-groups.spec.ts`, `e2e/web/specs/pricing-api.spec.ts`, `e2e/web/specs/admin-price-lists.spec.ts` (helpers in `e2e/web/support/pricing.ts`)
- QE verified PRC-1–PRC-6, PRC-8–PRC-10, XC-3, XC-8 and XC-26; PRC-7 is verified with customer-booking.
- Seed: design §8 (`api/prisma/seed/pricing.seed.ts`).

## ADRs

- ADR-0043 one pure pricing engine · ADR-0044 price lists are drafts, then immutable; a successor covers the rest · ADR-0045 customer groups and copied validity · ADR-0046 rounding and VAT · ADR-0047 one configuration write lock · ADR-0048 a surcharge's holiday flag adds
- Applies ADR-0006 (XC-26), ADR-0028 (audit log), ADR-0037 (local time), ADR-0042 (constraint mapping)

## Binding invariants

- Every price comes from `quote()` through `PricingQuoteService`; the engine stays pure (depcruise `pricing-engine-pure`, `pricing-public-surface`). Customer-booking re-quotes at confirmation and compares with the fingerprint it stored itself; a client-sent price or fingerprint is never trusted, and the resource and times are checked separately.
- The lowest price over the default group and the groups valid on the date of play wins; an empty cell = the default price; no default price → unpriced.
- Published lists are immutable; a successor keeps the filters and ends no earlier than its predecessor (409 `PRICE_LIST_SUPERSEDED`). Lists and groups are archived, never deleted.
- A surcharge's "Svátky" adds holidays to its weekdays and never excludes them; price rows replace on a holiday.
- `defaultValidUntil` is the one validity implementation; every granting card (customers, student status, passes, import) calls it. A membership's `revokedAt` is written as now, never in the future (the overlap exclusion frees its dates at once).
- Binding for customers: a grant into a group whose `until_date` rule has passed is refused with a clear 4xx, never the CHECK's 500.
- Every pricing write takes `ConfigScope.lock()` before its first lookup; every mutation writes exactly one audit entry, none for a no-op.
- `ErrorDto.details` is positional `string[]`; each code's positions are documented in `api/src/common/dto/error.dto.ts`.
- Net = gross − VAT of the `vatBreakdown` row, never rounded on its own (payments, receipts).

## Notes

- ADR-0137: a read asking for a price answers 200 with `priced: false`, and `PricingQuoteService.orUnpriced` is the only bridge. Pricing design §4, §5 are stale on this.
- Strict deviations, recorded in the plan notes: D1–D8 as designed; the surcharge caption reads "Po–Ne 19:00–22:00", not the drawn "Po–Ne od 19:00", because "od" would imply "until close" (accepted); the surcharge dialog's holiday caption (not drawn); dialog footers follow the shared `AppDialog` because the mockup's footers are inconsistent (open question for design); the nav icon is the drawn `#i-student`.
- Orchestrator decisions (T7): an archived, ended or superseded published list is read-only, with a note and a link to its successor or draft; "Vycházet z" across price units copies amounts unchanged and warns.
- The default group is created with every centre and re-created by the list route's safety net; the seed and tests find it by `joinRule = automatic`, never by id.
- Accepted edge: a `per_booking` surcharge carried by two lists is charged once per list a booking crosses (none is seeded).
- QE gaps: G8 "no activities" is verified by a component test only; the phone layout of Ceníky was not exercised; the overlap-conflict recompute becomes reachable only once customers grants memberships.
- Open questions: see open-questions.md, "Pricing (2026-10-30)".

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
