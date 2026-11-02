# Centre modules

**Slug:** `centre-modules`
**Release:** After P3
**Status:** Implementation
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** guided
**LOCKED plan:** [2026-11-01-centre-modules.md](../../docs/superpowers/plans/2026-11-01-centre-modules.md)
**Design:** [2026-11-02-centre-modules-design.md](../../docs/superpowers/specs/2026-11-02-centre-modules-design.md)

## Spec refs

- `MOD-1`–`MOD-5`, `CHK-5`, and the `PAS-2` amendment (design §19).

## Mockup anchors

Screens this changes; gap frames G-CM1 on (design §14).

- [`screen-platform-centres`](../../docs/html/files/mockups.html#screen-platform-centres) — where the operator sets a centre's modules
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — leads with buying a pass when Rezervace is off
- [`screen-account-wallet`](../../docs/html/files/mockups.html#screen-account-wallet) — tabs follow the modules
- [`screen-reception-calendar`](../../docs/html/files/mockups.html#screen-reception-calendar) — replaced by a list of arrivals when Rezervace is off
- [`screen-reception-check-in`](../../docs/html/files/mockups.html#screen-reception-check-in) — a scan takes one entry off a pass

## API surface

Design §10. `GET /platform/centres/:centreId/modules` and `PUT …/:module`, platform admin only; eight flags on the centre, read by every centre context.

## Domain rules

- The platform operator decides a centre's modules. Centre admins have no switches and don't see what is off.
- All modules are on by default, so existing centres don't change.
- Switching a module off hides it, never deletes data, and refuses while something is still live, such as upcoming bookings or unspent passes.
- The module set is a plain per-centre record, so pricing tiers can drive it later.

## Dependencies

- [[payments]], [[credit]], [[passes-memberships-vouchers]] — the money and holdings it switches; they close first
- [[check-in]] — entry without a booking extends it
- [[platform-administration]] — the console holds the switches
- [[centre-look]] — the public home page follows the modules

## Open questions

All closed at design: what stands alone (§3, `MOD-2`); entry at the desk only, with a dropdown for several options (§6, `CHK-5`); background jobs (§8, `MOD-5`); the data model (§4). Left open while building: "Modules and entry, while building (2026-11-02)" in [open-questions.md](../open-questions.md).

## ADRs affecting this feature

Six drafts in design §18; they land when this card closes.

## Seed data requirements

- One seeded centre with Rezervace off, Permanentky, Studentský status and Check-in on, and non-bookable activities only: a customer holding a 10× pass with a known count, proving the home page, the arrivals list and a scan taking one entry.
- The existing seeded centres keep every module on, proving nothing changes for them.

## Requested UI change

Drawn in the canonical mockups; design §14 lists the frames.

## Notes

2026-11-01, submitted via /change-request. The owner's words:

> and I've found out that the system clubspire is also used by companies where you don't even have any reservations, such as bouldering gym. We need to be prepared for such cases as well - if a person is only able to purchase some program (10 entries etc) or wants to just activate his student status - this should all be customizable via the admin and depending on which modules are available, it should be then displayed for the user

> yeah I think I need to control what modules the centres have enabled. There's no benefit to them having it available, it might just confuse them actually. And I can set up pricing tiers later in case I decide to sell those as independent modules

Ideas only from other products; no code, text or UI is copied.
