# Customer data (GDPR)

**Slug:** `customer-data-gdpr`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.15 — Customer data (GDPR)
- Requirement IDs: `GDPR-1`–`GDPR-4`
- Cross-cutting: `XC-14` (keep only what is needed), `XC-16` (staff views and exports logged), `XC-17` (deletion on time, processing contract)
- Related: §2.2 Export permission, `NFR-11`

## Mockup anchors

- [`screen-account-profile`](../../docs/html/files/mockups.html#screen-account-profile) — download my data, delete account (this centre / everywhere), consents
- [`screen-admin-customers`](../../docs/html/files/mockups.html#screen-admin-customers) — staff export with the Export permission
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `POST /me/data-export` — the customer's copy (GDPR-1)
- `DELETE /me/profile` — delete this centre's profile; `DELETE /me/account?everywhere=true` (GDPR-1, GDPR-4)
- `POST /admin/customers/export` — requires Export; logged (XC-16)
- `PUT /admin/settings/retention` — inactivity period (default 3 years) (GDPR-2)
- Scheduled anonymisation job (GDPR-2)

## Domain rules

- GDPR-1 — deletion keeps what the law requires (accounting records), anonymises the rest
- GDPR-4 — deletion per centre; shared login removed when no profile is left or on "delete everywhere"
- GDPR-3 — terms and privacy notice at sign-up; marketing consent separate and optional
- XC-16 — every staff view and export of personal data logged
- XC-3 — exports never include another centre's data

## Dependencies

- [[customers]] — customer profiles, view logging
- [[accounts-sign-in]] — shared login vs centre profile
- [[platform-foundation]] — tenancy, audit

## Open questions

- **GDPR processing contract template**

## ADRs affecting this feature

- None.

## Seed data requirements

- `test-customer` with profiles at Jih and Sever: deleting the Jih profile keeps the login and the Sever profile; Jih receipts kept with anonymised name (GDPR-1, GDPR-4)
- A customer with only a Jih profile choosing "delete everywhere" → login removed (GDPR-4)
- "Karel Starý" last active 3 years 1 month ago → anonymised by the job; one active 2 years 11 months ago → untouched (GDPR-2)
- A customer with marketing consent off and one with it on (GDPR-3)
- Customer export by `reception` without Export → refused; by `reception-refund` (Export granted) → logged (XC-16)
- Seed users: `customer`, `reception`, `reception-refund`, `centre-admin`; role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
