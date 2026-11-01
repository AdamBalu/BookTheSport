# Sport and surface presets: change spec

**Status:** requested, not designed. Card: [sport-presets](../../../.wiki/features/sport-presets.md). Starts now; Centre modules follows.

## Context

`Activity.name` is free text with no icon, so nothing knows what sport an activity is. The racket rally loader can't tell which centres have racket sports, so `useLoaderVariant` shows it at every centre. Setting up a centre also means typing each sport by hand.

`Resource.surface` is already a fixed enum, `CourtSurface`: clay, carpet, concrete, hard, artificial_grass, wood, sand, other. It has labels in cs and en but no icons, and "other" can't be named. Pricing reads surface through `surfaceFilter` and `appliesSurface`.

## Decided by the owner

- Sports and surfaces are picked from presets, with a fitting icon.
- A custom entry stays possible for edge cases.

## Proposed, to confirm at design

- **Racket flag:** each sport preset says whether it is a racket sport. The rally shows at a centre with at least one active racket-sport activity; every other centre, and the platform console, gets the three dots.
- **Custom sport:** a generic icon, non-racket unless the admin says otherwise.
- **Custom surface:** a name in place of plain "other".
- **Existing data:** old names are matched to a preset or kept as custom; nothing is renamed without a match.
- **Import:** `activities.csv` and `resources.csv` map old names the same way.

## Requested UI change

| Screen | Change |
|---|---|
| `screen-admin-resources` | Adding a sport starts from an open-ended preset dropdown with icons, plus "Jiný sport"; a court's surface offers its presets with icons, plus a named custom surface |
| `screen-public-home` | Sports show their icon |
| Booking picker, reception calendar | Sports show their icon where a sport is named, if design finds room |
| Loader | `useLoaderVariant` reads the centre's racket flag |

Open-ended lists are dropdowns. No explainer cards.

## Mockups

New frames are needed for the sport and surface pickers. Decision: a scoped manual edit of `docs/html/files/mockups.html` at implementation, not a regeneration, because the rest of the file holds owner-tuned screens.

## Acceptance

- The FE-visual-fidelity checklist applies against this document until the frames exist, and against the frames after. The card's fidelity is `guided`, because this changes implemented screens.
- A new centre can add its sports from presets without typing a name, and add a custom one.
- Every existing centre still works, with every activity and court keeping its name, prices and surface filter.
- The rally shows at a centre with a racket sport, and the dots at a centre with none.
- An import of old free-text names lands each on a preset or as custom, reported in the check report.

## Implementation notes (running)
