# Platform foundation

**Slug:** `platform-foundation`
**Release:** R1 (P0)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §3 — Cross-cutting rules: `XC-1`–`XC-6` (tenancy, RLS, ownership, address, rate limits, per-centre export), `XC-7` (exclusion constraint), `XC-8`, `XC-10`, `XC-14`–`XC-19`, `XC-21`, `XC-22`, `XC-24`, `XC-25` (camps readiness), `XC-26` (config never rewrites the past)
- §5 — Non-functional requirements: `NFR-1`–`NFR-12`
- §6 — Technology and architecture: `ARC-1`–`ARC-6`
- Later phases within R1: `XC-10` ledger (P2) is designed here, used by [[credit]] and [[payments]]
- Owned elsewhere: `XC-9`, `XC-11`, `XC-13`, `XC-23` → [[payments]]; `XC-12` → [[customer-booking]]; `XC-20` → [[platform-administration]]

## Mockup anchors

- [`screen-component-dropdown`](../../docs/html/files/mockups.html#screen-component-dropdown) — shared dropdown open states (popover / bottom sheet, ARC-6)
- [`screen-centre-not-found`](../../docs/html/files/mockups.html#screen-centre-not-found) — no centre at the address / centre failed to load (XC-4, ARC-4)
- [`screen-component-date-picker`](../../docs/html/files/mockups.html#screen-component-date-picker) — shared date picker with per-day availability (ARC-6)
- Design language: [../../docs/design-language.md](../../docs/design-language.md)

## API surface

_Indicative, the architect's plan decides._

- `GET /health` — liveness (exists in scaffold)
- `GET /centre-context` — centre resolved from the request address (XC-4), its design values (ARC-4)
- Tenant-scoped request pipeline: `SET LOCAL app.centre_id` per transaction (XC-2), no public endpoint
- `GET /openapi.json` — the contract the web client is generated from (ARC-2)

## Domain rules

- XC-2 / ARC-5 — RLS on every tenant-owned table, part of the first migrations
- XC-3 — every lookup scoped by who asks; foreign record answers 404
- XC-7 / ARC-5 — `btree_gist` exclusion over `tstzrange(starts_at, ends_at)` ignoring cancelled bookings
- XC-8 / ARC-1 — prices, availability, permissions decided only in the api
- XC-10 — balances are sums of ledger entries, written in the same transaction
- XC-18 — no secret in code or URLs; per-centre keys encrypted and replaceable
- XC-19 — centre content always escaped; no centre JavaScript
- XC-25 — people separate from accounts, orders with due parts, tiered cancellation rules, attendance per person per day
- XC-26 — effective-dated configuration, archive instead of delete, audited old/new values
- NFR-8 / NFR-9 — absolute times shown in centre timezone; money in minor units with currency
- NFR-11 — no personal data or secrets in logs

## Dependencies

- None — every other card depends on this one.

## Open questions

- **Custom-domain TLS and address-to-centre mapping** (mapping resolved by ADR-0009; TLS open)
- **Hosting and the secret store per environment**
- **Production `/api` routing**, **Rate-limit store and budget split** (Platform foundation section of open-questions.md)

## ADRs affecting this feature

- [ADR-0001 — Stack lock: agent-stack default stacks](../decisions.md#adr-0001--stack-lock-agent-stack-default-stacks)
- [ADR-0002 — One base design, no skin families in version 1](../decisions.md#adr-0002--one-base-design-no-skin-families-in-version-1)
- [ADR-0004 — Tenant isolation: forced RLS plus composite tenant foreign keys](../decisions.md#adr-0004--tenant-isolation-forced-rls-plus-composite-tenant-foreign-keys)
- [ADR-0005 — Money: double-entry ledger, every sale an Order](../decisions.md#adr-0005--money-double-entry-ledger-every-sale-an-order)
- [ADR-0006 — Configuration changes never rewrite the past (XC-26 mechanics)](../decisions.md#adr-0006--configuration-changes-never-rewrite-the-past-xc-26-mechanics)
- [ADR-0007 — Built for import from other systems (XC-27)](../decisions.md#adr-0007--built-for-import-from-other-systems-xc-27)
- [ADR-0009 — The centre is resolved from the request address; the api is same-origin](../decisions.md#adr-0009--the-centre-is-resolved-from-the-request-address-the-api-is-same-origin)
- [ADR-0010 — One tenant transaction per request; database roles](../decisions.md#adr-0010--one-tenant-transaction-per-request-database-roles)
- [ADR-0011 — Centre design values before first paint (ARC-4)](../decisions.md#adr-0011--centre-design-values-before-first-paint-arc-4)
- [ADR-0012 — Per-centre rate limits (XC-5)](../decisions.md#adr-0012--per-centre-rate-limits-xc-5)
- [ADR-0013 — `HOSTNAME` renamed to `HOST`](../decisions.md#adr-0013--hostname-renamed-to-host)
- [ADR-0014 — Error envelope with stable codes](../decisions.md#adr-0014--error-envelope-with-stable-codes)
- Data model: [../../docs/erd.md](../../docs/erd.md)

## Seed data requirements

- Three centres (`api/prisma/seed/centres.seed.ts`): "Sportcentrum Jih" (`jih`, CZK, cs, Europe/Prague, custom domain `sportcentrum-jih.test`, accent #0F7C6E), "Sportcentrum Sever" (`sever`, EUR, en, accent #1D4ED8), `skript` with the name `Sportcentrum <script>alert(1)</script>` (XC-19) — a request on `jih` sees no `sever` row, and RLS returns zero rows without `app.centre_id` (XC-2)
- Resolvable by subdomain and, in dev, by path prefix `/c/jih`, `/c/sever` (XC-4)
- Moved: XC-7 concurrency and the DST bookings → [[customer-booking]]; the 630 CZK ledger → the first card that creates `Order`; per-record foreign 404 → [[resources-opening-hours]]
- Keycloak scaffold users `test-user`, `test-tech-admin`, `test-products-admin` remain placeholders until [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._

- Done 2026-10-29. [plan](../../docs/superpowers/plans/2026-10-29-platform-foundation.md); design [spec](../../docs/superpowers/specs/2026-10-29-platform-foundation-design.md). Regression spec `e2e/web/specs/platform-foundation.spec.ts` (XC-4, XC-19, XC-24, ARC-4, ARC-6, NFR-7), green on the real stack.
- Binding for every later card: new tenant tables follow the "Tenant tables in migrations" pattern; shared pickers are `AppSelect`, `AvailabilityDatePicker`, `DateRangeCalendar` (pass the centre `timezone`); the sample `demo` module and placeholder roles are removed by [[accounts-sign-in]].
