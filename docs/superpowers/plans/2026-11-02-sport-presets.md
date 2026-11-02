# Sport and Surface Presets Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** designed, not started. Card: [sport-presets](../../../.wiki/features/sport-presets.md). Centre modules follows.

**Goal:** A centre picks its sports and court surfaces from presets with fitting icons, keeps a custom entry for edge cases, and the rally loader shows only where a racket sport can really be booked.

**Architecture:** A nullable native enum on `Activity` says which sport it is, and never touches `name`. A preset's racket flag lives in pure code; a label on `Resource` names an `other` surface, and pricing and filters keep reading the enum. The loader reads one more field of the boot script's existing offers.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, React 19, MUI 9 (cssVariables), TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-02-sport-presets-design.md`, binding and cited as §N. Migration design: `docs/superpowers/specs/2026-10-31-data-migration-design.md`.

## Context

`Activity.name` is free text with no icon, so nothing knows what sport an activity is. The racket rally loader can't tell which centres have racket sports, so `useLoaderVariant` shows it at every centre. Setting up a centre also means typing each sport by hand.

`Resource.surface` is already a fixed enum, `CourtSurface`: clay, carpet, concrete, hard, artificial_grass, wood, sand, other. It has labels in cs and en, and three drawings shared across eight values, and "other" can't be named. Pricing reads surface through `surfaceFilter` and `appliesSurface`.

## Decided by the owner

- Sports and surfaces are picked from presets, with a fitting icon.
- A custom entry stays possible for edge cases.

## Proposed, to confirm at design

All confirmed at design, per the owner's rule to decide and record. §2 has the reasons.

- **Racket flag:** each sport preset says whether it is a racket sport, in code. The rally shows at a centre with at least one bookable, live racket-sport activity with a live court; every other centre, and the platform console, gets the three dots.
- **Custom sport:** a generic pennant icon, non-racket unless the admin says otherwise.
- **Custom surface:** a name **beside** `other`, a label only. The enum does not change.
- **Rename:** yes. `Activity.name` stays free text, and renaming keeps the preset, icon and flag.
- **Existing data:** one SQL data migration, exact normalised alias match, `name` never written, doubtful stays custom with no one asked.
- **Import:** `activities.csv` gains `sport` and `racket`; `resources.csv`'s `surface` takes free text and gains `surface_name`; report warnings. Adoption stays by name only. `IMPORT_COVERAGE` doesn't change.
- **Icons:** our own drawings in the repo's outline set; no third-party artwork.

## Requested UI change

| Screen | Change |
|---|---|
| `screen-admin-resources` | Adding a sport starts from an open-ended preset dropdown with icons, plus "Jiný sport"; the ⋯ menu's Přejmenovat becomes Upravit; a court's surface offers its presets with icons, plus a named custom surface |
| `screen-public-home` | Sports show their icon |
| Booking picker, reception calendar, price lists, booking rules | The icon slot beside a sport shows that sport's icon. No layout change |
| Loader | `useLoaderVariant` reads `offers.racketSport` |

Open-ended lists are dropdowns. No explainer cards.

## Mockups

New frames G-SP1–G-SP9 and the icon sprite (§14), drawn in T5 as a scoped manual edit of `docs/html/files/mockups.html`, not a regeneration, because the rest of the file holds owner-tuned screens.

## Acceptance

- The FE-visual-fidelity checklist applies against this document until the frames exist, and against the frames after. The card's fidelity is `guided`, because this changes implemented screens.
- A new centre can add its sports from presets without typing a name, and add a custom one.
- Every existing centre still works, with every activity and court keeping its name, prices and surface filter.
- The rally shows at a centre with a racket sport, and the dots at a centre with none.
- An import of old free-text names lands each on a preset or as custom, reported in the check report.

## Global Constraints

- **Decisions are the design's.** No question goes to the owner except a legal or account one; none is open.
- **Git:** own worktree of origin/main; commit, rebase on origin/main, gate on tsc, push, then `git update-ref refs/heads/main <pushed commit>`, chained with `&&`. Author Adam Balušeskul. Conventional commits. Never `--no-verify`, `--amend`, `git stash`, or an edited applied migration. CI is disabled. `node scripts/test-stack.mjs unlink` before removing a worktree.
- **Stacks:** `node scripts/test-stack.mjs up <n>`, `source ~/.bts-test-stack/stacks/<n>/env.sh`, `down <n>` when done. Playwright with `E2E_BROWSER_CHANNEL=chrome`. Ports 4173, 8113–8115 and the database `bookthesport` are the owner's. Never reset the OTP of, or delete, a `test-*` user.
- **Checks by risk:** low: focused tests plus one browser check. Medium: affected specs (`node scripts/e2e-affected.mjs --base origin/main --run`) plus phone and desktop in both themes. High: as medium, plus an independent review (`code-quality-engineer`). Full suite once per batch.
- **Data:** `docs/erd.md` in the same commit as the schema, never its line 3. `name` is never written by a matcher, migration or import of a live row.
- **Copy:** through `t()`, cs and en, exact text from §10 and §11.3. Colours through tokens; touch targets ≥ 44 px. No explainer or KPI cards. Don't edit `.wiki/`; report wiki points.
- **Parallel:** at most 3 tasks at once.
- **No screenshots to the owner:** refresh the live copy and say where to look, at batch end.

## Review Focus

1. **Two activities on one preset.** "Tenis venku" and "Tenis hala" both stay `tennis`, and both keep their prices. T3 e2e; T7 RTL for the untouched-name rule.
2. **The last racket sport goes away.** Archiving it, switching it to not booked, or archiving its last court turns `racketSport` false; restoring turns it back. T4 e2e.
3. **Named surface moves.** A court named "Tartan" moved to clay loses the name and moves out of an `other` price list; two differently named surfaces both match `surfaceFilter: other`. T3 e2e.
4. **Hostile old names.** "SKVOŠ", "stolní  Tenis", "Beach tenis", "Tenis a squash", "Kurt 1", "Hala", "   " and an already-chosen preset in the backfill. T1, T2.
5. **Re-run after an admin's edit and a grown alias table.** A second `check` and `commit` writes nothing, and an admin's preset on an adopted row survives. T10.

## Batches

| Batch | Tasks | Order | Full suite at end |
|---|---|---|---|
| A, api | T1 → T2 ∥ T3 ∥ T4 | T1 first | api `npm run verify` |
| B, web | T5 → T6 → T7 ∥ T8 ∥ T9 | needs T3, T4 | web `npm run verify` |
| C, import | T10 | needs T1 and **I10 on main** | api `npm run verify` |
| D, close | T11 | needs all | `node scripts/verify.mjs`; affected browser specs |

T10 is the only task that waits on I10 (§11.5). If I10 slips, batches A, B ship and T11 runs its import part after T10.

---

### Task 1: Schema, ERD, pure presets and matcher

**Owner:** api-dev. **Risk:** high. **Test stack:** 100.

**Files:**
- Modify: `api/prisma/schema.prisma`, `docs/erd.md`, `docs/spec.md` (RES-9, RES-10, §18), `api/.dependency-cruiser.cjs`
- Create: `api/prisma/migrations/<ts>_sport_presets/migration.sql`, `api/src/catalogue/presets/sport-presets.ts`, `api/src/catalogue/presets/preset-match.ts`
- Test: `api/test/catalogue/preset-match.e2e-spec.ts`; add to `api/test/catalogue/catalogue-constraints.e2e-spec.ts`

**Interfaces:**
- Produces: `SportPresetEnum`, `SPORT_PRESETS`, `RACKET_PRESETS`, `isRacketSport({ sportPreset, customRacket })`; `sportNameKey(name)`, `matchSportPreset(name): SportMatch`, `matchSurface(text)`; `SPORT_ALIASES`; columns `sport_preset`, `custom_racket`, `surface_name`.

- [ ] **Step 1: Write the failing specs.** In `preset-match.e2e-spec.ts`:
  - `it.each` of `sportNameKey`: `'SKVOŠ'` → `'skvos'`; `'Kurt na squash'` → `'squash'`; `'Tenis – hala 2'` → `'tenis'`; `'Kurt 1'` → `''`; `'Stolní  Tenis'` → `'stolni tenis'`.
  - `it.each` of `matchSportPreset`: `'Squash'`, `'Skvoš'`, `'Kurt na squash'` → preset `squash`; `'Stolní tenis'` → `table_tennis`, never `tennis`; `'Sauna'` → `sauna`; `'Volejbal juniorky'` → doubtful `volleyball`; `'Bedminton'` → doubtful `badminton`; `'Beach tenis'`, `'Tenis a squash'` → custom; `'Kurt 1'`, `'Hala'`, `'   '`, `'Minigolf'` → custom.
  - Every alias: `sportNameKey(alias) === alias`, and no alias under two presets.
  - `Object.keys(SPORT_PRESETS)` equals `Object.values(SportPreset)` from the generated client, and `RACKET_PRESETS` equals exactly squash, badminton, tennis, padel, table_tennis, pickleball.
  - `isRacketSport`: `{tennis,false}` true; `{bowling,false}` false; `{null,true}` true; `{null,false}` false.
  - `matchSurface`: `'antuka'` → clay, exact false; `'clay'` → clay, exact true; `'Umělá tráva'` → artificial_grass; `'Tartan'` → other, name `'Tartan'`.
  - In the constraints spec: raw `custom_racket = true` with a preset refused; raw `surface_name` with surface `clay` refused; **with a null surface refused**; on `other` accepted; an empty name refused.
- [ ] **Step 2: Run them.** `npm run test:e2e -- --testPathPatterns="preset-match|catalogue-constraints"`. Expected: FAIL, no module.
- [ ] **Step 3: Schema and migration.** §4.1 verbatim; `npx prisma migrate dev --create-only --name sport_presets`, then add the two CHECKs by hand to the generated file.
- [ ] **Step 4: Implement `sport-presets.ts` and `preset-match.ts`.** §3, §4.2, §7. The translation table is exactly §6's 40 characters. Longest aliases first in the contains test; edit distance over the whole key.
- [ ] **Step 5: Depcruise.** §4.2: `catalogue-public-surface` admits the two files; add `catalogue-presets-pure`.
- [ ] **Step 6: ERD and spec.** §4.3 with the next free Choice numbers; `Last updated`; RES-9, RES-10 from §18.
- [ ] **Step 7: Verify.** Same test command passes; `npm run ts:check`, `lint:check`, `knip`, `depcruise`; `IMPORT_COVERAGE`'s spec passes untouched.
- [ ] **Step 8: Commit.** `feat(api): add sport presets and a named surface to the catalogue`

**Real-runtime evidence:** on stack 100, `npm run migrations:run`, then `\d catalogue_activity`, `\d catalogue_resource` showing columns and CHECKs, and a raw `UPDATE` setting `surface_name` on a null surface refused.

### Task 2: Backfill

**Owner:** api-dev. **Risk:** high. **Test stack:** 101.

**Files:**
- Create: `api/prisma/migrations/<ts>_sport_presets_backfill/migration.sql`, `api/test/fixtures/sport-aliases-v1.ts`
- Test: `api/test/catalogue/sport-presets-backfill.e2e-spec.ts`

**Interfaces:**
- Consumes: T1's `matchSportPreset`, `SPORT_ALIASES`.
- Produces: the migrated column for every existing row.

- [ ] **Step 1: Freeze the alias fixture.** `sport-aliases-v1.ts`: a literal copy of §7.2's `(alias, preset)` pairs. It never grows, as the migration is frozen.
- [ ] **Step 2: Write the failing spec.** Insert rows in two centres with `sport_preset` null, then apply the migration file's SQL through the harness's raw exec:
  - Each fixture alias, in lower, upper and accented forms where they have one → its preset; `matchSportPreset(name)` agrees.
  - `'Kurt na squash'` → squash; `'SKVOŠ'` → squash; `'Stolní tenis'` → table_tennis.
  - `'Beach tenis'`, `'Tenis a squash'`, `'Volejbal juniorky'`, `'Minigolf'` → null.
  - An archived row and a soft-deleted row get theirs too.
  - A row already on `bowling` named "Squash" stays `bowling`.
  - `name` of every row is byte-identical before and after; `custom_racket` stays false.
  - A second application changes nothing, and `sport_name_key` no longer exists afterwards.
- [ ] **Step 3: Run it.** `npm run test:e2e -- --testPathPatterns=sport-presets-backfill`. Expected: FAIL, no file.
- [ ] **Step 4: Write the migration.** §6's text verbatim, with §7.2's pairs as `VALUES`.
- [ ] **Step 5: Verify.** The spec passes, and also on real PostgreSQL: `npm run test:e2e:pg -- --testPathPatterns=sport-presets-backfill`, because a `C` locale's `lower()` differs.
- [ ] **Step 6: Commit.** `feat(api): match existing sport names to presets`

**Real-runtime evidence:** on stack 101, with migrations up to T1 applied and seed loaded plus inserted names `Skvoš`, `Kurt na squash`, `Beach tenis`, apply the backfill; `SELECT name, sport_preset FROM catalogue_activity` before and after, showing the matches and unchanged names.

### Task 3: API contract

**Owner:** api-dev. **Risk:** medium. **Test stack:** 102.

**Files:**
- Modify: `api/src/catalogue/activities/activities.{dto,mapper,service}.ts`, `api/src/catalogue/resources/resources.{dto,mapper,service}.ts`, `api/src/common/dto/error.dto.ts`, `api/src/booking/availability/booking-availability.{dto,service,mapper}.ts`, `api/src/booking/calendar/calendar.{dto,service,mapper}.ts`, `api/src/booking/bookings/bookings.dto.ts` and its mapper, `api/openapi.json`
- Test: `api/test/catalogue/sport-presets.e2e-spec.ts`; add to `api/test/pricing/` a quote case

**Interfaces:**
- Consumes: T1.
- Produces: §5: `ActivityDto.sportPreset`, `ActivityDto.racket`; `sportPreset?`, `racket?` on bodies; `surfaceName` on `ResourceDto`, `DayResourceDto`, `SlotResourceDto`, `CalendarCourtDto`, `BookingResourceRefDto`; `BookingActivityDto.sportPreset`, `ReceptionActivityDto.sportPreset`; codes `ACTIVITY_RACKET_NOT_CUSTOM`, `SURFACE_NAME_NOT_OTHER`.

- [ ] **Step 1: Write the failing spec.**
  - Create with `{ name: 'Kurt na squash', slotMinutes: 30, sportPreset: 'squash' }` → 201, name as sent, `racket` true.
  - Create without the new keys → `sportPreset` null, `racket` false.
  - Two activities on `tennis` with different names → both 201.
  - PATCH name on a preset row → preset unchanged; PATCH preset → name unchanged.
  - Custom `{ sportPreset: null, racket: true }` → `racket` true; then PATCH `{ sportPreset: 'bowling' }` → `racket` false, `custom_racket` false in the DB.
  - `{ sportPreset: 'tennis', racket: true }` → 400 `ACTIVITY_RACKET_NOT_CUSTOM`.
  - Resource: `{ surface: 'other', surfaceName: 'Tartan' }` → stored; PATCH `{ surface: 'clay' }` → `surfaceName` null; `{ surface: 'clay', surfaceName: 'x' }` → 400 `SURFACE_NAME_NOT_OTHER`; `{ surface: null, surfaceName: 'x' }` → same 400; over 40 characters → 400; `'<b>'` → 400.
  - `ActivityDto.surfaces` holds `other` once for two named courts; `GET /booking/day?surface=other` returns both with their names.
  - Audit entry for a changed `sportPreset` and `surfaceName` holds old and new.
  - §15's 401 and 403: `test-reception`, a customer, no token; the 404 for another centre's row.
  - Pricing: a list with `surfaceFilter: 'other'` prices both named courts; `surfacesOf` unaffected; a court moved to clay leaves it.
  - `GET /booking/activities` and `GET /reception/calendar/activities` carry `sportPreset`.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=sport-presets`. Expected: FAIL.
- [ ] **Step 3: Implement** the DTOs, mappers and service rules of §5; add to both `AUDITED_FIELDS`; extend `ACTIVITY_SELECT` and the court selects in booking and calendar.
- [ ] **Step 4: Dump the spec.** `npm run openapi:dump`; the diff holds only the new fields, codes and enum.
- [ ] **Step 5: Verify.** Spec passes; `ts:check`, `lint:check`, `knip`, `depcruise`; `admin`, `booking`, `calendar` e2e suites that read these DTOs.
- [ ] **Step 6: Commit.** `feat(api): carry sport presets and surface names through the contract`

**Real-runtime evidence:** on stack 102 as `test-centre-admin`: `curl` POST with `sportPreset: padel`, PATCH rename, POST `racket: true` on a preset (400); as `test-reception`, POST 403; public `GET /booking/activities` showing `sportPreset`.

### Task 4: `offers.racketSport` and seed

**Owner:** api-dev. **Risk:** medium. **Test stack:** 103.

**Files:**
- Modify: `api/src/centre/centre-context.dto.ts`, `api/src/centre/centre-context.service.ts`, `api/openapi.json`, `api/prisma/seed/centres.seed.ts`, `catalogue.seed.ts`, `products.seed.ts`, `site.seed.ts`, `api/test/platform/centres.e2e-spec.ts`
- Test: `api/test/centre/racket-sport.e2e-spec.ts`

**Interfaces:**
- Consumes: T1's `RACKET_PRESETS`.
- Produces: `CentreOffersDto.racketSport: boolean`; `CENTRE_IDS.vychod`; `CATALOGUE_IDS.activities.vychodBowling`, `vychodMinigolf`.

- [ ] **Step 1: Write the failing spec.** `/centre-context.js` and `/centre-context`:
  - Jih true, Sever true, Východ false, Skript (no catalogue) false.
  - A custom activity with `custom_racket` and a court → true.
  - Archiving every racket activity, or `bookable: false`, or archiving the only court → false; restoring → true.
  - A racket activity with no court → false.
  - The offers read stays one statement (a query counter or log assertion, as the existing check of that comment; if none exists, a code-level check that `offersOf` calls `$queryRaw` once).
  - Seed: every Jih activity and Sauna on its preset; Sauna `bookable` false; `Minigolf` null preset; a lane with `surfaceName: 'Syntetická dráha'`; re-seeding changes nothing.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=racket-sport`. Expected: FAIL.
- [ ] **Step 3: Implement** §8's `EXISTS` inside `offersOf`'s statement, with `RACKET_PRESETS` as the bound array; the DTO field.
- [ ] **Step 4: Seed** per §13. No Stolní tenis at Jih (recorded deviation). Update the centres spec's count and row.
- [ ] **Step 5: Verify.** Spec passes; `tenancy`, `platform`, `centre` suites; `npm run seed` twice on stack 103.
- [ ] **Step 6: Commit.** `feat(api): say whether a centre has a racket sport and seed the presets`

**Real-runtime evidence:** `curl` of `jih.localhost` and `vychod.localhost` `/centre-context.js` on stack 103 showing `racketSport` true and false, the second after `npm run seed`.

### Task 5: Gap frames and the icon sprite (first web task)

**Owner:** web-dev. **Risk:** low. **Test stack:** none, a static file.

**Files:**
- Modify: `docs/html/files/mockups.html` only: the `<symbol>` block near `#i-court`, end of the `screen-admin-resources` and `screen-public-home` stages

**Interfaces:**
- Produces: sprite ids `i-sport-<key>` ×24, `i-sport-generic`, `i-surface-concrete|wood|grass|sand|other`; frames G-SP1–G-SP9.

- [ ] **Step 1: Draw** each symbol to §3's motifs, 24 viewBox, in the set's stroke; no copied artwork. Each must read at 20 px.
- [ ] **Step 2: Draw** the frames of §14 in the file's classes with §10's copy; `data-gap`, `G-SP` labels.
- [ ] **Step 3: Verify the edit is scoped.** `git diff --stat` shows one file; `git diff` holds additions only. Open the file: both anchors render, light and dark, and no other frame moved. `rg -o 'id="i-sport-' docs/html/files/mockups.html` lists 25 ids.
- [ ] **Step 4: Commit.** `docs(mockups): draw sport and surface pickers and their icons`

**Real-runtime evidence:** the file opened in a browser at `#screen-admin-resources` and `#screen-public-home`, phone and desktop frames seen in both themes. Tell the owner where to look. Their later tweaks are deviation lines in the running notes.

### Task 6: Icon set

**Owner:** web-dev. **Risk:** low. **Test stack:** 104.

**Files:**
- Create: `web/src/components/icons/sportIcons.tsx`, `web/src/components/icons/SportIcon.tsx`, `web/src/components/icons/SportIcon.test.tsx`
- Modify: `web/src/components/icons/icons.tsx`, `web/src/components/select/useCourtAttributes.tsx`, `web/src/features/dev-showcase/showcaseIcons.tsx`, generated `web/src/api/**`

**Interfaces:**
- Consumes: T3's generated `SportPreset`, T5's sprite.
- Produces: `SportIcon({ preset, ...svgProps })`; `SURFACE_ICON: Record<CourtSurface, ReactNode>` exported from a new `web/src/components/icons/surfaceIcon.tsx` for T8.

- [ ] **Step 1: Write the failing test.** `SportIcon`: for every `Object.values(SportPreset)` it renders an `svg` with `aria-hidden`, and the set of path contents across presets has 24 distinct values; `preset={null}` renders the generic, distinct from all of them. `SURFACE_ICON` has eight values, all distinct.
- [ ] **Step 2: Run it.** `npm run test -- SportIcon`. Expected: FAIL.
- [ ] **Step 3: Implement.** `npm run generate-api`. Copy the paths from the sprite through `createOutlineIcon`; an exhaustive `Record<SportPreset, …>`, so a new enum value fails `ts:check`.
- [ ] **Step 4: Verify.** Test passes; `ts:check`, `lint:check`, `knip`, `depcruise`.
- [ ] **Step 5: Commit.** `feat(web): add sport and surface icons`

**Real-runtime evidence:** the dev showcase on stack 104 showing every icon in both themes.

### Task 7: Sport picker

**Owner:** web-dev. **Risk:** medium. **Test stack:** 105.

**Files:**
- Modify: `web/src/features/catalogue/NewActivityDialog.tsx`, `activitySettings.schema.ts`, `ActivityHeader.tsx`, `ActivityList.tsx`, `ResourceDialog.tsx` (multiselect icons only), `ResourcesView.tsx` if it passes `renaming`; `web/src/i18n/locales/{cs,en}/translation.json`, `web/src/test/mocks/catalogue.mock.ts`
- Create: `web/src/features/catalogue/sportChoice.ts`
- Test: `web/src/features/catalogue/CatalogueDialogs.test.tsx`, `e2e/web/specs/admin-resources.spec.ts` (labels only)

**Interfaces:**
- Consumes: T6's `SportIcon`; T3's body fields.
- Produces: `CUSTOM_SPORT = 'custom'`; `sportOptions(t, locale)`; `presetDefaultName(preset, centreLanguage)`; `nextName({ current, previousDefault, nextDefault })`.

- [ ] **Step 1: Write the failing RTL tests.**
  - Options sorted for cs with `Jiný sport` last; each with an icon.
  - Submit with nothing picked → `Vyberte sport`, no request.
  - Pick Stolní tenis → name `Stolní tenis`, body `{ sportPreset: 'table_tennis' }` with no `racket`.
  - **At a centre with `defaultLanguage: 'en'` and cs UI:** the list reads Stolní tenis, the name fills `Table tennis`.
  - Pick Squash, then Padel → name `Padel`. Type "Kurt na squash", pick Padel → name stays. Pick Squash, then Jiný sport → name empty and focused. Type, then Jiný sport → name stays.
  - Jiný sport shows the switch; a preset hides it; body `{ sportPreset: null, racket: true }`.
  - Edit dialog on `tennis` opens on Tenis; rename only sends `{ name }`; menu reads Upravit; custom row opens on Jiný sport with its racket value.
  - `ACTIVITY_NAME_TAKEN` still sets the field error.
- [ ] **Step 2: Run them.** `npm run test -- CatalogueDialogs`. Expected: FAIL.
- [ ] **Step 3: Implement** §9.1, §9.2, the list row and multiselect icons of §9.5; §10's keys; remove `rename`, `renameTitle`, `renamed`.
- [ ] **Step 4: Verify.** Tests pass; `ts:check`, `lint:check`, `knip`, `jscpd`, `depcruise`; `npm run test -- catalogue`; `admin-resources.spec.ts` on stack 105.
- [ ] **Step 5: Commit.** `feat(web): pick a sport from presets`

**Real-runtime evidence:** Playwright on stack 105 as `test-centre-admin`, real login: Nový sport, Stolní tenis, created; rename to "Pingpong hala", icon stays; Jiný sport with the racket switch; phone sheet and desktop, both themes; `--mui-*` colours on the icon.

### Task 8: Surface picker and labels

**Owner:** web-dev. **Risk:** medium. **Test stack:** 106.

**Files:**
- Create: `web/src/utils/surfaceLabel.ts`
- Modify: `web/src/features/catalogue/ResourceDialog.tsx`, `resource.schema.ts`, `catalogue.format.ts`, `web/src/components/select/useCourtAttributes.tsx`, `web/src/features/booking/CourtTiles.tsx`, `web/src/features/booking/Timeline.tsx`, `web/src/features/reception-calendar/week/ResourceSelect.tsx`, `reception-calendar/day/DayGrid.tsx`, translations, `web/src/test/mocks/`
- Test: `web/src/features/catalogue/CatalogueDialogs.test.tsx`, `web/src/features/booking/` nearest test

**Interfaces:**
- Consumes: T6's `SURFACE_ICON`; T3's `surfaceName`.
- Produces: `courtSurfaceLabel({ surface, surfaceName }, t, locale)`.

- [ ] **Step 1: Write the failing tests.**
  - Povrch options carry icons; `Neuvedeno` none.
  - Picking Jiný shows Název povrchu; submit "Tartan" → `{ surface: 'other', surfaceName: 'Tartan' }`; empty → `surfaceName: null`.
  - Moving to Antuka hides the field and sends `surfaceName: null`.
  - An existing unnamed `other` court opens with an empty field and saves unchanged.
  - `resourceCaption` shows `Tartan`; with no name, `jiný`.
  - `courtSurfaceLabel` returns the name; else the capitalised label.
  - A court attribute reads `Tartan`; `<script>` in a name renders as text.
  - The booking filter option for `other` reads `Jiný`, whatever courts are named.
- [ ] **Step 2: Run them.** `npm run test -- CatalogueDialogs`. Expected: FAIL.
- [ ] **Step 3: Implement** §9.3, §9.4. `priceLists.format.ts`'s `surfaceLabel` is left alone: group labels stay enum-only.
- [ ] **Step 4: Verify.** Tests pass; workspace checks; `node scripts/e2e-affected.mjs --base origin/main --run`.
- [ ] **Step 5: Commit.** `feat(web): name a custom court surface`

**Real-runtime evidence:** on stack 106 as `test-centre-admin`: a court set to Jiný "Tartan"; as `test-customer`, the picker shows Tartan; a price list filtered to `Jiný` still prices it; phone and desktop, both themes.

### Task 9: Icons on readers, the loader, and docs

**Owner:** web-dev. **Risk:** medium. **Test stack:** 107.

**Files:**
- Modify: `web/src/components/motion/useLoaderVariant.ts`, `Loader.test.tsx`, `web/src/features/public-site/ActivityCards.tsx`, `web/src/features/booking/BookingPicker.tsx`, `web/src/features/reception-calendar/ActivitySelect.tsx`, `web/src/features/price-lists/SportSelect.tsx`, `web/src/features/booking-rules/BookingRulesView.tsx`, `PayLaterListRow.tsx`, `web/src/utils/resourceLabel.ts`, `web/src/test/fixtures/centre-context.ts`, `web/src/test/mocks/{booking,checkInCards,checkoutCards,platform}.mock.ts`, `docs/design-language.md`, `docs/testing-guide.md`
- Test: `web/src/components/motion/Loader.test.tsx`, `web/src/features/public-site/ActivityCards.test.tsx`

**Interfaces:**
- Consumes: T4's `offers.racketSport`, T6's `SportIcon`, T3's `sportPreset`.
- Produces: nothing further.

- [ ] **Step 1: Write the failing tests.**
  - Loader: context with `racketSport: true` → rally; `false` → dots; null context → dots. No fetch happens on render (MSW fails on any request).
  - `readCentreContext` accepts the new object, and reports `invalid` without the field.
  - `ActivityCards`: a tile for `squash` and one for null render different icons; muted when off; no layout change (its grid tests still pass).
  - `ActivitySelect`: the leading icon follows the selected sport.
- [ ] **Step 2: Run them.** `npm run test -- Loader ActivityCards`. Expected: FAIL.
- [ ] **Step 3: Implement** §8's hook, replacing the file's stale comment; §9.5's table. Remove `isOutdoorActivity`. The fixture sets `racketSport: true`, so existing tests keep their rally.
- [ ] **Step 4: Docs.** Design language §2: replace "It is the same for every sport, as an activity states no sport." with "It is the same for every sport: it shows the surface, and the sport's own icon names the sport."; §6 Icons gains a line on sport icons. Testing guide: sport pickers, `vychod`.
- [ ] **Step 5: Verify.** Tests pass; workspace checks; `npm run verify` in `web/` at batch end; affected specs.
- [ ] **Step 6: Commit.** `feat(web): show sport icons and rally only with a racket sport`

**Real-runtime evidence:** on stack 107: `jih.localhost` public home with icons and rally on a throttled load; `vychod.localhost` with dots, bowling and generic icons; `test-reception` calendar select; first paint has no new request (network log of the page load); phone and desktop, both themes.

### Task 10: Import follows (after I10)

**Owner:** api-dev. **Risk:** high. **Test stack:** 108. **Starts only when I10 is on main.**

**Files:**
- Modify: `api/src/import/format/files/config.ts`, `api/src/import/check/{row-pass,config-rules,plan-pass,codes}.ts`, `api/src/import/report/messages.ts`, `api/src/import/steps/{activities,resources}.ts`, `docs/superpowers/specs/2026-10-31-data-migration-design.md` (§3.3 line), `docs/testing-guide.md`
- Create: `api/src/import/check/preset-rules.ts`
- Test: `api/test/import/presets.e2e-spec.ts`

**Interfaces:**
- Consumes: T1's `matchSportPreset`, `matchSurface`; I10's `FILE_RULES`, `CONFIG_RULES`, `ADOPTIONS`, `cell`, `boolCell`.
- Produces: codes `SPORT_MATCHED`, `SPORT_DOUBTFUL`, `SPORT_KEPT_CUSTOM`, `SPORT_ALSO_LIVE`, `SURFACE_MATCHED`, `SURFACE_KEPT_CUSTOM`; internal keys `_sport_preset`, `_custom_racket`, `_surface`, `_surface_name`.

- [ ] **Step 1: Write the failing spec.** Fixture `activities.csv`, `resources.csv`:
  - The `sport` key list in `config.ts` equals the generated enum plus `custom`.
  - `Skvoš` → `SPORT_MATCHED`, detail `squash`; `Volejbal juniorky` → `SPORT_DOUBTFUL`, `Možná volleyball`; `Minigolf` → `SPORT_KEPT_CUSTOM`; `sport=bowling` on "Dráhy" → no problem, preset bowling; `sport=custom` on "Tenis" → custom, no problem.
  - `racket=true` with `sport=tennis`, and on a name that matches a preset → blocker `CONFIG_INVALID`, column `racket`; with `sport=custom` → committed `custom_racket` true.
  - `surface=antuka` → clay, `SURFACE_MATCHED`; `surface=clay` → no problem; `surface=Tartan` → `other` + name, `SURFACE_KEPT_CUSTOM`, no blocker; `surface_name` with `surface=clay` → `CONFIG_INVALID`; empty → null.
  - After commit: `name` exactly as in the file; columns as above; activities land archived, as before.
  - Adoption: a live "Squash" (preset set by admin) and a file row "Squash" with `sport=custom` → adopted, row unchanged. A live custom "Fun" with file row "Fun" `sport=squash` → adopted, stays custom.
  - `Skvoš` beside live "Squash" on the preset → **created**, archived, `SPORT_ALSO_LIVE`; not adopted.
  - Re-run: same files → every row `unchanged`, zero writes, and checksums are unaffected by the internal keys.
  - XLSX: all under the warning sheet, grouped under one heading with its count; commit needs no acceptance for them; the canary finds no personal value.
  - `IMPORT_COVERAGE` spec unchanged and green.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=import/presets`. Expected: FAIL.
- [ ] **Step 3: Format, rules, plan pass, messages** per §11.1–§11.3, with §11.3's exact copy.
- [ ] **Step 4: Steps** per §11.4.
- [ ] **Step 5: Verify.** Spec passes; all of `api/test/import`; `npm run verify` in `api/`. Add the §3.3 line to the migration design.
- [ ] **Step 6: Commit.** `feat(api): map imported sports and surfaces to presets`

**Real-runtime evidence:** on stack 108, the CLI's `stage`, `check`, `commit` with the fixture against a prelive test centre: the XLSX's Upozornění rows cited, `SELECT name, sport_preset, archived_at` and `surface, surface_name` from the live tables, and a re-run writing nothing.

### Task 11: Quality engineer

**Owner:** quality-engineer. **Risk:** high (card end). **Test stack:** 109.

**Files:**
- Create: `e2e/web/specs/sport-presets.spec.ts`
- Modify: `e2e/spec-map.json`

**Interfaces:**
- Consumes: everything above; seed `jih`, `sever`, `vychod`.

- [ ] **Step 1: Verify each acceptance line and §16** on the real stack (`test-centre-admin`, `test-reception`, `test-customer`, `test-platform-admin`), with the fidelity checklist under `guided` against G-SP1–G-SP9. Blocking: tokens, typography, states, `t()`, touch targets.
- [ ] **Step 2: Author the regression spec.**
  - Admin adds a sport from a preset and a custom one, renames, icon stays.
  - Named surface reaches the customer; `other` price list still prices.
  - Rally at `jih`, dots at `vychod` and on the platform console; archiving the last racket sport gives dots on reload.
  - Every seeded Jih activity keeps its name and prices.
- [ ] **Step 3: Run the full gates.** `node scripts/verify.mjs`, `npm run test:e2e:pg` once, affected browser specs. Report exact counts.
- [ ] **Step 4: Import.** If T10 is landed, check its evidence end to end; if not, say so explicitly and leave a follow-up against T10.
- [ ] **Step 5: Commit** the spec: `test(e2e): cover sport and surface presets`.

**Real-runtime evidence:** the Playwright run on stack 109 with real login, exact pass counts, phone and desktop, both themes. Then the wiki points of §18 go to the orchestrator for `/wiki-sync`.

## Implementation notes (running)

### Design decisions

- Design: the card's "Stolní tenis at Jih" seed is not added, as specs pin Jih's sports. The preset is proven by the picker (§13).
- T1: `matchSportPreset` gives `doubtful` for any non-exact key holding aliases of one preset, so a repeat with no other word ("squash skvos") suggests that preset rather than going custom. §7.1 names only the case with other words. Two presets within one edit of a key give `custom`, as §7.1's "exactly one" reads for containing.
- T1: `matchSurface` reads the eight enum keys before the aliases, case-sensitively, so `artificial_grass` is `exact` and `Clay` is an alias match. §7.2's `artificial_grass` alias can never be reached through `plainWords`, so the table omits it. The custom name is the text trimmed, and blank text gives `other` with no name, as the column's CHECK refuses an empty name. T10 skips an empty cell before calling it (§11.2).
- T2: the backfill spec runs the migration as a role made owner of `catalogue_activity`, with no superuser and no BYPASSRLS, because the harness's session is a superuser on both PGlite and the dev PostgreSQL and FORCE RLS binds neither. A control run with the `set_config` line removed writes nothing under that role, so the spec fails if the loop goes.
- T2: `TestDb` gains `ownerScript`: Prisma's raw calls prepare one statement, so a migration file needs the driver's simple protocol, as `prisma migrate deploy` uses.
- T4: the seed sets `customRacket: false` on every seeded sport as well as its preset, because a QE's custom racket on a seeded row would otherwise break the CHECK on a re-seed. A court's `surfaceName` is written as null when the seed names none, so a re-seed restores it.
- T4: Východ has no price list, staff or company, as §13 asks only for the rows a new centre gets. Its sports show on the public home and in the picker with free slots; pricing them is not this card's.
- T5: a closed Sport or Povrch field leads with the chosen option's icon (`FormSelectField`'s existing `icon`); an empty field and `Neuvedeno` have none. §9.1 and §9.3 name icons only on the options, and §9.5 already draws selects this way.
- T5: the Sport dropdown has 25 rows, so `AppSelect`'s search (over `SEARCH_THRESHOLD`) and its 236 px scrolling list apply, and the phone sheet confirms with `Potvrdit {{label}}`, as the shared select does. Povrch has 9 rows and no search. `Neuvedeno` takes no icon slot, so its text starts further left.
- T5: the racket icons lean by a `<g transform="rotate(-35 12 12)">`. T6 copies it with the paths.
- T5: frames beyond §14, because the states exist: G-SP1 with the required error and with a preset picked, G-SP2 scrolled to its end so `Jiný sport` shows last, G-SP4 on a custom sport, G-SP6 with no name, and G-SP9 also shows the three existing surface icons for comparison. Every frame but G-SP9 is drawn at phone and desktop width in both themes; §14 asks fewer.
- T3: `PlainName` trims and refuses control characters, but it accepts markup, while T3 and §15 ask for a 400 on `<b>`. `surfaceName` adds its own rule against `<` and `>` (`surfaceName must not contain markup.`); other catalogue names are untouched, so an activity or court name still takes them, rendered as text (XC-19).
- T3: a preset sent with `racket: true` is a 400 even on a custom row, as the merged preset decides (§5). A name sent with a move off `other` is a 400; only a move with no `surfaceName` key clears the stored one.
- T3: the wire and stored presets convert through `sportPresetToDto` and `sportPresetFromDto` in `presets/sport-presets.ts`, one exhaustive table for the activities, booking and calendar mappers, as the Prisma type and the wire enum don't assign to each other.
- T6: `sportIcons.tsx` holds only the 25 drawings and `icons.tsx` gains the 5 surfaces beside clay, carpet and hard, each generated from the sprite and compared with it symbol by symbol. `SportIcon` takes `SvgIconProps`, so T7–T9 can pass `color` or `fontSize` as with any other icon. `SURFACE_ICON` moves out of `useCourtAttributes`, so courts on concrete, wood, grass, sand and other change drawing already, on the booking timeline, reception's day grid and week select.
- T6: the showcase's sheet labels sports by enum key, as the cs and en sport names are T7's keys; the surfaces use `catalogue.surface.*`.
- T7: picking Jiný sport moves the caret to Název only when the name ends up empty; a kept typed name needs no typing. The focus waits a tick, because the closing dropdown hands it back to its trigger first.
- T7: an edit that changed nothing closes with no request and no toast, as §9.2 sends only what changed. Moving a custom racket row to a preset sends `{ sportPreset }` alone and the api clears the flag; a racket switch flipped and then left behind a preset pick is not sent.
- T7: `FormSelectField` marks its trigger `aria-invalid` on a field error, through a new `invalid` on `AppSelect`, so the existing `SurfaceTrigger` ring draws G-SP1's error. This reaches every `FormSelectField` that can show an error. `FormTextField` gains `inputRef`, as its `field.ref` lands on MUI's root and can't take focus.
- T7: the dialog's prop is `editing` and the header's `onEdit`, as they no longer only rename; `ActivityList` and `ResourceDialog` lose their `resources` prop, whose only reader was `isOutdoorActivity`.
- T10: `surface` and `surface_name` are the format's `text(40)`, whose `parseText` already counts with `Array.from`, so `char_length`'s code points: 40 emoji load and 41 are `TEXT_TOO_LONG`, pinned by reading `char_length` back. The DTO's fix was not on main at landing and nothing is shared, as `import-format-pure` forbids importing it. The name is deliberately not NFC-normalised: NFC can lengthen a string (U+0958), so a 40-character cell could then break the CHECK at commit.
- T10: `surfaceColumn` in `config-rules.ts` refuses at check everything that could reach `catalogue_resource_surface_name` or the DTO's rules: `surface_name` beside a known surface or **an empty `surface`** (null surface, which §11.2's table doesn't name), `<`, `>` and control characters. The column is `surface_name`, or `surface` when the free text came from there. A tab or line break is refused rather than folded as `PlainName` folds it: the format lets them through for notes, and a blocker names the row.
- T10: `racket=true` with a doubtful name is a custom racket sport, as §11.2's "no preset" reads.
- T10: alias `kluziste` added for "Kluziště"; §7.2's `klusiste` misses the real word. `SPORT_ALIASES` only: the backfill and `sport-aliases-v1.ts` stay frozen, so an existing "Kluziště" stays custom until an admin picks. The "every frozen pair still present" check needed no change.
- T8: moving off `Jiný` empties the form's `surfaceName` and clears its error, so a refused text in a hidden field can't block the save, and coming back to `Jiný` starts empty. `Timeline.tsx`, `DayGrid.tsx` and `ResourceSelect.tsx` needed no change: their DTOs already carry `surfaceName`, and all three read `useCourtAttributes`.
- T8: the `.seg` Umístění buttons and the `.toggle` are 40 px and 28 px in the frames; `Segment` and `ToggleSwitch` already give 44 px targets, measured in the browser. No change to either.
- T9: `components/icons/activityOption.tsx` maps an activity to a dropdown row, as four places (`BookingPicker`, `ActivitySelect`, `SportSelect`, `BookingRulesView`) build the same row. T7's multiselect can use it too.
- T9: the pay-later row's title icon is the generic pennant, as it heads a list of several sports. `BookingRulesView` stops fetching courts, which only `isOutdoorActivity` read.
- Review MEDIUM, raw 23514 on a surface name: `CharLength` counts code points, as `char_length` does, because `Length` skips U+FE0E and U+FE0F. `PlainName` uses it, which also closes the same 500 on a provider's `mark` and a `block_reason`. A customer note and a support reason have the same CHECK on their own `Length`, so they take it too. Columns with no CHECK now count the same way, so a 60-character activity or court name holds 60 code points, no more emoji than that.
- Review LOW, the desk caches "no price": `useNewBookingPrice` takes `staleTime` 0 for an unpriced answer, as the picker does, and keeps the app's 30 s for a priced one. The dialog's desk create still only toasts a `PRICE_UNAVAILABLE`; the brief did not ask for that one.
- Review LOW, stale price after a refusal: a write answered `PRICE_UNAVAILABLE` invalidates the price keys in the picker and in checkout. A failed refetch keeps its last answer, so checkout reads the query's error and moves to `CheckoutOffPage`, with no figures and the title `checkout.unpricedTitle`, as it had no unpriced state to move to. The mockup has no frame for it; the card is G15's. A quote that errors for the current choice no longer counts as `answered`: the page shows the code's message or `common.error.retryLater` with a `checkout.retry` button. The exception is a refused add-on (`ADD_ON_NOT_OFFERED` and the rest of `GONE`), whose button stays live, as the press is what finds the add-on and takes it off (G17).

### Deviations

- T10, against what I10 landed: `FILE_RULES`, `CONFIG_RULES` and `ADOPTIONS` are as §11.5 says, with file rules running first, so `CONFIG_RULES` sees the internal keys. `CONFIG_RULES` gets `normalized` only, so a contradiction can't see the row's other problems: a `surface` over 40 characters beside a `surface_name` also reports `surface_name`, until it is fixed. Resources adopt by exact name **and** a link to the row's activity, not by name alone as §11.2 reads. `unifyRepeatedIds` rehashes a repeated id's checksums, still only of the rows' own, so internal keys stay out. `commit-config.e2e-spec` can't stay untouched as §11.5 says: its exact list on "Špatná" gains `SPORT_KEPT_CUSTOM`. `format.e2e-spec`'s pin of `surface` to the enum became one of `sport`.
- T10: §11.2's name and surface warnings are dropped from a row that plans `adopt` or `unchanged` (`dropPresetNotes`). Such a row writes nothing, so "Kurt dostane povrch Jiný" would be false, and the common path is an admin's own courts mapped by a file. A re-run therefore reports none of them. `SPORT_ALSO_LIVE` was only ever for a `create`.
- T6: Házená and Masáž are redrawn in the sprite and the code, in the same commit, at the task's request. Házená keeps the open hand with three fingers, a thumb and a bigger ball, because four fingers merged at 20 px and the small ball read as a fifth. Masáž is two open hands over a curved back, as the old mitten pair with crossing thumbs didn't read as hands. G-SP9 and every frame use the sprite by reference, so they follow.
- T6: beyond the plan's file list: `ShowcaseIconSheet.tsx` with a section in `ComponentShowcase.tsx` and its styles and locales, instead of `showcaseIcons.tsx`, which stays as it is. T3's contract makes `surfaceName` and `sportPreset` required, so the web fixtures it breaks gain them (`surfaceName: null`, `racket: false`, the preset of a named sport) here, the first web commit on top of it, rather than in T7–T9.
- T2: §6's `WHERE` gains `AND NOT a.custom_racket`. A row marked as a custom racket sport named "Tennis" would otherwise break `catalogue_activity_racket_custom` and abort the whole deploy. T3's API can write such a row on any database that has T1 but not this migration. Such a row stays custom.
- T1: the SQL came from `prisma migrate diff --from-config-datasource --to-schema --script` on stack 100, not `migrate dev --create-only`, which refuses a non-interactive shell (the Credit plan's note). Same generator; the two CHECKs were appended by hand. Timestamp `20261102001500`, from the clock at generation.
- T4: `booking.seed.ts` and the `pricing-constraints`, `tenancy-invariants`, `suspended-centre`, `centre-context` and `centre-offers` specs change too, beyond the plan's file list. `seedJihRules` walked every seeded activity except Sever's, so it now leaves out Východ's as well; the specs pin the centres and the exact offers object. None is weakened: each pinned value is now exact for five centres.
- T4: `keycloak/realm-export.json` gains the `vychod` hosts beside `sever` and `skript`, for a fresh import. The running Keycloak does not re-import: `web-hosts-ensure` adds them (see the wiki point).
- T3: `test-customer` gets the repo's 404 on the staff routes, not §15's 403: `expectStaffProtected` pins the unknown-route answer for anyone without a membership (XC-3). Reception gets the 403.
- T3: the quote case is its own spec, `api/test/pricing/named-surface.e2e-spec.ts`, not a case in `quotes.e2e-spec.ts`: it moves courts and publishes lists, which that suite's shared seed can't take. `surfacesOf` is a web function, so T3 pins the api's side, `ActivityDto.surfaces`.
- T7: `sportChoice.tsx`, not `.ts`, as `sportOptions` carries each option's icon. Stack 106 as dispatched, not the plan's 105. `ResourcesView.test.tsx`, `FormTextField`, `FormSelectField` and `AppSelect` change beyond the plan's file list, and the `admin-resources.spec.ts` create step now picks Jiný sport, more than a label.
- T8: the shared select list stops at 236 px, which would hide four of Povrch's nine rows, `Jiný` among them, with nothing showing the list goes on. G-SP5 draws all nine, so `AppSelect` and `FormSelectField` gain `uncapped`, used only by Povrch. On a short window MUI's popover paper still bounds it and shifts it up; the desktop dialog at 620 px keeps every row reachable.
- T8: beyond §10's copy, `catalogue.resource.surfaceNameMarkup` ("Název povrchu nesmí obsahovat znaky < a >.") under the field. T3's api refuses `<` and `>` with `VALIDATION_FAILED`, which would otherwise be only a generic toast with nothing pointing at the field.
- T9: real-runtime check ran on stack 108, not the task's 107, and at `guided` against G-SP8, as dispatched. `squash` in `receptionCalendar.mock.ts` is exported and `centreContext.test.ts` and a new `ActivitySelect.test.tsx` change, beyond the plan's file list; `{booking,checkInCards,checkoutCards,platform}.mock.ts` and the fixture needed no change, as T4 and T6 carried them.
- After close: the calendar's court attributes now show when any court has a named surface or courts differ by displayed label (`showsCourtSurfaces`), since `activity.surfaces` holds `other` once however many names it covers. `ActivitySelect` and `SportSelect` use `uncapped` up to `SEARCH_THRESHOLD` (10), the point where search begins, so a list never scrolls at its cap without the search field; MUI's popover paper bounds it on a short window.

### Tradeoffs

- T4: the one-statement rule is checked in code, since no query counter exists: `offersOf` holds one `$queryRaw` and one `txHost` use.
- T10: a contradiction blocks even on a row already committed or adopted, as the row pass knows nothing of refs. So if the alias table grows to match a name imported with `racket=true`, the next `check` blocks that row until the file says `sport=custom`. It is safe and says what to do, and it can only happen on a re-run after a release that adds an alias; following refs first would move the rule out of `CONFIG_RULES`.

### Open questions
