# Centre look

**Slug:** `centre-look`
**Release:** R1 (P0)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.1 — Centre look (TEN)
- Requirement IDs: `TEN-1`–`TEN-6`
- Later phase within R1: `TEN-5` (P2, branded e-mails and PDF receipts from the same values)
- Related: `ADM-3` (look editor with live preview, in [[centre-administration]]), `XC-24`, `ARC-4`

## Mockup anchors

- [`screen-admin-look`](../../docs/html/files/mockups.html#screen-admin-look) — logo, brand colours, font pair, live preview, contrast check
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — centre's public page with its details (TEN-6)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /centre-context` — design values + public details for the requested address (served with the initial HTML, ARC-4)
- `GET /admin/look` / `PUT /admin/look` — logo, 2–3 brand colours, font pair id
- `POST /admin/look/logo` — logo upload
- `GET /fonts` — the curated self-hosted font pairs
- `GET /public/centre` / `PUT /admin/centre-details` — public details (TEN-6)

## Domain rules

- TEN-1 / ADR-0002 — components read only named design values, never a hardcoded colour, font or radius
- TEN-3 — contrast checked server-side; accent-contrast flips automatically; a colour failing WCAG AA is rejected with an explanation
- TEN-4 / ARC-4 — look in place before first paint; never a flash of another centre's or the default design
- XC-19 — centre-written text escaped; no custom JS or CSS in version 1
- XC-24 — visual checks on phone, tablet, desktop with at least two brandings

## Dependencies

- [[platform-foundation]] — centre resolution by address, tokens, base design

## Open questions

- **Custom-domain TLS and address-to-centre mapping**

## ADRs affecting this feature

- [ADR-0002 — One base design, no skin families in version 1](../decisions.md#adr-0002--one-base-design-no-skin-families-in-version-1)

## Seed data requirements

- "Sportcentrum Jih": logo SVG, accent `#0B6E4F` (dark green, white accent-contrast), secondary `#F2C14E`, font pair "Inter / Inter" — public home shows name, address Jižní 12, Brno, map pin, phone, e-mail, opening hours Po–Pá 7–22, So–Ne 8–22, 3 photos, terms and operating rules (TEN-2, TEN-6)
- "Sportcentrum Sever": accent `#F5D547` (light yellow) → accent-contrast resolves to dark text (TEN-3), different font pair — second branding for XC-24 checks
- An attempted accent `#FFFF66` (about 1.1:1 against the `canvas`, unusable as accent outline or link) → rejected with an explanation (TEN-3)
- Hard reload of `jih` after visiting `sever` shows no flash of `sever` or default colours (TEN-4)
- Seed users: one centre admin per centre (role model from [[accounts-sign-in]]); scaffold placeholder until then: `test-tech-admin`

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
