# Resources and opening hours

**Slug:** `resources-opening-hours`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.3 — Resources and opening hours (RES)
- Requirement IDs: `RES-1`–`RES-5`, `RES-7`, `RES-8`; the admin half of `BKG-14` (default pick mode and the mode switches per activity); `XC-26` and `XC-27` for the catalogue entities
- Out of scope for R1: `RES-6` (P4, combined / split resources)
- Moved: RES-7 bookings, flags and e-mails to [[customer-booking]], [[reception-calendar]] and [[notifications]]; the RES-8 surface filter and attribute icons to [[customer-booking]] and [[reception-calendar]]; the public home's activity cards to [[customer-booking]]; per-activity court prices to [[pricing]]

## Mockup anchors

- [`screen-admin-resources`](../../docs/html/files/mockups.html#screen-admin-resources) — sports, courts, granularity, pick modes, add-ons; gap states G1–G5
- [`screen-admin-opening-hours`](../../docs/html/files/mockups.html#screen-admin-opening-hours) — weekly schedule versions, exceptions, closures; gap states G6–G9
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — the opening-hours card
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Plan

- Design: [../../docs/superpowers/specs/2026-10-30-resources-opening-hours-design.md](../../docs/superpowers/specs/2026-10-30-resources-opening-hours-design.md)
- LOCKED plan with implementation notes: [../../docs/superpowers/plans/2026-10-30-resources-opening-hours.md](../../docs/superpowers/plans/2026-10-30-resources-opening-hours.md)
- Regression specs: `e2e/web/specs/admin-resources.spec.ts`, `e2e/web/specs/admin-opening-hours.spec.ts`, `e2e/web/specs/public-opening-hours.spec.ts`

## ADRs

- ADR-0036 catalogue changes: schedule versions, archive, immutable past · ADR-0037 centre-local configuration, instant events · ADR-0038 closures never cancel; impact through the `CLOSURE_IMPACT` port · ADR-0039 one availability resolver · ADR-0040 per-centre catalogue write lock · ADR-0041 soft-deleted models are queried explicitly · ADR-0042 constraint violations are mapped by the model written
- Applies ADR-0006 (XC-26) and ADR-0028 (audit log)

## Binding invariants

- A closure never cancels, moves or re-statuses a booking; its impact goes only through `CLOSURE_IMPACT`, in the closure's own transaction.
- Past configuration is immutable: schedule versions before today, exceptions ended before today, ended closures. Activities, resources and add-ons are archived, never deleted.
- Only `api/src/catalogue/availability/local-time.ts` converts local time to instants; the web never builds an instant.
- `AvailabilityService.resolve` is the only computation of open and bookable resource time; the resolver stays pure and never reads bookings.
- Outside `src/catalogue` only the module, `availability.service` / `availability.types` and the closure-impact port / module are imported (depcruise `catalogue-public-surface`).
- Every catalogue and hours write takes `CatalogueScope.lock()` first; every mutation writes exactly one audit entry, none for a no-op.
- Soft-deleted models are read with an explicit `deletedAt: null`, never through an `include`.
- Catalogue reads need reception, writes centre admin; `GET /opening-hours/public` is the only public route.

## Notes

- Strict deviations, recorded in the plan notes: D1 the add-ons caption reads only "Bez skladové evidence." until BKG-3 · D2 the sport caption follows one rule (courts, then season or slot) · D3 the court caption adds Krytý / osvětlení / celoročně in the "·" sequence · D4 per-hour add-ons append " · za hodinu" · D5 the exceptions list includes court exceptions, scope in the caption · D6 switching sport, scope or version (and archiving a sport) with unsaved edits asks "Zahodit neuložené změny?" · D7 the public card's closed states reuse the drawn "Zavřeno" badge · D8 the holiday caption drops the pricing promise until PRC-2.
- The G6 composition ("Platí od" in the weekly card header) is the opening-hours main state. Rename and restore are built from the nearest drawn dialogs (open question).
- RES-7 ships up to the port: the default binding answers 0, so the impact banner stays hidden until customer-booking rebinds `CLOSURE_IMPACT`.
- Seed (design §9): jih with Squash, Badminton, Padel, Tenis, Beach volejbal (season 1. 5.–30. 9.) and Nohejbal, the multi-purpose Hřiště (Tenis and Nohejbal), add-ons, Po–Pá 7–22 / So–Ne 8–22, holidays 8–20, 1. 1. 2027 closed, and the Squash Kurt 4 closure next Wednesday 15–18 "Oprava podlahy"; sever "Tennis" for the foreign-centre 404 checks.
- Seed lines reassigned: the two bookings under the closure (e-mails; the flag) to customer-booking and reception-calendar; the visible surface filter to customer-booking; Hřiště's per-activity prices to pricing.
- Open questions: see open-questions.md, "Resources and opening hours (2026-10-30)".

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
