# Platform administration

**Slug:** `platform-administration`
**Release:** R1 (P0)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.17 — Platform administration (PLT)
- Requirement IDs: `PLT-1` (P0), `PLT-2`, `PLT-3` (P1)
- Cross-cutting owned here: `XC-20` (support access to customer data, granted and logged), `XC-6` (single-centre export / restore)
- Out of scope for R1: `PLT-4` (P9, onboarding wizard and service billing; imports from other systems moved to XC-27, see ADR-0007)

## Mockup anchors

- [`screen-platform-centres`](../../docs/html/files/mockups.html#screen-platform-centres) — centres list, create, suspend, export / restore
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /platform/centres`, `POST /platform/centres` — name, address, domain, first admin, currency, language, timezone (PLT-1)
- `POST /platform/centres/:id/suspend`, `…/reactivate` (PLT-2)
- `POST /platform/centres/:id/export`, `POST /platform/centres/:id/restore` (PLT-3, XC-6)
- `POST /admin/support-grants` — centre admin grants time-limited support access (XC-20)

## Domain rules

- XC-1 — a new centre is data, never a new installation
- XC-20 — platform admin sees configuration only; customer data only through a time-limited, logged grant
- XC-6 / NFR-10 — export and restore one centre without touching others
- PLT-2 — a suspended centre's public pages and api answer as unavailable; data kept
- AUTH-4 — the platform admin creates the first centre admin, with 2FA

## Dependencies

- [[platform-foundation]] — tenancy, address mapping, RLS
- [[accounts-sign-in]] — first centre admin (AUTH-4)

## Open questions

- **Keycloak tenant model.**
- **Custom-domain TLS and address-to-centre mapping**
- **GDPR processing contract template**

## ADRs affecting this feature

- [ADR-0001 — Stack lock: agent-stack default stacks](../decisions.md#adr-0001--stack-lock-agent-stack-default-stacks) — Keycloak realm `bookthesport` holds every centre's staff

## Seed data requirements

- Centres: "Sportcentrum Jih" (active, subdomain `jih`), "Sportcentrum Sever" (active, custom domain `rezervace.sever.test`), "Sportcentrum Západ" (suspended) → Západ public page answers unavailable (PLT-1, PLT-2)
- Export Jih and restore it into an empty database; Sever's rows untouched and counts identical (PLT-3, XC-6)
- `test-platform-admin` opening a Jih customer without a grant → 404; with a 2-hour grant from Jih's centre admin → allowed and logged; after expiry → 404 again (XC-20)
- Create centre "Testovací centrum" with first admin e-mail → admin invited with 2FA required (PLT-1, AUTH-4)
- Seed users: `platform-admin`, `centre-admin` at Jih; role model from [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
