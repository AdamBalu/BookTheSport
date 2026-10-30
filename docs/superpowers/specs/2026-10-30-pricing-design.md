# Pricing — design (2026-10-30)

Card: `.wiki/features/pricing.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 2. Previous card: `docs/superpowers/specs/2026-10-30-resources-opening-hours-design.md` (its ADR drafts 0036–0039 are cited as drafts). Every call below was made by the architect without the owner and is recorded as a decision.

## 1. Scope and non-goals

**In scope**
- **PRC-1** several price lists per activity, each valid for a date range (seasons).
- **PRC-2 / PRC-10** the grid: rows = a day set (any weekdays and/or public holidays) × a time band, any number of bands; columns = customer groups; a cell is a price per hour or per slot.
- **PRC-3** customer groups with one way in (join rule) and a validity rule; the built-in default group "Všichni"; the `CustomerGroupMembership` table and its semantics; the XC-26 recompute dialog.
- **PRC-4** lowest price across groups; **PRC-5** per-slot pricing across bands; **PRC-6** surcharges; **PRC-8** currency, VAT-inclusive prices, VAT rate per list; **PRC-9** admin preview.
- **PRC-7 / XC-8** the **pricing engine**, one pure function whose result (lines, totals, VAT, trace, fingerprint) is the snapshot the booking card stores; server quotes `POST /pricing/quotes` (customer) and `POST /pricing/desk-quotes` (reception).
- **XC-26** lists immutable once published and superseded from an effective date; groups archived, never deleted; group-rule changes apply to new members unless the admin explicitly recomputes existing ones after seeing the impact.
- Court prices per activity (reassigned by the resources design §9): the shared "Hřiště" is priced by the Tenis lists when booked for Tenis and by the Nohejbal list for Nohejbal (§6.1).
- Screens `screen-admin-price-lists` and `screen-admin-customer-groups`.

**Out of scope (owner card)**
- **PRC-11** (P4); extension point §6.6.
- Holding and confirming bookings, `Order`/`OrderLine` rows, `Booking.pricingTrace`, the "price changed" check, move re-pricing (BKG-8), fees (BKG-6, BKG-13), guest prices on availability (BKG-1) [customer-booking, reception-calendar]. They call `PricingQuoteService`.
- Granting/revoking memberships on the customer card (CUS-2/3) [customers]; desk verification with card type and verifying staff (STU-1) [student-status]; the `membership` join rule and memberships (MEM-1) [passes-memberships-vouchers].
- `DiscountRule` and discount codes (VOU-2, XC-25 sibling rules) [passes-memberships-vouchers]; the engine reserves the stage and this design fixes its stacking rule (§6.5).
- Tenders: credit, passes, gift vouchers, benefit cards, card payments. They settle a total; they never change a price (§6.6).
- `AddOn.vatRateBp` [payments, with ADM-4 / PAY-4]; until then an add-on takes the VAT rate of the list that prices its booking.
- `CustomerGroup.payLaterAllowed` (BKG-5) [customer-booking], as `Activity.payLaterAllowed` (ERD Choice 33).
- Cash rounding of CZK desk payments [payments, PAY-2]. Mobile screens (the client regenerates in `verify`).

### 1.1 How PRC-7 is delivered honestly now
No booking table exists. This card proves its half: a quote is a value computed from immutable inputs; a published list cannot be edited (409); a superseding list prices only dates from its effective date, so a quote for an earlier date still returns the old price. The seed line "a confirmed booking at 300 still shows 300 after the list changes to 350" is **reassigned** to customer-booking, whose QE asserts it on a stored snapshot.

## 2. Domain model

### 2.1 Customer groups (`pricing_customer_group`)
- `name` 1–40, unique among non-archived groups, case-insensitive; `sortOrder` (appended).
- **`joinRule GroupJoinRule`**, the one way in the mockup draws:
  - `automatic`: the default group, exactly one per centre, created with the centre and named "Všichni" (cs) / "Everyone" (en) by its default language. Everyone, guests included, is in it. Locked: no edit, no archive (409 `DEFAULT_GROUP_LOCKED`); the mockup draws no edit button on its row.
  - `manual`: staff add a customer with a validity (customer card).
  - `desk_verified`: reception checks a document (ISIC, a senior's ID) and enters its expiry.
  - `membership` (MEM-1) arrives with passes-memberships-vouchers, with the `Membership` table it needs. The join rule is fixed after creation.
- **Validity rule** — the `validUntil` a new membership copies (XC-26): `permanent` → null; `until_date` (`validUntilDate`) → that date; `yearly` (`validUntilMmdd`, e.g. 630) → the next such day on or after the grant date; `months` (`validityMonths` 1–60) → grant date + N months − 1 day; `document` (`desk_verified` only) → the document expiry entered at the desk. `automatic` is always `permanent`.
- This **replaces the ERD's `kind` and `defaultValidityMonths`** (Choice 36).
- `archivedAt`: no new members and no new price-list column; existing memberships run their course with their cells.
- Limit 20 non-archived groups (they are columns), 409 `PRICING_LIMIT_REACHED`.

### 2.2 Group memberships (`pricing_group_membership`)
- `groupId`, `customerProfileId`, `source GroupMembershipSource` (ERD enum), `validFrom`, `validUntil?` (null = permanent), `revokedAt?`. Revoked, never deleted. Columns owned by later cards come with them (`verifiedByStaffId`, `cardType`, `membershipId`; Choice 40).
- **Valid on local date D** ⇔ `validFrom ≤ D ≤ validUntil` (or open) and not revoked at quote time (`revokedAt` null or after `now`).
- **The date that counts is the date of play** (the slot's local date), not the date of quoting (Choice 37): deterministic per slot, and it says who the customer is when they play.
- Active memberships of one profile in one group never overlap (exclusion; 409 `GROUP_MEMBERSHIP_OVERLAP` for the customers card's grant route).

### 2.3 Price lists (`pricing_price_list`)
- `activityId`, `name` 1–60 (mockup "Název"; Choice 38), `status` (`draft` | `published` | `archived`), `supersedesId?`, `validFrom`, `validTo?` (inclusive; null = open-ended), `unit` (`per_hour` | `per_slot`, slot = the activity's `slotMinutes`), `vatRateBp`, resource filter `surfaceFilter?`, `indoorFilter?` (null = any; RES-8).
- **Lifecycle (ADR-0041 draft):**
  - A **draft** is replaced whole, previewed, or hard-deleted (nothing uses it). Imported lists land as drafts (ERD Choice 18).
  - **Publish** freezes it; any write to a non-draft → 409 `PRICE_LIST_PUBLISHED`.
  - **Editing a published list** = a draft with `supersedesId` (one open per list, 409 `PRICE_LIST_DRAFT_EXISTS`). Its publish, in one transaction: the predecessor must still be published (409 `PRICE_LIST_SUPERSEDED`) and the draft's `validFrom ≥ today` (409 `PRICE_LIST_PAST`; nothing changes retroactively); a predecessor that started earlier gets `validTo = draft.validFrom − 1` (if earlier than its own), one that had not started is archived; then the draft is published.
  - A non-superseding publish needs `validTo` null or ≥ today (409 `PRICE_LIST_PAST`); `validFrom` may be past (a list made late in a season).
  - **Archive** (published only) stops pricing; no restore (copy into a new draft instead).
- **No overlap:** published lists of one activity with the same filter never overlap — exclusion `pricing_price_list_no_overlap`, pre-checked, 409 `PRICE_LIST_OVERLAP`. Different filters may overlap; the most specific wins (§6.1).
- **Publish completeness** (400 `PRICE_LIST_INCOMPLETE`): ≥ 1 row, every row has a default-group cell. An empty other cell = that group pays the default price there (mockup "prázdná buňka = cena pro Všechny").
- **VAT rate** (ADR-0043 draft): one of the curated rates of the centre currency in `src/pricing/vat-rates.ts` — `CZK` 2100, 1200, 0; `EUR` 2300, 1900, 500, 0 (Slovak rates from 2025) — else 400 `INVALID_VAT_RATE`. Which rate applies is the centre's (accountant's) choice: no preselected rate except the activity's latest list's; a non-payer picks 0 %.
- Limits: 30 non-archived lists per activity, 60 rows and 20 surcharges per list.

### 2.4 Rows, cells, surcharges
- **`PriceRow`**: `weekdays int[]` (ISO 1–7, distinct, sorted), `publicHoliday`, `startMinute` < `endMinute` (minutes of the local day, 0–1440, multiples of 15; ERD Choice 32 applied to the ERD's `time`). Rows with equal weekdays + holiday flag form one **day set** in the UI. Within a list, bands never overlap per weekday or for holidays (400 `PRICE_ROWS_OVERLAP`). Gaps are allowed and unpriced.
- **`PriceCell`**: unique `(priceRowId, groupId)`, `amountMinor` 0–10 000 000. A new cell for an archived group → 409 `CUSTOMER_GROUP_ARCHIVED`, unless the superseded list had one.
- **`Surcharge`** (versioned with its list): `name` 1–40, `amountMinor`, `unit ChargeUnit` (`per_hour` | `per_booking`), `weekdays` (non-empty), `fromMinute` < `toMinute`, `appliesIndoor?`, `appliesFloodlit?`, `appliesSurface?` (null = any). The same for every group.

### 2.5 Public holidays, money, locks
- A holiday = a centre-level `public_holiday` exception, read through `AvailabilityService.publicHolidays` (resources design §7). No calendar of its own.
- Amounts are integer minor units of `Centre.currency` (CZK or EUR; NFR-9); lists store no currency. **Invariant:** a centre's currency never changes; pricing never converts.
- **Rounding** (ADR-0043 draft): integer arithmetic, `roundHalfUp(n, d)`, each line rounded once to one minor unit; no whole-crown rounding (a tender concern of payments).
- **VAT**: prices include VAT; per rate over the whole quote, `vatMinor = roundHalfUp(gross × rateBp, 10 000 + rateBp)` (VAT from the document total per rate). `vatBreakdown(lines)` is exported; payments' receipts reuse it.
- **One config write lock per centre** (ADR-0044 draft): T1 moves `centreId()`, `updatedBy()` and `lock()` from `CatalogueScope` to `src/tenancy/config-scope.ts` (`ConfigScope`, key `config:<centreId>`); `CatalogueScope` delegates, `PricingScope` composes (no jscpd duplicate). Every pricing write locks first.

## 3. Schema delta and ERD delta

Every model is tenant-scoped with the audit block verbatim, `@@unique([centreId, id])`, composite tenant FKs, `onDelete: Restrict`. Ids: `uuid(7)` for groups and lists, autoincrement `Int` for the rest.

| Model → table | Fields (beyond centreId, audit block) |
|---|---|
| `CustomerGroup` → `pricing_customer_group` | `id`, `name`, `sortOrder`, `joinRule GroupJoinRule`, `validityKind GroupValidityKind`, `validUntilDate @db.Date?`, `validUntilMmdd Int?`, `validityMonths Int?`, `archivedAt?` |
| `CustomerGroupMembership` → `pricing_group_membership` | `id Int`, `groupId`, `customerProfileId`, `source GroupMembershipSource`, `validFrom @db.Date`, `validUntil @db.Date?`, `revokedAt?`; indexes on `(centreId, customerProfileId)`, `(centreId, groupId)` |
| `PriceList` → `pricing_price_list` | `id`, `activityId`, `supersedesId?` (self), `name`, `status PriceListStatus @default(draft)`, `validFrom @db.Date`, `validTo @db.Date?`, `unit PriceUnit`, `vatRateBp Int`, `surfaceFilter CourtSurface?`, `indoorFilter Boolean?`; index `(centreId, activityId, status)` |
| `PriceRow` → `pricing_price_row` | `id Int`, `priceListId`, `weekdays Int[]`, `publicHoliday Boolean @default(false)`, `startMinute Int`, `endMinute Int` |
| `PriceCell` → `pricing_price_cell` | `id Int`, `priceRowId`, `groupId`, `amountMinor Int`; `@@unique([centreId, priceRowId, groupId])` |
| `Surcharge` → `pricing_surcharge` | `id Int`, `priceListId`, `name`, `amountMinor`, `unit ChargeUnit`, `weekdays Int[]`, `fromMinute`, `toMinute`, `appliesIndoor Boolean?`, `appliesFloodlit Boolean?`, `appliesSurface CourtSurface?` |

**Enums:** new `GroupJoinRule` (`automatic`, `manual`, `desk_verified`), `GroupValidityKind` (`permanent`, `until_date`, `yearly`, `months`, `document`), `PriceUnit`, `PriceListStatus`, `GroupMembershipSource` (as the ERD). `CustomerGroupKind` is **removed** (Choice 36).

**Hand-SQL in the generated migration `*_pricing`:**
- `SELECT app_enable_tenant_rls('<table>')` for the 6 tables (ADR-0010).
- **CHECKs:** `pricing_customer_group_validity` (each kind exactly its parameter; MMDD 101–1231; months 1–60; `document` only with `desk_verified`; `automatic` only `permanent`); `pricing_group_membership_window`; `pricing_price_list_window`; `pricing_price_list_vat` (0–10 000); `pricing_price_row_band` (0 ≤ start < end ≤ 1440, `% 15 = 0`, `weekdays <@ '{1,2,3,4,5,6,7}'`, `cardinality(weekdays) > 0 OR public_holiday`); `pricing_price_cell_amount`, `pricing_surcharge_amount` (0–10 000 000); `pricing_surcharge_window`.
- **Partial uniques:** `pricing_customer_group_name_active_key (centre_id, lower(name)) WHERE archived_at IS NULL`; `pricing_customer_group_one_default (centre_id) WHERE join_rule = 'automatic'`; `pricing_price_list_one_draft_per_source (centre_id, supersedes_id) WHERE status = 'draft' AND supersedes_id IS NOT NULL`.
- **Exclusions** (probed on PGlite 2026-10-30: enum equality works under btree_gist, `::text` casts are rejected as not IMMUTABLE, and the `IS NULL` + `coalesce` pair makes "no filter" conflict only with "no filter"):
  - `pricing_price_list_no_overlap`: `EXCLUDE USING gist (centre_id WITH =, activity_id WITH =, (surface_filter IS NULL) WITH =, coalesce(surface_filter, 'other') WITH =, (indoor_filter IS NULL) WITH =, coalesce(indoor_filter, false) WITH =, daterange(valid_from, valid_to, '[]') WITH &&) WHERE (status = 'published')`;
  - `pricing_group_membership_no_overlap`: `EXCLUDE USING gist (centre_id WITH =, customer_profile_id WITH =, group_id WITH =, daterange(valid_from, valid_until, '[]') WITH &&) WHERE (revoked_at IS NULL)`.
- **Backfill** (an invariant, not data): one `automatic` group per existing centre, named by `default_language`, `ON CONFLICT DO NOTHING`. New centres get it in `PlatformCentresService.create`'s transaction via `defaultGroupRow(centreId, language)` (`src/pricing/customer-groups/default-group.ts`); the seed uses the same function.
- Risk: additive plus backfill; roll-forward. `SOFT_DELETE_MODELS` unchanged.
- `api/test/pricing/pricing-constraints.e2e-spec.ts` asserts each constraint by name with one violating insert; `tenancy-invariants.e2e-spec.ts` passes unchanged.

### ERD diagram 2 fragment (`api-dev` lands it with the schema, T1)

Relations are unchanged. These entity blocks replace the approved ones; `PriceCell` is unchanged; `DiscountRule` stays, its `activityId` note becomes `"nullable = all; pending: passes (VOU-2)"`; `AddOn.vatRateBp` becomes `"pending: payments (PAY-4, ADM-4)"`.

```mermaid
  CustomerGroup {
    uuid id PK
    uuid centreId FK
    string name "UK among non-archived, case-insensitive"
    GroupJoinRule joinRule "automatic = default group, one per centre"
    GroupValidityKind validityKind
    date validUntilDate "until_date"
    int validUntilMmdd "yearly"
    int validityMonths "months"
    bool payLaterAllowed "pending: customer-booking (BKG-5)"
    timestamptz archivedAt
  }
  CustomerGroupMembership {
    int id PK
    uuid centreId FK
    uuid groupId FK
    uuid customerProfileId FK
    uuid verifiedByStaffId FK "nullable, pending: student-status"
    uuid membershipId FK "nullable, pending: passes"
    GroupMembershipSource source
    StudentCardType cardType "nullable, pending: student-status"
    date validFrom
    date validUntil "nullable = permanent; no overlap per profile and group"
    timestamptz revokedAt
  }
  PriceList {
    uuid id PK
    uuid centreId FK
    uuid activityId FK
    uuid supersedesId FK "nullable"
    string name
    PriceListStatus status "published: no overlap per activity and filter"
    date validFrom
    date validTo "nullable = open-ended"
    PriceUnit unit
    int vatRateBp
    CourtSurface surfaceFilter "nullable = any"
    bool indoorFilter "nullable = any"
  }
  PriceRow {
    int id PK
    uuid centreId FK
    uuid priceListId FK
    int[] weekdays
    bool publicHoliday
    int startMinute "0-1425"
    int endMinute "15-1440"
  }
  Surcharge {
    int id PK
    uuid centreId FK
    uuid priceListId FK
    string name
    int amountMinor
    ChargeUnit unit
    int[] weekdays
    int fromMinute
    int toMinute
    bool appliesIndoor "nullable = any"
    bool appliesFloodlit "nullable = any"
    CourtSurface appliesSurface "nullable = any"
  }
```

**Entities rows** (replace the pricing rows; `DiscountRule` unchanged):
- `CustomerGroup` | `pricing_customer_group` | A centre-defined price column with one way in (automatic default, manual, desk-verified) and the validity rule new memberships copy. One default group per centre, created with it. Archived, never deleted. | PRC-3, PRC-4, XC-26
- `CustomerGroupMembership` | `pricing_group_membership` | A profile's membership with validFrom/validUntil copied at grant, valid on the date of play; revoked, never deleted; no overlap per profile and group. | PRC-3, PRC-4, STU-1, MEM-1, XC-26, XC-27
- `PriceList` | `pricing_price_list` | A named grid for one activity over a date range with VAT rate, unit and an optional resource-attribute filter. Drafts are edited; published lists are immutable and superseded from an effective date; published lists of one activity and filter never overlap (exclusion). | PRC-1, PRC-2, PRC-8, RES-8, XC-26
- `PriceRow` | `pricing_price_row` | A day set (weekdays and/or public holidays) × a band in minutes of the local day; no overlap per weekday within a list. | PRC-2, PRC-5, PRC-10
- `PriceCell` | `pricing_price_cell` | The price for a row × a group; a missing cell = the default group's price. | PRC-2, PRC-4
- `Surcharge` | `pricing_surcharge` | A named conditional add-on (weekdays, window, resource attributes), per hour or per booking, versioned with its list. | PRC-6

**Design choices to append:**
36. **A group has a join rule and a validity rule**, replacing `kind` and `defaultValidityMonths`. Alternative: the approved kind and months. Why: the mockup's one way in and validities ("do konce platnosti karty", "do 30. 6. každého roku", "trvale") do not fit months, and a senior group is desk-verified without being a student group.
37. **Membership validity counts on the date of play.** Alternative: the quoting date. Why: deterministic per slot.
38. **Price lists and surcharges carry a `name`.** Why: the mockup's "Název" and the checkout's "Osvětlení" line.
39. **The most specific matching list wins** (surface + indoor > surface > indoor > none); the exclusion makes the winner unique. Alternative: forbid overlapping filters. Why: a centre-wide list plus one for a single surface (Hřiště) is the common case.
40. **Columns owned by later cards come with them:** `CustomerGroup.payLaterAllowed`; `CustomerGroupMembership.verifiedByStaffId`, `cardType`, `membershipId`; `AddOn.vatRateBp`; the `DiscountRule` table. Same reason as Choice 33.

Seed counts in `api/prisma/seed/index.ts` gain the six tables.

## 4. API contract

Module `api/src/pricing/` (`pricing.module.ts` in `src/app.module.ts`; imports `CatalogueModule` for `AvailabilityService`). `src/pricing/config.ts`: tags `CUSTOMER_GROUPS_TAG`, `PRICE_LISTS_TAG`, `QUOTES_TAG`; constants `PRICING_PATH = 'pricing'`, `CUSTOMER_GROUPS_PATH`, `PRICE_LISTS_PATH`, `QUOTES_PATH`, `DESK_QUOTES_PATH`, `PREVIEW_PATH`, `PUBLISH_PATH`, `ARCHIVE_PATH`, `RESTORE_PATH`, `IMPACT_PATH`, `GROUP_PARAM`, `PRICE_LIST_PARAM`.

**Access** (spec §2.2: centre admin manages prices; everyone sees them): group and list controllers `@Access.staff(RECEPTION)` at class level (the customer card and the desk read them); every mutation, `/impact` and `/preview` override with `CENTRE_ADMIN`. `quotes`: `Access.signedIn()`; `desk-quotes`: `Access.staff(RECEPTION)`. No `@Public()` route: guests get the default price through customer-booking's availability route. Centre scope `required`; suspended → 503 (ADR-0033). Pages per ADR-0022; the web loads `pageSize` 200.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /pricing/customer-groups` | reception | `PaginatedQuery & { includeArchived? }` | 200 `CustomerGroupPage` (default first) |
| `GET /pricing/customer-groups/:groupId` | reception | — | 200 `CustomerGroupDto` |
| `POST /pricing/customer-groups` | centre_admin | `{ name, joinRule: manual \| desk_verified, validity }` | 201 |
| `PATCH /pricing/customer-groups/:groupId` | centre_admin | `{ name?, validity?, applyToExisting? }` | 200 |
| `GET /pricing/customer-groups/:groupId/impact` | centre_admin | `GroupValidityDto` as query | 200 `GroupValidityImpactDto` |
| `POST …/:groupId/archive` · `/restore` | centre_admin | — | 200 (idempotent; audited on change only) |
| `GET /pricing/price-lists` | reception | `PaginatedQuery & { activityId, includeArchived? }` | 200 `PriceListSummaryPage` |
| `GET /pricing/price-lists/:priceListId` | reception | — | 200 `PriceListDto` |
| `POST /pricing/price-lists` | centre_admin | `{ activityId, supersedesId: uuid \| null } & SavePriceListDto` | 201 (draft) |
| `PUT /pricing/price-lists/:priceListId` | centre_admin | `SavePriceListDto` (draft only) | 200 |
| `POST …/:priceListId/publish` | centre_admin | — | 200 |
| `POST …/:priceListId/archive` | centre_admin | — | 200 (published only, idempotent) |
| `DELETE /pricing/price-lists/:priceListId` | centre_admin | — | 204 (draft only) |
| `POST /pricing/price-lists/preview` | centre_admin | `PricePreviewRequestDto` | 200 `PricePreviewDto` |
| `POST /pricing/quotes` | signedIn | `QuoteRequestDto` | 200 `QuoteDto` |
| `POST /pricing/desk-quotes` | reception | `QuoteRequestDto & { customerProfileId: uuid \| null }` | 200 `QuoteDto` |

**DTOs** (whitelisted, `forbidNonWhitelisted`; texts trimmed, `NoControlCharacters`, plain text):
- **`GroupValidityDto { kind, untilDate: date | null, untilMmdd: int | null, months: int | null }`**: exactly its kind's parameter; `document` only for `desk_verified`; `untilDate` ≥ today; else 400 `INVALID_GROUP_VALIDITY`.
- **`CustomerGroupDto`**: `id, name, isDefault, joinRule, validity, memberCount, sortOrder, archivedAt | null`. `memberCount` = memberships valid today; for the default group, the centre's customer profiles (mockup "4 812"). One grouped query.
- **Group update:** `applyToExisting` requires `validity` (400 `VALIDATION_FAILED`); default → 409 `DEFAULT_GROUP_LOCKED`; archived → 409 `CUSTOMER_GROUP_ARCHIVED`; name → 409 `GROUP_NAME_TAKEN`.
- **`GroupValidityImpactDto { memberCount, endEarlierCount, endedCount, uniformValidUntil: date | null, recomputable }`** over memberships active today and not `membership`-sourced; `uniformValidUntil` for `until_date` / `yearly` (mockup "Všem 612 se platnost změní na 30. 6. 2027"); `recomputable` false for `document`.
- **`SavePriceListDto { name, validFrom, validTo: date | null, unit, vatRateBp, surfaceFilter | null, indoorFilter | null, rows (0–60), surcharges (0–20) }`**; `PriceRowDto { weekdays, publicHoliday, startMinute, endMinute, cells: { groupId, amountMinor }[] }`; `SurchargeDto` as §2.4. Errors: 400 `INVALID_TIME_WINDOW` (from > to), `INVALID_PRICE_BAND`, `PRICE_ROWS_OVERLAP`, `INVALID_VAT_RATE`; 404 for a foreign/unknown `activityId`, `groupId`, `supersedesId` (XC-3); 409 `CUSTOMER_GROUP_ARCHIVED`, `CATALOGUE_ITEM_ARCHIVED`, `PRICING_LIMIT_REACHED`; with `supersedesId` also 409 `PRICE_LIST_SUPERSEDED` (not a published list of this activity) and `PRICE_LIST_DRAFT_EXISTS`.
- **`PriceListDto`**: `id, activityId, name, status, supersedesId | null, supersededById | null, validFrom, validTo | null, unit, vatRateBp, surfaceFilter, indoorFilter, rows (with id, ordered by day set then start), surcharges (with id)`. `PriceListSummary` omits rows and surcharges.
- **Publish errors:** 400 `PRICE_LIST_INCOMPLETE` (`details.rowIndexes`); 409 `PRICE_LIST_PAST`, `PRICE_LIST_SUPERSEDED`, `PRICE_LIST_OVERLAP` (`details.priceListId`), `PRICE_LIST_PUBLISHED`.
- **`PricePreviewRequestDto { activityId, list: SavePriceListDto, resourceId, date, startMinute, minutes, groupId }`** previews the **unsaved** form (PRC-9). `minutes` a multiple of the slot in [slot, 480] (400 `INVALID_BOOKING_LENGTHS`); the resource must serve the activity (400 `RESOURCE_NOT_FOR_ACTIVITY`).
- **`PricePreviewDto { priced, reason: no_price_list | no_price_row | no_price | null, totalMinor | null, lines, vat }`**. Unpriced is a 200 answer, not an error.
- **`QuoteRequestDto { activityId, resourceId, startsAt: instant, minutes, addOns: { addOnId, quantity 1–20 }[] (≤ 30, distinct) }`**. The customer route prices the caller's own profile (none yet → default group only) and accepts only `onlineEnabled` add-ons (400 `ADD_ON_NOT_OFFERED`); the desk route accepts every add-on and `customerProfileId` (null = walk-in). 400 `INVALID_BOOKING_LENGTHS`, `RESOURCE_NOT_FOR_ACTIVITY`; 404 foreign ids; 409 `CATALOGUE_ITEM_ARCHIVED`; an unpriced slot → 409 `PRICE_UNAVAILABLE` `details { reason, date, minute }`. Pricing never checks availability.
- **`QuoteDto`**: `currency, totalMinor, regularTotalMinor` (the default group alone: the desk's "Běžná cena"), `appliedGroups: { groupId, name }[]` (the desk's "nejnižší ze skupin Student a Člen"), `lines, vat: { rateBp, grossMinor, vatMinor }[], slots: { startsAt, endsAt, amountMinor, groupId }[], fingerprint, quotedAt`.
- **`QuoteLineDto`** by `kind`: `court_time { priceListId, priceRowId | null, groupId, band { weekdays, publicHoliday, startMinute, endMinute }, startsAt, endsAt, minutes, unit, unitPriceMinor, amountMinor, vatRateBp }` · `surcharge { priceListId, surchargeId | null, name, unit, minutes | null, unitPriceMinor, amountMinor, vatRateBp }` · `add_on { addOnId, name, unit, quantity, unitPriceMinor, amountMinor, vatRateBp }`. `amountMinor` is authoritative.

**New `ErrorCode` values** (T1; cs + en copy owned by T6/T7): `GROUP_NAME_TAKEN`, `DEFAULT_GROUP_LOCKED`, `CUSTOMER_GROUP_ARCHIVED`, `INVALID_GROUP_VALIDITY`, `GROUP_MEMBERSHIP_OVERLAP`, `PRICING_LIMIT_REACHED`, `INVALID_VAT_RATE`, `INVALID_PRICE_BAND`, `PRICE_ROWS_OVERLAP`, `PRICE_LIST_INCOMPLETE`, `PRICE_LIST_PUBLISHED`, `PRICE_LIST_DRAFT_EXISTS`, `PRICE_LIST_SUPERSEDED`, `PRICE_LIST_PAST`, `PRICE_LIST_OVERLAP`, `PRICE_UNAVAILABLE`, `RESOURCE_NOT_FOR_ACTIVITY`, `ADD_ON_NOT_OFFERED`.

**Audit** (ADR-0028; one entry per change, none for a no-op, no personal data): `AuditedEntity` gains `CustomerGroup` (create; changed fields, with `{ appliedToExisting, recomputedMembers }` on a recompute; `archivedAt`) and `PriceList` (draft create/replace with the changed body fields; publish = `status`, plus a second entry on the predecessor's `validTo` or `status`; archive; delete). A recompute sets `updatedBy` on each membership; per-membership audit is the customers card's.

**Mappers:** `CustomerGroupMapper.toDto(row, extra: { memberCount })`, `PriceListMapper.toDto(row & { rows, surcharges }, extra: { supersededById })` / `toSummary`, `QuoteMapper.toDto(quote, extra: { groupNames })`, `PricePreviewMapper`. No mapper touches the database.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`.

## 5. Business rules per service

- **`CustomerGroupsService`**: lock; limit; append `sortOrder`; P2002 → `GROUP_NAME_TAKEN` **by model** (`uniqueViolationFields(err) !== null` inside the group write, never by column list: the pg adapter reports only the index). A validity change without `applyToExisting` touches no membership; with it, under the lock, each active, non-revoked, non-`membership` membership gets `validUntil = defaultValidUntil(rule, validFrom)`; `document` → 409 `INVALID_GROUP_VALIDITY`. `/impact` runs the same selection read-only. Archive/restore idempotent; a restore into a taken name or past the limit → 409.
- **`PriceListsService`**: lock; RLS lookup (foreign/unknown → P2025 → 404); status check; `validatePriceListBody(body, ctx)` (`price-list.rules.ts`, pure, reused by the importer); children replaced on save. P2002 on `pricing_price_list_one_draft_per_source` → `PRICE_LIST_DRAFT_EXISTS` (by model). Publish: completeness, the §2.3 steps, overlap pre-check, and the race through `exclusionViolation(err) === 'pricing_price_list_no_overlap'` → 409. The 23P01 arrives as a driver-adapter error whatever its Prisma code (P2039 is mapped explicitly; T1 confirms the shape on PGlite and real PostgreSQL); it never reaches the global filter. `today` = `todayIn(tz)` from `local-time.ts`.
- **`PricingQuoteService`** (exported): builds one `PricingConfig` in ≤ 7 queries (activity; resource and its activities; published lists covering the slot dates with rows, cells, surcharges; groups; the profile's memberships; add-ons; holidays), calls `quote()`, maps unpriced to 409. Preview builds the config from the inline body (the only candidate list) with the chosen group as the only membership. The customer route finds the caller's profile by `CustomerProfile.userAccountId`, as `MeService` does, without importing `src/customer`. Pricing reads catalogue tables read-only.
- **Validity (XC-26):** `defaultValidUntil(rule, grantDate, documentExpiry?)` (`customer-groups/group-validity.ts`, pure) is the one implementation; customers, student-status, passes and the importer call it when they grant. Rule changes apply to new grants at once (a live, audited value); existing members change only through the explicit recompute, applied today after `/impact`. A membership's `validUntil` is a copy (ADR-0006).

## 6. The pricing engine (ADR-0040 draft)

Files in `src/pricing/engine/`: `pricing.types.ts`, `pricing.engine.ts`, `money.ts` (`roundHalfUp`, `vatBreakdown`), `price-list.match.ts`, `fingerprint.ts`. No Nest, Prisma or generated client; the only outside import is `src/catalogue/availability/local-time.ts`.

```ts
export type LocalDate = string // 'YYYY-MM-DD', centre-local
export type Surface = 'clay' | 'carpet' | 'concrete' | 'hard' | 'artificial_grass' | 'wood' | 'sand' | 'other'
export type ChargeUnit = 'per_booking' | 'per_hour'
export interface PricingConfig {
  timezone: string; currency: 'CZK' | 'EUR'
  activity: { id: string; slotMinutes: number }
  resource: { id: string; surface: Surface | null; indoor: boolean; floodlights: boolean }
  publicHolidays: ReadonlySet<LocalDate>
  priceLists: readonly PricingList[]           // published candidates; preview: the one inline list
  groups: readonly { id: string; sortOrder: number; isDefault: boolean }[]
  addOns: readonly { id: string; name: string; unit: ChargeUnit; priceMinor: number; vatRateBp: number | null }[]
  discounts: readonly DiscountInput[]          // [] until VOU-2 (§6.5)
}
export interface PricingList {
  id: string; validFrom: LocalDate; validTo: LocalDate | null
  unit: 'per_hour' | 'per_slot'; vatRateBp: number; surfaceFilter: Surface | null; indoorFilter: boolean | null
  rows: readonly { id: number | null; weekdays: readonly number[]; publicHoliday: boolean
    startMinute: number; endMinute: number; cells: ReadonlyMap<string, number> }[]
  surcharges: readonly { id: number | null; name: string; amountMinor: number; unit: ChargeUnit
    weekdays: readonly number[]; fromMinute: number; toMinute: number
    appliesIndoor: boolean | null; appliesFloodlit: boolean | null; appliesSurface: Surface | null }[]
}
export interface QuoteRequest {
  startsAt: Date; minutes: number              // a multiple of slotMinutes (checked by the service)
  addOns: readonly { addOnId: string; quantity: number }[]
  customer: { memberships: readonly { groupId: string; validFrom: LocalDate; validUntil: LocalDate | null; revokedAt: Date | null }[] }
  bookingKind: 'single'                         // PRC-11 (P4) widens it
}
export type QuoteOutcome =
  | { ok: true; quote: Quote }                   // currency, totalMinor, regularTotalMinor, lines, vat, slots, appliedGroupIds, trace, fingerprint
  | { ok: false; reason: 'no_price_list' | 'no_price_row' | 'no_price'; date: LocalDate; minute: number }
export function quote(config: PricingConfig, request: QuoteRequest, now: Date): QuoteOutcome
```
Same inputs → the same output, byte for byte. `now` serves only revocation and `trace.quotedAt`. The service maps Prisma enums onto these unions (structurally compatible).

### 6.1 Precedence: how one slot gets its price
The booking is cut into slots of `slotMinutes`, each localised with `localPartsOf` (date D, weekday, start minute m; DST-correct; midnight crossing allowed). Per slot:
1. **List**: the activity's published lists valid on D whose filters match the resource; the most specific wins (Choice 39). None → `no_price_list`. The **booked activity** selects the lists, so a multi-activity resource gets that activity's price (Hřiště).
2. **Row**: on a public holiday, if the list has holiday rows, only those; otherwise rows containing the weekday. The row whose band contains m (a slot straddling a band boundary takes its start's band). None → `no_price_row`.
3. **Group**: eligible = the default group plus every group with a membership valid on D. A group's price = its cell, else the default cell. The slot takes the **lowest** (PRC-4); ties → default group, then `sortOrder`, then id. Nothing → `no_price` (preview drafts only).
4. **Line**: consecutive slots with equal list, row, group and cell form one `court_time` line: `per_hour` = `roundHalfUp(cell × minutes, 60)`, `per_slot` = cell × slots. `slots[]` splits each line by largest remainder so it sums exactly. Squash Po 14:30–15:30 → 150 + 200 = 350 (PRC-5).

### 6.2 Stacking order of a quote
1. Court time (§6.1).
2. **Surcharges** of each slot's list: a slot is subject when its weekday is listed, `fromMinute ≤ m < toMinute`, and every non-null resource condition matches. `per_hour` → one line per surcharge, `roundHalfUp(amount × matchedMinutes, 60)`; `per_booking` → once if any slot matched. Equal for every group; the list's VAT rate.
3. **Add-ons**: `per_booking` = price × quantity; `per_hour` = `roundHalfUp(price × minutes × quantity, 60)`; VAT `vatRateBp ?? the first slot's list rate`.
4. **Discounts** (reserved, §6.5).
5. **Totals**: `totalMinor` = Σ lines (≥ 0); `vat` per rate; `regularTotalMinor` = the same with no memberships; `appliedGroupIds`.
6. Tenders come after pricing and never change it (§6.6).

### 6.3 Rounding
`roundHalfUp(n, d) = floor((2n + d) / (2d))`, n ≥ 0. Products stay below 2^53 by the limits (10 000 000 × 480 × 20). One rounding per line, VAT once per rate: 35 000 at 2100 bp → 6 074. 225 Kč/h × 15 min → 56,25 Kč (no whole-crown rounding).

### 6.4 Trace and fingerprint — the PRC-7 snapshot contract
- `trace` (`PricingTraceV1`, no personal data): `{ v: 1, quotedAt, timezone, currency, activityId, resource attributes, holidays used, memberships considered { groupId, validFrom, validUntil }, slots { startsAt, date, minute, priceListId, priceRowId, groupId, cellMinor }, surcharges matched, addOns, lines, totals }`.
- `fingerprint` = sha256 of the canonical JSON of `{ currency, lines without names, totalMinor }`.
- **Binding for customer-booking:** each line becomes one immutable `OrderLine` (`kind`, `priceListId`, `priceRowId`, `customerGroupId`, `addOnId`; `quantity` = minutes for per-hour lines, slots for per-slot, the add-on quantity otherwise; `unitPriceMinor`, `amountMinor`, `vatRateBp`); `trace` → `Booking.pricingTrace`. Confirmation re-quotes and compares fingerprints; moves re-quote and settle the difference.

### 6.5 Discounts — reserved stage, fixed rule (XC-25, VOU-2)
`DiscountInput { id, kind: 'percent' | 'amount', value, stackable, appliesTo: 'court_time' }`. Binding rule for the filling card: each discount is computed on the court-time subtotal (percent half-up; amount capped); stackable ones are summed; the larger of that sum and the best single non-stackable applies, capped at the subtotal; one negative `discount` line per applied rule at the court time's VAT rate. Until VOU-2 the service passes `[]` and the engine has no discount code path; adding it changes no existing output.

### 6.6 Extension points
- **customer-booking / reception-calendar:** `PricingQuoteService.quote` for guests (default group), customers and the desk; §6.4.
- **benefit-cards (BEN-2, BKG-13):** coverage = the first `cards × coveredMinutes` minutes of `slots[]`; the remainder and the fee use the same quote at the own group rate. A tender.
- **passes (PAS-2):** whole uses by minutes settle the court-time lines. **MEM-1:** a sold membership grants a `CustomerGroupMembership` (source `membership`), read like any other.
- **vouchers (VOU-1):** a tender; **codes (VOU-2):** §6.5. **credit:** a tender.
- **PRC-11 (P4):** `bookingKind` gains `recurring`; a group lists excluded kinds; §6.1 step 3 drops them.
- **Camps (XC-25):** a session is priced by its product; `QuoteRequest` becomes a list of items in P4 (`court_time` now); sibling and repeat-week rules are `DiscountRule` rows in §6.5 over the whole order. No table changes.
- **Import (XC-27):** groups, memberships (`imported`, dates as-is) and lists (drafts through `validatePriceListBody`) are importable; imported orders keep source amounts as `imported` lines and never call the engine.

**Dependency-cruiser rules** (`api/.dependency-cruiser.cjs`, T1):

| Rule | From | To (forbidden) |
|---|---|---|
| `pricing-engine-pure` | `^src/pricing/engine/` | `^(src/(?!pricing/engine/\|catalogue/availability/local-time\.ts$)\|generated\|node_modules/@nestjs\|node_modules/@prisma)` |
| `pricing-public-surface` | `^src/(?!pricing/\|app\.module\.ts$)` | `^src/pricing/(?!(pricing\.module\|quotes/pricing-quote\.service\|engine/(pricing\.types\|money)\|customer-groups/(group-validity\|default-group))\.ts$)` |
| `catalogue-public-surface` (widened, ADR-0044 draft) | unchanged | the allowlist gains `availability/local-time` |

## 7. Web (strict)

**Navigation** (`StaffLayout.tsx`, "Nastavení", after "Otevírací doba" as drawn): "Ceníky" (`TagIcon`) → `ADMIN_PRICE_LISTS_ROUTE = '/admin/price-lists'`; "Skupiny zákazníků" (`UsersIcon`, from sprite `#i-users`) → `ADMIN_CUSTOMER_GROUPS_ROUTE = '/admin/customer-groups'`; both `RequireStaff minRole="centre_admin"`.

**Shared:** `useMoney` moves from `features/catalogue/` to `web/src/centre/useMoney.ts` (`features-not-to-each-other`); `web/src/utils/daySet.ts` (`formatDaySet([1..5]) → 'Po–Pá'`, lists "Po, St, Pá", "Svátky", "So–Ne, svátky"; `formatBand(0, 1440) → 'celý den'`); `web/src/components/motion/NumberGlide.tsx` (design-language rule 3; instant under reduced motion).

**`screen-admin-price-lists`** → `web/src/features/price-lists/`:
- `PriceListsView.tsx`: header "Ceníky", caption "Ceny jsou včetně DPH", "Zveřejnit změny"; Sport `AppSelect`; the row with `PriceListSelect.tsx` (G1), the state badge, "Nový ceník" (G2); then `.cols`.
- **Badge:** `b-unpaid` "Koncept" or "Koncept · neuložené změny" (a dirty draft, or a published list being edited); `b-paid` "Zveřejněno"; `b-neutral` "Archivováno".
- **Form** (react-hook-form + zod `priceList.schema.ts` = `SavePriceListDto`):
  - `HeaderCard.tsx`: Název, Platí od, Platí do (`DatePickerField`; empty = no end), Sazba DPH (`AppSelect`), "Cena se zadává" `SegmentedControl`; "Platí pro kurty" (G3) only when the activity's resources differ in surface or indoor.
  - **Editing a published list:** the first change makes it a superseding draft — badge "Koncept · neuložené změny", Platí od = max(today, its from) with the caption "Dříve: 1. 9. 2026" (the groups dialog's drawn pattern); saving POSTs with `supersedesId`.
  - `PriceGrid.tsx`: `DataTable` "Dny a čas" + one column per group (default first; non-archived plus archived ones with cells here); row label `formatDaySet` (lbl) + band (cap); `PriceCellInput.tsx` (`.ad-cell`, `parseMoney`, placeholder "—", ≥ 44 px, `aria-label` "Po–Pá 7–15, Studenti"); an empty default cell shows the error state on publish. "Přidat časové pásmo", "Přidat sadu dnů" (G4); caption D3.
  - `SurchargesCard.tsx`: "Příplatky" + "Přidat příplatek"; rows "Osvětlení · +50 Kč/h · Po–Ne od 19:00 · venkovní, antuka, s osvětlením" open `SurchargeDialog.tsx` (G5); empty copy D2.
  - Actions (G6): "Uložit koncept" (text button beside the badge) saves; "Zveřejnit změny" saves if dirty, then publishes after `PublishDialog.tsx` ("Ceník platí od 1. 11. 2026. Už vytvořené rezervace si ponechají svou cenu." and, when superseding, "Ceník Zima 2026/27 skončí 31. 10. 2026."); the ⋯ menu: "Smazat koncept" / "Archivovat ceník", confirmed. A dirty form asks through `DiscardChangesDialog` before switching.
- `PreviewCard.tsx` (`data-glide-scope`): "Náhled ceny"; Termín opens `PreviewSlotPopover.tsx` (G7: Datum, Začátek, Délka from `offeredMinutes`, Kurt matching the filter); "Skupina zákazníka" `AppSelect`; "Zákazník zaplatí" + `NumberGlide` (`t-fig`); caption "60 min · pásmo Po–Pá 7–15 · v tom DPH 21 %" (several bands "pásma …", surcharges "· příplatek Osvětlení 50 Kč"); unpriced "Bez ceny" + `pricing.preview.reason.<reason>`. Posts the current form values to `/preview`, debounced 300 ms; default Termín = the next weekday in validity at the first band's start, the first matching court, 60 min or the first offered length.
- Notes (`AdminNote`): D1, and "Rezervace přes dvě pásma se počítá po slotech. Zveřejněné změny se nedotknou už vytvořených rezervací." as drawn. Empty states G8; `PriceListsSkeleton.tsx`; errors via `StateView`.

**`screen-admin-customer-groups`** → `web/src/features/customer-groups/`:
- `CustomerGroupsView.tsx`: header "Skupiny zákazníků", caption "Každá skupina je sloupec v ceníku", "Nová skupina"; `DataTable` Skupina / Jak se do ní zákazník dostane / Platnost / Členů / edit `icon-btn` (none on the default row); badges `b-student` "Ověření na recepci", `b-neutral` "Ručně" with the derived caption (D6); validity labels ("Trvale", "Do 30. 6. 2027", "Do 30. 6. každého roku", "12 měsíců od přidání", "Do konce platnosti dokladu"); "Archivované (N)" tail (G10). The explainer `Grid3` (D5) and the `AdminNote` "Zákazník ve více skupinách vždy platí nejnižší cenu, kterou mu ceník nabízí."
- `GroupDialog.tsx` (`group.schema.ts`), edit as drawn: Název; Platnost `AppSelect` + secondary input (G9) with "Dříve: …"; when the validity changed and `memberCount > 0`, the warning card "Týká se N zákazníků ve skupině" with two `SelectableCard`s fed by `/impact` ("Jen pro nové členy" preselected; "Přepočítat i stávajícím" with "Všem N se platnost změní na 30. 6. 2027; M z nich tím skupinu ztratí dříve", disabled with a caption when not recomputable); the caption "Hotové rezervace, prodané permanentky a členství se nemění. Změna se zapíše do audit logu."; footer "Archivovat skupinu" · Zrušit · Uložit změny. Create (G9): "Nová skupina", the join rule as two `ChoiceCards`, no impact card, no archive.

**i18n:** `priceLists.*`, `customerGroups.*`, `pricing.*`, `errors.<CODE>` in cs and en. **Checklist (strict):** tokens only, `--mui-*` asserted on badges, cell focus and the warning card; ≥ 44 px; loading, empty, error states; the glide rendered animated.

### 7.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** The note's "Student a člen tedy ráno zaplatí 220 Kč" is dropped (it states one centre's numbers for every centre); the first sentence stays.
- **D2** Surcharges empty copy: "Tento ceník nemá žádné příplatky. Například osvětlení +50 Kč za hodinu po 18:00 u venkovních kurtů." ("se nastavují u sportu" is wrong: they belong to the list.)
- **D3** Grid caption from data: "<měna> za hodinu|za slot · prázdná buňka = cena skupiny „<default>“" (a dynamic name cannot be declined).
- **D4** The group dialog's "Platí od" is dropped (§5: new members at once, existing only by the explicit recompute, today).
- **D5** The "Členstvím" explainer card is hidden until passes adds the `membership` join rule; `Grid3` shows two cards.
- **D6** Join-rule captions are derived per rule ("Recepce zkontroluje doklad", "Přiřazuje správce nebo recepce"), not per group.
- **D7** The VAT dropdown offers the currency's curated rates (the drawn "12 %" is one).
- **D8** "Zveřejnit změny" is disabled when nothing can be published.

### 7.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before T6 and T7)
- **G1** The Ceník (období) dropdown open: name, dates, status badge; "Ukončené a archivované (N)".
- **G2** "Nový ceník" dialog: Název, Platí od/do, Sazba DPH, Cena se zadává, "Vycházet z" (Prázdný / an existing list, copied as a new draft).
- **G3** "Platí pro kurty" in the header card: Typ kurtu (Všechny / Kryté / Venkovní), Povrch (Jakýkoli / surfaces).
- **G4** Day-set and band dialog: weekday chips Po–Ne + "Svátky" (short fixed set), Od–Do, Smazat; from "Přidat sadu dnů", "Přidat časové pásmo" (with a "Sada dnů" dropdown) and a tap on a row label.
- **G5** Surcharge rows and dialog: Název, Částka, Účtovat (za hodinu / za rezervaci), Dny (chips), Od–Do, Typ kurtu, Povrch, "Jen kurty s osvětlením", Smazat.
- **G6** Header states (published clean, draft clean with "Uložit koncept", dirty, archived read-only), the ⋯ menu, the publish dialog.
- **G7** The preview's Termín popover and the "Bez ceny" result.
- **G8** Empty states: no list for the activity; no activities.
- **G9** Group dialog: create state, the validity secondary inputs (date, d. m., months), the disabled recompute option.
- **G10** Archived groups tail with "Obnovit".

## 8. Seed (`api/prisma/seed/pricing.seed.ts`, after the catalogue seed in `index.ts`)

Idempotent: fixed ids (`PRICING_IDS`) upserted; children replaced per list; per centre with `set_config('app.centre_id', …)` as the owner; default groups via `defaultGroupRow`; seeded lists written `published` directly.

**jih (CZK):**
- **Groups** (the mockup's rows): Všichni (automatic); Studenti (`desk_verified`, `document`); Členové (`manual`, `permanent`, until the `membership` rule exists); VŠ liga (`manual`, `until_date` 2027-06-30); Senioři 65+ (`desk_verified`, `permanent`).
- **Memberships:** test-customer's jih profile — Studenti (`desk_verified`, 2026-09-01 → 2027-06-30) and Členové (`manual`, 2026-01-01 → permanent); desk profile **"Eva Svobodová"** (fixed ids in `seed/people.ids.ts`, reused by student-status) — Studenti 2026-09-01 → **2026-12-31**.
- **Squash "Squash 2026/27"** 2026-09-01 → 2027-08-31, VAT 2100, per hour (Kč, Všichni / Studenti / Členové): Po–Pá 7–15: 300 / 220 / 240; Po–Pá 15–22: 400 / — / 320; So–Ne 8–22: 360 / — / 300; Svátky 0–24: 400 / — / 320.
- **Tenis "Zima kryté 2026/27"** 2026-10-01 → 2027-04-30, `indoorFilter` true: Po–Ne 7–15 400, 15–21 550, 21–22 450.
- **Tenis "Léto antuka 2027"** 2027-05-01 → 2027-09-30, clay + outdoor: Po–Pá 7–17 300, 17–22 360; So–Ne 8–22 360; surcharge "Osvětlení" 50 Kč/h Po–Ne 19–22, `appliesFloodlit` true, `appliesIndoor` false, `appliesSurface` clay.
- **Tenis "Hřiště tenis"** 2026-09-01 → open, concrete + outdoor: Po–Ne 7–22 250. **Nohejbal** 2026-09-01 → open, no filter: Po–Ne 7–22 200. All Tenis/Nohejbal VAT 2100, Všichni only.
- Badminton, Padel, Beach volejbal: no list ("Bez ceny"; Badminton is QE's PRC-7 playground).

**sever (EUR):** Everyone (automatic); "Tennis 2026/27" 2026-09-01 → 2027-08-31, VAT 2300: Mon–Fri 8–16 24.00, 16–21 30.00; Sat–Sun 8–21 28.00.

## 9. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3 ∥ T4. **Gap drawings G1–G10 before phase C.** Phase C: T5 ∥ T6. Phase D: T7. Phase E: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once").

**Tokens:** `tok` as in the resources design §10, plus `ctok() { curl -s -X POST http://localhost:8180/realms/bookthesport/protocol/openid-connect/token -d grant_type=password -d client_id=bookthesport-web -d username=$1 -d password=$1 | jq -r .access_token; }`; `ADMIN=$(tok test-centre-admin); REC=$(tok test-reception); CUST=$(ctok test-customer)`; `J='-H "Host: jih.localhost"'`.

**T1 (api-dev): schema, migration, ERD, seed, foundations.**
- Files: `api/prisma/schema.prisma` + migration `*_pricing` (§3 hand-SQL, backfill); `docs/erd.md` (fragment, Entities, Enums, Choices 36–40, `Last updated`); `api/prisma/seed/{pricing.seed.ts, people.ids.ts, index.ts}`; `src/tenancy/config-scope.ts`, `src/catalogue/catalogue-scope.ts`; `src/common/dto/error.dto.ts` (18 codes); `src/audit/audit.service.ts`; `src/pricing/{pricing.module.ts, config.ts, vat-rates.ts}`, `src/pricing/customer-groups/{default-group.ts, group-validity.ts}`; `src/platform/centres/platform-centres.service.ts`; `src/app.module.ts`; `api/.dependency-cruiser.cjs`; `test/pricing/pricing-constraints.e2e-spec.ts`; a platform spec case (a created centre has its default group).
- Accept: `verify` green; drift check empty; seed twice → identical counts; each constraint rejects as named; `catalogue-write-lock.e2e-spec.ts` passes unchanged.
- Evidence (psql, real stack): `\d+ pricing_price_list` shows the exclusion; an overlapping published Squash insert → 23P01, one with `surface_filter` clay → accepted (then removed); `count(*) WHERE join_rule='automatic'` = number of centres; a `bts_app` read without `app.centre_id` → 0 rows.

**T2 (api-dev; after T1): customer groups.**
- Files: `src/pricing/customer-groups/customer-groups.{controller,service,dto,mapper}.ts`, `test/pricing/customer-groups.e2e-spec.ts`; the route inventory spec passes.
- Tests: create/update/archive/restore with audit; each validity kind and its 400s; default locked; P2002 by model; `memberCount` incl. the default's; impact counts and the recompute (`membership` source untouched, `document` refused); limit.
- Evidence: `GET /pricing/customer-groups?pageSize=200` as `$REC` → 5 groups, Studenti `memberCount` 2; `GET …/<studenti>/impact?kind=yearly&untilMmdd=630` as `$ADMIN` → `memberCount 2, endEarlierCount 0, uniformValidUntil 2027-06-30`; `kind=until_date&untilDate=2026-12-01` → `endEarlierCount 2`; `PATCH` Všichni → 409 `DEFAULT_GROUP_LOCKED`; `POST` as `$REC` → 403.

**T3 (api-dev; after T1): the engine and quotes.**
- Files: `src/pricing/engine/*`, `src/pricing/quotes/{pricing-quote.service.ts, quotes.controller.ts, quotes.dto.ts, quotes.mapper.ts}`, `test/pricing/{pricing-engine.e2e-spec.ts, quotes.e2e-spec.ts}`.
- The engine spec uses a spec-local probe controller (`createTestApp({ imports })`, the local-time pattern) posting fixture configs: precedence 1–4 one case each; filter specificity; holiday rows vs weekday fallback; lowest-of-groups, empty-cell fallback, ties; validity on the date of play and revocation before `now`; segments and the slot split; per_slot; surcharges both units; add-ons; 56,25 Kč rounding; VAT; midnight and the 2026-10-25 DST night; fingerprint stable and price-sensitive.
- Evidence (`POST`, `$J`; Prague is UTC+1 in November):
  - desk-quote Squash Kurt 1 `2026-11-02T08:00:00Z` (Po 9:00) 60 min for test-customer's profile → 22000, applied Studenti; `T17:00:00Z` → 32000, Členové; walk-in 14:30–15:30 → 35000 = 15000 + 20000, `vat [{2100, 35000, 6074}]`; 2026-11-17 9:00 → 40000;
  - Eva 2026-12-28 9:00 → 22000; 2027-01-04 → 30000; 2027-01-01 → 40000 (Všichni's holiday price);
  - Hřiště 2026-11-03 10:00 for Tenis → 25000, for Nohejbal → 20000; Tenis Kurt 3 2026-11-03 20:00–22:00 → 55000 + 45000; Kurt 1 2027-06-07 19:00–20:00 → 36000 + 5000 surcharge, 18:00 → 36000; Kurt 1 2026-11-03 → 409 `PRICE_UNAVAILABLE` `no_price_list`;
  - `quotes` with `$CUST` Po 9:00 → 22000; sever Court 1 Mon 2026-11-02 9:00 on the sever host → EUR 2400, VAT 2300.

**T4 (api-dev; after T1): price lists.**
- Files: `src/pricing/price-lists/price-lists.{controller,service,dto,mapper}.ts`, `price-list.rules.ts`, `test/pricing/price-lists.e2e-spec.ts`.
- Tests: draft create/replace/delete; row overlap per weekday and holiday; VAT per currency; completeness; supersession (closed vs archived predecessor, audit on both); `PRICE_LIST_PAST`, `_DRAFT_EXISTS`, `_SUPERSEDED`, `_PUBLISHED`; overlap 409 by pre-check and by the constraint (concurrent publishes); archived-group cells; limits.
- Evidence (`$ADMIN`): a Badminton draft (300/h, Po–Ne 7–22, today → open) published → 200; a second overlapping one → 409 `PRICE_LIST_OVERLAP` (the real-PostgreSQL proof of the mapping); `PUT` on the published list → 409; a superseding draft at 350 from tomorrow, published → the first list's `validTo` = today; both archived (cleanup).

**T5 (api-dev; after T3, T4): preview.** Files: `src/pricing/price-lists/price-preview.{service,dto,mapper}.ts`, the route, `test/pricing/price-preview.e2e-spec.ts`. Tests: an unsaved body previews (nothing written); each reason; filter mismatch; group fallback; 400s; reception 403. Evidence: the seeded Squash body for Út 2026-11-03 9:00–10:00 Kurt 2 → Všichni 30000 with band Po–Pá 7–15 and VAT 2100, Studenti 22000; a body without the default cell → `priced: false, reason: no_price`.

**T6 (web-dev; after T2 and G9–G10): Skupiny zákazníků.** Files: §7 `features/customer-groups/*`, routes, nav, `UsersIcon`, `centre/useMoney.ts` (moved; catalogue imports updated), i18n, RTL + MSW tests. Evidence (agent-browser, real login as test-centre-admin + TOTP, `http://jih.localhost:5173/admin/customer-groups`): 5 groups with badges, validities and counts; Studenti → "Do 30. 6. každého roku" shows the impact card with the seeded numbers; "Jen pro nové členy" saves and the counts stay; create "Junioři" (Ručně, 12 měsíců), archive, restore; `--mui-*` on badges and the warning card; test-reception sees no link.

**T7 (web-dev; after T4, T5 and G1–G8): Ceníky.** Files: §7 `features/price-lists/*`, `utils/daySet.ts`, `components/motion/NumberGlide.tsx`, route, nav, i18n, tests. Evidence (agent-browser, test-centre-admin): Squash "Squash 2026/27 · Zveřejněno" with the four rows and three groups; preview Út 3. 11. 9:00 Kurt 2 → 300 Kč, Studenti glides to 220 Kč; editing 15–22 Všichni to 420 → "Koncept · neuložené změny" with "Dříve: 1. 9. 2026"; "Uložit koncept" then "Smazat koncept" restores the published view; Tenis shows the filter fields and the Osvětlení row; Badminton shows the empty state; reduced motion skips the glide.

**QE (phase end, quality-engineer):** runs the api e2e suite and `node scripts/verify.mjs`, then the real stack per the doctrine. Authors and commits `e2e/web/specs/admin-price-lists.spec.ts` and `e2e/web/specs/admin-customer-groups.spec.ts`, each cleaning up (drafts deleted, lists and groups archived; the PRC-7 flow on Badminton only, so a seed rerun never meets the overlap constraint). Checks PRC-1–PRC-10, XC-8 (every displayed amount came from `/preview` or `/quotes` in the network log), XC-26 (audit rows via psql; superseded list immutable) and both screens with the 8-item checklist. PRC-7's booking snapshot is marked "pending customer-booking", never claimed.

### 9.1 Security test plan
- **Every new staff route** (`expectStaffProtected`): no token 401; foreign-centre staff and customers → the unknown-route 404 (ADR-0016); no `otp` → 403 `TWO_FACTOR_REQUIRED`; mutations, `/impact` and `/preview` as test-reception → 403 `FORBIDDEN`; reads as test-reception 200. `POST /pricing/quotes`: no token 401 (`expectSignedIn`).
- **XC-3** (`expectForeignCentre404`): every by-id route with sever's ids on jih, and foreign ids in bodies: `activityId`, `resourceId`, cell and preview `groupId`, `supersedesId`, `addOnId`, `customerProfileId`.
- **Customer isolation:** the customer route rejects `customerProfileId` (whitelist 400) and prices only the caller's profile.
- **Whitelist 400s:** `id`, `centreId`, `status`, `archivedAt`, `isDefault`, `joinRule` on update, and any client price (`priceMinor`, `totalMinor`, `amountMinor` on quotes — XC-8: never trusted); out-of-range money and minutes; bad dates; control characters.
- **RLS:** the six tables pass the tenancy invariants; a `bts_app` read under jih's `app.centre_id` never returns sever rows.
- **Audit:** exactly one entry per mutation (two on a superseding publish), none for a no-op, staff actor, no personal data.
- **Abuse:** quotes run under the per-centre rate limits (ADR-0012); ≤ 30 add-ons and ≤ 480 minutes bound the work.

## 10. ADR drafts (for `/wiki-sync`, append-only)

- **ADR-0040 — One pure pricing engine.** `quote(config, request, now)` in `src/pricing/engine/` is the only price computation. Per slot: the most specific published list of the booked activity, holiday rows on a public holiday when the list has them, the band of the slot's start, the lowest price over the default group and the groups valid on the date of play (an empty cell = the default price); equal consecutive slots form a line. Then surcharges, add-ons, the reserved discount stage (stackable sum vs best single, capped), totals, VAT, trace. Tenders never change a price. The result is the PRC-7 snapshot (lines → `OrderLine`, trace → `Booking.pricingTrace`, fingerprint compared at confirmation). Guarded by `pricing-engine-pure` and `pricing-public-surface`. Implements XC-8, ARC-1; XC-25 discount stage.
- **ADR-0041 — Price lists are drafts, then immutable.** Drafts are edited, previewed, deleted; publish freezes; an edit is a superseding draft published from `validFrom ≥ today`, closing or archiving its predecessor in the same transaction. Published lists of one activity and filter never overlap (`pricing_price_list_no_overlap`); archive, never delete; imports land as drafts. Applies ADR-0006; ERD Choices 6, 18, 39.
- **ADR-0042 — Customer groups: one way in, a validity rule, copied validity.** Join rule `automatic` (default, locked, created with every centre), `manual`, `desk_verified` (`membership` with P3); a membership copies `validUntil` at grant through `defaultValidUntil` and counts on the date of play. Rule changes apply to new members; existing ones only by the explicit recompute after the impact, applied today. ERD Choices 36, 37.
- **ADR-0043 — Rounding and VAT.** Integer minor units; one half-up rounding per line; no whole-crown rounding (cash rounding belongs to payments). VAT-inclusive prices; VAT per rate from the summed gross; `vatBreakdown` shared with receipts. Curated rates per currency (CZK 21/12/0, EUR 23/19/5/0) in `src/pricing/vat-rates.ts`, chosen per list, none preselected. A centre's currency never changes.
- **ADR-0044 — One config write lock; local time on the catalogue surface.** Catalogue and pricing writes share `ConfigScope.lock()` (`pg_advisory_xact_lock` on `config:<centreId>`). `src/catalogue/availability/local-time.ts` joins the `catalogue-public-surface` allowlist, so consumers convert through the one file (ADR-0037 draft) instead of copying it.

## 11. Open questions

**This card closes:**
- **VAT** (partly): each list states its rate from a curated list and the centre decides. Still open for an accountant: rates for passes, vouchers and add-ons before P2 (owner: payments).
- **Centrum Viktoria padel tables:** both readings (two seasons, or two kinds of court) are representable (date ranges or filters). It stays a data question for the import.
- Hřiště's per-activity prices (from resources-opening-hours): §6.1.

**New:** unpriced open time is not warned about at publish (owner: design); effective-dated group rules, the dropped "Platí od" (owner: design); cash rounding of CZK desk payments (payments); add-on VAT rate (payments); PRC-11 (P4); currency immutability must hold in centre editing (platform-administration).

**Reassigned:** the PRC-7 booking snapshot → customer-booking; granting memberships → customers; desk verification details → student-status; the `membership` join rule, the "Členstvím" card and `DiscountRule` → passes-memberships-vouchers; `CustomerGroup.payLaterAllowed` → customer-booking.

## 12. Risks

- **Engine scope creep** as every money card wants a hook. Mitigation: §6.6 separates tenders (outside) from stages (inside); ADR-0040 fixes the order.
- **The enum exclusion on real PostgreSQL** (probed on PGlite only). Mitigation: T1 psql and T4 real-stack evidence.
- **The 23P01 shape under the pg adapter.** Mitigation: `exclusionViolation` reads the driver cause; service pre-check.
- **DST and midnight slots.** Mitigation: per-slot localisation through `local-time.ts`; DST probe cases.
- **Grid size** (20 × 60 inputs). Mitigation: limits, uncontrolled inputs, debounced preview.
- **Seed vs QE-created lists:** a published list on a seeded activity would break a seed rerun. Mitigation: QE uses Badminton and cleans up.
- **Gap drawings gate T6/T7**; api work does not wait.
- **The ConfigScope extraction** touches the closing catalogue card. Mitigation: behaviour-preserving, its lock spec must pass unchanged.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **ADRs affecting this feature:** ADR-0040–0044 (once landed).
- **Binding invariants:** prices only from `quote()`; published lists immutable, superseded from an effective date ≥ today; groups archived, never deleted; membership validity copied and evaluated on the date of play; the lowest price wins; VAT-inclusive integer minor units.
- **Seed lines** as §8 (PRC-7's booking line → customer-booking); **deviations D1–D8 and gap drawings G1–G10** as §7.
