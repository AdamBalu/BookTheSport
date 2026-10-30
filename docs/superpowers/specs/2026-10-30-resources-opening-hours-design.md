# Resources and opening hours — design (2026-10-30)

Card: `.wiki/features/resources-opening-hours.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 2. Every call below was made by the architect without the owner and is recorded as a decision.

## 1. Scope and non-goals

**In scope**
- **RES-1** activities and resources; a resource serves several activities (`ResourceActivity`).
- **RES-2** weekly opening hours for the whole centre and per resource, date exceptions (public holidays, closed days, changed hours), and time-window closures of one resource with a reason.
- **RES-3** a yearly season per resource.
- **RES-4** granularity per activity: slot length, minimum / maximum length, offered lengths, booking horizon (staff are not limited).
- **RES-5** add-ons per activity with a price; no stock.
- **RES-7** closures never cancel anything. This card delivers the closure, the affected-bookings **port** and the flag and e-mail contract (§6). The booking card implements the port.
- **RES-8** attributes per resource (surface, indoor/outdoor, floodlights) and the per-activity `surfaces` list, which drives "show the surface filter only when there is more than one".
- **BKG-14 (admin half):** the default pick mode and the two mode switches per activity. They are `Activity` columns in the approved ERD and `screen-admin-resources` draws them.
- **The availability resolver** (§7). It is the single source of "when is this resource open and bookable". Booking, calendar and pricing consume it.
- **The public home's opening-hours card** (`screen-public-home`, "Dnes 7:00–22:00 · Celý týden · Výjimky"). The centre-look design left it to this card (centre-look design §1). It needs only this card's data.
- **XC-3 per-record foreign-centre 404 helper** `expectForeignCentre404` (handed over by the platform-foundation design, §1).

**Out of scope**
- **RES-6** (P4).
- **Prices.** The RES-1 per-activity prices are `PriceList`s owned by the pricing card. This card stores no court price. The only money stored here is the add-on price (RES-5). The add-on VAT rate (`AddOn.vatRateBp` in the ERD) is deferred to pricing, which owns PRC-8 and the VAT open question; this card adds no VAT column.
- **Activity columns owned by other cards:**
  - `paymentMethods` (BKG-3, payments);
  - `payLaterAllowed` (BKG-5, booking rules);
  - `cancellationPolicyId` (BKG-6, customer-booking);
  - `bookable` (desk-only services, PAS-1, passes).
  - Each owning card adds its column with its own default. They stay approved and pending in the ERD.
- **The public home's activity cards** ("6 kurtů · dnes 2 volné"). They count free times, which needs bookings, and they link into booking. They go to customer-booking.
- **RES-8 display surfaces:** the surface filter and the attribute icons with tooltips in calendar rows, reception columns and the court picker belong to customer-booking and reception-calendar, which own those screens. This card serves the data (`surfaces`, attributes).
- **RES-7 consumer side:**
  - flagging bookings on the reception calendar (reception-calendar);
  - e-mailing customers (customer-booking with notifications);
  - moving a booking, or cancelling it with a full refund and no fee (customer-booking / reception-calendar).
- **Choosing add-ons during booking or at the desk** (customer-booking).
- **Reordering activities and resources** (new open question). New items are appended (`sortOrder` = max + 1).
- **Mobile screens.** `mobile/` only regenerates its client in `verify`.

### 1.1 How RES-7 is delivered honestly now

The `booking` table does not exist yet, so no booking can be flagged or e-mailed.
- This card ships the closure itself, the overlap contract and the port `CLOSURE_IMPACT` (§6).
- The port's default binding `NoBookingsClosureImpact` answers 0 affected bookings. That is true, because no bookings exist.
- The dialog's impact banner therefore never shows in this card. It appears as soon as customer-booking binds its implementation, with no web change.
- Testable now: an e2e spec overrides the port with a recording fake. It proves that every closure write calls the port inside the same transaction, that a failing port rolls back the closure, and that the count the port returns is what the api answers.
- The card's seed line "over 2 existing bookings → flagged, e-mailed, none cancelled" is **reassigned** to customer-booking (bookings and e-mail) and reception-calendar (the flag). The closure itself is seeded here (§9).

## 2. Domain model

### 2.1 Activity (`catalogue_activity`)
- `name` (1–60, unique among non-archived activities of the centre, case-insensitive).
- `sortOrder`.
- `slotMinutes` ∈ {15, 30, 60}.
- `minMinutes` and `maxMinutes`: multiples of the slot, slot ≤ min ≤ max ≤ 480.
- `offeredMinutes`: 1–8 distinct multiples of the slot within [min, max], stored sorted.
- `horizonDays` 1–365.
- `defaultPickMode`, `calendarModeEnabled`, `timeSlotsModeEnabled`. At least one mode is on and the default mode is on (CHECK).
- `archivedAt`.

**Semantics** (decision):
- Customers are offered exactly `offeredMinutes`.
- Staff may book any multiple of the slot within [min, max] and are not limited by the horizon (RES-4).
- The horizon is counted in centre-local days: a customer may book dates up to and including today + `horizonDays`.

**Defaults on create:** min = slot; max = max(slot, 120); offered = [60] when 60 is a multiple of the slot, else [slot]; horizon 14; both modes on; default `calendar`.

### 2.2 Resource (`catalogue_resource`)
- `name` (1–60).
- `sortOrder`.
- `surface CourtSurface?`: null means not stated. It never counts towards `surfaces`.
- `indoor Boolean`, `floodlights Boolean`.
- `seasonStartMmdd` / `seasonEndMmdd`, both null (all year) or both set (CHECK). A start after the end wraps the year, e.g. a winter bubble 1001–0430. 0229 is allowed and reads as 0228 in non-leap years.
- `archivedAt`.
- The activities it serves go through `ResourceActivity` (1–10 activities).
- **Name rule** (decision): no other non-archived resource that shares an activity may have the same name, case-insensitive. The service checks it under `SELECT … FOR UPDATE` on the involved activity rows.
  - Why not a unique index: Squash "Kurt 4" and Tenis "Kurt 4" must coexist (seed).
- **Label everywhere a resource is listed outside its activity:**
  - `"<activity> · <name>"` for a single-activity resource;
  - `<name>` for a multi-purpose one.
  - Built by `web/src/utils/resourceLabel.ts`.

**`ActivityDto.surfaces`:** the distinct non-null surfaces of the activity's non-archived resources, in enum order. It drives the RES-8 rule "filter only when `surfaces.length > 1`".

### 2.3 Add-on (`catalogue_add_on`)
- `activityId`, `name` (1–60, unique per activity among non-archived).
- `priceMinor` 0–10 000 000, in the centre currency (NFR-9).
- `unit ChargeUnit` (`per_booking` | `per_hour`).
- `onlineEnabled`: the mockup toggle. "Online i na recepci" when on, "Jen na recepci" when off. This is an ERD departure, §3 Choice 34.
- `archivedAt`. No stock (RES-5).

### 2.4 Weekly opening hours: schedule versions
The approved ERD dates hours rows by `validFrom` but has no header row. That leaves two gaps:
- "all days closed" cannot be told apart from "no version";
- a resource cannot return to the centre's hours from a date.

So an **`OpeningSchedule`** header is added (Choice 30). Its fields: `resourceId?` (null = the whole centre), `validFrom date`, `usesCentreHours Boolean` (false on centre schedules, by CHECK).
- Its children are **`OpeningHours`**: `weekday` 1–7 (ISO, Monday = 1), `opensMinute` and `closesMinute`, minutes of the local day with 0 ≤ opens < closes ≤ 1440. 1440 means 24:00.
- A weekday without rows is closed.
- **Version in force on date D:** the scope's version with the latest `validFrom` ≤ D.
- **XC-26 / ADR-0006 rule** (ADR-0036 draft):
  - a version whose `validFrom` is before today (centre-local) is immutable;
  - a save from today or a later date upserts the scope's version for that date;
  - an upcoming version (`validFrom` > today) can be deleted.
  - Nothing a customer holds references a version: bookings store instants, so a change never rewrites a booking (see §6 for flags).
- **One range per weekday in v1** (decision). The DTO is already an array (`ranges`, max 1), so a lunch break later widens a validator, not the contract. The mockup draws one range, and the ERD's "several ranges" stays possible in the model.
- **No overnight range.** Opening past midnight is two days' ranges (… –24:00 and 0:00– …).

### 2.5 Exceptions (`catalogue_opening_exception`, soft-deleted per ERD Choice 7)
- `resourceId?`, `kind` (`public_holiday` | `closed_day` | `changed_hours`), `dateFrom` ≤ `dateTo` (inclusive, ≤ 366 days apart).
- `opensMinute` / `closesMinute`, nullable. Rules by CHECK:
  - `closed_day`: hours are null;
  - `changed_hours`: hours are required;
  - `public_holiday`: hours are optional (null = closed) and `resourceId` must be null.
- `reason` (1–80) is the label shown, e.g. "Státní svátek" or "Vánoce".
- Within one scope (centre, or one resource), active exceptions never overlap: an exclusion constraint, 409 `OPENING_EXCEPTION_OVERLAP`.
- Exceptions ending before today are immutable (409 `OPENING_EXCEPTION_PAST`).
- `public_holiday` rows also feed the price-grid holiday row (PRC-2) through `AvailabilityService.publicHolidays`.

### 2.6 Closures (`catalogue_resource_closure`, soft-deleted)
A closure is split out of `OpeningException` (Choice 31). It is an event on one resource:
- `resourceId`, `startsAt` and `endsAt` as `timestamptz` instants, like bookings (NFR-8);
- `reasonKind ClosureReasonKind` (`repair` | `tournament` | `other`): the mockup chips Oprava / Turnaj / Jiný, a short fixed set;
- `reason` (1–120), e.g. "Oprava podlahy".

**Rules:**
- start < end, at most 366 days.
- `endsAt` must be after now on create.
- Active closures of one resource never overlap: exclusion constraint, 409 `RESOURCE_CLOSURE_OVERLAP`.
- A closure that ended is immutable (409 `RESOURCE_CLOSURE_PAST`).
- It may cross midnight and DST changes freely, because it is stored as instants.
- The web sends centre-local parts. The api converts them, which is the single conversion place (ADR-0037 draft).

### 2.7 Archive, not delete
- Activities, resources and add-ons have no DELETE route. `POST …/archive` and `…/restore` toggle `archivedAt` (XC-26: "anything in use is archived").
- Archived items:
  - get no new resources or add-ons (409 `CATALOGUE_ITEM_ARCHIVED`);
  - are excluded from the resolver;
  - stay readable by id, so what exists "runs its course".
- Why no delete of never-used items in v1: "in use" spans tables that do not exist yet (bookings, price lists, passes). One rule that never breaks later beats a check every later card must extend. Archived items are hidden behind "Archivované (N)".
- Archiving an activity hides it and its add-ons from the resolver. Its resources stay, if they serve other activities.
- Exceptions and closures are soft-deleted (ERD Choice 7), so a deleted closure stops flagging (§6).

### 2.8 Time zone (ADR-0037 draft)
- Configuration is centre-local: `date` columns, minutes of the local day, MMDD.
- Events are instants: closures now, bookings later.
- Conversion happens only in `api/src/catalogue/availability/local-time.ts`, on `@date-fns/tz` (`TZDate`, new api dependency; there is no other date library in the api). It exposes:
  - `todayIn(tz): LocalDate`;
  - `instantAt(date: LocalDate, minute: number, tz): Date` (1440 = the next day 00:00);
  - `localPartsOf(instant, tz): { date, minute }`;
  - `addDays(date, n)`, `weekdayOf(date)`, `isInSeason(date, startMmdd, endMmdd)`.
- **DST:** a local day is as long as it is (23 h or 25 h). A non-existent local time (spring forward) resolves forward to the first valid instant; an ambiguous one (fall back) resolves to the earlier offset.
- The timezone is `centre.timezone` from `CentreContextStore`.
- `@db.Date` values cross Prisma as UTC-midnight `Date`s. Only `toLocalDate(d)` / `fromLocalDate(s)` in the same file touch them, never `new Date(string)` elsewhere.

## 3. Schema delta and ERD delta

Every new model is tenant-scoped and carries:
- the audit block verbatim (`createdAt`, `updatedAt`, `deletedAt`, `updatedBy`);
- `@@unique([centreId, id])`;
- composite tenant FKs (ADR-0004), `onDelete: Restrict`.

Ids: `uuid(7)` for top-level rows; autoincrement `Int` for the pure children (`ResourceActivity`, `OpeningHours`).

| Model → table | Fields (beyond centreId, audit block) |
|---|---|
| `Activity` → `catalogue_activity` | `id`, `name`, `sortOrder Int`, `slotMinutes Int`, `minMinutes Int`, `maxMinutes Int`, `offeredMinutes Int[]`, `horizonDays Int`, `defaultPickMode BookingPickMode @default(calendar)`, `calendarModeEnabled Boolean @default(true)`, `timeSlotsModeEnabled Boolean @default(true)`, `archivedAt Timestamptz?` |
| `Resource` → `catalogue_resource` | `id`, `name`, `sortOrder`, `surface CourtSurface?`, `indoor Boolean`, `floodlights Boolean @default(false)`, `seasonStartMmdd Int?`, `seasonEndMmdd Int?`, `archivedAt?` |
| `ResourceActivity` → `catalogue_resource_activity` | `id Int`, `resourceId`, `activityId`; `@@unique([centreId, resourceId, activityId])`; hard-deleted when a resource stops serving an activity (no customer holds it) |
| `AddOn` → `catalogue_add_on` | `id`, `activityId`, `name`, `priceMinor Int`, `unit ChargeUnit`, `onlineEnabled Boolean @default(true)`, `sortOrder`, `archivedAt?` |
| `OpeningSchedule` → `catalogue_opening_schedule` | `id`, `resourceId?`, `validFrom @db.Date`, `usesCentreHours Boolean @default(false)` |
| `OpeningHours` → `catalogue_opening_hours` | `id Int`, `scheduleId`, `weekday Int`, `opensMinute Int`, `closesMinute Int`; `@@index([centreId, scheduleId])` |
| `OpeningException` → `catalogue_opening_exception` | `id`, `resourceId?`, `kind OpeningExceptionKind`, `dateFrom @db.Date`, `dateTo @db.Date`, `opensMinute Int?`, `closesMinute Int?`, `reason` |
| `ResourceClosure` → `catalogue_resource_closure` | `id`, `resourceId`, `startsAt Timestamptz(3)`, `endsAt Timestamptz(3)`, `reasonKind ClosureReasonKind`, `reason` |

**Enums:**
- new: `BookingPickMode` (`calendar`, `time_slots`), `CourtSurface` (as in the ERD), `ChargeUnit` (`per_booking`, `per_hour`), `OpeningExceptionKind` (`public_holiday`, `closed_day`, `changed_hours`; `resource_closure` is **removed** from the approved list), `ClosureReasonKind` (`repair`, `tournament`, `other`).
- ERD-only: `ImportEntityType` gains `add_on`, `opening_schedule`, `opening_exception`, `resource_closure` (XC-27; the enum lands with the import card).

**Hand-SQL in the generated migration `*_resources_opening_hours`** (the documented exceptions: CHECKs, partial uniques, exclusion constraints):
- `SELECT app_enable_tenant_rls('<table>')` for all 8 tables (ADR-0010).
- **CHECKs:**
  - `catalogue_activity_slot` (`slot_minutes IN (15,30,60)`);
  - `catalogue_activity_lengths` (`min_minutes <= max_minutes AND max_minutes <= 480 AND cardinality(offered_minutes) BETWEEN 1 AND 8`);
  - `catalogue_activity_horizon` (1–365);
  - `catalogue_activity_pick_mode` (at least one mode on, and the default mode on);
  - `catalogue_resource_season` (both null, or both in 101–1231 with a valid day);
  - `catalogue_add_on_price` (0–10 000 000);
  - `catalogue_opening_hours_range` (weekday 1–7, 0 ≤ opens < closes ≤ 1440);
  - `catalogue_opening_schedule_scope` (`resource_id IS NOT NULL OR NOT uses_centre_hours`);
  - `catalogue_opening_exception_kind` (the per-kind rules of §2.5, plus `date_from <= date_to` and the range rule);
  - `catalogue_resource_closure_window` (`starts_at < ends_at`).
- **Partial uniques:**
  - `catalogue_activity_name_active_key` `(centre_id, lower(name)) WHERE archived_at IS NULL`;
  - `catalogue_add_on_name_active_key` `(centre_id, activity_id, lower(name)) WHERE archived_at IS NULL`;
  - `catalogue_opening_schedule_centre_key` `(centre_id, valid_from) WHERE resource_id IS NULL`;
  - `catalogue_opening_schedule_resource_key` `(centre_id, resource_id, valid_from) WHERE resource_id IS NOT NULL`.
- **Exclusion constraints** (btree_gist is already installed by `tenancy_foundation`):
  - `catalogue_opening_exception_no_overlap`: `EXCLUDE USING gist (centre_id WITH =, coalesce(resource_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =, daterange(date_from, date_to, '[]') WITH &&) WHERE (deleted_at IS NULL)`;
  - `catalogue_resource_closure_no_overlap`: `EXCLUDE USING gist (centre_id WITH =, resource_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (deleted_at IS NULL)`.
- **Migration risk:** additive only, on empty tables. Roll-forward.
- `api/src/prisma/soft-delete.extension.ts`: `SOFT_DELETE_MODELS = ['OpeningException', 'ResourceClosure']`.

**Catalogue invariants** (`api/test/tenancy/tenancy-invariants.e2e-spec.ts` already enforces RLS shape, `(centre_id, id)` and composite FKs from the catalog; it must pass unchanged). New spec `api/test/catalogue/catalogue-constraints.e2e-spec.ts` asserts each CHECK, partial unique and exclusion above by name, with one violating insert each, as the owner.

**Mapping helper:** `api/src/common/exceptions/exclusion-violation.ts` `exclusionViolation(error): string | null` returns the constraint name of a SQLSTATE 23P01. T1 verifies its exact shape under the pg adapter on PGlite **and** real PostgreSQL (patterns: "Unique violations"). Services also pre-check inside the transaction, so the common path never depends on it.

### ERD diagram 2 fragment (`api-dev` lands it with the schema, T1)

```mermaid
  Activity ||--o{ ResourceActivity : "is served by"
  Resource ||--o{ ResourceActivity : serves
  Resource |o--o{ OpeningSchedule : "has own hours"
  OpeningSchedule ||--o{ OpeningHours : "has ranges"
  Resource |o--o{ OpeningException : "has exceptions"
  Resource ||--o{ ResourceClosure : "is closed by"
  Activity ||--o{ AddOn : offers

  Activity {
    uuid id PK
    uuid centreId FK
    uuid cancellationPolicyId FK "pending: customer-booking"
    string name "UK among non-archived, case-insensitive"
    int slotMinutes "15, 30 or 60"
    int minMinutes
    int maxMinutes
    int[] offeredMinutes
    int horizonDays
    BookingPickMode defaultPickMode
    bool calendarModeEnabled
    bool timeSlotsModeEnabled
    PaymentMethod[] paymentMethods "pending: payments"
    bool payLaterAllowed "pending: booking rules"
    bool bookable "pending: passes"
    timestamptz archivedAt
  }
  Resource {
    uuid id PK
    uuid centreId FK
    CourtSurface surface "nullable = not stated"
    bool indoor
    bool floodlights
    int seasonStartMmdd "nullable = all year; start > end wraps the year"
    int seasonEndMmdd
    timestamptz archivedAt
  }
  OpeningSchedule {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK "nullable = whole centre"
    date validFrom "UK with scope"
    bool usesCentreHours "resource only"
  }
  OpeningHours {
    int id PK
    uuid centreId FK
    uuid scheduleId FK
    int weekday "1-7, ISO"
    int opensMinute "0-1439"
    int closesMinute "1-1440"
  }
  OpeningException {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK "nullable = whole centre; null for public_holiday"
    OpeningExceptionKind kind
    date dateFrom
    date dateTo
    int opensMinute "nullable = closed"
    int closesMinute
    string reason "the label shown"
  }
  ResourceClosure {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK
    timestamptz startsAt
    timestamptz endsAt "no overlap per resource (exclusion)"
    ClosureReasonKind reasonKind
    string reason
  }
  AddOn {
    uuid id PK
    uuid centreId FK
    uuid activityId FK
    int priceMinor
    ChargeUnit unit
    bool onlineEnabled
    int vatRateBp "pending: pricing (PRC-8)"
    timestamptz archivedAt
  }
```
- Removed from diagram 2: `Resource |o--o{ OpeningHours` (now through `OpeningSchedule`) and `Resource |o--o{ OpeningException : "is closed by"` (relabelled).
- Removed from `OpeningHours`: its attributes `resourceId`, `validFrom`, `opensAt` and `closesAt` (moved or retyped).
- Removed from `OpeningException`: the closure-only use of `fromTime`, `toTime` and `reason` (now `ResourceClosure`).

**`Entities` rows** (replace the existing rows where named; add the rest):
- `Activity` | `catalogue_activity` | A bookable sport. Holds the granularity (slot, min/max, offered lengths), the customer horizon and the pick modes; payment methods, pay-later, cancellation policy and desk-only flag arrive with their cards. Archived, never deleted. | RES-1, RES-4, BKG-14, BKG-3, BKG-5, PAS-1
- `Resource` | `catalogue_resource` | A court or lane: attributes (surface, indoor, floodlights) and a yearly season as MMDD bounds that may wrap the year. Name unique among non-archived resources sharing an activity. Archived, never deleted. | RES-1, RES-3, RES-8
- `OpeningSchedule` | `catalogue_opening_schedule` | One version of the weekly hours for the centre or one resource, in force from `validFrom` until the next version; a resource version can defer to the centre's hours. Past versions are immutable. | RES-2, XC-26
- `OpeningHours` | `catalogue_opening_hours` | One range of one weekday in a schedule version, in minutes of the local day (24:00 = 1440). A weekday without rows is closed. | RES-2
- `OpeningException` | `catalogue_opening_exception` | Date-based exceptions for the centre or one resource: public holidays (closed or changed hours; also the price-grid holiday row), closed days, changed hours. No overlaps per scope. Soft-deleted. | RES-2, PRC-2
- `ResourceClosure` | `catalogue_resource_closure` | A temporary closure of one resource between two instants with a reason kind and text. Never cancels a booking: affected bookings are those overlapping it, found by query. Soft-deleted. | RES-2, RES-7
- `AddOn` | `catalogue_add_on` | An optional extra per activity, priced per booking or per hour, offered online or at the desk only. No stock. | RES-5

**Enums section:**
- add `ClosureReasonKind`;
- `OpeningExceptionKind` loses `resource_closure`;
- `ImportEntityType` gains the four values above.

**Design choices** (new; the ERD ends at 29):
30. **Opening hours are schedule versions** (`OpeningSchedule` header + `OpeningHours` ranges). Alternative: rows dated by `validFrom` alone. Why: an all-closed week and "back to the centre's hours" are representable, a version has one id for audit and import, and past versions are immutable (XC-26).
31. **Closures are their own entity with instants** (`ResourceClosure`), not an `OpeningException` kind. Alternative: one table with per-kind nullable columns. Why:
    - a closure is an event that crosses midnight and DST like a booking;
    - RES-7 overlaps it with bookings by `tstzrange`;
    - the mockup lists closures and exceptions separately.
32. **Times of day are minutes of the local day (`Int`), not `time`.** Alternative: Postgres `time`. Why: 24:00 is a valid closing time, and Prisma maps `time` to a `Date`, which invites time-zone bugs.
33. **Columns owned by later cards are added by those cards:**
    - `Activity.paymentMethods`, `payLaterAllowed`, `cancellationPolicyId`, `bookable`;
    - `AddOn.vatRateBp`.
    - Alternative: add them now with guessed defaults. Why: a guessed VAT rate or payment set would be an invented domain claim, and their owners decide the defaults.
34. **`AddOn.onlineEnabled`.** Alternative: every add-on offered everywhere. Why: the mockup's "Jen na recepci" toggle (e.g. a towel sold only at the desk).
35. **Closure flags are derived, never stored** (RES-7). A booking is flagged while an active closure overlaps it. Moving or cancelling the booking, or deleting the closure, clears the flag with no write. Alternative: a flag column on `Booking`. Why: there is no second source of truth to keep in sync.

**Seed counts** in `api/prisma/seed/index.ts` gain the eight tables.

## 4. API contract

New module `api/src/catalogue/` (`catalogue.module.ts`, registered in `src/app.module.ts`), with tags in `src/catalogue/config.ts`:
- `CATALOGUE_TAG = 'catalogue'`;
- `OPENING_HOURS_TAG = 'opening-hours'`;
- `RESOURCE_CLOSURES_TAG = 'resource-closures'`;
- path and param constants `ACTIVITIES_PATH`, `RESOURCES_PATH`, `ADD_ONS_PATH`, `AVAILABILITY_PATH`, `SCHEDULES_PATH`, `EXCEPTIONS_PATH`, `PUBLIC_PATH`, `IMPACT_PATH`, `ARCHIVE_PATH`, `RESTORE_PATH`, `ACTIVITY_PARAM`, `RESOURCE_PARAM`, `ADD_ON_PARAM`, `SCHEDULE_PARAM`, `EXCEPTION_PARAM`, `CLOSURE_PARAM`.

**Access:**
- Every controller is `@Access.staff(StaffRoleEnum.RECEPTION)` at class level. Reception reads the catalogue, hours and closures (the calendar and desk booking need them).
- Every mutation method overrides with `@Access.staff(StaffRoleEnum.CENTRE_ADMIN)` (spec §2.2 "Manage resources, opening hours").
- The one public route is `@Public()`.
- Centre scope is `required` everywhere (default).
- Suspended centres answer 503 everywhere (ADR-0033); none of these routes is `@AvailableWhenSuspended`.

Lists use `PaginatedQuery` and a per-resource page schema (ADR-0022). The web loads catalogue lists with `pageSize` 200, the staff-list pattern. **Limits** (409 `CATALOGUE_LIMIT_REACHED`): 50 non-archived activities, 200 non-archived resources, and 30 non-archived add-ons per activity. So one page always holds them.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /catalogue/activities` | reception | `ActivityQueryDto extends PaginatedQuery { includeArchived?: boolean }` | 200 `ActivityPage` |
| `GET /catalogue/activities/:activityId` | reception | — | 200 `ActivityDto` |
| `POST /catalogue/activities` | centre_admin | `CreateActivityDto { name, slotMinutes }` | 201 `ActivityDto` |
| `PATCH /catalogue/activities/:activityId` | centre_admin | `UpdateActivityDto` (every field `@NotRequired()`) | 200 `ActivityDto` |
| `POST /catalogue/activities/:activityId/archive` · `/restore` | centre_admin | — | 200 `ActivityDto` (idempotent; audited on change only) |
| `GET /catalogue/resources` | reception | `ResourceQueryDto extends PaginatedQuery { activityId?: uuid, includeArchived?: boolean }` | 200 `ResourcePage` |
| `GET /catalogue/resources/:resourceId` | reception | — | 200 `ResourceDto` |
| `POST /catalogue/resources` | centre_admin | `CreateResourceDto` | 201 `ResourceDto` |
| `PATCH /catalogue/resources/:resourceId` | centre_admin | `UpdateResourceDto` | 200 `ResourceDto` |
| `POST /catalogue/resources/:resourceId/archive` · `/restore` | centre_admin | — | 200 `ResourceDto` |
| `GET /catalogue/activities/:activityId/add-ons` | reception | `AddOnQueryDto extends PaginatedQuery { includeArchived? }` | 200 `AddOnPage` |
| `POST /catalogue/activities/:activityId/add-ons` | centre_admin | `CreateAddOnDto` | 201 `AddOnDto` |
| `PATCH /catalogue/add-ons/:addOnId` | centre_admin | `UpdateAddOnDto` | 200 `AddOnDto` |
| `POST /catalogue/add-ons/:addOnId/archive` · `/restore` | centre_admin | — | 200 `AddOnDto` |
| `GET /catalogue/availability` | reception | `AvailabilityQueryDto { from, to, activityId?, resourceId?, audience?: 'staff' \| 'customer' }` | 200 `AvailabilityDto` |
| `GET /opening-hours/schedules` | reception | `{ resourceId?: uuid }` (absent = centre) | 200 `OpeningSchedulesDto` |
| `PUT /opening-hours/schedules` | centre_admin | `SaveOpeningScheduleDto` | 200 `OpeningSchedulesDto` |
| `DELETE /opening-hours/schedules/:scheduleId` | centre_admin | — | 204 (upcoming only) |
| `GET /opening-hours/exceptions` | reception | `OpeningExceptionQueryDto extends PaginatedQuery { endsOnOrAfter?: date (default today), resourceId? }` | 200 `OpeningExceptionPage` (ordered by `dateFrom`) |
| `POST /opening-hours/exceptions` | centre_admin | `SaveOpeningExceptionDto` | 201 `OpeningExceptionDto` |
| `PATCH /opening-hours/exceptions/:exceptionId` | centre_admin | `SaveOpeningExceptionDto` (full replace) | 200 `OpeningExceptionDto` |
| `DELETE /opening-hours/exceptions/:exceptionId` | centre_admin | — | 204 (soft delete) |
| `GET /opening-hours/public` | `@Public()` | — | 200 `PublicOpeningHoursDto`; `Vary: Host, X-Forwarded-Host`, `Cache-Control: private, no-cache` (as `/site/public`) |
| `GET /resource-closures` | reception | `ResourceClosureQueryDto extends PaginatedQuery { endsAfter?: instant (default now), resourceId? }` | 200 `ResourceClosurePage` (ordered by `startsAt`) |
| `GET /resource-closures/impact` | centre_admin | `{ resourceId, startsOn, startsAtMinute, endsOn, endsAtMinute, excludeClosureId? }` | 200 `ClosureImpactDto { affectedBookingCount }` |
| `POST /resource-closures` | centre_admin | `SaveResourceClosureDto` | 201 `ResourceClosureDto` |
| `PATCH /resource-closures/:closureId` | centre_admin | `SaveResourceClosureDto` (full replace) | 200 `ResourceClosureDto` |
| `DELETE /resource-closures/:closureId` | centre_admin | — | 204 (soft delete) |

**DTOs** (whitelisted, `forbidNonWhitelisted`; texts pass `NoControlCharacters`, are trimmed and are plain text, XC-19):
- **`ActivityDto`**: `id, name, sortOrder, slotMinutes, minMinutes, maxMinutes, offeredMinutes: int[], horizonDays, defaultPickMode, calendarModeEnabled, timeSlotsModeEnabled, archivedAt: string | null, resourceCount` (non-archived), `surfaces: CourtSurface[], season: SeasonDto | null`. `season` is set only when every non-archived resource has the same season; it feeds the list caption.
- **`UpdateActivityDto`**: any of `name, slotMinutes, minMinutes, maxMinutes, offeredMinutes, horizonDays, defaultPickMode, calendarModeEnabled, timeSlotsModeEnabled`. The merged result is validated whole:
  - 400 `INVALID_BOOKING_LENGTHS` (§2.1 rules);
  - 400 `PICK_MODE_DISABLED`;
  - 409 `ACTIVITY_NAME_TAKEN` (P2002 on `catalogue_activity_name_active_key` through `uniqueViolationFields`).
- **`ResourceDto`**: `id, name, sortOrder, activityIds: uuid[], surface: CourtSurface | null, indoor, floodlights, season: SeasonDto | null, archivedAt | null`. `SeasonDto { startMmdd, endMmdd }`.
- **`CreateResourceDto` / `UpdateResourceDto`**: `name`, `activityIds` (1–10 distinct uuids), `surface: CourtSurface | null`, `indoor`, `floodlights`, `season: SeasonDto | null`. All are required on create, `@NotRequired()` on update; `T | null` means explicitly none.
  - An unknown or foreign activity id → 404 `NOT_FOUND` (XC-3).
  - An archived activity → 409 `CATALOGUE_ITEM_ARCHIVED`.
  - 400 `INVALID_SEASON`.
  - 409 `RESOURCE_NAME_TAKEN`.
- **`AddOnDto`**: `id, activityId, name, priceMinor, unit, onlineEnabled, archivedAt | null`. Create and update take `name, priceMinor, unit, onlineEnabled`. 409 `ADD_ON_NAME_TAKEN`.
- **`MinuteRangeDto { opensMinute: 0..1439, closesMinute: 1..1440 }`** (opens < closes, else 400 `OPENING_HOURS_INVALID`).
- **`OpeningDayDto { weekday: 1..7, ranges: MinuteRangeDto[] (max 1) }`**.
- **`OpeningScheduleDto { id, resourceId | null, validFrom: 'YYYY-MM-DD', usesCentreHours, days: OpeningDayDto[7] }`**.
- **`OpeningSchedulesDto { resourceId | null, current: OpeningScheduleDto | null, upcoming: OpeningScheduleDto[] }`**:
  - `current` is in force today;
  - `upcoming` lists versions with `validFrom` > today, ascending.
- **`SaveOpeningScheduleDto { resourceId: uuid | null, validFrom, usesCentreHours, days }`**:
  - `days` holds exactly the 7 weekdays once each;
  - `validFrom` < today → 409 `OPENING_SCHEDULE_PAST`;
  - `usesCentreHours` with a null `resourceId` → 400 `OPENING_HOURS_INVALID`;
  - with `usesCentreHours`, `days` must be empty ranges.
  - Upsert by (scope, `validFrom`): an existing version for that date (necessarily ≥ today) has its ranges replaced, otherwise a version is inserted.
- **`OpeningExceptionDto` / `SaveOpeningExceptionDto`**: `id` (response only), `resourceId: uuid | null, kind, dateFrom, dateTo, range: MinuteRangeDto | null, reason`.
  - 400 `INVALID_TIME_WINDOW` (from > to, or a span > 366 days);
  - 400 `OPENING_HOURS_INVALID` (kind/range mismatch, or a holiday with a resource);
  - 409 `OPENING_EXCEPTION_OVERLAP`;
  - 409 `OPENING_EXCEPTION_PAST` on any write to an exception with `dateTo` < today, or a create with `dateTo` < today.
- **`SaveResourceClosureDto { resourceId, startsOn: date, startsAtMinute: 0..1439, endsOn: date, endsAtMinute: 0..1440, reasonKind, reason }`**. Local parts are converted in the api (ADR-0037).
  - 400 `INVALID_TIME_WINDOW` (start ≥ end, longer than 366 days, or end ≤ now);
  - 409 `RESOURCE_CLOSURE_OVERLAP`;
  - 409 `RESOURCE_CLOSURE_PAST` on a write to a closure whose `endsAt` ≤ now;
  - 409 `CATALOGUE_ITEM_ARCHIVED` for an archived resource.
- **`ResourceClosureDto`**: `id, resourceId, startsAt, endsAt` (ISO instants), `startsOn, startsAtMinute, endsOn, endsAtMinute` (centre-local parts, for the form and the caption), `reasonKind, reason, affectedBookingCount`.
- **`PublicOpeningHoursDto`** (centre-level only; no resource data):
  - `today: { date, ranges: InstantRangeDto[], exception: { kind, reason } | null }`. The web decides "Otevřeno" by comparing instants with `Date.now()`, so it needs no time-zone math.
  - `week: OpeningDayDto[]`: the version in force today; `[]` when the centre has none, and then the web hides the card.
  - `exceptions: { dateFrom, dateTo, kind, reason, range: MinuteRangeDto | null }[]`: centre-level, ending today or later, starting within 90 days, at most 10.
- **`AvailabilityDto`**: `{ timezone, days: { date, resources: { resourceId, inSeason, open: InstantRangeDto[], closures: { closureId, startsAt, endsAt, reasonKind }[], bookable: InstantRangeDto[] }[] }[] }`.
  - `from` to `to` spans at most 31 days, else 400 `INVALID_TIME_WINDOW`.
  - `audience=customer` requires `activityId` (400 `VALIDATION_FAILED`).

**New `ErrorCode` values**, all added in T1 with cs + en copy owned by T5/T6: `ACTIVITY_NAME_TAKEN`, `RESOURCE_NAME_TAKEN`, `ADD_ON_NAME_TAKEN`, `CATALOGUE_LIMIT_REACHED`, `CATALOGUE_ITEM_ARCHIVED`, `INVALID_BOOKING_LENGTHS`, `PICK_MODE_DISABLED`, `INVALID_SEASON`, `OPENING_HOURS_INVALID`, `OPENING_SCHEDULE_PAST`, `OPENING_EXCEPTION_OVERLAP`, `OPENING_EXCEPTION_PAST`, `RESOURCE_CLOSURE_OVERLAP`, `RESOURCE_CLOSURE_PAST`, `INVALID_TIME_WINDOW`.

**Audit** (ADR-0028): `AuditedEntity` gains `Activity`, `Resource`, `AddOn`, `OpeningSchedule`, `OpeningException`, `ResourceClosure`. Each is written in the same transaction:
- create: old null;
- update: changed fields only;
- archive and restore: `archivedAt`;
- delete: new null.
- A resource's served activities are audited as the sorted `activityIds` field.
- A schedule upsert records `{ validFrom, usesCentreHours, days }`; a replacement carries the old days.
- No personal data is in any of them.

**Mappers:** `ActivityMapper.toDto(row, extra: { resourceCount, surfaces, season })`, `ResourceMapper.toDto(row & { activities })`, `AddOnMapper`, `OpeningScheduleMapper`, `OpeningExceptionMapper`, `ResourceClosureMapper.toDto(row, extra: { affectedBookingCount, local })`, `PublicOpeningHoursMapper`, `AvailabilityMapper`. No mapper touches the database. Services compute the `extra` maps with one grouped query (no N+1).

**Client impact:** web `npm run generate-api`. Mobile regenerates in `verify` and has no new screens.

## 5. Business rules per service

- **`ActivitiesService`** (`src/catalogue/activities/`):
  - create appends `sortOrder` and checks the limit;
  - update merges, validates (§2.1) and audits;
  - archive and restore are idempotent;
  - a restore of a name now taken → 409 `ACTIVITY_NAME_TAKEN`.
- **`ResourcesService`:**
  - `FOR UPDATE` on the involved activity rows, then the name rule, then the archived-activity rule;
  - `ResourceActivity` rows are diffed: delete removed, insert added;
  - restoring a resource whose activities are all archived → 409 `CATALOGUE_ITEM_ARCHIVED`.
- **`AddOnsService`:** the parent activity must be non-archived for create and restore.
- **`OpeningSchedulesService`:** `today = todayIn(tz)`; the upsert under the partial unique (a concurrent duplicate gives P2002 → 409 `CONFLICT`); delete only when `validFrom` > today.
- **`OpeningExceptionsService`:** the overlap pre-check and the constraint; soft delete through `.softDelete()`.
- **`ResourceClosuresService`:**
  - convert the local parts;
  - check the window, the overlap and that the resource is not archived;
  - write;
  - **then call the port in the same transaction** (§6);
  - audit.
  - Delete soft-deletes and calls `closureRemoved`.
- Every by-id read and write looks the row up under RLS. A foreign or unknown id is P2025 → 404 (XC-3).

## 6. RES-7: the closure-impact contract (ADR-0038 draft)

File `src/catalogue/closures/closure-impact.port.ts`:
```ts
export const CLOSURE_IMPACT = Symbol('CLOSURE_IMPACT')
export interface ClosureWindow { resourceId: string; startsAt: Date; endsAt: Date; excludeClosureId?: string }
export interface SavedClosure extends ClosureWindow { closureId: string; reasonKind: ClosureReasonKind; reason: string }
export interface ClosureImpact {
  /** Active bookings of the resource overlapping [startsAt, endsAt). Read-only. */
  countAffected(tx: TenantTx, window: ClosureWindow): Promise<number>
  /** In the closure's own transaction, after it is created or changed. Never cancels or moves a booking. */
  closureSaved(tx: TenantTx, closure: SavedClosure, previous: ClosureWindow | null): Promise<number>
  /** In the transaction that soft-deletes the closure. */
  closureRemoved(tx: TenantTx, closureId: string): Promise<void>
}
```
- **Binding:** `src/catalogue/closures/closure-impact.module.ts` (`@Global()`) provides `CLOSURE_IMPACT` → `NoBookingsClosureImpact` (`no-bookings-closure-impact.ts`: 0, 0, no-op).
  - Customer-booking swaps `useClass` for its implementation in that one file.
  - Its implementation lives under `src/booking/` and reads bookings itself. No file cycle arises, because nothing in `src/booking` imports the binding module.
- **Binding contract for the implementer** (customer-booking):
  - "Affected" = status not in (`cancelled`, `expired`, `completed`, `no_show`), `origin <> imported_history`, `deleted_at IS NULL`, and `tstzrange(starts_at, ends_at) && tstzrange(closure)`.
  - `closureSaved` writes one `NotificationOutbox` row per affected booking: kind `resource_closure`, `dedupeKey = resource_closure:<closureId>:<bookingId>`, payload ids only `{ closureId, bookingId }`.
  - An edited closure therefore e-mails only newly affected bookings.
  - It returns the number of affected bookings.
  - It never changes a booking's status.
- **The flag is derived** (Choice 35). The reception calendar shows a booking as "blocked by a closure" (CAL-1) while `AvailabilityService.resolve` reports a closure overlapping it.
  - Recommendation recorded for customer-booking: also flag, without e-mail, a booking that is no longer inside `open` (shortened hours, a new closed day, a shortened season). It is the same derived mechanism at no extra cost.
- **The dialog's banner** uses `GET /resource-closures/impact`, and shows only when the count is > 0, with the mockup copy.
- **Tests now** (`api/test/catalogue/resource-closures.e2e-spec.ts`): `createTestApp` gains `providers?: { provide: InjectionToken; useValue: unknown }[]`, applied with `overrideProvider` (T1). A recording fake asserts:
  - `closureSaved` gets the instants and `previous` on PATCH;
  - its return value is the answer's `affectedBookingCount`;
  - `countAffected` backs `/impact`;
  - a fake that throws leaves no closure row and no audit row;
  - `closureRemoved` runs on DELETE;
  - with the default binding, the count is 0.

## 7. The availability resolver (ADR-0039 draft)

Files under `src/catalogue/availability/`:
- `availability.types.ts` (exported for consumers);
- `availability.resolver.ts` (pure function, no Nest, no Prisma);
- `availability.service.ts` (loads the inputs for the range in 4 queries: resources with activities, schedules with hours, exceptions, closures);
- `availability.controller.ts`;
- `availability.dto.ts`, `availability.mapper.ts`;
- `local-time.ts`.

```ts
export type LocalDate = string // 'YYYY-MM-DD', centre-local
export interface InstantRange { startsAt: Date; endsAt: Date }
export interface AvailabilityQuery {
  from: LocalDate; to: LocalDate            // inclusive, at most 31 days
  activityId?: string; resourceIds?: readonly string[]
  audience: 'staff' | 'customer'            // customer: needs activityId; horizon and "now" applied
  now: Date
}
export interface ResourceDayAvailability {
  resourceId: string; date: LocalDate; inSeason: boolean
  open: InstantRange[]                       // hours after exceptions and season
  closures: { closureId: string; startsAt: Date; endsAt: Date; reasonKind: ClosureReasonKind }[]
  bookable: InstantRange[]                   // open minus closures; customer: also clipped to [now, horizon end)
}
@Injectable() export class AvailabilityService {
  resolve(tx: TenantTx, query: AvailabilityQuery): Promise<ResourceDayAvailability[]>
  centreDay(tx: TenantTx, date: LocalDate): Promise<{ date: LocalDate; ranges: InstantRange[]; exception: { kind: OpeningExceptionKind; reason: string } | null }>
  publicHolidays(tx: TenantTx, from: LocalDate, to: LocalDate): Promise<LocalDate[]>   // for pricing (PRC-2)
}
export function resolveAvailability(input: AvailabilityInput, query: AvailabilityQuery, tz: string): ResourceDayAvailability[]
```

**Precedence for resource R on date D** (most specific wins):
1. Outside R's season → `inSeason: false`, nothing open.
2. R's exception covering D.
3. The centre exception covering D (holiday, closed day, changed hours).
4. R's schedule version in force on D, unless `usesCentreHours`.
5. The centre's schedule version in force on D. With none, the resource is closed.

Then:
- ranges become instants with `instantAt` (DST-correct);
- closures overlapping the day are clipped to it and subtracted (`bookable`);
- for `customer`: `bookable` is cut to `[now, …)`, and dates after `todayIn(tz) + horizonDays` are empty (RES-4: staff are never limited).
- Archived resources, and resources of an archived activity, are excluded.
- Consumers subtract bookings themselves (customer-booking, reception-calendar). The resolver never reads bookings, so it has no dependency on them.

**Exposing it now:** `GET /catalogue/availability` (reception). It carries the real-runtime evidence for RES-2/3/4 and gives later cards a ready contract. The public booking route is customer-booking's.

**XC-25:** the resolver and the port speak only of "resource time", so camp sessions that occupy a hall (P4) consume the same windows and implement the same port without changing these tables.

**Dependency-cruiser rules** (`api/.dependency-cruiser.cjs`, T1):

| Rule | From | To (forbidden) |
|---|---|---|
| `catalogue-resolver-pure` | `^src/catalogue/availability/availability\.resolver\.ts$` | `^(src/prisma\|generated\|node_modules/@nestjs)` |
| `catalogue-public-surface` | `^src/(?!catalogue/\|app\.module\.ts$)` | `^src/catalogue/(?!(catalogue\.module\|availability/availability\.(service\|types)\|closures/closure-impact\.(port\|module))\.ts$)` |
| `local-time-only-in-catalogue` | `^src/(?!catalogue/availability/local-time\.ts$)` | `^node_modules/@date-fns/tz` |

## 8. Web (strict)

**Navigation** (`web/src/app/StaffLayout.tsx`): under "Nastavení", before Vzhled, in mockup order: "Sporty a kurty" (`CourtIcon`) → `ADMIN_RESOURCES_ROUTE = '/admin/resources'`, then "Otevírací doba" (`ClockIcon`) → `ADMIN_OPENING_HOURS_ROUTE = '/admin/opening-hours'`.
- Both routes are `RequireStaff minRole="centre_admin"` in `router.tsx`.
- Icons `CourtIcon`, `ClockIcon`, `TagIcon` and `LockIcon` are added to `src/components/icons/icons.tsx` from the mockup sprite (`#i-court`, `#i-clock`, `#i-tag`, `#i-lock`).

**Shared utils:**
- `web/src/utils/resourceLabel.ts`;
- `web/src/utils/localTime.ts`: `formatMinute(420) → '7:00'`, `parseMinute('7:00')`, `formatMmdd(501) → '1. 5.'`, `formatLocalDate`, and `parseLocalDateTime('3. 11. 2026 7:00')`.
- These live in utils because the `features-not-to-each-other` rule keeps both screens from importing each other.

**`screen-admin-resources`** → `web/src/features/catalogue/`:
- `ResourcesView.tsx` (+ `.styles.ts`, `.test.tsx`): page header "Sporty a kurty", caption "N sportů · M kurtů", "Nový sport" (secondary) and "Uložit změny"; then the `.ad-split`.
- `ActivityList.tsx`:
  - single-select list with an icon, the name and the caption;
  - the icon is `SunIcon` when every resource is outdoor, else `CourtIcon`;
  - caption: `"<N> kurtů"` + `" · sezóna d. m.–d. m."` when `season`, else `" · slot N min"`.
- `ActivityEditor.tsx`: react-hook-form + zod (`activitySettings.schema.ts`) over `GranularityCard.tsx` (4 `FormSelectField`s plus `OfferedLengthsField.tsx`) and `PickModeCard.tsx` (`SegmentedControl` plus two `ToggleSwitch` rows). "Uložit změny" PATCHes the selected activity and is disabled while the form is clean.
- `CourtsCard.tsx`:
  - title "Kurty pro <activity>" and "Přidat kurt";
  - rows show `SunIcon` (outdoor) or `BuildingIcon` (indoor or multi-purpose), the name and a caption;
  - caption: `Víceúčelový` (> 1 activity) or `Venkovní` / `Krytý`, then the surface, then `osvětlení`, then `sezóna d. m.–d. m.` or `celoročně`;
  - "Sezónní" badge when seasonal; activity badges when the resource serves more than one activity; a chevron opens `ResourceDialog.tsx`;
  - the mockup's multi-purpose caption sits below.
- `AddOnsCard.tsx`:
  - rows show the name, the caption "Online i na recepci" / "Jen na recepci" (+ " · za hodinu"), the price formatted in the centre currency, and the `onlineEnabled` toggle. The toggle applies on tap, following `useImmediateSetting`;
  - a row tap opens `AddOnDialog.tsx`;
  - the caption reads "Bez skladové evidence." only (D1).
- Also: `NewActivityDialog.tsx`, `ActivityHeader.tsx`, `catalogue.format.ts`, `useCatalogueRefresh.ts`, the schemas `resource.schema.ts` and `addOn.schema.ts`.
- Lists: `useCatalogueGetActivities({ pageSize: 200 })` etc.

**`screen-admin-opening-hours`** → `web/src/features/opening-hours/`:
- `OpeningHoursView.tsx` (+ styles, test): header "Otevírací doba", caption "Platí pro rezervace online i na recepci", "Uložit změny" (saves the weekly schedule only).
- `ScopeSelect.tsx`: an `AppSelect` dropdown (owner rule: an open-ended list is a dropdown) with "Celé centrum", then resources by `resourceLabel`.
- `WeeklyScheduleCard.tsx` (`schedule.schema.ts`): 7 `.ad-rg` rows of label, toggle, from, "–", to. Times are text cells parsed by `parseMinute`; 24:00 is allowed.
- `ExceptionsCard.tsx`:
  - row label `"17. 11. · Státní svátek"`;
  - caption "Změněná doba 8:00–20:00" or the scope name ("Celé centrum" / `resourceLabel`);
  - badge `8–20` (pending) or `Zavřeno` (danger);
  - opens `ExceptionDialog.tsx`.
- `ClosuresCard.tsx`:
  - rows show `CourtIcon`, or `BuildingIcon` for multi-purpose, then `resourceLabel`;
  - caption `"30. 10. 16:00–18:00 · <reason>"`, or `"14.–15. 11. celý den · <reason>"` when the window is whole local days;
  - badge Oprava / Turnaj / Jiné (neutral).
- `ClosureDialog.tsx` per the mockup's second state:
  - Kurt dropdown; Od and Do as single text fields in "D. M. YYYY H:MM" with inline validation;
  - Důvod chips (fixed set of 3) plus the text;
  - the `.ad-banner` from `/impact` when > 0 (debounced 300 ms);
  - Zrušit / Uzavřít kurt.
- `openingHours.format.ts`.

**`screen-public-home`** → `web/src/features/public-site/PublicOpeningHours.tsx` (+ test), placed as the first card of the `.grid3` (desktop) and before the place card (phone), per the mockup:
- "Dnes 7:00–22:00" with the badge "Otevřeno" (done) or "Zavřeno" (danger); "Dnes zavřeno" when there is no range today;
- "Celý týden" expands the week, today's row carrying the "Dnes" badge, then "Výjimky";
- `useOpeningHoursPublic()`; the card is hidden when `week` is empty;
- the activity cards stay out (customer-booking);
- `PublicHomeDetails.tsx`'s comment ("without the hours card") is updated.

**i18n:** all copy goes in `cs` / `en` `translation.json` under `catalogue.*`, `openingHours.*`, `publicHome.hours.*`, `errors.<CODE>`. Surfaces go under `catalogue.surface.<enum>` (antuka, koberec, beton, tvrdý, umělá tráva, dřevo, písek, jiný).

**Checklist (strict):** tokens only, `--mui-*` asserted in tests on badges, toggles and the banner; touch targets ≥ 44 px; the empty, loading (skeletons per the existing `*Skeleton` pattern) and error states via `StateView`.

### 8.1 Deviations from the mockups

Each needs the strict-mode record in the running notes. D1–D4 are copy or data derivations within the drawn composition. D5–D7 reuse drawn patterns.
- **D1** Add-ons caption: "Platební metody pro tenis: …" is dropped until BKG-3 exists (copy promises only what the system does). Customer-booking/payments restores it. No drawing.
- **D2** The activity caption follows one rule (count + season or slot). The mockup's hand-written "2 venkovní + Hala A" is not generated. Covered: the composition is unchanged.
- **D3** The court caption adds "Krytý" and "osvětlení" in the same "·" sequence. Covered by the drawn caption pattern; the RES-8 icons are not required on admin lists.
- **D4** Add-on captions append " · za hodinu" for per-hour add-ons. Covered.
- **D5** The exceptions list also shows resource-scoped exceptions, with the scope in the caption. Covered by the drawn row.
- **D6** Switching activities with unsaved changes asks "Zahodit neuložené změny?" in the existing `AppDialog` composition. Covered by the dialog pattern.
- **D7** Public card: the "Zavřeno" / "Dnes zavřeno" states use the badge vocabulary already drawn (`b-noshow` "Zavřeno" in the exceptions list). Covered.

### 8.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before T5 and T6)
- **G1** (`screen-admin-resources`) "Nabízené délky": a row of pill chips (multi-select) under the granularity grid, one per multiple of the slot within min–max. A short fixed set, so chips are allowed.
- **G2** (`screen-admin-resources`):
  - the activity header in the right column: name (t-card) + ⋯ menu (Přejmenovat, Archivovat / Obnovit);
  - the "Nový sport" dialog (Název, Délka slotu);
  - the empty state with no activity, and an activity with no courts.
- **G3** "Přidat / Upravit kurt" dialog:
  - Název; Sporty (multi-select dropdown); Povrch (dropdown);
  - Venkovní / Krytý (segment); Osvětlení (toggle);
  - "Jen v sezóně" toggle with Od / Do (d. m.);
  - footer Archivovat (edit only) · Zrušit · Uložit.
- **G4** "Přidat / Upravit doplněk" dialog: Název; Cena; Účtovat (segment: za rezervaci / za hodinu); Nabízet online (toggle); Archivovat.
- **G5** Archived items: the tail of the activity list (muted, "Archivováno" badge, shown behind "Archivované (N)"), and "Archivované (N)" text buttons in the courts and add-ons cards.
- **G6** (`screen-admin-opening-hours`) A "Platí od" date field in the weekly card header, the note "Od 1. 6. platí nový rozvrh · Zobrazit" when an upcoming version exists, and the delete action on an upcoming version.
- **G7** A resource scope that follows the centre: the "Vlastní otevírací doba" toggle; when off, the rows show the centre's hours disabled with the caption "Řídí se otevírací dobou centra".
- **G8** "Přidat / Upravit výjimku" dialog:
  - Datum od–do; Platí pro (dropdown: Celé centrum / kurt);
  - Typ chips (Státní svátek / Zavřeno / Změněná doba); "Otevřeno" + hours for a holiday; hours for changed hours;
  - Název; footer Smazat (edit) · Zrušit · Uložit.
- **G9** The closure dialog's edit state: title "Uzavření kurtu", footer "Odstranit uzavření" · Zrušit · Uložit.

## 9. Seed (`api/prisma/seed/catalogue.seed.ts`, called from `index.ts` after `seedSite`)

Idempotent:
- fixed uuids per row (`CATALOGUE_IDS`) upserted by id;
- children (`ResourceActivity`, `OpeningHours`) replaced per parent;
- run per centre with `set_config('app.centre_id', …)` as the owner, like `site.seed.ts`.

**jih ("Sportcentrum Jih"), card seed lines exactly:**

| Activity | Slot · min/max · offered · horizon · default mode | Resources |
|---|---|---|
| Squash | 30 · 30/120 · 30, 60, 90, 120 · 14 · calendar | Kurt 1–6, indoor, `wood` (one surface → no filter) |
| Badminton | 30 · 60/120 · 60, 90, 120 · 14 · time_slots | Kurt 1–4, indoor, surface null |
| Padel | 30 · 60/90 · 60, 90 · 14 · time_slots | Kurt 1–2, indoor, `artificial_grass` |
| Tenis | 60 · 60/120 · 60, 120 · 14 · calendar | Kurt 1 and Kurt 2 `clay` outdoor floodlights; Kurt 3 `carpet` indoor; Kurt 4 `concrete` indoor; plus Hřiště → 3 surfaces → filter |
| Beach volejbal | 60 · 60/120 · 60, 120 · 14 · calendar | Kurt 1–2, outdoor, `sand`, season 0501–0930 |
| Nohejbal | 60 · 60/120 · 60, 120 · 14 · calendar | Hřiště |

- **Hřiště:** outdoor, `concrete`, serves Tenis **and** Nohejbal (RES-1). Its different prices per activity are pricing's seed (reassigned).
- **Add-ons:** Squash "Zapůjčení rakety" 5000 per booking and "Míče" 3000 per booking; Tenis "Košík míčů" 4000 per booking; all `onlineEnabled`. Prices are in minor units, so 50, 30 and 40 CZK.
- **Centre schedule** from 2026-01-01: Po–Pá 420–1320, So–Ne 480–1320.
- **Public holidays** as centre `public_holiday` 480–1200 (8–20), with the reason "Státní svátek" unless named:
  - 2026-11-17;
  - 2026-12-24 to 26 (one row, "Vánoce");
  - in 2027: 26. 3., 29. 3. ("Velikonoce"), 1. 5., 8. 5., 5. 7., 6. 7., 28. 9., 28. 10., 17. 11., 24.–26. 12.
- **1 January 2027:** `public_holiday` with no hours (closed), "Nový rok".
- **Closure:** Squash Kurt 4, **next Wednesday** (centre-local, computed at each seed run so it stays in the future; same fixed id), 15:00–18:00, `repair`, "Oprava podlahy".
- **sever** (for the foreign-centre 404 evidence): "Tennis", Court 1–2 indoor `hard`; centre hours daily 480–1260.
- **Users:** the existing test-centre-admin (manages) and test-reception (reads closures) of jih; no new identities.
- **Reassigned seed lines:**
  - the two bookings under the closure, their flags and e-mails → customer-booking and reception-calendar;
  - the visible surface filter → customer-booking;
  - Hřiště's per-activity prices → pricing.
  - The RES-3 lines are verified here through `/catalogue/availability` (Beach volejbal on 2026-10-31: `inSeason` false; on 2027-06-10: bookable).

## 10. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3 ∥ T4. **Gap drawings G1–G9 before phase C.** Phase C: T5 ∥ T6 ∥ T7. Phase D: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once").

**Tokens for every real-runtime check:**
```bash
tok() { CODE=$(cd e2e && npm run -s totp -- $1); curl -s -X POST http://localhost:8180/realms/bookthesport/protocol/openid-connect/token \
  -d grant_type=password -d client_id=bookthesport-web -d username=$1 -d password=$1 -d totp=$CODE | jq -r .access_token; }
ADMIN=$(tok test-centre-admin); REC=$(tok test-reception)
J='-H "Host: jih.localhost"'
```

**T1 (api-dev): schema, migration, ERD, constraints, seed, foundations.**
- Files:
  - `api/prisma/schema.prisma` and migration `*_resources_opening_hours` (generated, plus the §3 hand-SQL);
  - `docs/erd.md` (fragment, Entities, Enums, Choices 30–35, `Last updated`);
  - `api/prisma/seed/{catalogue.seed.ts, index.ts}`;
  - `src/prisma/soft-delete.extension.ts`;
  - `src/common/dto/error.dto.ts` (all 15 codes);
  - `src/common/exceptions/exclusion-violation.ts`;
  - `src/audit/audit.service.ts` (`AuditedEntity`);
  - `src/catalogue/{catalogue.module.ts, config.ts}`;
  - `src/catalogue/availability/local-time.ts` (+ `@date-fns/tz` in `api/package.json`);
  - `src/catalogue/closures/{closure-impact.port.ts, no-bookings-closure-impact.ts, closure-impact.module.ts}`;
  - `src/app.module.ts`;
  - `api/.dependency-cruiser.cjs` (3 rules);
  - `test/create-app.ts` (`providers` option);
  - `test/utils/security.utils.ts` (`expectForeignCentre404(app, method, url, body?)`);
  - `test/catalogue/catalogue-constraints.e2e-spec.ts`.
- The local-time spec runs through a spec-local probe controller (`createTestApp({ imports })`) covering 2026-03-29 and 2026-10-25 in Europe/Prague: 0–1440 gives 23 h and 25 h, and 150 (2:30) on 03-29 resolves to 3:00.
- Accept: `verify` green; the drift check empty; the seed run twice gives identical counts; every constraint rejects as named.
- Evidence:
  - a psql transcript on the real stack: `\d+ catalogue_resource_closure` shows the exclusion constraint, and an overlapping insert gives 23P01;
  - `SELECT` on a catalogue table as `bts_app` without `app.centre_id` returns 0 rows;
  - `exclusionViolation` names the constraint against real PostgreSQL (one api smoke call after T3).

**T2 (api-dev; after T1): activities, resources, add-ons.**
- Files: `src/catalogue/{activities,resources,add-ons}/*.{controller,service,dto,mapper}.ts`, `resources/season.ts`, `test/catalogue/{activities,resources,add-ons}.e2e-spec.ts`, `test/auth/route-access-inventory.e2e-spec.ts` (it must pass with the new routes).
- Tests:
  - granularity rules with every 400 code; name rules (Squash "Kurt 4" and Tenis "Kurt 4" coexist; a second Squash "kurt 4" gives 409);
  - archive and restore idempotency and audit rows; limits;
  - `surfaces` and `season` derivation; `includeArchived`;
  - P2002 → `ACTIVITY_NAME_TAKEN` through `uniqueViolationFields`.
- Evidence:
  - `curl $J -H "Authorization: Bearer $REC" localhost:8080/catalogue/activities?pageSize=200` lists the 6 seeded activities, with Tenis `surfaces` = `["clay","carpet","concrete"]` and Squash `["wood"]`;
  - `POST` as `$REC` gives 403 `FORBIDDEN`;
  - `PATCH` Squash `offeredMinutes [45]` as `$ADMIN` gives 400 `INVALID_BOOKING_LENGTHS`;
  - sever's activity id on the jih host gives 404.

**T3 (api-dev; after T1): schedules, exceptions, closures.**
- Files: `src/catalogue/opening-hours/opening-{schedules,exceptions}.{controller,service,dto,mapper}.ts`, `src/catalogue/closures/resource-closures.{controller,service,dto,mapper}.ts`, `test/catalogue/{opening-schedules,opening-exceptions,resource-closures}.e2e-spec.ts` (the port fake of §6).
- Tests:
  - version upsert, past immutability, upcoming delete, `usesCentreHours` rules;
  - exception kind rules and overlap 409 (pre-check and constraint path);
  - closure local→instant conversion across midnight (22:00 → 02:00 next day) and over the 2026-10-25 DST night;
  - past 409s; soft delete hides the row from lists.
- Evidence:
  - `GET /opening-hours/schedules` as `$REC` shows Po–Pá 420–1320;
  - `POST /resource-closures` (Squash Kurt 1, tomorrow 10:00–12:00) as `$ADMIN` gives 201 with `affectedBookingCount: 0`; repeated, it gives 409 `RESOURCE_CLOSURE_OVERLAP` (the real-PostgreSQL proof of the 23P01 mapping);
  - `GET /resource-closures` as `$REC` lists the seeded "Oprava podlahy" closure;
  - the `audit_log_entry` row is visible via psql.

**T4 (api-dev; after T1): availability resolver and public hours.**
- Files: `src/catalogue/availability/{availability.types.ts, availability.resolver.ts, availability.service.ts, availability.controller.ts, availability.dto.ts, availability.mapper.ts}`, `src/catalogue/opening-hours/public-opening-hours.{controller,service,dto,mapper}.ts`, `test/catalogue/{availability,public-opening-hours}.e2e-spec.ts`.
- Tests:
  - the precedence 1–5, each with its own case;
  - the season wrap (1001–0430);
  - customer horizon and `now` clipping versus staff;
  - archived exclusion;
  - DST day lengths;
  - `publicHolidays`;
  - the public DTO carries no resource data and only centre-level exceptions within 90 days;
  - suspended centre gives 503.
- Evidence:
  - `curl $J -H "Authorization: Bearer $REC" "localhost:8080/catalogue/availability?from=2026-10-31&to=2026-10-31&activityId=<beach>"` gives `inSeason: false` and empty `bookable`; `from=2027-06-10` gives 8:00–22:00 bookable;
  - `audience=customer` for Squash 30 days ahead gives empty days after the 14-day horizon;
  - `curl $J localhost:8080/opening-hours/public` without a token gives today's ranges and the exceptions 17. 11. and 24.–26. 12.

**T5 (web-dev; after T2 and G1–G5): Sporty a kurty.**
- Files: §8 `features/catalogue/*`, `app/{routes.ts, router.tsx, StaffLayout.tsx}` (resources link), icons, `utils/resourceLabel.ts`, `utils/localTime.ts` (T5 creates it; T6 and T7 extend it), i18n, tests (RTL + MSW from Orval mocks).
- Evidence: agent-browser at `http://jih.localhost:5173/admin/resources` with a real login as test-centre-admin plus TOTP:
  - the 6 activities show; Tenis shows 5 courts with the captions;
  - change the Squash horizon to 21 and save; it survives a reload;
  - add the add-on "Ručník" 30 Kč with online off → "Jen na recepci";
  - archive and restore a court;
  - `--mui-*` variables asserted on the toggle and the badges;
  - test-reception does not see the Nastavení links.

**T6 (web-dev; after T3 and G6–G9): Otevírací doba.**
- Files: §8 `features/opening-hours/*`, the route and nav link, i18n, tests.
- Evidence (agent-browser, test-centre-admin):
  - the week shows 7–22 / 8–22; set Sunday 8:00–21:00 from next Monday → an upcoming version appears; delete it;
  - the exceptions list shows 17. 11. "8–20" and 1. 1. 2027 "Zavřeno";
  - close Squash Kurt 3 from 3. 11. 7:00 to 5. 11. 22:00 "Výměna podlahy" → listed, with no banner (0 bookings);
  - a duplicate gives the inline `errors.RESOURCE_CLOSURE_OVERLAP` copy.

**T7 (web-dev; after T4): public home hours card.**
- Files: `features/public-site/{PublicOpeningHours.tsx, PublicOpeningHours.test.tsx, PublicHomeView.tsx, PublicHomeDetails.tsx, PublicHomeView.styles.ts}`, i18n.
- Evidence: `http://jih.localhost:5173/` signed out, on phone (375 px) and desktop: "Dnes 7:00–22:00" with Otevřeno/Zavřeno matching the clock; "Celý týden" expands with today marked; the exceptions are listed; sever shows its own hours in English.

**QE (phase end, quality-engineer):**
- Runs the api e2e suite and `node scripts/verify.mjs`, then the real stack per the doctrine.
- Authors and commits `e2e/web/specs/admin-resources.spec.ts`, `e2e/web/specs/admin-opening-hours.spec.ts` and `e2e/web/specs/public-opening-hours.spec.ts` (each cleans up what it creates: archive, or delete the closure or exception).
- Checks every criterion against RES-1/2/3/4/5/7/8, BKG-14 (admin), XC-26 (audit rows via psql) and the three screens with the 8-item checklist. The device-free api checks:
  - RES-3: Beach October versus June;
  - RES-4: the customer horizon versus staff;
  - RES-7: the closure exists and nothing is cancelled. The flag and the e-mail are explicitly marked "pending customer-booking", never claimed.

### 10.1 Security test plan
- **Every new route:**
  - no token: 401;
  - a foreign-centre staff member and a customer: the unknown-route 404 (ADR-0016);
  - staff without `otp`: 403 `TWO_FACTOR_REQUIRED`;
  - every mutation as test-reception: 403 `FORBIDDEN`;
  - reads as test-reception: 200.
  - Use `expectStaffProtected` for all of it.
- **XC-3:** `expectForeignCentre404` for every by-id GET, PATCH, archive, restore and DELETE with sever's ids on jih. It also covers `activityIds` / `resourceId` in bodies and queries naming foreign rows.
- **Whitelist 400s:** extra fields (`id`, `centreId`, `archivedAt`, `deletedAt`, `sortOrder`, `vatRateBp`) on every create and update DTO; out-of-range numbers; non-integer minutes; a bad `YYYY-MM-DD`; control characters in names and reasons.
- **Public route:** works without a token; the response key set has no resource, closure, staff or audit fields; `Vary` and `Cache-Control` headers are present; the response is per centre (jih ≠ sever).
- **RLS:** the catalogue tables pass the tenancy invariants; a raw `bts_app` read with jih's `app.centre_id` never returns sever rows.
- **Audit:** every mutation writes exactly one entry (none for a no-op) with the staff actor; no entry holds personal data.

## 11. ADR drafts (for `/wiki-sync`, append-only)

- **ADR-0036 — Catalogue changes and versioning.**
  - Opening hours are schedule versions (`OpeningSchedule`) in force from `validFrom`; versions before today are immutable, and a save from today or later upserts that date's version.
  - Activities, resources and add-ons are live values: audited, archived, never deleted.
  - Exceptions and closures are soft-deleted, and immutable once past.
  - Applies ADR-0006 to RES; ERD Choices 30 and 33.
- **ADR-0037 — Centre-local configuration, instant events.**
  - Configuration is centre-local `date`, minute of day (0–1440) and MMDD; closures and bookings are instants.
  - Conversion only in `src/catalogue/availability/local-time.ts` on `@date-fns/tz` (depcruise `local-time-only-in-catalogue`); the web sends and receives local parts and never converts.
  - DST: real day lengths; a non-existent time moves forward; an ambiguous one takes the earlier offset.
  - Implements NFR-8.
- **ADR-0038 — Closures never cancel; impact through a port (RES-7).**
  - A closure write calls `CLOSURE_IMPACT` in its own transaction.
  - Customer-booking binds it: one outbox e-mail per affected booking, deduplicated by `resource_closure:<closureId>:<bookingId>`.
  - Flags are derived from the overlap, never stored. Until bookings exist the default binding reports 0.
  - ERD Choice 35.
- **ADR-0039 — One availability resolver.**
  - `AvailabilityService.resolve` is the only computation of open and bookable resource time: season → resource exception → centre exception → resource schedule → centre schedule, then closures, then the customer horizon and now.
  - Consumers subtract bookings themselves; the resolver never reads them.
  - A pure function guarded by `catalogue-resolver-pure`; module surface by `catalogue-public-surface`.

## 12. Open questions

**This card closes:**
- The mockup's own note ("what happens to existing bookings inside a new closure"): RES-7 as delivered by ADR-0038.
- The per-record foreign-centre 404 helper handed over by platform-foundation: `expectForeignCentre404` (T1).

**New:**
- **Reordering activities and resources** (`sortOrder` has no UI). Owner: design, when a centre asks.
- **Several ranges per weekday** (a lunch break): the model and the contract allow it, while v1 validates one. Owner: design.
- **Add-on VAT rate.** Owner: pricing (PRC-8, with the VAT question).
- **Flag bookings left outside shortened hours, closed days or seasons** (without e-mail). Recommended yes, through the derived flag. Owner: customer-booking.
- **Review flow for imported (archived) catalogue items** (ERD Choice 18). Owner: the import card.

**Reassigned:**
- RES-7 bookings, flags and e-mails → customer-booking / reception-calendar / notifications.
- The RES-8 surface filter and attribute icons → customer-booking / reception-calendar.
- The public home activity cards → customer-booking.
- Hřiště's per-activity prices → pricing.

**Unchanged:** the api e2e suite runs on PGlite only. T1/T3 add the real-PostgreSQL proof for the exclusion mapping only.

## 13. Risks

- **The exclusion-violation shape under the pg adapter** is unknown until T1. Mitigation: a service pre-check in the same transaction, and a real-PostgreSQL proof in the evidence.
- **Time-zone bugs from `@db.Date`.** Mitigation: one conversion file, with the DST specs on 2026-03-29 / 2026-10-25.
- **Gap drawings G1–G9 gate T5/T6.** T7 and all api work do not wait for them.
- **Resolver load.** A 31-day window over 200 resources is 6 200 resource-days in memory per call. That is fine for staff use; the public booking card must call it per activity and per day.
- **Seed "next Wednesday"** moves the closure on every run, which is intended (it stays in the future). A QE spec must not assert its date literally.
- **The `closure-impact.module.ts` swap** is a one-line edit by customer-booking. Forgetting it leaves RES-7 silently at 0. Mitigation: the customer-booking card's design must cite ADR-0038, and its QE must assert a non-zero banner.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **ADRs affecting this feature:** ADR-0036–0039 (once landed).
- **Seed lines reassigned** as in §9; the binding invariants are those of ADR-0036 and ADR-0038 (closures never cancel; past configuration immutable; archive, not delete).
- **Mockup deviations D1–D7 and gap drawings G1–G9** as in §8.
