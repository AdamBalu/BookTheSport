# Centre modules

**Slug:** `centre-modules`
**Release:** TBD (after P3)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** guided
**Change spec:** [2026-11-01-centre-modules.md](../../docs/superpowers/plans/2026-11-01-centre-modules.md)

## Spec refs

- [REQUESTED — not yet in spec §2] The request under Notes. Promotion to spec IDs happens at design.

## Mockup anchors

Screens this changes; new frames are TBD, see the change spec.

- [`screen-platform-centres`](../../docs/html/files/mockups.html#screen-platform-centres) — where the operator sets a centre's modules
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — leads with buying a pass when Rezervace is off
- [`screen-account-wallet`](../../docs/html/files/mockups.html#screen-account-wallet) — tabs follow the modules
- [`screen-reception-calendar`](../../docs/html/files/mockups.html#screen-reception-calendar) — replaced by a list of arrivals when Rezervace is off
- [`screen-reception-check-in`](../../docs/html/files/mockups.html#screen-reception-check-in) — a scan takes one entry off a pass

## API surface

TBD at design. A per-centre module record, read by every centre context and written only from the platform console.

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

- Which modules really stand alone, and which depend on another (Online platby under Kredit top-ups, Benefit cards without Rezervace)?
- Does entry without a booking also work at the self check-in tablet, and what does reception see for a customer with several passes?
- Does a module's off state also stop its background jobs, mail and data copy sections?
- Data model: a per-centre module record (informational; the ERD delta lands with implementation).

## ADRs affecting this feature

None yet.

## Seed data requirements

- One seeded centre with Rezervace off, Permanentky, Studentský status and Check-in on, and non-bookable activities only: a customer holding a 10× pass with a known count, proving the home page, the arrivals list and a scan taking one entry.
- The existing seeded centres keep every module on, proving nothing changes for them.

## Requested UI change

See the [change spec](../../docs/superpowers/plans/2026-11-01-centre-modules.md). The canonical mockups aren't changed until implementation.

## Notes

2026-11-01, submitted via /change-request. The owner's words:

> and I've found out that the system clubspire is also used by companies where you don't even have any reservations, such as bouldering gym. We need to be prepared for such cases as well - if a person is only able to purchase some program (10 entries etc) or wants to just activate his student status - this should all be customizable via the admin and depending on which modules are available, it should be then displayed for the user

> yeah I think I need to control what modules the centres have enabled. There's no benefit to them having it available, it might just confuse them actually. And I can set up pricing tiers later in case I decide to sell those as independent modules

Ideas only from other products; no code, text or UI is copied.
