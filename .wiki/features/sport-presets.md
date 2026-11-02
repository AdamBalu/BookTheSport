# Sport and surface presets

**Slug:** `sport-presets`
**Release:** After P3
**Status:** Done
**Owner agents:** software-architect, api-dev, web-dev
**Fidelity:** guided
**LOCKED plan:** [2026-11-02-sport-presets.md](../../docs/superpowers/plans/2026-11-02-sport-presets.md)
**Design:** [2026-11-02-sport-presets-design.md](../../docs/superpowers/specs/2026-11-02-sport-presets-design.md)

## Spec refs

- `RES-9`, `RES-10`

## Mockup anchors

- [`screen-admin-resources`](../../docs/html/files/mockups.html#screen-admin-resources) — G-SP1 to G-SP7, and the icon sheet G-SP9
- [`screen-public-home`](../../docs/html/files/mockups.html#screen-public-home) — G-SP8

## API surface

No new route. Contract in design §5.

- `ActivityDto` gains `sportPreset` (null means custom) and a computed `racket`; `CreateActivityDto` and `UpdateActivityDto` take both, optional.
- `ResourceDto` and the court DTOs gain `surfaceName`; `CreateResourceDto` and `UpdateResourceDto` take it, optional.
- `BookingActivityDto` and `ReceptionActivityDto` gain `sportPreset`.
- `CentreOffersDto` gains `racketSport`, in `GET /centre-context` and its boot script.

## Binding invariants

- A preset never renames anything: `Activity.name` stays the one display name, and pricing and filters read only `CourtSurface` (ADR-0132, ADR-0133).
- A preset's racket flag exists only in `SPORT_PRESETS`, never on a row.
- The backfill and its frozen alias list never change; a new alias reaches imports only, so an existing "Kluziště" stays custom until an admin picks (ADR-0134).
- A preset never merges rows in an import (ADR-0136).
- `offers.racketSport` is the only thing the loader asks (ADR-0135).

## Dependencies

- [[resources-opening-hours]], [[data-migration]]; [[centre-modules]] narrows `racketSport`.

## Open questions

All closed at design.

- **The list:** 24 presets (design §3). Icons are drawn by us, with no third-party artwork (§2, 7).
- **Display name:** a preset fills `name` once; a centre may rename it and keep the icon and racket mark (§2, 4).
- **Custom surface:** a name beside `other`, and the enum doesn't change (§2, 9).
- **Old names:** exact match of a normalised name against aliases, misspellings and diacritics included. Nobody confirms in the app. In an import the report names a doubtful row, and its holder fills `sport`, or an admin picks afterwards (§2, 11 and 12; §7; §11.3).
- **Data model:** in `docs/erd.md`.

Left open after shipping: see "Presets, price reads and owner tweaks (2026-11-02)" in [open-questions.md](../open-questions.md).

## ADRs affecting this feature

- ADR-0132, ADR-0133, ADR-0134, ADR-0135, ADR-0136; also ADR-0011, ADR-0112.

## Regression specs

- `e2e/web/specs/sport-presets.spec.ts`; `api/test/catalogue/sport-presets-backfill.e2e-spec.ts`; `api/test/pricing/named-surface.e2e-spec.ts`.

## Seed data requirements

Design §13, which supersedes the request's seed line for a Stolní tenis at Jih: it isn't added, because specs pin Jih's sports, and the picker proves that preset.

- Jih's six sports and its Sauna, and Sever's Tennis, on their presets. Sauna stays `bookable: false`.
- `vychod` ("Bowling Východ"): no racket sport, a custom Minigolf with the generic icon, lanes with a named surface. It proves the dots.

## Notes

- The backfill leaves a row marked as a custom racket sport custom, even when its name matches, or the CHECK would abort the deploy.
- A row that plans `adopt` or `unchanged` drops its name and surface warnings: it writes nothing, so they would be false (plan notes, T10).
- Courts on concrete, wood, grass, sand and other changed drawing with this card, on the booking timeline and reception's grid.

2026-11-01, submitted via /change-request on 2026-11-02. The owner's words:

> do that loader only for centres that actually have reservations (i assume they will also have some racket sport then, im not sure if we can determine that otherwise, and that was also one of my other ideas - maybe we should have some sport presets, same with court ground type presets, instead of custom sport names so that we can also pair it with a fitting icon. now of course there should also be a possibility to have something else than defined ones for edge cases, but presets would make things easier to set up)
