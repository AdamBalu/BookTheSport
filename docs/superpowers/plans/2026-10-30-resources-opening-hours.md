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

### Deviations
- The design is about 1.4× the length guideline (mostly the ERD delta and the DTO contract); the orchestrator accepted it.
- T1: `src/catalogue/config.ts` is **not** created: knip fails on an unused file and unused exports, and no T1 file uses a route constant. Each phase-B task adds its own constants: T2 `CATALOGUE_TAG`, `ACTIVITIES_PATH`, `RESOURCES_PATH`, `ADD_ONS_PATH`, `ARCHIVE_PATH`, `RESTORE_PATH`, `ACTIVITY_PARAM`, `RESOURCE_PARAM`, `ADD_ON_PARAM`; T3 `OPENING_HOURS_TAG`, `RESOURCE_CLOSURES_TAG`, `SCHEDULES_PATH`, `EXCEPTIONS_PATH`, `IMPACT_PATH`, `SCHEDULE_PARAM`, `EXCEPTION_PARAM`, `CLOSURE_PARAM`; T4 `AVAILABILITY_PATH`, `PUBLIC_PATH` (and `CATALOGUE_TAG` / `OPENING_HOURS_TAG` if it lands first). The file is shared in the working tree: whoever commits second stages HEAD plus their own hunk.
- T1: `api/.dependency-cruiser.cjs` options: `node_modules` and `^generated/` moved from `exclude` to `doNotFollow`. Excluded, their edges were dropped, so `catalogue-resolver-pure` and `local-time-only-in-catalogue` could never fire (checked with violating probe files: no error before, both rules erroring after). It tightens the gate; `verify` stays green. T4: the resolver may not import `generated/` directly; take the enum types through `availability.types.ts`.
- T1: two specs beyond the §10 T1 list: `test/catalogue/closure-impact.e2e-spec.ts` (default binding answers 0; `createTestApp({ providers })` replaces it, and the fake runs as `bts_app` in the request transaction) and the XC-3 case in `test/staff/staff.e2e-spec.ts` that uses `expectForeignCentre404`.
- T1: ERD Choice 7 still lists `SOFT_DELETE_MODELS` as CustomerNote, OpeningException and BookingWatch; `ResourceClosure` is soft-deleted through Choice 31 and its Entities row. Choice 7 itself was not edited (see Open questions).
- T2: files beyond the §10 T2 list: `src/catalogue/catalogue-scope.ts` (centre, actor, lock, the idempotent archive toggle that audits only a change, the limits, `withNameRule`); `src/catalogue/catalogue-item.dto.ts` (`CatalogueName`: NFC, folded, trimmed, 1–60, no control characters; `IncludeArchivedQuery`); one `*.enum.ts` per resource (`BookingPickModeEnum`, `CourtSurfaceEnum`, `ChargeUnitEnum`); and `test/utils/catalogue-items.utils.ts` (the spec harness, which resets the catalogue to the seed before each test).
- T2: class names follow the files and the house mapper vocabulary (`ActivitiesMapper.mapActivityToDto(row, extra)`, `ResourcesMapper`, `AddOnsMapper`), not the design's `ActivityMapper.toDto`. `AddOnDto` carries no `sortOrder` (design §4 shape); add-ons are appended within their activity.

### Tradeoffs
- T1, measured: `uniqueViolationFields` on a `lower(name)` partial unique differs by adapter. PGlite parses `["centre_id", "lower(name"]` from the error detail; `@prisma/adapter-pg` on real PostgreSQL 17 resolves the index name to `["centre_id"]` (the expression has no column). Plain-column partial uniques agree (`catalogue_opening_schedule_centre_key` → `["centre_id", "valid_from"]` on both). **T2 must not map `ACTIVITY_NAME_TAKEN` / `ADD_ON_NAME_TAKEN` by the exact column list**; a P2002 from that model's create, rename or restore can only be the name index (the other unique is `(centre_id, id)`), so map it by model, besides the pre-check.
- T1, measured: a 23P01 arrives on both adapters as `PrismaClientKnownRequestError` code `P2039` with `meta.driverAdapterError.cause.originalCode = "23P01"` and the constraint only in `originalMessage`; `exclusionViolation` returns `catalogue_resource_closure_no_overlap` on PGlite and on real PostgreSQL (`@prisma/adapter-pg`). P2039 is not in the error filter's map, so an unmapped race answers 500: T3 maps it to `RESOURCE_CLOSURE_OVERLAP` / `OPENING_EXCEPTION_OVERLAP`.
- T2: `ActivityDto.surfaces`, `resourceCount` and `season` come from one `resourceActivity.findMany` joined to the non-archived resources for the whole page; no per-activity query. Nest's `applyDecorators` types property keys as `string | symbol`, so `CatalogueName` wraps class-validator's `NoControlCharacters` in a one-line adapter.

### Open questions
- T1: should ERD Choice 7 name `ResourceClosure` among the soft-deleted models? It is approved text, so T1 left it; `/wiki-sync` or the next ERD-touching task decides.
- T2: a season whose start equals its end (e.g. 0501–0501) passes the CHECK and the api; `isInSeason` reads it as that single day. Is a one-day season meaningful, or should the api reject it (`INVALID_SEASON`)?
