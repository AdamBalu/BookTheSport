# Sport and surface presets: design (2026-11-02)

Card: `.wiki/features/sport-presets.md`. Plan: `docs/superpowers/plans/2026-11-02-sport-presets.md`. Effective fidelity: **guided** (card), because this changes implemented screens; the owner still reviews looks. Risk: **high** for the migration and the import, medium for the screens and contract, low for drawings and icons.

## 1. Intent and scope

Today nothing knows what sport an activity is. This card gives an activity a **sport preset** with its own icon and racket flag, gives a custom court surface a **name**, and makes the rally loader true: it shows only at a centre that really has a racket sport to book.

**In scope:** presets on `Activity`, a surface name on `Resource`, a backfill of existing names, the pickers, icons wherever a sport is already named beside an icon slot, `useLoaderVariant`, the `activities.csv` and `resources.csv` change, seed.

**Out of scope:**
- Changing what a sport's bookings, prices or texts read. `Activity.name` stays the only display name, and `CourtSurface` stays the only value pricing and filters read.
- Translating a centre's sport names. A stored name shows as stored in both languages, as it does today.
- Per-preset booking defaults (slot length and so on), custom icon upload, a screen listing unmatched sports.
- Modules: see §12.

## 2. Decisions

| # | Question | Decision | Why, and what was rejected |
|---|---|---|---|
| 1 | Preset list | The 24 in §3: 6 racket, 9 court and hall, 9 fitness, water, wellness and kids | Covers the spec's centre types and what a Czech centre commonly offers. A longer list buys little, since a custom entry stays possible |
| 2 | Identity | Native Prisma enum `SportPreset`, nullable on `Activity`; null means custom | The stack's enum rule. *Rejected:* a preset table per centre or a platform table, as nothing but code uses its rows |
| 3 | Racket flag | Held in code per preset (`SPORT_PRESETS`), never copied to rows; `Activity.customRacket` only for a custom sport, CHECK-bound to it | One truth per preset. *Rejected:* a `racket` column on every row, which drifts when a preset's flag is corrected |
| 4 | Rename | **Yes.** `Activity.name` stays free text, one per activity. A preset fills it once; renaming ("Kurt na squash") keeps the preset, icon and flag | Every receipt, mail, price list, booking and report already reads `name`. *Rejected:* a display name derived from the preset, which would rewrite all of those |
| 5 | Same preset twice | Allowed, with no uniqueness on the preset ("Tenis venku", "Tenis hala"). The existing unique name rule stays | Real centres split a sport this way |
| 6 | Sauna, wellness, fitness | Ordinary non-racket presets. A preset never sets `bookable`; that stays the admin's card (`BookableCard`), and the seeded Sauna stays `bookable: false` | A sauna can be either, so guessing would be wrong |
| 7 | Icons | Drawn by us in the repo's outline set (`createOutlineIcon`): 24 sports, one generic, 5 new surfaces. No third-party artwork, not traced from any library or product. `@mui/icons-material` is not a dependency and stays out | No licence question arises. The mockup's sprite is the one source of the paths (§14) |
| 8 | Custom sport | Generic icon (a pennant, so it claims no sport or court). Racket switch for an admin, default off | Card rule |
| 9 | Custom surface | `Resource.surfaceName` sits **beside** `other`, CHECK-bound to it; the enum does not change. Pricing, filters and availability keep reading `surface`, so every named surface counts as `other` there | A name is a label. *Rejected:* a per-centre surface table or free values in the enum, which reach `surfaceFilter`, `appliesSurface`, list fingerprints and the booking filter for no owner-visible gain. Limit accepted: a price list cannot tell two named surfaces apart, and it can still filter by indoor or outdoor |
| 10 | New enum surfaces | None in this card. The name covers the rest, and adding a value later is cheap | Each new value also needs a colour token in the design language |
| 11 | Existing data | One SQL data migration, run once for all rows including archived ones. Exact match of a normalised name against an alias table. `name` is never written | The loader must be right for every centre from the release, so a lazy match would leave centres on dots until someone edits them |
| 12 | Doubtful names | Stay custom, silently, in the app. No one has to confirm anything. The admin changes the sport in "Upravit sport" whenever they like. In an import the report names the doubtful row and its likely preset (§11) | A wrong icon is harmless but a prompt on every old name is not. Nothing is renamed, so nothing is lost |
| 13 | Racket rule source | `CentreContextDto.offers.racketSport`, computed in the existing one-statement offers query and delivered by the blocking boot script | No request, no delay (§8) |
| 14 | "Active" | Not archived, not deleted, `bookable`, with a live court: the same definition as `liveActivities`, so one meaning everywhere | Owner: the loader is for centres that actually take reservations |
| 15 | Import adoption | The natural key stays exactly `name`. **No adoption by preset.** A row that creates a second activity on a preset that is already live gets a warning | Attaching bookings and passes to a guessed row is the one mistake here that is expensive to undo |
| 16 | Import landing | Schema first, on either side of I10. The import task lands **after** I10, as its files exist only there (§11.5) | I10 keeps compiling and committing against the new columns, as they have defaults |
| 17 | Modules | Presets know nothing about modules; `racketSport` is the single point the next card narrows (§12) | Nothing to redo |

## 3. The preset list

Order in the dropdown is alphabetical by the viewer's language, then "Jiný sport" last. The enum order below is the stored order and the order of the enum in code.

| Key | cs | en | Racket | Icon motif (our drawing) |
|---|---|---|---|---|
| `squash` | Squash | Squash | yes | Narrow teardrop racket, small ball |
| `badminton` | Badminton | Badminton | yes | Shuttlecock |
| `tennis` | Tenis | Tennis | yes | Round racket with a net of strings, ball |
| `padel` | Padel | Padel | yes | Solid paddle with holes |
| `table_tennis` | Stolní tenis | Table tennis | yes | Round bat, ball |
| `pickleball` | Pickleball | Pickleball | yes | Square paddle, ball with holes |
| `volleyball` | Volejbal | Volleyball | no | Ball with three curved panels |
| `beach_volleyball` | Beach volejbal | Beach volleyball | no | The ball above a wave line |
| `nohejbal` | Nohejbal | Nohejbal | no | Low net, ball above it |
| `basketball` | Basketbal | Basketball | no | Hoop with a net |
| `football` | Fotbal | Football | no | Goal frame, ball |
| `floorball` | Florbal | Floorball | no | Hooked stick, ball |
| `handball` | Házená | Handball | no | Open hand, ball |
| `bowling` | Bowling | Bowling | no | Pin, ball |
| `billiards` | Kulečník | Billiards | no | Cue across a ball |
| `climbing` | Lezení | Climbing | no | Boulder wall with holds |
| `fitness` | Fitness | Fitness | no | Dumbbell |
| `group_class` | Skupinové lekce | Group classes | no | Three figures |
| `swimming` | Plavání | Swimming | no | Two wave lines, a head |
| `ice_skating` | Bruslení | Ice skating | no | Skate |
| `sauna` | Sauna | Sauna | no | Three steam lines |
| `wellness` | Wellness | Wellness | no | Lotus |
| `massage` | Masáž | Massage | no | Two hands |
| `kids_club` | Dětský koutek | Kids' club | no | Building blocks |

**Generic:** a pennant on a pole. **Surfaces:** the existing `ClayIcon`, `CarpetIcon`, `HardIcon` stay. New: `ConcreteIcon` (cracked slab), `WoodIcon` (staggered boards), `GrassIcon` (blades), `SandIcon` (dunes), `OtherSurfaceIcon` (the same frame, empty). The current map shares one drawing across several surfaces; each now has its own. Each icon follows the design language: 24 viewBox, 1.5 px stroke, rounded joins, `currentColor`.

"Racket" follows the owner's list, so paddles count: the flag means "a game the rally loader suits".

## 4. Data model

### 4.1 Entity shapes

`api/prisma/schema.prisma`:

```prisma
enum SportPreset {
  squash
  badminton
  tennis
  padel
  table_tennis
  pickleball
  volleyball
  beach_volleyball
  nohejbal
  basketball
  football
  floorball
  handball
  bowling
  billiards
  climbing
  fitness
  group_class
  swimming
  ice_skating
  sauna
  wellness
  massage
  kids_club

  @@map("sport_preset")
}

model Activity {
  // ...
  /// Null: a custom sport with the generic icon. Which sport it is, never its name: `name` stays the admin's text.
  sportPreset  SportPreset? @map("sport_preset")
  /// A custom sport the admin marked as a racket sport. Always false on a preset, whose flag is in `SPORT_PRESETS`.
  customRacket Boolean      @default(false) @map("custom_racket")
}

model Resource {
  // ...
  /// What an `other` surface is called (1–40 characters). A label only: pricing and filters read `surface`.
  surfaceName  String?      @map("surface_name")
}
```

No new table, so tenancy, `IMPORT_COVERAGE`'s table list, `PERSONAL_DATA_MAP` and the snapshot catalog need no row. No index: the column is only read together with a centre's small activity set.

**Hand-SQL CHECKs** (Prisma has no DSL for them, the documented exception):

```sql
ALTER TABLE "catalogue_activity" ADD CONSTRAINT "catalogue_activity_racket_custom"
  CHECK (sport_preset IS NULL OR NOT custom_racket);
ALTER TABLE "catalogue_resource" ADD CONSTRAINT "catalogue_resource_surface_name"
  CHECK (surface_name IS NULL OR (surface IS NOT DISTINCT FROM 'other' AND char_length(surface_name) BETWEEN 1 AND 40));
```

`IS NOT DISTINCT FROM` matters: with `surface = 'other'`, a null surface would pass the CHECK, since a null result is not a violation.

### 4.2 Pure code

`api/src/catalogue/presets/sport-presets.ts` (no Nest, no Prisma client; the generated enum only):

```ts
export enum SportPresetEnum { SQUASH = 'squash', /* mirrors the Prisma enum */ }
export const SPORT_PRESETS: Readonly<Record<SportPreset, { racket: boolean }>>
export const RACKET_PRESETS: readonly SportPreset[]
export const isRacketSport = (activity: { sportPreset: SportPreset | null; customRacket: boolean }): boolean
```

`api/src/catalogue/presets/preset-match.ts` holds §7's `sportNameKey`, `matchSportPreset`, `matchSurface` and the alias tables.

**New module boundary** (`api/.dependency-cruiser.cjs`):
- `catalogue-public-surface` admits `presets/(sport-presets|preset-match)`.
- New rule `catalogue-presets-pure`: from `^src/catalogue/presets/`, to `^(src/(?!catalogue/presets/)|node_modules/@nestjs)`.

### 4.3 ERD delta (`docs/erd.md`, same commit as the schema)

```mermaid
erDiagram
  Activity {
    SportPreset sportPreset "nullable = custom; never renames"
    bool customRacket "custom only (CHECK)"
  }
  Resource {
    string surfaceName "nullable; only with surface other (CHECK)"
  }
```

- **Entities:** Activity gains "Which sport it is (`sportPreset`, icon and racket flag; null = custom), independent of its name; RES-9". Resource gains "the name of an `other` surface, a label only; RES-10".
- **Enums:** `SportPreset`: the 24 keys of §3. `CourtSurface` is unchanged.
- **Design choices**, next free numbers at landing (122–125 today):
  - **A preset names the sport, never the activity.** `name` stays the display text. Alternative: derive the name from the preset. Why: everything already reads `name`.
  - **The racket flag of a preset is in code.** Alternative: a column on every row. Why: one truth; rows carry only `customRacket`.
  - **A surface name sits beside `other`.** Alternative: per-centre surface rows. Why: pricing, filters and fingerprints read the enum and need not change.
  - **Old names matched once, by exact normalised alias; `name` untouched; doubtful stays custom.** Alternative: fuzzy matching in the migration. Why: a wrong guess is worse than a generic icon.

The approved model is extended without departure; header line 3 stays.

## 5. API contract

No new route. Roles are unchanged and stated for the design's completeness.

| Route | Access | Change |
|---|---|---|
| `GET /catalogue/activities`, `GET /catalogue/activities/:id` | staff, `RECEPTION` | `ActivityDto` + `sportPreset`, `racket` |
| `POST /catalogue/activities` | staff, `CENTRE_ADMIN` | `CreateActivityDto` + `sportPreset?`, `racket?`. 201 |
| `PATCH /catalogue/activities/:id` | staff, `CENTRE_ADMIN` | `UpdateActivityDto` + `sportPreset?`, `racket?`. 200 |
| `GET /catalogue/resources`, `/:id` | staff, `RECEPTION` | `ResourceDto` + `surfaceName` |
| `POST`, `PATCH /catalogue/resources` | staff, `CENTRE_ADMIN` | `surfaceName?` on both |
| `GET /booking/activities` (and the activity in the picker's answers) | public, as today | `BookingActivityDto` + `sportPreset` |
| `GET /booking/day`, slot answers | public, as today | `DayResourceDto`, `SlotResourceDto` + `surfaceName` |
| `GET /reception/calendar/activities`, `/day` | as today | `ReceptionActivityDto` + `sportPreset`; `CalendarCourtDto` + `surfaceName` |
| Booking reads with a court | as today | `BookingResourceRefDto` + `surfaceName` |
| `GET /centre-context.js`, `GET /centre-context` | public, as today | `CentreOffersDto` + `racketSport` |

Field semantics:

```ts
// ActivityDto
sportPreset: SportPresetEnum | null  // enumName 'SportPreset'; null = custom
racket: boolean                      // computed by isRacketSport; never stored for a preset

// CreateActivityDto, UpdateActivityDto (both @NotRequired; an absent key on create = null / false)
sportPreset?: SportPresetEnum | null
racket?: boolean

// ResourceDto, and the court DTOs above
surfaceName: string | null

// CreateResourceDto, UpdateResourceDto (@NotRequired, PlainName(1, 40) unless null)
surfaceName?: string | null

// CentreOffersDto
racketSport: boolean
```

They are optional on the bodies, not required as `CreateResourceDto`'s other fields are, because an absent key has one obvious meaning and every existing caller stays valid.

**Rules (service, on the merged row):**
- Setting a preset clears `customRacket`, whatever the row held. `racket: true` with a non-null merged preset → 400 `ACTIVITY_RACKET_NOT_CUSTOM`. `racket: false` is always accepted.
- Changing `sportPreset` or `racket` never changes `name`, and `name` never changes the preset. The client fills a name; the api keeps what it gets.
- `surfaceName` non-null with a merged surface other than `other` → 400 `SURFACE_NAME_NOT_OTHER`.
- A PATCH moving `surface` away from `other` with no `surfaceName` key clears the stored name. Moving back gives `Jiný` with no name.
- Blank or whitespace-only `surfaceName`: PlainName's 400, as elsewhere. The client sends null for an empty field.
- `ActivityDto.surfaces`, `surfaceFilter`, `appliesSurface`, the `surface` booking query and the fingerprint read as before.

**Audit:** `sportPreset` and `customRacket` join `AUDITED_FIELDS` in `activities.service.ts`; `surfaceName` joins the resource's audited fields.

**Web clients** regenerate (`npm run generate-api`). `readCentreContext` validates the boot object with the generated zod schema, so web and api ship together, as for every earlier `offers` field.

## 6. Migration

Two migrations, one logical change each, with timestamps generated on a tree rebased onto the latest main.

**`<ts>_sport_presets`:** generated (`--create-only`), then the two CHECKs of §4.1 added by hand. Additive, nullable or defaulted, so no rewrite of a booking path; old code keeps running during a deploy.

**`<ts>_sport_presets_backfill`:** hand-written like `20261031160000_number_series_backfill` (RLS is on, so the owner writes each centre under its own `app.centre_id`):

```sql
-- Matches old free-text names to a preset. Writes sport_preset only: the name is never touched, and a name that matches
-- nothing stays custom. The mirror of sportNameKey in src/catalogue/presets/preset-match.ts, as it stood at this migration.
-- Both cases are translated before lower(), because lower() leaves Š alone under a C locale.
CREATE FUNCTION sport_name_key(raw text) RETURNS text LANGUAGE sql IMMUTABLE AS $fn$
  SELECT btrim(regexp_replace(regexp_replace(regexp_replace(
    lower(translate(raw,
      'áäčďéěíĺľňóôŕřšťúůýžÁÄČĎÉĚÍĹĽŇÓÔŔŘŠŤÚŮÝŽ',
      'aacdeeillnoorrstuuyzAACDEEILLNOORRSTUUYZ')),
    '[^a-z0-9]+', ' ', 'g'),
    '\m(kurt|kurty|kurtu|hala|haly|halu|hale|venku|venkovni|vnitrni|kryty|kryta|na|pro|deti|detsky|detska|detske|junior|juniori|clenove|trenink|treninky|pronajem|rezervace|antuka|koberec|beton|court|courts|indoor|outdoor|hall|[0-9]+)\M',
    ' ', 'g'),
    '\s+', ' ', 'g'));
$fn$;

DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN SELECT id FROM centre LOOP
    PERFORM set_config('app.centre_id', c.id::text, true);
    UPDATE catalogue_activity a
    SET sport_preset = m.preset::sport_preset, updated_at = now()
    FROM (VALUES /* every (alias, preset) of §7.2 */) AS m(alias, preset)
    WHERE a.centre_id = c.id AND a.sport_preset IS NULL AND m.alias = sport_name_key(a.name);
  END LOOP;
END $$;

DROP FUNCTION sport_name_key(text);
```

- **All rows**, archived and soft-deleted included, as restoring one must not need a second pass.
- **Idempotent** (`sport_preset IS NULL`), and it never overwrites an admin's choice.
- **Rollback:** roll-forward only. Nothing else reads the column, so the worst outcome of a bad match is one wrong icon, corrected by the admin or by a later migration. Bookings, prices, documents and mail cannot be affected.
- **No audit rows**, as in the earlier backfills. `updated_by` stays.
- A snapshot taken before this release is refused by the schema fingerprint, as for every schema change. No live centre exists yet.

The migration is frozen, while the TypeScript alias table may grow. The pin (plan T2) therefore uses a frozen fixture of the aliases at this migration, not the live table.

## 7. Matching

### 7.1 One function, three results

```ts
export type SportMatch =
  | { kind: 'preset'; preset: SportPreset }
  | { kind: 'doubtful'; suggestion: SportPreset }
  | { kind: 'custom' }

export const sportNameKey: (name: string) => string
export const matchSportPreset: (name: string) => SportMatch
export const matchSurface: (text: string) => { surface: CourtSurface; name: string | null; exact: boolean }
```

`sportNameKey` uses the same 40-character translation table as the SQL, not NFD. It lower-cases, turns everything outside `a-z0-9` into spaces, drops the qualifier words of §6 and whole numbers, and collapses spaces. So "SKVOŠ", "Skvoš", "Kurt na squash", "Squash 2" and "Tenis – hala" all reach an alias, and "Kurt 1" reaches an empty key that matches nothing.

**`preset`:** the key equals an alias, automatically and without anyone confirming. Known misspellings are aliases, which keeps the rule exact.

**`doubtful`** (TypeScript only, so the migration never guesses; used by the import report):
- after taking aliases longest first, the key contains aliases of exactly one preset and other words too ("volejbal juniorky", "stolni tenis turnaj"); or
- the key is within edit distance 1 of an alias of at least 5 characters ("bedminton").

**`custom`:** everything else, including a key holding aliases of two presets ("tenis a squash", "beach tenis").

The result never changes `name`. Doubtful and custom both store `sportPreset = null`.

### 7.2 Aliases

Each key is already normalised and free of qualifier words; a spec pins `sportNameKey(alias) === alias`, and that no alias belongs to two presets.

| Preset | Aliases |
|---|---|
| `squash` | squash, skvos, squas, squosh, skvash, squashove, squashovy |
| `badminton` | badminton, badmington, badmiton, badmintn, badmintonove |
| `tennis` | tenis, tennis, tenisove, tenisovy |
| `padel` | padel, padl, paddle, paddel, padelove |
| `table_tennis` | stolni tenis, stolni tennis, table tennis, ping pong, pingpong |
| `pickleball` | pickleball, pikleball, piklbal, pickle ball |
| `volleyball` | volejbal, volleyball, odbijena |
| `beach_volleyball` | beach volejbal, beachvolejbal, beach volleyball, plazovy volejbal, beach |
| `nohejbal` | nohejbal, nohec |
| `basketball` | basketbal, basketball, kosikova |
| `football` | fotbal, football, kopana, mala kopana, futsal, minifotbal |
| `floorball` | florbal, floorball |
| `handball` | hazena, handball |
| `bowling` | bowling, bouling |
| `billiards` | kulecnik, billiard, biliard, billiards |
| `climbing` | lezeni, climbing, boulder, bouldering, lezecka stena, horolezecka stena |
| `fitness` | fitness, fitko, posilovna, gym, fitcentrum |
| `group_class` | skupinove lekce, lekce, aerobik, aerobic, spinning, joga, yoga, pilates, zumba, group classes |
| `swimming` | plavani, bazen, swimming, pool |
| `ice_skating` | brusleni, ice skating, klusiste, kluziste (added by T10 for imports; the frozen backfill never had it) |
| `sauna` | sauna, sauny, saunovani |
| `wellness` | wellness, welness, virivka, whirlpool |
| `massage` | masaz, masaze, massage |
| `kids_club` | koutek, herna, kids club, kids |

**Surface aliases** (`matchSurface`, normalised the same way without the qualifier list; import only):

| Surface | Aliases |
|---|---|
| `clay` | clay, antuka |
| `carpet` | carpet, koberec |
| `concrete` | concrete, beton |
| `hard` | hard, tvrdy, tvrdy povrch, akryl, acrylic |
| `artificial_grass` | artificial grass, artificial_grass, umela trava, umely travnik, turf |
| `wood` | wood, drevo, parkety, palubky, parquet |
| `sand` | sand, pisek |
| `other` | other, jiny, jine, ostatni |

Anything else becomes `surface = other`, `name` = the text as written.

## 8. The racket rule

`useLoaderVariant` becomes:

```ts
export const useLoaderVariant = (): LoaderVariant =>
  use(CurrentCentreContext)?.offers.racketSport === true ? 'rally' : 'dots'
```

- **Source:** `CentreContextDto.offers.racketSport`, already on the page. `window.__CENTRE_CONTEXT__` comes from the blocking `/centre-context.js` before the bundle, and `CurrentCentreContext` provides it from the first render. No request, no query, no suspense, nothing waits.
- **Before a centre is known**, on the platform console, or on a boot failure: context null → dots, as today.
- **Server:** one more `EXISTS` in the same statement of `offersOf`, so "one statement on every page load" holds:

```sql
EXISTS (
  SELECT 1 FROM catalogue_activity a
  WHERE a.centre_id = app_current_centre_id() AND a.deleted_at IS NULL AND a.archived_at IS NULL AND a.bookable
    AND (a.custom_racket OR a.sport_preset::text = ANY (${RACKET_PRESETS}))
    AND EXISTS (
      SELECT 1 FROM catalogue_resource_activity l
        JOIN catalogue_resource r ON r.centre_id = l.centre_id AND r.id = l.resource_id
      WHERE l.centre_id = a.centre_id AND l.activity_id = a.id AND r.deleted_at IS NULL AND r.archived_at IS NULL
    )
) AS "racketSport"
```

- **Doesn't count:** archived, non-bookable, no live court. The seeded non-bookable Sauna never could; a racket sport switched to "not booked" stops counting.
- **Staleness:** the value is per page load. An admin who adds the first racket court sees the rally after the next load. No invalidation, for an animation.

`docs/design-language.md` §5.5 already states the rule, so it stays. Its court sentence, "as an activity states no sport", becomes false and changes (plan T9).

## 9. UI behaviour

Open-ended lists are dropdowns (`AppSelect`; a sheet on phones). No chips, no explainer cards. Copy in §10. Colour via tokens; icons in `currentColor`.

### 9.1 New sport (`NewActivityDialog`)

Fields in order: **Sport**, **Název**, **Racket switch** (custom only), **Délka slotu**, the defaults note.

- **Sport** is `FormSelectField` with a leading icon per option, sorted by viewer language, with `Jiný sport` last and the generic icon. Placeholder `Vyberte sport`, required (form value `custom` = the api's null, the `NO_SURFACE` pattern). A preset already used stays selectable (decision 5).
- **Picking a preset** fills **Název** with the preset's name in the **centre's default language** (`i18n.getFixedT(centre.defaultLanguage)`; both languages are bundled), while the list reads in the viewer's. That is the same stored-name rule as today.
- **The untouched-name rule:** a later pick replaces the name only if it is empty or still equals the previous preset's default name. Anything the admin typed is kept. Picking `Jiný sport` never clears a typed name; it clears an untouched default and focuses the field.
- **Racket switch:** `FormSwitchRow`, off, shown only for `Jiný sport`, with a caption.
- **Submit:** `{ name, slotMinutes, sportPreset, racket }`; `racket` is sent only for custom. A name collision keeps today's inline `ACTIVITY_NAME_TAKEN`, plus toast. While waiting, the button shows the loader as every dialog does.

### 9.2 Edit sport (`NewActivityDialog` with `renaming`, ⋯ menu)

The menu item `Přejmenovat` becomes `Upravit`, and the dialog `Upravit sport`, with **Sport**, **Název**, the racket switch for custom, and no slot. It opens on the activity's current values. A doubtful or unmatched activity opens on `Jiný sport`, which is how an admin corrects it. The untouched-name rule applies against the current preset's default. Sends only what changed. Toast: the existing `catalogue.saved`. Archived sports open as today.

### 9.3 Court dialog (`ResourceDialog`)

**Povrch** options gain icons (`Neuvedeno` has none). Choosing `Jiný` reveals **Název povrchu** directly under the Povrch/Sporty row, optional, because existing unnamed `other` rows must stay valid. Max 40; empty sends null. Moving away from `Jiný` removes the field and sends null. Dropdown label stays `Jiný`.

### 9.4 Where the name shows

A shared `web/src/utils/surfaceLabel.ts`: `courtSurfaceLabel({ surface, surfaceName }, t, locale)` returns `surfaceName` when set, else the capitalised enum label. Used by `useCourtAttributes` (booking timeline, reception day and week), `CourtTiles`, and `resourceCaption` (lower-case enum label, name as typed).

**Group labels stay enum-only:** the booking surface filter, the price-list filter, surcharge labels and the read-only list header read `Jiný`, because each groups every named surface. Copy must not imply otherwise.

### 9.5 Sport icons

`web/src/components/icons/SportIcon.tsx`: `SportIcon({ preset, ...svgProps }: { preset: SportPreset | null })`, with an exhaustive `Record<SportPreset, Icon>`; null → generic.

| Place | Today | Now |
|---|---|---|
| `ActivityList` row | `SunIcon` or `CourtIcon` by `isOutdoorActivity` | `SportIcon` |
| `ResourceDialog` sports multiselect; `BookingRulesView` / `PayLaterListRow` | same | `SportIcon` |
| `ActivityCards` tile on the home page, muted when off, as `TileIcon` does | `CourtIcon` | `SportIcon` |
| `BookingPicker` activity select, reception `ActivitySelect`, price-lists `SportSelect` (leading icon + options) | `CourtIcon` | `SportIcon` of the selected, each option its own |

`isOutdoorActivity` then has no readers and goes (knip). No layout changes anywhere: every place already holds an icon. A court keeps its court icon (`CourtMapWindow`, order summaries, my bookings), since that names a court, not a sport. Skeletons are unchanged.

### 9.6 States

| State | Behaviour |
|---|---|
| No sports yet | Today's empty line and `Nový sport` |
| Dropdown open | Elevated surface, 44 px rows; phone sheet titled `Sport` |
| Archived sport | Its icon in the row's muted style, badge as today |
| Missing preset value | Field error `Vyberte sport` on submit |
| Name taken, refused save | As today |
| Dark theme | Icons follow `text`, `text-muted` |

Every interactive control keeps ≥ 44 px. The checklist's 4–8 are blocking under `guided`; composition follows existing screens and G-SP.

## 10. Copy

| Key | cs | en |
|---|---|---|
| `catalogue.sportPreset.<key>` | §3 | §3 |
| `catalogue.activity.sport` | Sport | Sport |
| `catalogue.activity.sportPlaceholder` | Vyberte sport | Choose a sport |
| `catalogue.activity.sportRequired` | Vyberte sport. | Choose a sport. |
| `catalogue.activity.customSport` | Jiný sport | Another sport |
| `catalogue.activity.racket` | Raketový sport | Racket sport |
| `catalogue.activity.racketCaption` | Centrum s raketovým sportem ukazuje při načítání rakety a míček. | A centre with a racket sport shows rackets and a ball while loading. |
| `catalogue.activity.edit` (replaces `rename`) | Upravit | Edit |
| `catalogue.activity.editTitle` (replaces `renameTitle`) | Upravit sport | Edit sport |
| `catalogue.resource.surfaceName` | Název povrchu | Surface name |
| `catalogue.resource.surfaceNameHint` | Nepovinné. Zákazník ho uvidí u kurtu. | Optional. Customers see it beside the court. |
| `errors.ACTIVITY_RACKET_NOT_CUSTOM` | Raketový sport se nastavuje jen u jiného sportu. | The racket setting applies to a custom sport only. |
| `errors.SURFACE_NAME_NOT_OTHER` | Název povrchu patří jen k povrchu Jiný. | A surface name goes with the surface Other only. |

`catalogue.activity.renamed` is removed. The report's copy is in §11.3. Nothing here promises more than the loader's animation.

## 11. Import

Against `docs/superpowers/specs/2026-10-31-data-migration-design.md` §3.3, §3.4, §6, §14.

### 11.1 Format (`api/src/import/format/files/config.ts`)

**`activities.csv`, new optional columns:**

| Column | Type | cs guide | en guide |
|---|---|---|---|
| `sport` | `oneOf(<24 keys>, 'custom')` | Předvolba sportu, například squash. Prázdné znamená odhad podle názvu, custom znamená vlastní sport. | The sport preset, such as squash. Empty means a guess from the name, custom means a sport of your own. |
| `racket` | `BOOL` | Raketový sport, jen u vlastního sportu. | A racket sport, for a custom sport only. |

**`resources.csv`:**

| Column | Change | cs guide | en guide |
|---|---|---|---|
| `surface` | `oneOf(...SURFACES)` → `text(40)`; `SURFACES` removed | Povrch: klíč jako clay, český název jako antuka, nebo vlastní text. | The surface: a key such as clay, a Czech name such as antuka, or text of your own. |
| `surface_name` | new, optional `text(40)` | Název povrchu, jen u povrchu other. | The surface's name, for surface other only. |

The key list stays in `config.ts`, as `import-format-pure` forbids importing it; a spec pins it to the generated enum. The natural keys are unchanged: `['name']`, `['name','activity_id']`.

### 11.2 Check (`api/src/import/check/`)

New `preset-rules.ts`, called through `FILE_RULES.activities` and `FILE_RULES.resources` in `row-pass.ts`. It writes **internal keys**, which `checksumOf` skips: they are ours, not the source's, so a richer alias table never makes an old row read as changed.

| Row | Writes | Problem (severity warning, column as named) |
|---|---|---|
| `sport` is a key | `_sport_preset = key` | none, the file said so |
| `sport` = `custom` | `_sport_preset` absent | none |
| `sport` empty, `matchSportPreset` = preset | `_sport_preset = preset` | `SPORT_MATCHED`, `name`, args `{ preset }` |
| = doubtful | absent | `SPORT_DOUBTFUL`, `name`, args `{ suggestion }` |
| = custom | absent | `SPORT_KEPT_CUSTOM`, `name` |
| `racket` true and no preset | `_custom_racket = true` | none |
| `surface` empty | absent | none (null, not stated) |
| `surface` exact key | `_surface = key` | none |
| `surface` by alias | `_surface` | `SURFACE_MATCHED`, `surface`, args `{ surface }` |
| `surface` unknown | `_surface = 'other'`, `_surface_name = text` | `SURFACE_KEPT_CUSTOM`, `surface` |
| `surface_name` given | `_surface_name` (wins over the above) | none |

An unknown surface no longer blocks the file, which is what "never lost" asks of it. **Contradictions** are blockers through `CONFIG_RULES`' existing `CONFIG_INVALID`: `racket` true with a preset from `sport` or the match → column `racket`; `surface_name` with a known surface other than `other` → column `surface_name`.

**Plan pass:** adoption stays exactly as in I10 (`liveByName`, exact name, ours wins). An adopted row writes nothing, so an admin's preset and surface survive. After adoption, a planned `create` in `activities` with a `_sport_preset` that a live non-archived activity of this centre carries gets `SPORT_ALSO_LIVE`, column `sport`, args `{ preset }`: that is how "Skvoš" beside a live "Squash" is seen before commit.

### 11.3 Report (`codes.ts`, `report/messages.ts`)

All under **Upozornění / Worth knowing**, each grouped under one heading with its count and row list, per §6 of the migration design. Args are preset and surface keys, never a value of a person. A warning needs no acceptance.

| Code | cs | en | Detail |
|---|---|---|---|
| `SPORT_MATCHED` | Podle názvu patří k předvolbě sportu. Název zůstane, jak je. Nesedí to? Vyplňte sloupec sport. | The name fits a sport preset. The name stays as it is. Not right? Fill in the sport column. | `{preset}` |
| `SPORT_DOUBTFUL` | Název se předvolbě jen podobá, sport se přenese jako vlastní. Sedí to? Vyplňte sloupec sport. | The name only resembles a preset, so the sport moves as a custom one. If it is right, fill in the sport column. | cs `Možná {suggestion}`, en `Perhaps {suggestion}` |
| `SPORT_KEPT_CUSTOM` | Název neodpovídá žádné předvolbě, sport se přenese jako vlastní. Předvolbu lze doplnit do sloupce sport nebo vybrat po importu. | The name fits no preset, so the sport moves as a custom one. Add a preset in the sport column or choose one after the import. | |
| `SPORT_ALSO_LIVE` | Tento sport už v centru je pod jiným názvem. Vznikne další. Je to tentýž? Použijte v souboru jeho název. | This sport is already in the centre under another name. Another one will be created. If it is the same, use its name in the file. | `{preset}` |
| `SURFACE_MATCHED` | Povrch jsme přiřadili podle názvu. | The surface was matched by its name. | `{surface}` |
| `SURFACE_KEPT_CUSTOM` | Tento povrch formát nezná. Kurt dostane povrch Jiný s tímto názvem. | The format does not know this surface. The court gets the surface Other with this name. | |

**Who confirms a doubtful match:** the person holding the report, by filling `sport` and re-running `check`; or the admin afterwards in "Upravit sport". Nothing waits for them.

### 11.4 Commit, coverage

- **I10's `steps/activities.ts`:** add `sport_preset, custom_racket` to the INSERT: `(${cell('_sport_preset')})::sport_preset`, `coalesce(${boolCell('_custom_racket')}, false)`.
- **I10's `steps/resources.ts`:** replace `(${cell('surface')})::court_surface` with `(${cell('_surface')})::court_surface`, and add `surface_name` = `${cell('_surface_name')}`. `DISTINCT ON` takes the first row's, as for the other columns.
- **`IMPORT_COVERAGE`: no change.** It classifies tables, no table is added, and `importable('catalogue_activity','activities')`, `importable('catalogue_resource','resources')` stay true. The coverage spec running green is the proof.
- **Migration design:** one line in §3.3's main columns naming the new ones.

### 11.5 Against I10

I10 is not on main yet: `api/src/import/commit/`, `api/src/import/steps/`, `api/src/import/check/config-rules.ts` exist only in its worktree. Files of I10's that must follow:

| File | Change |
|---|---|
| `api/src/import/steps/activities.ts` | §11.4 |
| `api/src/import/steps/resources.ts` | §11.4 |
| `api/src/import/check/config-rules.ts` | the two contradictions |
| `api/src/import/check/plan-pass.ts` | `SPORT_ALSO_LIVE` |
| `api/src/import/check/row-pass.ts`, `codes.ts`, `report/messages.ts` | the rules, codes and copy (I10 edits these too) |
| `api/test/import/commit-config.e2e-spec.ts` | stays green; new assertions go in the new spec |

**Order:** T1 (schema) may land before or after I10, as new columns are nullable or defaulted and I10's INSERTs stay valid. **T10 lands after I10 is on main**, on a tree rebased onto it. Until then an imported activity lands custom and an unknown surface still blocks, which is harmless with no live centre. T10 is the only task that waits; if I10 slips, everything else ships.

## 12. Centre modules

- A preset is not a module, and no field here knows about modules.
- **The single meeting point** is `offers.racketSport`. Modules adds one condition to that `EXISTS` (Rezervace on), so the owner's "only for centres that actually have reservations" holds with no change to the hook or any screen.
- **The bouldering gym** of that card is `climbing`, `bookable: false`. The presets already serve it, and its seed can use it.
- **`ActivityCards`** keeps its data source; Modules hides the block. Sport icons there aren't touched again.
- **Admin screens:** "Sporty a kurty" keeps working when Rezervace is off, or is hidden by nav, whichever that card decides. The dialogs need no change.
- **`racketSport` lives in `offers`**, which says what a centre has; the module record will say what it may show. They stay separate.
- **Seed:** `vychod` (§13) stays all-on; Modules adds its own centre.

## 13. Seed

- **Jih:** Squash, Badminton, Padel, Tenis, Beach volejbal, Nohejbal on their presets; Sauna (`products.seed.ts`) on `sauna`, still `bookable: false`. **Sever:** Tennis on `tennis`.
- **Deviation from the card:** the card lists a Stolní tenis at Jih, which doesn't exist there. It is **not added**, because public home, picker and reception specs pin Jih's sports; the preset is proven by the picker instead. Recorded here and in the plan's notes.
- **New centre `vychod`** ("Bowling Východ", id `a1b2c3d4-0000-4000-8000-000000000005`, CZK, cs, Europe/Prague, active), so Jih's counts stay:
  - `Bowling`, preset `bowling`, four lanes "Dráha 1–4": indoor, `surface: other`, `surfaceName: 'Syntetická dráha'`.
  - `Minigolf`, custom, non-racket, one outdoor resource, surface null.
  - No racket sport: proves dots, the generic icon and the named surface.
  - With a site row and hours, and whatever per-centre rows `PlatformCentresService.create` writes (default group, number series, settings), as the seed does for the others.
  - `api/test/platform/centres.e2e-spec.ts` pins four centres and goes to five with its row; `.wiki/dev-environment.md` gains the host (wiki point).
- **Idempotent**, by fixed ids, as every seed.

## 14. Gap mockups

A **scoped manual edit** of `docs/html/files/mockups.html`, not a regeneration, and the first web task. Existing frames aren't redrawn: the new ones say they supersede only the icon. Each frame carries `data-gap` and a `G-SP` label, in the file's own classes.

| Frame | Anchor | Shows |
|---|---|---|
| Sprite | the `<symbol>` block near `#i-court` | `#i-sport-<key>` ×24, `#i-sport-generic`, `#i-surface-concrete`, `-wood`, `-grass`, `-sand`, `-other`, in the set's stroke |
| G-SP1 | `screen-admin-resources` | Nový sport: empty, placeholder, desktop light and dark |
| G-SP2 | same | The Sport dropdown open with icons and `Jiný sport` last; phone sheet |
| G-SP3 | same | `Jiný sport` chosen: empty name, racket switch with caption |
| G-SP4 | same | Upravit sport; menu reading `Upravit` |
| G-SP5 | same | Court dialog, Povrch open with icons |
| G-SP6 | same | Court dialog, `Jiný` with Název povrchu; list caption showing the name |
| G-SP7 | same | The sports list with sport icons, one generic, replacing sun and court; light and dark |
| G-SP8 | `screen-public-home` | Tiles with sport icons, one off, one generic; phone and desktop |
| G-SP9 | `screen-admin-resources` | Icon sheet of all 30 at 24 px and 20 px, both themes, for the owner's look at them |

The web icon task copies paths from this sprite, so the drawing lives once in the design and once in code.

## 15. Security test plan

No new route or role, so no new role coordination, and Keycloak is untouched.

- **401:** `POST`/`PATCH` activities and resources without a token, with the new fields.
- **403:** `test-reception` on `POST`/`PATCH` activities and resources with `sportPreset`, `racket`, `surfaceName`; `test-customer` likewise. `test-reception` may read the new fields.
- **XC-3:** `PATCH` another centre's activity or resource → 404, unchanged.
- **400 (whitelist, validation):** unknown preset key; `racket: 'yes'`; `surfaceName` over 40; markup in `surfaceName` (PlainName); an unknown body field.
- **400 (rules):** `ACTIVITY_RACKET_NOT_CUSTOM`, `SURFACE_NAME_NOT_OTHER`.
- **DB:** both CHECKs refuse a raw write, including a name on a null surface.
- **Public read:** `sportPreset`, `surfaceName`, `racketSport` hold nothing personal; XC-19 text rendered as text (surface name with `<script>` in a browser check).
- **Import:** a `bts_import` row for another centre is refused as before; report canary still finds no personal value, and the new args are keys only.

## 16. Rollout and acceptance

| Deliverable | Risk | Real-runtime evidence |
|---|---|---|
| Schema, CHECKs | high | `\d catalogue_activity`, `\d catalogue_resource`, a refused raw write |
| Backfill | high | `SELECT name, sport_preset` on a seeded copy with old names inserted first; names byte-identical |
| Contract | medium | `curl` as `test-centre-admin` create, rename, 400; `test-reception` 403 |
| `racketSport` | medium | `curl /centre-context.js` on `jih` true, `vychod` false; archive every racket sport → false |
| Pickers, icons, loader | medium | Browser flow as `test-centre-admin`, phone and desktop, both themes |
| Import | high | `stage`, `check`, `commit` of a fixture on a test stack; XLSX rows; live rows |

No env vars, no secrets. Web and api ship together.

## 17. ADR drafts

Numbered at landing by `/wiki-sync`.

- **ADR-A: A preset names the sport, never the activity.** `Activity.sportPreset` is a nullable native enum, null meaning custom; `Activity.name` stays the one display name and is free to rename. A preset's racket flag lives in `SPORT_PRESETS` in `src/catalogue/presets/`, which is pure, public to the rest of the api through `catalogue-public-surface`, and bound by the new `catalogue-presets-pure`. Icons are our own drawings in the repo's outline set. *Why:* everything reads `name`, and one flag per preset. *Rejected:* a preset table; a racket column per row; a derived display name; third-party icon sets.
- **ADR-B: A named surface sits beside `other`.** `Resource.surfaceName` is a label, CHECK-bound to `surface = other`; pricing, filters and availability keep reading the enum, and group labels stay `Jiný`. *Why:* `surfaceFilter` and `appliesSurface` need no change. *Rejected:* per-centre surfaces. *Accepted limit:* a price list cannot tell two named surfaces apart.
- **ADR-C: Old names match once, exactly, and are never rewritten.** One data migration matches a normalised name to an alias; the TypeScript matcher adds `doubtful` for the import report only. *Why:* a wrong guess is worse than a generic icon. *Rejected:* lazy matching; fuzzy matching in the migration; an admin confirmation step.
- **ADR-D: The rally follows `offers.racketSport`.** Computed in the one offers statement, delivered by the boot script: a bookable, live racket-sport activity with a live court. Modules narrows that one condition. *Why:* no request before first paint. *Rejected:* a client query of activities.
- **ADR-E: Import adopts by name only, and writes derived values under internal keys.** A preset never merges rows; `SPORT_ALSO_LIVE` warns instead. `_sport_preset`, `_surface` stay out of the checksum. An unknown surface moves as a named `other` instead of blocking. *Why:* merging by guess is the expensive mistake. Extends data-migration ADR-A.

## 18. Spec ids and wiki points

**To promote in `docs/spec.md` (plan T1):**
- **RES-9 (after P3)** Sport presets. A centre picks a sport from a fixed list, each with its icon and racket mark, or adds its own with a generic icon and a racket switch. The display name stays editable and keeps the sport.
- **RES-10 (after P3)** A court's surface comes from a fixed list with icons; "other" may carry a name, shown beside the court, which pricing and filters treat as "other".

**Wiki points for `/wiki-sync`:** the card's open questions closed by §2, §7, §11; `Status`, `API surface`, and LOCKED plan link; glossary "sport preset", "custom sport"; the five ADRs; `dev-environment.md` gains `vychod`; `.wiki/INDEX.md` status.
