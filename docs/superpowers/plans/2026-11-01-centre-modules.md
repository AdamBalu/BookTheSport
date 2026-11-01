# Centre modules: change spec

**Status:** requested, not designed. Card: [centre-modules](../../../.wiki/features/centre-modules.md). Starts after Payments, Credit and Passes close.

## Context

Some centres take no reservations at all. At a bouldering gym, a person buys a program such as 10 entries, or activates student status, and walks in. Today nothing lets a centre have a module off, and every home page, tab and staff screen assumes bookings exist.

Existing seams: a non-bookable activity (`bookable: false`, the seeded Sauna), passes bought online and at the desk, reception's "Odečíst vstup" (`PassUseKind.desk_visit`), student status, memberships, credit and vouchers.

## Decided by the owner

- The platform operator sets a centre's modules in the platform console. Centre admins have no switches and don't see what is off.
- Pricing tiers may come later, so the module set stays a plain per-centre record.

## Proposed, to confirm at design

- **Modules:** Rezervace, Permanentky a členství, Poukazy, Kredit, Online platby, Studentský status, Benefit cards, Check-in.
- **Defaults:** all on, so existing centres don't change.
- **Switching off:** hides, never deletes data, and refuses while something is still live.

## Requested UI change

| Screen | Change |
|---|---|
| `screen-platform-centres` | The centre gets its module switches; a refusal says what is still live |
| `screen-public-home` | With Rezervace off, no "Rezervovat" and no court tiles; it leads with buying a pass |
| Customer tabs, `screen-account-wallet`, `screen-account-profile` | Only what is on: no "Moje rezervace", no Kredit, and so on |
| `screen-booking-calendar` | Unreachable with Rezervace off, including by a direct link |
| `screen-reception-calendar` | With Rezervace off, staff land on a list of today's arrivals instead |
| `screen-reception-check-in` | A scan with no booking takes one entry off the customer's pass |
| Staff navigation, admin screens | Sections for what is off don't appear |

A single entry is a 1× pass in the existing catalogue, sold on the spot; confirm at design that it needs nothing more.

## Mockups

New frames are needed for the console switches, the home page without Rezervace, the arrivals list and a scan with no booking. Decision: a scoped manual edit of `docs/html/files/mockups.html` at implementation time, as earlier cards have done. `/generate-mockups` isn't needed. The canonical mockup is not changed by this document.

## Acceptance

- The FE-visual-fidelity checklist applies against this document until the frames exist, and against the frames after. The card's fidelity is `guided`, because this changes implemented screens.
- With every module on, nothing changes: the existing browser suite passes untouched.
- A centre with Rezervace off: a customer can buy a 10× pass, activate student status, and enter by a scan that takes one entry; no route, link or mail offers a booking.
- The api refuses a switched-off module's routes, not only the screens hiding them.
- Switching off refuses while something is live, and switching back on restores everything.

## Implementation notes (running)
