# Sport and surface presets

**Slug:** `sport-presets`
**Release:** TBD (after P3)
**Status:** Discovery
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** guided
**Change spec:** [2026-11-02-sport-presets.md](../../docs/superpowers/plans/2026-11-02-sport-presets.md)

## Spec refs

- [REQUESTED — not yet in spec §2] The request under Notes. Promotion to spec IDs happens at design.

## Mockup anchors

Screens this changes; new frames are TBD, see the change spec.

- [`screen-admin-resources`](../../docs/html/files/mockups.html#screen-admin-resources) — where a centre picks a sport and a court's surface
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — sports carry their icon

## API surface

TBD at design. A fixed preset list the api knows, and an activity that names a preset or a custom sport.

## Domain rules

- A centre picks its sports from presets, each with a fitting icon. A custom entry stays possible for edge cases.
- Each preset says whether it is a racket sport. A custom sport gets a generic icon and counts as non-racket unless the admin says otherwise.
- The rally loader shows at a centre with at least one active racket-sport activity; other centres get the three dots.
- Existing centres keep working: old free-text names are matched to a preset or kept as custom, never lost.
- Data migration maps old names the same way.

## Dependencies

- [[resources-opening-hours]] — owns activities, courts and surfaces
- [[data-migration]] — `activities.csv` and `resources.csv` follow the new shape; the commit engine is being built now

## Open questions

- Which sports make the first preset list, and where do Czech names and icons come from? Icons must be our own or suitably licensed.
- Is a preset's display name fixed, or can a centre rename it ("Kurt na squash") and keep the icon and racket mark?
- Does a named custom surface replace `other` in the `CourtSurface` enum, or sit beside it? Pricing rules and surface filters read this value.
- Do old names match automatically, including misspellings and Czech diacritics, and who confirms a doubtful match?
- Data model: a preset key and custom icon or racket fields on `Activity`, a custom surface name on `Resource` (informational; the ERD delta lands with implementation).

## ADRs affecting this feature

None yet.

## Seed data requirements

- Sportcentrum Jih's Squash, Badminton, Padel, Tenis and Stolní tenis on their presets, proving icons on the picker and home page, and the rally loader.
- One seeded activity with a custom sport and the generic icon, and one court with a named custom surface.
- One seeded centre with only non-racket sports, such as bowling, proving the three-dots loader.

## Requested UI change

See the [change spec](../../docs/superpowers/plans/2026-11-02-sport-presets.md). The canonical mockups aren't changed until implementation.

## Notes

2026-11-01, submitted via /change-request on 2026-11-02. The owner's words:

> do that loader only for centres that actually have reservations (i assume they will also have some racket sport then, im not sure if we can determine that otherwise, and that was also one of my other ideas - maybe we should have some sport presets, same with court ground type presets, instead of custom sport names so that we can also pair it with a fitting icon. now of course there should also be a possibility to have something else than defined ones for edge cases, but presets would make things easier to set up)

2026-11-02: the owner asked to build this next, then [[centre-modules]] right after.
