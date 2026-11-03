# Centre look

**Slug:** `centre-look`
**Release:** R1 (P0)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.1 — Centre look (TEN)
- Requirement IDs: `TEN-1`–`TEN-6`
- Later phase within R1: `TEN-5` (P2, branded e-mails and PDF receipts from the same values)
- Also delivered here: `ADM-3` (look editor with live preview, public details editor)
- Related: `XC-19`, `XC-24`, `XC-26`, `ARC-4`

## Mockup anchors

- [`screen-admin-look`](../../docs/html/files/mockups.html#screen-admin-look) — logo, brand colours, font pair, live preview, contrast check
- [`screen-admin-centre-details`](../../docs/html/files/mockups.html#screen-admin-centre-details) — public details, photos, texts (ADM-3, TEN-6)
- [`screen-public-text`](../../docs/html/files/mockups.html#screen-public-text) — terms, rules, privacy pages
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

- [ADR-0024 — The centre palette is derived on the api](../decisions-archive.md#adr-0024--the-centre-palette-is-derived-on-the-api)
- [ADR-0025 — Documents and image uploads](../decisions-archive.md#adr-0025--documents-and-image-uploads)
- [ADR-0026 — Curated font pairs](../decisions-archive.md#adr-0026--curated-font-pairs)
- [ADR-0027 — The centre look on the Keycloak pages](../decisions-archive.md#adr-0027--the-centre-look-on-the-keycloak-pages)
- [ADR-0028 — Audit log](../decisions-archive.md#adr-0028--audit-log)
- [ADR-0029 — Maps without third-party embeds](../decisions-archive.md#adr-0029--maps-without-third-party-embeds)
- [ADR-0002 — One base design, no skin families in version 1](../decisions-archive.md#adr-0002--one-base-design-no-skin-families-in-version-1)
- ADR-0163 — one icon, one meaning across the base design; the meaning map is `docs/design-language.md` §6

## Seed data requirements

- Jih: accent #0F7C6E (the base, so jih proves the base palette verbatim), secondary #F2C14E, Manrope, a logo and 3 photos, address Jižní 1234/5, 639 00 Brno, phone and e-mail, terms/rules/privacy texts at terms version 1 (`api/prisma/seed/site.seed.ts`)
- Sever: accent #F5D547 (dark text, olive accentInk), secondary #1D4ED8, Outfit · Inter, no logo, address and phone only — second branding for XC-24
- Skript: tagline `</script><img src=x onerror=alert(1)>` for XC-19
- `#D9534F` is the rejected-colour example (suggestion #DD5652); `#FFFF66` is accepted
- `test-sever-admin` (sever centre admin, TOTP) for the second centre and cross-centre 404s
- Opening hours belong to [[resources-opening-hours]]

## Notes

- Done 2026-10-30. [plan](../../docs/superpowers/plans/2026-10-29-centre-look.md); [design](../../docs/superpowers/specs/2026-10-29-centre-look-design.md). Regression spec `e2e/web/specs/centre-look.spec.ts` (TEN-1, TEN-2, TEN-3, TEN-4, TEN-6, ADM-3, XC-19, XC-24, Keycloak branding), green on the real stack.
- Binding: the api is the only colour-contrast implementation (ADR-0024); centre text is data (patterns.md); every config write is audited (ADR-0028). The public home's activity cards and opening-hours card arrive with [[resources-opening-hours]] and [[customer-booking]]; until then its details row has two columns.
- The public home fits any number of activities; the rule is on [[customer-booking]] and in the plan's notes (owner, 2026-10-31).
- The Keycloak code pages (six cells, `screen-sign-in`) carry the look through `centre-look.js`; the rule is on [[accounts-sign-in]].
- Binding (owner, 2026-11-01): the sign-in pages read the mode chosen in the app. `useAuthActions` sends `bts_color_mode` on the authorization URL and `centre-look.js` keeps it in sessionStorage; with no choice they follow `prefers-color-scheme`. A new way into Keycloak must carry it.

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
