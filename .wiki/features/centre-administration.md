# Centre administration

**Slug:** `centre-administration`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit
**LOCKED plan:** [2026-10-31-centre-administration.md](../../docs/superpowers/plans/2026-10-31-centre-administration.md)
**Design:** [2026-10-31-centre-administration-design.md](../../docs/superpowers/specs/2026-10-31-centre-administration-design.md) (API §4, seed §9, deviations D1–D4 and gap drawings G-A1, G-A2 §10)

## Spec refs

- §4.16 — Centre administration (ADM)
- Requirement IDs: `ADM-1`, `ADM-5` (`ADM-2` shipped with [[accounts-sign-in]], `ADM-3` with [[centre-look]]). `ADM-4` (P2) runs on [[payments]] as its tasks P2-T1–T3, so this status does not cover it.
- Related: `XC-16`, `XC-26`, §2.2 permission matrix

## Mockup anchors

- [`screen-admin-resources`](../../docs/html/files/mockups.html#screen-admin-resources) — entry point of the admin area (ADM-1)
- [`screen-admin-staff`](../../docs/html/files/mockups.html#screen-admin-staff) — staff, roles, Refund and Export, 2FA reset (ADM-2, G-A2)
- [`screen-admin-audit-log`](../../docs/html/files/mockups.html#screen-admin-audit-log) — searchable staff actions (ADM-5, G-A1)
- [`screen-admin-company-payments`](../../docs/html/files/mockups.html#screen-admin-company-payments) — company, VAT, series, gateway (ADM-4, with payments)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## Binding invariants

- Staff entries hold no names or e-mails.
- Every staff mutation is declared in `AUDITED_WRITES` (`api/test/audit/audit-coverage.e2e-spec.ts`); the spec fails for a route with no decision and for a line whose route is gone. An audited entity extends `AUDIT_CATEGORIES`, `AuditActionEnum` and the `auditLog.action.*` keys in cs and en.
- The log has no write route besides its own export entry; the window is mandatory.
- Gateway secrets are never returned (ADM-4).
- A reset never touches a shared test user (plan P1); it uses a member the run invited itself.
- Old rows never stand under a new filter: a list change restarts by query key. A row id is an opaque string, since seeded entries hold negative ids.
- Filters and loaded pages live in the history entry's state, never the URL (XC-16).

## Device handoffs

- None native. QE did not run this card at 768 and 1024 px.

## Dependencies

- [[accounts-sign-in]], [[centre-look]], [[resources-opening-hours]], [[pricing]], [[customer-booking]], [[benefit-cards]], [[platform-foundation]]

## Open questions

- See "Closing notes for the P1 cards (2026-10-31)" in [open-questions.md](../open-questions.md).

## ADRs affecting this feature

- ADR-0078, ADR-0079, ADR-0080; also ADR-0006, ADR-0016, ADR-0017, ADR-0028, ADR-0060, ADR-0061, ADR-0062, ADR-0063, ADR-0138.

## Regression specs

- `e2e/web/specs/centre-administration.spec.ts`, `e2e/web/specs/staff.spec.ts`, `e2e/web/specs/staff-phone-nav.spec.ts`.

## Seed data requirements

- `api/prisma/seed/audit-log.seed.ts`, design §9. Company, series and payment-method lines moved to [[payments]]. Jakub Bývalý has no realm user, on purpose.

## Notes

- From `md` up the staff sidebar collapses to a 72 px icon rail, a per-device choice; an item grows over the page (`RailGrow`) instead of a tooltip, and sign-out sits behind the profile button's menu in every sidebar shell (owner; no frame draws these; plan notes).
- From accounts-sign-in: the binding note on staff audit entries is closed by T1 (ADR-0078).
- The customer filter's budget is met in the query with no index: under forced RLS the planner ignores an expression index on the values, because `->>` is not leakproof. A stored generated column is the next step if real volumes slow it (plan, "QE fix notes").
- A failure after the OTP deletion answers 503 with no audit entry and the OTP stays deleted; an immediate retry finishes the job, so the dialog says so instead of the drawn "Nic se nezměnilo".
- Phone staff navigation below `sm` is a menu button opening the sidebar's links in the phone sheet (owner); no phone navigation is drawn anywhere, so its icon and "Menu" title are new.
- Autosave status takes no layout space (owner; design-language §6, `screen-component-field-save`).
- "Zrušit" stays the shared paper button in every dialog (owner), though the mockups draw both forms.
- The audit log pages with the numbered pager (owner, 2026-11-01). The page lives in the history entry with the filters, not in the URL: a page number without its filter would open a different list.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
