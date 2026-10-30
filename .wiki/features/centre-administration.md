# Centre administration

**Slug:** `centre-administration`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.16 — Centre administration (ADM)
- Requirement IDs: `ADM-1`, `ADM-5` (`ADM-2` staff management shipped with [[accounts-sign-in]], `ADM-3` look and public details with [[centre-look]]); later phase within R1: `ADM-4` (P2)
- Related: `XC-26` (effective-dated changes, audited old/new values), §2.2 permission matrix

## Mockup anchors

- [`screen-admin-resources`](../../docs/html/files/mockups.html#screen-admin-resources) — entry point of the admin area (ADM-1 index of activities, resources, rules)
- [`screen-admin-staff`](../../docs/html/files/mockups.html#screen-admin-staff) — staff, roles, Refund and Export permissions (ADM-2)
- [`screen-admin-audit-log`](../../docs/html/files/mockups.html#screen-admin-audit-log) — searchable staff actions (ADM-5)
- [`screen-admin-company-payments`](../../docs/html/files/mockups.html#screen-admin-company-payments) — company details, VAT, invoice series, gateway (ADM-4)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /admin/staff`, `POST /admin/staff`, `PATCH /admin/staff/:id` — roles and permissions (ADM-2)
- `GET /admin/audit-log?actor=&entity=&from=&to=` (ADM-5)
- `GET /admin/company`, `PUT /admin/company` — company details, VAT, invoice series (ADM-4)
- `PUT /admin/payment-gateway` — gateway credentials, stored encrypted (ADM-4, XC-18)
- `PUT /admin/activities/:id/payment-methods` (ADM-1, BKG-3)

## Domain rules

- ADM-1 — one admin area over the settings of [[resources-opening-hours]], [[pricing]], [[customer-booking]], [[benefit-cards]]
- ADM-5 — bookings, money, customers and settings changes logged with who, when, old and new values (XC-26)
- §2.2 — only the centre admin manages staff; Refund and Export grantable to reception
- XC-15 — staff accounts always two-factor
- XC-18 — gateway credentials encrypted and replaceable, never returned in clear

## Dependencies

- [[accounts-sign-in]] — staff accounts and roles
- [[centre-look]] — look editor (ADM-3)
- [[resources-opening-hours]], [[pricing]], [[customer-booking]], [[benefit-cards]] — the settings it administers
- [[platform-foundation]] — audit, secrets

## Open questions

- **VAT:**
- **Hosting and the secret store per environment**

## ADRs affecting this feature

- None.

## Seed data requirements

- Jih staff: 1 centre admin, 3 reception (one with Refund + Export), 1 deactivated reception (ADM-2)
- Audit log with 40 entries over 7 days: price list change 300 → 350 CZK (old/new values), a refund, a customer card view, a staff role change (ADM-5, XC-26)
- Company "Sportcentrum Jih s.r.o.", IČO 87654321, VAT payer 21 %, invoice series `JIH-{YYYY}-{NNNNNN}` (ADM-4)
- Squash payment methods: card, credit, pass, MultiSport; Beach volejbal: card only (ADM-1, BKG-3)
- Seed users: `centre-admin`, `reception`, `reception-refund`; role model from [[accounts-sign-in]]

## Notes

- From accounts-sign-in: staff invite, role, permission and deactivation writes must emit AuditLogEntry once ADM-5 lands (binding).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
