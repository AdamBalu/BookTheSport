# Platform foundation

**Slug:** `platform-foundation`
**Release:** R1 (P0)
**Status:** Discovery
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

- **Keycloak tenant model.**
- **Custom-domain TLS and address-to-centre mapping**
- **Hosting and the secret store per environment**
- **`HOSTNAME` config variable collides with the shell.**

## ADRs affecting this feature

- [ADR-0001 — Stack lock: agent-stack default stacks](../decisions.md#adr-0001--stack-lock-agent-stack-default-stacks)
- [ADR-0002 — One base design, no skin families in version 1](../decisions.md#adr-0002--one-base-design-no-skin-families-in-version-1)
- [ADR-0004 — Tenant isolation: forced RLS plus composite tenant foreign keys](../decisions.md#adr-0004--tenant-isolation-forced-rls-plus-composite-tenant-foreign-keys)
- [ADR-0005 — Money: double-entry ledger, every sale an Order](../decisions.md#adr-0005--money-double-entry-ledger-every-sale-an-order)
- [ADR-0006 — Configuration changes never rewrite the past (XC-26 mechanics)](../decisions.md#adr-0006--configuration-changes-never-rewrite-the-past-xc-26-mechanics)
- [ADR-0007 — Built for import from other systems (XC-27)](../decisions.md#adr-0007--built-for-import-from-other-systems-xc-27)
- Data model: [../../docs/erd.md](../../docs/erd.md)

## Seed data requirements

- Two centres: "Sportcentrum Jih" (`jih`, CZK, cs, Europe/Prague) and "Sportcentrum Sever" (`sever`, EUR, en) — a request on `jih` for any `sever` record answers 404 and RLS returns zero rows without the app filter (XC-2, XC-3)
- Both centres resolvable by subdomain and, in dev, by path prefix `/c/jih`, `/c/sever` (XC-4)
- Two concurrent inserts of overlapping bookings on Squash court 1, 18:00–19:00 → exactly one succeeds; a cancelled booking in the same range does not block (XC-7)
- Bookings 10:00–11:00 on 27. 3. 2027 (stored 09:00 UTC) and on 28. 3. 2027, the CET→CEST day (stored 08:00 UTC), both shown as 10:00 in centre time (NFR-8)
- A ledger with three entries +1 000,00 / −250,00 / −120,00 CZK stored as minor units (100000 / −25000 / −12000), balance 630,00 (XC-10, NFR-9)
- A centre name containing `<script>alert(1)</script>` rendered escaped (XC-19)
- Keycloak scaffold users `test-user`, `test-tech-admin`, `test-products-admin` exist as placeholders; the real role model arrives with [[accounts-sign-in]]

## Notes

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
