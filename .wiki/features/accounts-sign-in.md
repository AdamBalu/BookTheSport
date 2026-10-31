# Accounts and sign-in

**Slug:** `accounts-sign-in`
**Release:** R1 (P1)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.2 — Accounts and sign-in (AUTH); §2 — roles and permission matrix
- Requirement IDs: `AUTH-1`, `AUTH-2`, `AUTH-4` (P0), `AUTH-5`, `AUTH-6` (P1, optional — Google/Apple not required for version 1), `ADM-2` (staff management, moved here from [[centre-administration]])
- Related: `XC-15` (staff 2FA)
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

- See "Accounts and sign-in (2026-10-29)" in open-questions.md (production realm, lost authenticator, staff role revocation).

## ADRs affecting this feature

- [ADR-0001 — Stack lock: agent-stack default stacks](../decisions-archive.md#adr-0001--stack-lock-agent-stack-default-stacks) — Keycloak; placeholder roles `USER`, `TECH_ADMIN`, `PRODUCTS_ADMIN` are replaced here
- [ADR-0003 — Staff authorisation lives in the api database](../decisions-archive.md#adr-0003--staff-authorisation-lives-in-the-api-database)
- [ADR-0008 — Profiles are claimed automatically only by a verified e-mail](../decisions-archive.md#adr-0008--profiles-are-claimed-automatically-only-by-a-verified-e-mail) — AUTH-5
- [ADR-0016 — Declarative access with one global AccessGuard](../decisions-archive.md#adr-0016--declarative-access-with-one-global-accessguard)
- [ADR-0017 — Staff two-factor sign-in and invitations through Keycloak](../decisions-archive.md#adr-0017--staff-two-factor-sign-in-and-invitations-through-keycloak)
- [ADR-0018 — Platform identity rows written through a SECURITY DEFINER function](../decisions-archive.md#adr-0018--platform-identity-rows-written-through-a-security-definer-function)
- [ADR-0019 — Sign-up in two steps; Keycloak sign-in pages in the base design](../decisions-archive.md#adr-0019--sign-up-in-two-steps-keycloak-sign-in-pages-in-the-base-design)
- [ADR-0020 — Dev stack for sign-in](../decisions-archive.md#adr-0020--dev-stack-for-sign-in)
- [ADR-0021 — Routes with manual tenant transactions](../decisions-archive.md#adr-0021--routes-with-manual-tenant-transactions)
- [ADR-0022 — Paginated responses are named per resource](../decisions-archive.md#adr-0022--paginated-responses-are-named-per-resource)
- [ADR-0023 — Staff invitations reveal nothing across centres](../decisions-archive.md#adr-0023--staff-invitations-reveal-nothing-across-centres)

## Seed data requirements

- Seven Keycloak test users with fixed ids and their database rows (`api/prisma/seed/identities.seed.ts`; table in dev-environment.md)
- `test-customer` has profiles at Jih and Sever with different phones; each centre sees only its own (AUTH-1)
- `test-reception` at Jih only → any `sever` staff route answers 404 (XC-3); staff sign in only with OTP (AUTH-4, XC-15)
- Desk profile "Klára Dvořáková" for `test-claimer` (verified e-mail claim) and walk-in "Petr Novák, +420 777 123 456" (a sign-up with that phone gets only a hint — ADR-0008) (AUTH-5)
- No customer has a date of birth or address (AUTH-2)

## Notes

- Binding (owner, 2026-10-31): the authenticator code is six painted cells, 3-3, over one real input (`screen-sign-in`, block `sign-in-code`). `login-otp` focuses on load and submits on the sixth digit, and shows its button only when a submit hangs about 2 s or the field was filled without an input event. `login-config-totp` keeps its button and takes focus only after a wrong code, because the device name follows the code and the QR comes before it.
- Done 2026-10-29. [plan](../../docs/superpowers/plans/2026-10-29-accounts-sign-in.md); [design](../../docs/superpowers/specs/2026-10-29-accounts-sign-in-design.md). Regression specs `e2e/web/specs/accounts-sign-in.spec.ts` and `e2e/web/specs/staff.spec.ts` (AUTH-1, AUTH-2, AUTH-4, AUTH-5, ADM-2, XC-3, XC-15, GDPR-3, NFR-7, §2.2), green on the real stack.
- Binding: every route declares access (ADR-0016); staff never need a customer profile (reception lands on `/admin`); claims only by verified e-mail; Keycloak pages carry no centre branding until centre-look.
- From platform-foundation: remove the sample `demo` module and the placeholder roles here; the staff guard (ADR-0003) reads `StaffMember` through `TenantDb.run` (ADR-0010). A customer's language choice should be stored (the web reads `bts-language`).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
