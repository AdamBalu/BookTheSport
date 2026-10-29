# Accounts and sign-in

**Slug:** `accounts-sign-in`
**Release:** R1 (P1)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.2 — Accounts and sign-in (AUTH); §2 — roles and permission matrix
- Requirement IDs: `AUTH-1`, `AUTH-2`, `AUTH-4` (P0), `AUTH-5`, `AUTH-6` (P1, optional — Google/Apple not required for version 1)
- Related: `XC-15` (staff 2FA), `ADM-2` (staff management, in [[centre-administration]])
- Out of scope for R1: `AUTH-3` (P4, family members) — readiness only, via `XC-25` (people separate from accounts)

## Mockup anchors

- [`screen-sign-in`](../../docs/html/files/mockups.html#screen-sign-in) — customer sign-in / sign-up
- [`screen-account-profile`](../../docs/html/files/mockups.html#screen-account-profile) — name, e-mail, phone, language
- [`screen-admin-staff`](../../docs/html/files/mockups.html#screen-admin-staff) — staff accounts and roles
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /me` — identity, centre profile, roles and permissions for the current centre
- `PATCH /me/profile` — name, phone, language
- `POST /customers/walk-in` — reception creates a profile with name + phone (AUTH-5)
- `POST /me/claim` — link a walk-in profile on sign-up by phone or e-mail (AUTH-5)
- `GET /admin/staff`, `POST /admin/staff` — staff accounts with 2FA enforced (AUTH-4)

## Domain rules

- AUTH-1 — one login across centres, one customer profile per centre
- AUTH-2 — date of birth and address asked only when a feature needs them (XC-14)
- AUTH-4 / XC-15 — staff always sign in with two factors; first centre admin created by the platform admin
- §2.2 — Refund and Export are grantable permissions separate from roles
- XC-3 — a customer sees only their own records

## Dependencies

- [[platform-foundation]] — Keycloak realm, tenancy, ownership checks

## Open questions

- **Keycloak tenant model.**

## ADRs affecting this feature

- [ADR-0001 — Stack lock: agent-stack default stacks](../decisions.md#adr-0001--stack-lock-agent-stack-default-stacks) — Keycloak; placeholder roles `USER`, `TECH_ADMIN`, `PRODUCTS_ADMIN` are replaced here
- [ADR-0003 — Staff authorisation lives in the api database](../decisions.md#adr-0003--staff-authorisation-lives-in-the-api-database)
- [ADR-0008 — Profiles are claimed automatically only by a verified e-mail](../decisions.md#adr-0008--profiles-are-claimed-automatically-only-by-a-verified-e-mail) — AUTH-5

## Seed data requirements

- This card introduces the real role model (customer, reception, centre admin, platform admin) replacing the scaffold's `test-user` / `test-tech-admin` / `test-products-admin`; proposed users (password = username): `test-customer`, `test-reception`, `test-centre-admin`, `test-platform-admin`, plus `test-reception-refund` (reception with Refund + Export permissions, §2.2)
- `test-customer` has profiles at both "Sportcentrum Jih" and "Sportcentrum Sever" with different phone numbers; each centre sees only its own profile (AUTH-1)
- `test-reception` assigned to "Sportcentrum Jih" only → any `sever` staff endpoint answers 404 (XC-3)
- Staff users have TOTP configured in the realm; sign-in without the second factor fails (AUTH-4, XC-15)
- A walk-in profile "Petr Novák, +420 777 123 456" without e-mail at Jih; signing up with that phone claims it and keeps its 2 past bookings (AUTH-5)
- A customer with no date of birth or address stored (AUTH-2)

## Notes

- From platform-foundation: remove the sample `demo` module and the placeholder roles here; the staff guard (ADR-0003) reads `StaffMember` through `TenantDb.run` (ADR-0010). A customer's language choice should be stored (the web reads `bts-language`).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
