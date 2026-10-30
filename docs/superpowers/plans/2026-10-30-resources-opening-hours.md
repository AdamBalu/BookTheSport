# Resources and Opening Hours Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A centre admin configures sports, courts, add-ons, weekly opening hours, exceptions and court closures. Later cards get one availability resolver, and the public home shows the centre's opening hours.

**Architecture:** The new `src/catalogue` module holds activities, resources and add-ons, plus opening-hours schedule versions, exceptions and closures with exact instants. A pure availability resolver is exposed to staff and to later cards. Closure writes call a `CLOSURE_IMPACT` port, which customer-booking rebinds. Local time is converted only in `local-time.ts`, using `@date-fns/tz`.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, React 19 + MUI 9 + TanStack Query + Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-resources-opening-hours-design.md` (binding; this plan cites it as §N). Spec IDs: RES-1–RES-5, RES-7, RES-8; the admin half of BKG-14; XC-26; XC-27. Mockups: `docs/html/files/mockups.html#screen-admin-resources`, `#screen-admin-opening-hours` and `#screen-public-home` (hours card).

## Global Constraints

- **Effective fidelity: strict.**
  - Gap drawings G1–G9 (§8.2) are drawn into the mockups before T5 and T6.
  - Deviations D1–D7 (§8.1) are recorded in the running notes by the web task that ships them.
- **Access:**
  - catalogue reads need `Access.staff('reception')`; writes need `centre_admin`;
  - `GET /opening-hours/public` is public and centre-scoped;
  - the security plan is §10.1.
- **Data rules:**
  - activities, resources and add-ons are archived, never deleted;
  - past schedule versions, exceptions and closures are immutable;
  - every mutation writes exactly one audit entry, none for a no-op.
- **Time:**
  - times of day are minutes 0–1440, seasons are MMDD;
  - only `src/catalogue/availability/local-time.ts` converts local time to instants; the web never converts.
- **Error codes:** all 15 from §4 are added in T1.
- **Copy:** all through `t()`, in cs and en. Copy promises only what the system does: the closure flag and e-mail are "pending customer-booking", never claimed.
- **Reserved ports:** 4173 and 8113 belong to the owner's live copy. Never bind them, never kill those processes.
- **Multi-agent commit rule** (binding):
  - build a private index from the current HEAD;
  - stage only your own paths; for a shared file, stage HEAD plus your hunk only;
  - check that `git diff --cached --name-only HEAD` lists only them, and that HEAD has not moved;
  - never `--no-verify`, never `git add -A`.
  - Do not commit `api/openapi.json`; the orchestrator regenerates it after phase B.
- **Running notes:** every implementer appends to `## Implementation notes (running)` below as they work.

## Review Focus

1. **A closure that crosses midnight or the 2026-10-25 DST night.** Expected: stored as exact instants and listed in local time as entered. Test: T3 `resource-closures.e2e-spec.ts`.
2. **Changing next week's hours while today's version is in force.** Expected: an upcoming version, today unchanged, deletable. Test: T3 `opening-schedules.e2e-spec.ts`.
3. **The same court name on two sports, e.g. Squash "Kurt 4" and Tenis "Kurt 4".** Expected: allowed; a second Squash "kurt 4" gives 409. Test: T2 `resources.e2e-spec.ts`.
4. **A season that wraps the year (1. 10.–30. 4.).** Expected: in season in January, out of season in June. Test: T4 `availability.e2e-spec.ts`.
5. **Reception opening an admin screen URL directly.** Expected: the not-found / forbidden view, and every mutation 403. Tests: T5 and T6 component tests plus the §10.1 api matrix.

---

### Task T1 (api-dev): schema, migration, ERD, constraints, seed, foundations
Covers §3, §6, §9 and §10 T1. File list, acceptance and evidence are as in §10 T1. ERD delta: the §3 fragment, Entities rows, Enums, Choices 30–35 and `Last updated`; never line 3.

### Task T2 (api-dev; after T1): activities, resources, add-ons
Covers §4, §5 and §10 T2.

### Task T3 (api-dev; after T1): schedules, exceptions, closures
Covers §4, §5, §6 and §10 T3. The `CLOSURE_IMPACT` fake proves the call happens in the same transaction and that a rollback undoes the closure.

### Task T4 (api-dev; after T1): availability resolver and public hours
Covers §7 and §10 T4. The resolver is pure (depcruise `catalogue-resolver-pure`).

### Gap drawings G1–G9 (orchestrator, before phase C)
`screen-admin-resources` states for G1–G5 and `screen-admin-opening-hours` states for G6–G9, drawn into the mockup sources and assembled into `docs/html/files/mockups.html`.

### Task T5 (web-dev; after T2 and G1–G5): Sporty a kurty
Covers §8 `features/catalogue` and §10 T5. Records D1–D4 and D6.

### Task T6 (web-dev; after T3 and G6–G9): Otevírací doba
Covers §8 `features/opening-hours` and §10 T6. Records D5 and D6.

### Task T7 (web-dev; after T4): public home hours card
Covers §8 `screen-public-home` and §10 T7. Records D7.

### QE (phase end)
As in §10 QE. Preconditions:
- dev stack up, migrations and seed applied (jih catalogue per §9);
- api and web on ports that are not reserved.

## Phases

A: T1 ∥ gap drawings → B: T2 ∥ T3 ∥ T4 → orchestrator regenerates `openapi.json` → C: T5 ∥ T6 ∥ T7 → QE → `/wiki-sync`.

## Implementation notes (running)

### Design decisions
- T1: `catalogue_activity_lengths` also enforces §2.1 slot ≤ min and min/max as multiples of the slot, plus `offered_minutes IS NOT NULL` without null elements (Prisma creates `Int[]` as a nullable column). "Offered ⊆ [min, max], multiples of the slot" stays a service rule (no array CHECK).
- T1: `ResourceActivity` gets `@@index([centreId, activityId])` for "the resources of an activity"; the unique `(centre_id, resource_id, activity_id)` serves the other direction.
- T1 seed: ids are `ca7a0000-0000-4000-8000-0000000<kind><nnnn>`, exported as `CATALOGUE_IDS` (activities, `squashKurt4`, `hriste`, `severCourt1`, the closure). Each run resets `archivedAt` / `deletedAt` of seeded rows. 26. 3. and 29. 3. 2027 are both "Velikonoce", 24.–26. 12. 2027 is "Vánoce" like 2026. sever's Tennis takes the §2.1 create defaults (slot 60, 60/120, offered [60], horizon 14, calendar).
- T1 `local-time.ts`: `todayIn(tz, now = new Date())` takes an optional `now` for determinism; a spring-forward gap resolves to the transition instant by minute bisection; `instantAt` throws on a minute outside 0–1440 or a non-calendar date.
- T1 `expectForeignCentre404(app, method, url, body?)` calls as test-centre-admin (so no 403 can mask a leak) and expects `404 NOT_FOUND` with any message (P2025 or a service's own NOT_FOUND). It is used now by `test/staff/staff.e2e-spec.ts` (sever's member on jih).
- T1: `TenantTx` stays module-private in `closure-impact.port.ts` (house style: each module declares it; knip flags an unused exported type). `SavedClosure` is exercised by `test/catalogue/closure-impact.e2e-spec.ts`.
- T2: one per-centre transaction-scoped advisory lock (`catalogue:<centreId>`, `CatalogueScope.lock()` in `src/catalogue/catalogue-scope.ts`) serialises every activity, resource and add-on write. The limits, the resource name rule and the archived-parent rules are therefore checked with no concurrent write in between. It replaces the design's `FOR UPDATE` on the involved activity rows, and is stronger: it also covers the centre-level limit counts.
- T2: activity and add-on names have no pre-check; the `lower(name)` partial unique is the rule. A P2002 from that model's create, rename or restore maps to `ACTIVITY_NAME_TAKEN` / `ADD_ON_NAME_TAKEN` by model (`withNameRule`), never by the column list. It is proven on PGlite (specs) and on real PostgreSQL (runtime evidence). The resource name rule is one raw `lower(r.name) = lower(...)` query over the shared activities, the same comparison as the indexes.
- T2: the resource name rule runs on create, on restore, and on update only while the resource is not archived. Only newly added activities must be non-archived; an archived activity the resource already serves may stay in `activityIds`. A changed set is diffed (removed links deleted, added links inserted with `updatedBy`).
- T2: every 400 has one source. DTO bounds answer `VALIDATION_FAILED`: slot in {15, 30, 60}; min and max 15–480; offered 1–8 integers 15–480; horizon 1–365; MMDD 101–1231; `includeArchived` only `true` / `false`. The merged §2.1 rules answer `INVALID_BOOKING_LENGTHS`, a non-calendar MMDD (0230, 0431, 1000) answers `INVALID_SEASON`, and a disabled default mode answers `PICK_MODE_DISABLED`.
- T2: `GET /catalogue/resources?activityId=` and `GET /catalogue/activities/:id/add-ons` look the activity up first, so a foreign or unknown id answers 404 (§10.1), not an empty page. Archived activities and resources stay readable by id and in `includeArchived=true` lists.
- T3 schedules: `PUT` upserts the scope's version for `validFrom` under `SELECT … FOR UPDATE` on that row; a concurrent first save of the same version is P2002 → 409 `CONFLICT`; an identical save writes nothing and audits nothing. `DELETE` is a hard delete with its hours (`OpeningSchedule` is not soft-deleted, and its partial uniques have no `deleted_at` clause, so a deleted date must be free again). Today's version is in force: deleting it answers 409 `OPENING_SCHEDULE_PAST` like a past one; it stays editable.
- T3 exceptions: `GET /opening-hours/exceptions` without `resourceId` lists every exception (the centre's and the resources'), with it only that resource's; `endsOnOrAfter` defaults to today. A `PATCH` may not move `dateTo` before today either (409 `OPENING_EXCEPTION_PAST`), so no write produces a past exception.
- T3 closures: an unchanged `PATCH` writes nothing and calls `countAffected` (with `excludeClosureId`) instead of `closureSaved`. The list calls `countAffected` once per row of the page: the port has no batch method (the default binding is free; customer-booking may add one). `endsAtMinute` is read back from the instant, so an end entered as 24:00 lists as the next day's 0:00.
- T3 `/impact` (T1 review 4): the count is the **total** of affected bookings, `excludeClosureId` included; who is newly e-mailed is `closureSaved`'s business. Documented in `closure-impact.port.ts`, with the binding contract (an implementation injects only global providers; the binding module imports only its class file, never a module).
- T3: a 23P01 (P2039) is mapped by the model written, in `opening-hours/overlap.ts` (`rethrowOverlap`); the constraint name only cross-checks it, and `''` (a localised `lc_messages`) still maps (T1 review 2). Exceptions and closures are always queried directly with an explicit `deletedAt: null`, never through an `include`, and every by-id write reads the active row first (404 otherwise; T1 review 1).
- T3: own providers `HoursScope` (centre, zone, today, actor) and `ResourceLookup` (resource by id under RLS → P2025 404), separate from T2's `CatalogueScope`, so neither commit depends on the other. `IsLocalDate` (`src/common/validation/is-local-date.decorator.ts`) validates `YYYY-MM-DD` calendar days on the wire; T4 may reuse it.
- T3 (T2 review): every schedule save, exception create/update and closure create/update takes T2's per-centre catalogue write lock (`CatalogueScope.lock()`, `pg_advisory_xact_lock`) first, so a closure or exception cannot race the archive of its resource. Deletes read no catalogue state and take no lock.
- T2 review: by-id reads and audit entries use the row's id, so an upper-case path UUID (which `ParseUUIDPipe` accepts) answers the same derived fields. A PATCH of a live resource must leave at least one non-archived activity in `activityIds`, else 409 `CATALOGUE_ITEM_ARCHIVED` (the restore rule); an archived resource is not held to it.
- T4 resolver: a resource takes part when it is not archived and serves a non-archived activity (the queried one, when given); an unknown or foreign `activityId` / `resourceId` is P2025 → 404, an archived one resolves to no resources. Closures in `AvailabilityDto` are clipped to the day; a range that falls wholly into a spring-forward gap is dropped. For `audience=customer` the days after today + `horizonDays` keep `open` and `inSeason` and have an empty `bookable`; today's `bookable` starts at now.
- T4: `AvailabilityService` takes the caller's tenant transaction (`resolve`, `centreDay`, `publicHolidays`, plus `centreWeek` for the public card); `get(query)` is the staff route's entry on `txHost.tx`. The timezone comes from `CentreContextStore`. Exceptions and closures are queried directly with an explicit `deletedAt: null`, never through an `include` (T1 review).
- T4 `local-time.ts`: `wallMidnight` now refuses a rolled-over month or year (2026-13-01, 2026-00-15) and builds the date with `setUTCFullYear`, so 0050-01-01 stays year 50; an unknown zone throws `"<tz>" is not a known timezone.`; new `datesBetween(from, to)`.
- T3 review: every schedule, exception and closure write takes the catalogue lock first, deletes included, and every `update` / `softDelete` repeats `deletedAt: null` in its `where`, so the loser of a write/delete race answers P2025 → 404. A schedule `PUT` and `DELETE` of the same version serialise on the lock, so the `PUT` never inserts hours under a deleted schedule (P2003).
- T3 review: after the by-id lookup the row id is used everywhere (audit `entityId`, `id: { not }` filters, every port argument), so an upper-case path UUID audits lower-case. The port gained `countAffectedMany(tx, windows)` (the list makes one call per page; the default binding answers zeros) and documents the design §6 "affected" definition and that `closureSaved` returns the total under the saved window.
- T3 review: `IsLocalDate` accepts only years 2000–2100 (same message), and `endsAfter` must name its offset (`Z` or ±hh:mm).
- T4 review: the 31-day cap is checked arithmetically (`daysBetween` in `local-time.ts`) before any list of dates is built, in `resolve` and in `publicHolidays`; `publicHolidays` tests each date of the window against the holiday spans instead of expanding them. `resourceIds` are checked with one `count` (a missing or foreign id answers 404 NOT_FOUND). The resolver groups exceptions, schedules and closures by scope once per call and memoises `instantAt` per (date, minute); it stays pure.
- T4 review: schedules load as the version in force on `from` per scope (`distinct: ['resourceId']` leading the `orderBy`, so SQL `DISTINCT ON`) plus the versions starting inside the window. The public card loads once through `AvailabilityService.centreHours(tx, date)` → `{ day, week }`, which replaces the design §7 `centreDay` (no other caller yet; a later consumer reads `.day`).
- T4 review (LOW 5): the calendar-date check lives once in `src/common/validation/local-date.ts` (`parseCalendarDate`); `IsLocalDate` adds T3's 2000–2100 bound on top of it and `local-time.ts` converts with it, so the boundary and the conversion agree. It sits in `common` because depcruise `catalogue-public-surface` keeps `local-time.ts` private to the catalogue.
- T7: the hours query starts in `PublicHomeView` beside the site query (no waterfall); `PublicHomeDetails` shows `PublicOpeningHoursSkeleton` while it is pending and hides the card on an empty `week` or an error (no error state is drawn for it). The details grid is now one equal column per present card on desktop (`gridAutoFlow: column`), so 3 cards match `.grid3` and a centre without hours keeps 2.
- T7: today's instants are formatted only through `utils/localTime.ts` `minuteOfDay(iso, timeZone, date)` (Intl in the centre timezone; an instant on the next local day reads 24:00) and `formatMinute`; open/closed compares `Date.now()` with the instants (`useNow`, re-read every 30 s so the badge turns over on an open page).
- T5 data: four list reads, each one page (`CATALOGUE_PAGE_SIZE` 200, the §4 limits): activities with `includeArchived` (header count, list, archived tail); every non-archived resource (header court count, the sun/court rule, the courts card's rows, so switching sports needs no request); and per selected sport resources with `includeArchived` (only for the courts' archived tail) and add-ons with `includeArchived`. Every write goes through `useCatalogueRefresh` (activities and resources lists, availability, the touched activities by id and their add-ons, the touched resource by id).
- T5: the selected sport is local state (default: the first active, else the first archived). The settings form is driven by `values: toSettingsValues(selected)`; the D6 discard resets explicitly, because two sports can share every setting (Tenis and Beach volejbal). A new slot snaps the shortest/longest up to its multiples and the offered lengths keep only those still in range; at the api maximum (8) the unmarked chips are disabled.
- T5: an archived sport selected keeps its cards readable and its ⋯ menu offers Obnovit; "Přidat kurt" / "Přidat doplněk" are not rendered (the api answers 409 `CATALOGUE_ITEM_ARCHIVED`).
- T5 add-on online toggle: `useAddOnOnline` on the promoted `src/common/useImmediateSetting.ts` (now takes `readKey` and `onError`; the two account hooks pass `/me`), one mutation scope per add-on, the answer written into the cached add-on list, rollback only when the last tap fails.
- T5 shared pieces (second occurrence promotes): `components/SectionCard.tsx` (was site-details `DetailsSection`), `components/ListMenu.styles.ts` (was the platform `RowMenu`, now with `menuWidth`), `components/PillChip.styles.ts` (with T6; was the platform `Chip`, now `onSurface`), `selectableStates` in `SelectableCard.styles.ts`. New: `AppMultiSelect` + `FormMultiSelectField` (`SelectListbox` takes `selected: V[]` and `multiselectable`), `FormSwitchRow`, `FieldFrame`, `PaperButton` (page `.btn.secondary`), `FormSegmentField` `fit` and option icons, `FormTextField` `unit`, `FormSelectField` `onChange` / `hint` / error, `utils/money.ts`, `localTime.ts` `formatMmdd` / `parseMmdd`. T6's `DiscardChangesDialog`, `AppDialog.extraAction` and `DangerTextButton` are reused.
- T6 data: courts and sports load once with `includeArchived` (a listed exception or closure may name an archived court; only live courts are offered in the dropdowns). The week reads the scope's `/opening-hours/schedules` plus the centre's for a court (G7); exceptions (every scope, D5) and closures are one page of 200. Every write invalidates its list, `/catalogue/availability` and, for schedules and exceptions, `/opening-hours/public`; closures also `/resource-closures/impact` (`useHoursRefresh`).
- T6 week form: driven by `values` that carry `resourceId` and `validFrom`, so switching the scope or the version always resets it. "Platí od" defaults to the centre's today (`centreToday`); a save resets the form and returns to today's version, so a version saved for a later day shows as the "Od … platí nový rozvrh" note. A court follows the centre when it has no version or `usesCentreHours`; its rows show the centre's current week disabled under `.ad-off`, and switching "Vlastní otevírací doba" on starts from that week.
- T6 closure dialog: Od / Do are text parsed by `parseLocalDateTime` ("3. 11. 2026 7:00" or "3/11/2026 7:00", years 2000–2100); Do may be 24:00 (sent as 1440) and an end the api reads back as the next day's 0:00 is shown and edited as 24:00. `/impact` is asked once a valid window has stayed put for 300 ms; the banner shows only when the count is > 0. Api errors also land on their field: `OPENING_EXCEPTION_OVERLAP` at Datum od, `RESOURCE_CLOSURE_OVERLAP` at Od, `INVALID_TIME_WINDOW` at Do (plus the toast).
- T6 shared pieces (second occurrence promotes): `components/PillChip.styles.ts` (with T5), `AdminNote.ts` (`.ad-note` / `.ad-banner`; replaces the platform `PrivacyNote`), `DangerTextButton.ts`, `AppDialog` `extraAction`, `DiscardChangesDialog.tsx`, `date/DatePickerField.tsx` (+ `SurfaceTrigger` `endIcon`, `AppDateCalendar` `minDate`), `form/FormChipField.tsx`, `FormTextField` `placeholder`; `utils/resourceLabel.ts` (`resourceLabel`, `isMultiPurpose`); `localTime.ts` `parseMinute`, `formatShortMinute`, `addDays`, `parseLocalDateTime`, `formatLocalDate`, `formatLocalDay`, `centreToday`; icons `CourtIcon`, `LockIcon`.
- T6 review: a "Platí od" that already starts a version (an upcoming one, or today's from an upcoming view) opens that version through the D6 guard instead of saving over its hours. Deleting an upcoming version removes it from the cached list at once. `DatePickerField` takes the centre's zone, so its today, first month and earliest day follow the centre; Datum do starts at today.
- T7 review: `useHoursClock` (replaces `useNow`) re-reads the clock every 30 s and invalidates the public hours query once the centre's calendar (`wallClock`, memoised `Intl.DateTimeFormat` per zone) has passed the card's `today`, so the card turns over at midnight. The suite-wide MSW baseline answers `noOpeningHours` (an empty week) instead of faker data, the web test suite runs under `TZ=America/Los_Angeles` (`vite.config.ts` `test.env`), and the hours skeleton is a labelled `status`. "Výjimky" is a `p` like the mockup's `.lbl`.
- T5 review: archive / restore of a sport goes through the same D6 check as a switch and pins the selection first (the default first-active sport would otherwise change under the archive and drop the edits); the archived tail stays open while it holds the selected sport. Offered lengths stay sorted, names are measured NFC-trimmed, `capitalize` lives once in `utils/capitalize.ts`, the archived-courts read has its own error note, and a refused online tap re-reads the catalogue.

### Deviations
- The design is about 1.4× the length guideline (mostly the ERD delta and the DTO contract); the orchestrator accepted it.
- T1: `src/catalogue/config.ts` is **not** created: knip fails on an unused file and unused exports, and no T1 file uses a route constant. Each phase-B task adds its own constants: T2 `CATALOGUE_TAG`, `ACTIVITIES_PATH`, `RESOURCES_PATH`, `ADD_ONS_PATH`, `ARCHIVE_PATH`, `RESTORE_PATH`, `ACTIVITY_PARAM`, `RESOURCE_PARAM`, `ADD_ON_PARAM`; T3 `OPENING_HOURS_TAG`, `RESOURCE_CLOSURES_TAG`, `SCHEDULES_PATH`, `EXCEPTIONS_PATH`, `IMPACT_PATH`, `SCHEDULE_PARAM`, `EXCEPTION_PARAM`, `CLOSURE_PARAM`; T4 `AVAILABILITY_PATH`, `PUBLIC_PATH` (and `CATALOGUE_TAG` / `OPENING_HOURS_TAG` if it lands first). The file is shared in the working tree: whoever commits second stages HEAD plus their own hunk.
- T1: `api/.dependency-cruiser.cjs` options: `node_modules` and `^generated/` moved from `exclude` to `doNotFollow`. Excluded, their edges were dropped, so `catalogue-resolver-pure` and `local-time-only-in-catalogue` could never fire (checked with violating probe files: no error before, both rules erroring after). It tightens the gate; `verify` stays green. T4: the resolver may not import `generated/` directly; take the enum types through `availability.types.ts`.
- T1: two specs beyond the §10 T1 list: `test/catalogue/closure-impact.e2e-spec.ts` (default binding answers 0; `createTestApp({ providers })` replaces it, and the fake runs as `bts_app` in the request transaction) and the XC-3 case in `test/staff/staff.e2e-spec.ts` that uses `expectForeignCentre404`.
- T1: ERD Choice 7 still lists `SOFT_DELETE_MODELS` as CustomerNote, OpeningException and BookingWatch; `ResourceClosure` is soft-deleted through Choice 31 and its Entities row. Choice 7 itself was not edited (see Open questions).
- T2: files beyond the §10 T2 list: `src/catalogue/catalogue-scope.ts` (centre, actor, lock, the idempotent archive toggle that audits only a change, the limits, `withNameRule`); `src/catalogue/catalogue-item.dto.ts` (`CatalogueName`: NFC, folded, trimmed, 1–60, no control characters; `IncludeArchivedQuery`); one `*.enum.ts` per resource (`BookingPickModeEnum`, `CourtSurfaceEnum`, `ChargeUnitEnum`); and `test/utils/catalogue-items.utils.ts` (the spec harness, which resets the catalogue to the seed before each test).
- T2: class names follow the files and the house mapper vocabulary (`ActivitiesMapper.mapActivityToDto(row, extra)`, `ResourcesMapper`, `AddOnsMapper`), not the design's `ActivityMapper.toDto`. `AddOnDto` carries no `sortOrder` (design §4 shape); add-ons are appended within their activity.
- T3: files beyond the §10 T3 list: `opening-hours/{hours-scope, resource-lookup, overlap, reason-text}.ts`, `opening-exceptions.enum.ts`, `closures/resource-closures.enum.ts`, `src/common/validation/is-local-date.decorator.ts`, `test/utils/opening-hours.utils.ts`.
- T3: ERD Choice 7 now names `ResourceClosure (Choice 31)` among the soft-deleted models (T1 review 3); this settles T1's open question. The `catalogue.seed.ts` docblock tells e2e specs to re-seed or derive next Wednesday before asserting on the seeded closure (T1 review 5).
- T3 tests: the constraint path is driven by spying the service's private `overlaps` pre-check on the app's instance; the DST closure case fakes only `Date` (every other timer API in `doNotFake`) at 2026-10-20, since a closure must end after now.
- T3 evidence: the repeated `POST` is answered by the pre-check (6 ms). The real-PostgreSQL proof of the 23P01 mapping is a further `POST` while psql holds an uncommitted overlapping row: 409 `RESOURCE_CLOSURE_OVERLAP` after 1990 ms, blocked on the exclusion constraint.
- T4: the design's evidence line "2027-06-10 gives 8:00–22:00 bookable" for Beach volejbal. 2027-06-10 is a Thursday, and the seeded weekday hours are 7:00–22:00, so the real answer is 05:00Z–20:00Z (7:00–22:00 CEST). The seed and the resolver are right, and the design line is off by the weekend hours.
- T4: `PublicOpeningHoursDto` reuses T3's `MinuteRangeDto` / `OpeningDayDto` and the shared `InstantRangeDto` from `availability.dto.ts`, so the web gets one schema per shape. As a result, T4's commit lands after T3's.
- T4 adds `AvailabilityAudienceEnum` to `availability.types.ts`, beside the consumer types, instead of a separate `.enum.ts`, so consumers import one public-surface file.
- T7 D7: the public card's closed states reuse the drawn badge vocabulary: today's badge is "Zavřeno" in the `b-noshow` style (`StatusBadge tone="danger"`) both when today is closed ("Dnes zavřeno") and after closing time; a closed week row or exception reads plain "Zavřeno" as the mockup's exception row draws it.
- T7: `today.exception` (kind and reason of today's exception) is not shown; the mockup draws no line for it, and today's hours already reflect it.
- T7: an exception that spans months reads "30. 12.–2. 1."; one within a month "24.–26. 12.", one day "Út 17. 11." (the mockup's single-day "Po 17. 11." pattern). The reason is shown as stored ("Státní svátek"; the mockup writes "státní svátek").
- T5 D1: the add-ons caption reads "Bez skladové evidence." only (no payment methods until BKG-3), and only when the sport has add-ons (G2-nocourts draws none under the empty note).
- T5 D2: the sport caption is one rule: "<N> kurtů" then "sezóna d. m.–d. m." when every court shares a season (`ActivityDto.season`), else "slot N min"; the main state's hand-written "2 venkovní + Hala A" is not generated. The sun icon only when the sport has courts and all are outdoor (Pickleball with 0 courts keeps the court icon, as G2-nocourts draws).
- T5 D3: the court caption is Víceúčelový (> 1 sport) or Venkovní / Krytý, then the surface, "osvětlení", then "sezóna d. m.–d. m." or "celoročně". The row icon is the sun for an outdoor single-sport court, the building for indoor or multi-purpose (Hřiště is outdoor and multi-purpose: building). The multi-purpose footnote shows only when the sport has one (main state yes, G2 Squash no).
- T5 D4: a per-hour add-on's caption appends " · za hodinu".
- T5 D6: switching sports with unsaved settings opens T6's `DiscardChangesDialog` ("Zahodit neuložené změny?", the AppDialog composition): Zrušit keeps the sport and the edits, Zahodit switches. Selecting a just-created sport goes through the same check.
- T5: the G2 composition is built (sport header with the ⋯ menu above the cards); the main state draws no header and overlaps it. The order of the cards is the mockup's: courts, lengths, pick modes, add-ons.
- T5 (not drawn): "Přejmenovat" from the drawn ⋯ menu opens the "Nový sport" dialog composition with Název only, titled "Přejmenovat sport", submit Uložit. See Open questions.
- T5 (not drawn): an archived court or add-on opens its dialog with Obnovit where Archivovat is drawn (G5 draws Obnovit only on the sport menu). The ⋯ menu uses the drawn i-download icon for both Archivovat and Obnovit.
- T5: the Povrch dropdown starts with "Neuvedeno" (the api's null surface; Badminton's seeded courts have none). "Rezervovat dopředu" offers 1, 2, 3, 7, 14, 21, 28, 30, 60, 90, 180, 365 days plus the saved value (the mockup shows only "14 dní"). "Kurty pro <sport>" lowercases the name as the mockup ("Kurty pro tenis").
- T5: court toasts name the court by `resourceLabel` ("Squash · Kurt 1 je archivovaný"), the one place this screen lists a court outside its sport.
- T6 D5: the exceptions list shows the centre's and the courts' exceptions; the caption is the scope ("Celé centrum" / court label), or for a court's changed hours "<court> · Změněná doba 8:00–20:00".
- T6 D6: switching the scope, or the version ("Zobrazit" / "Zobrazit současný"), with unsaved week changes opens `DiscardChangesDialog` ("Zahodit neuložené změny?"): Zrušit keeps scope and edits, Zahodit switches.
- T6 D8 (new, copy only): the exception dialog's holiday caption reads "Svátek platí pro celé centrum."; the drawn "a ceník ho počítá jako svátek" is dropped until pricing (PRC-2) exists (copy promises only what the system does).
- T6: the G6 composition ("Platí od" in the weekly card header, the footnote) is the screen's main state; the original main state without it is superseded. The footnote shows only for today's version with own hours (G6), not in G6-upcoming or G7, as drawn.
- T6 (not drawn): a closed weekday keeps its cells, disabled; a changed-hours exception has no switch on its hours row (hours are required); empty lists read "Žádné výjimky od dneška dál." / "Žádný kurt není uzavřený."; "Uložit změny" is disabled while the week is clean; a new closure starts with empty Od / Do showing a placeholder and the first court.

### Tradeoffs
- T1, measured: `uniqueViolationFields` on a `lower(name)` partial unique differs by adapter. PGlite parses `["centre_id", "lower(name"]` from the error detail; `@prisma/adapter-pg` on real PostgreSQL 17 resolves the index name to `["centre_id"]` (the expression has no column). Plain-column partial uniques agree (`catalogue_opening_schedule_centre_key` → `["centre_id", "valid_from"]` on both). **T2 must not map `ACTIVITY_NAME_TAKEN` / `ADD_ON_NAME_TAKEN` by the exact column list**; a P2002 from that model's create, rename or restore can only be the name index (the other unique is `(centre_id, id)`), so map it by model, besides the pre-check.
- T1, measured: a 23P01 arrives on both adapters as `PrismaClientKnownRequestError` code `P2039` with `meta.driverAdapterError.cause.originalCode = "23P01"` and the constraint only in `originalMessage`; `exclusionViolation` returns `catalogue_resource_closure_no_overlap` on PGlite and on real PostgreSQL (`@prisma/adapter-pg`). P2039 is not in the error filter's map, so an unmapped race answers 500: T3 maps it to `RESOURCE_CLOSURE_OVERLAP` / `OPENING_EXCEPTION_OVERLAP`.
- T2: `ActivityDto.surfaces`, `resourceCount` and `season` come from one `resourceActivity.findMany` joined to the non-archived resources for the whole page; no per-activity query. Nest's `applyDecorators` types property keys as `string | symbol`, so `CatalogueName` wraps class-validator's `NoControlCharacters` in a one-line adapter.
- T3: Nest's `ValidationPipe` drops an array's own constraint messages (size, uniqueness) whenever one of its items has nested errors, so the schedule specs assert the two cases separately.
- T2 review: `test/catalogue/catalogue-write-lock.e2e-spec.ts` proves the lock per write path by spying on `CatalogueScope.lock`. The spy wraps the real call and counts this backend's granted advisory locks in `pg_locks` inside the request transaction: 0 before, 1 after, on all 12 activity, resource and add-on writes. Reads take none. Concurrency itself is not testable on PGlite (one connection, ADR-0010).
- T4: the e2e specs use the real clock. The precedence, closure and DST cases use fixed staff-audience dates (2026-10-25, 2027-03-28, 2027-05/06); the horizon and public-card cases compute their dates from `todayIn('Europe/Prague')`, with no fake timers.
- T4 review: the availability and public-hours specs freeze only `Date` at Wednesday 2026-11-04 12:00 Prague (`test/utils/clock.utils.ts` `freezeDate`, every other timer real), so "today" never straddles a local midnight. The route-level DoS case uses 2000-01-01…2100-12-31, inside the `IsLocalDate` bound T3 is adding; 0100…9999 is covered at the service.
- T5: the courts card's archived tail needs one more request per selected sport (resources by `activityId` with `includeArchived`); its "Archivované (N)" appears when that answers (no skeleton for a hidden tail). The active rows come from the global list, so a switch shows them at once.
- T5: an add-on row is a `ListRow` holding a button (text and price open the dialog) and the switch beside it, not one row button around the switch, which would nest interactive controls (jsx-a11y). The hover tint covers the button part.
- T6: "Platí od" and its earliest day use the centre's calendar day from `Intl` in the centre timezone (`centreToday`, as the staff list already does); the web still sends only local dates and minutes and never turns them into instants.
- T6: picking another "Platí od" while an upcoming version is open saves a version for that day (the api upserts by `validFrom`); the opened version stays until deleted.
- T6 review: `resetOptions: { keepDirtyValues: true }` was tried on the week form and dropped: it kept the edits through the explicit resets after a save and after Zahodit (the suites failed), and a refetch re-derives the same values, so no edit is lost without it.

### Open questions
- T1: should ERD Choice 7 name `ResourceClosure` among the soft-deleted models? It is approved text, so T1 left it; `/wiki-sync` or the next ERD-touching task decides.
- T2 (resolved by the review of T2): a season whose start equals its end (e.g. 0501–0501) is ambiguous (one day or all year), so the api rejects it with 400 `INVALID_SEASON`; the CHECK still allows it.
- T3 review: an exception may start in the past when it ends today or later (only `dateTo < today` is refused), so a create or edit changes the hours of past days. Should past days be immutable (refuse `dateFrom < today` on create, and changing a past `dateFrom` on edit)? Owner: design.
- T5: renaming a sport (the drawn ⋯ menu's Přejmenovat) and restoring an archived court or add-on have no drawn dialog state; T5 reuses the Nový sport / edit-dialog compositions (see Deviations). Should G2 / G5 get drawings for them? Owner: orchestrator.
- T6: should changing "Platí od" on an upcoming version move it (delete + save as one step) instead of adding another version? Owner: design.
- T6 review: the overwrite is closed in the web (the day opens the existing version), but `PUT /opening-hours/schedules` still upserts an upcoming date silently. Should the api refuse an existing upcoming `validFrom` unless the client asks to replace it? Owner: design.
