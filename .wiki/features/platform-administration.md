# Platform administration

**Slug:** `platform-administration`
**Release:** R1 (P0)
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** inherit

## Spec refs

- §4.17 — Platform administration (PLT)
- Requirement IDs: `PLT-1` (P0), `PLT-2`, `PLT-3` (P1)
- Cross-cutting owned here: `XC-6` (single-centre export / restore), the default half of `XC-20` (the platform sees configuration and aggregates only)
- Moved: the XC-20 support grant and its logging to [[customers]]; `PLT-4` is P9; imports from other systems are XC-27 (ADR-0007)

## Mockup anchors

- [`screen-platform-centres`](../../docs/html/files/mockups.html#screen-platform-centres) — centres list with the ⋯ menu, "Nové centrum", "Obnovit ze zálohy"
- [`screen-centre-suspended`](../../docs/html/files/mockups.html#screen-centre-suspended) — a suspended centre's page in its own look

## Plan

- Design: [../../docs/superpowers/specs/2026-10-30-platform-administration-design.md](../../docs/superpowers/specs/2026-10-30-platform-administration-design.md)
- LOCKED plan with implementation notes: [../../docs/superpowers/plans/2026-10-30-platform-administration.md](../../docs/superpowers/plans/2026-10-30-platform-administration.md)
- Regression specs: `e2e/web/specs/platform-centres.spec.ts`, `e2e/web/specs/centre-suspended.spec.ts`, `e2e/web/specs/platform-snapshots.spec.ts`

## ADRs

- ADR-0030 platform console and access · ADR-0031 platform database client and steps · ADR-0032 Keycloak writes for centre hosts · ADR-0033 suspended centre · ADR-0034 single-centre snapshots · ADR-0035 the `staff` realm role is reconciled, ADR-0142, ADR-0143.

## Binding invariants

- Every `/platform` route is `platformAdmin` with scope `none`, and the reverse; platform DTOs carry no person or e-mail fields except the caller's own identity and typed inputs.
- `PlatformDb.run` and `TenantDb.run` never nest; no transaction is open during a Keycloak call.
- Any platform-level table with `centre_id` is named `platform_*` and is not readable by `bts_app` (catalog invariants in `api/test/tenancy/tenancy-invariants.e2e-spec.ts`).
- A new tenant table is exported and restored automatically; a guard trigger added later must let the restore through (`app.platform_restore`).
- The `@AvailableWhenSuspended()` allowlist stays exactly centre context and public files.
- Restore never deletes append-only tables; no append-only table has an FK into a deletable tenant table.

## Notes

- A platform admin with no staff role and no grant at a centre sees one thin line on its customer pages, linking to the console (owner, guided). `/me`'s `platformAdmin` decides; access is unchanged.
- Seed: `zapad` "Sportcentrum Západ" is suspended since 2026-10-01; jih's custom domain covers the custom-domain case.
- Known gap before going live with custom domains: no ownership check (see open questions, Platform administration).

_User-editable. Status changes during implementation go here. Preserved verbatim across regenerations._
