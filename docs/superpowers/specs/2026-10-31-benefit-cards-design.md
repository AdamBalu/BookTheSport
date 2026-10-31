# Benefit cards — design (2026-10-31)

Card: `.wiki/features/benefit-cards.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagram 3. Designs this one builds on and never redesigns: `2026-10-30-customer-booking-design.md` (checkout, `CheckoutOptions`, `SETTLEMENT`, multi-court orders; "booking §n"), `2026-10-30-reception-calendar-design.md` (`attention.ts`, no-show, fee previews, move; "calendar §n"), `2026-10-30-check-in-design.md` (reason sources, `CheckInService`, the panel, the sweep; "check-in §n"), `2026-10-30-customers-design.md` (merge steps; "customers §n"). Every call was made by the architect without the owner and is recorded (§14.1). No question needs the owner (§14). No vendor was contacted, and no partner rule is assumed beyond what spec §4.12 states.

**Dependency.** Customer booking, customers and the reception calendar are on `main`. Check-in T1–T4 are on `main` (the port `api/src/booking/check-in/check-in-reasons.port.ts`, `CheckInReasonsService`, `check-in.controller.ts`). This card's desk and web tasks start after check-in T5, T6, T8 and T9 are on `main`: `CheckInService.checkInCore`, `BookingCompletionService`, `web/src/components/check-in/*` and the rules card's `CheckInCard.tsx`. Files from those tasks are marked "(check-in)". Its T1, T2, T3 and T5 can start earlier.

## 1. Intent, goals, non-goals

**Intent.** A centre says which schemes it accepts and how much play one card covers per sport. A customer picks the scheme at checkout, enters how many cards they will bring, and sees what the cards cover and what is left. At the desk, reception verifies the cards in the provider's own system and confirms the number in the same tap that checks the booking in; a shortfall becomes payable. Each month the centre reconciles the visits against the provider's statement.

**In scope**
- **BEN-1** providers per centre (MultiSport row created with every centre, others added by name), enable toggle, minutes per card per activity, on `screen-admin-benefit-cards` with per-field autosave.
- **BEN-2** at checkout: scheme, number of cards, server-computed coverage per court and remainder, one order total of cards across its courts (§2.3).
- **BEN-3** at check-in: "N cards used" in the check-in action, fewer or more than declared, the remainder payable. A card first shown at the desk can be added there.
- **BEN-4** an unconfirmed benefit booking keeps the desk's attention until reception checks it in or marks a no-show, with a list so none is lost (§2.6).
- **BEN-5** the monthly report per provider and activity, with a CSV of visits.
- **BKG-13** fee at the customer's own group rate on a share of the full price: holds by construction (§2.2).
- **CAL-7** the provider's mark on the calendar block; **CHK-0** the `verify_benefit` reason (needs the desk, blocks self check-in).
- **XC-8** every figure computed on the server; **XC-26** coverage changes never touch what was booked (snapshot on the use).

**Out of scope (owner card)**
- BEN-6 and any partner API (P9).
- Online payment of the remainder [payments]. In v1 the remainder is settled at reception or later, exactly as every other pay-later booking. `RemainderMethodEnum` is the seam (§7.2); no copy mentions paying online.
- Recording the remainder as paid: "Přijmout" and the dialog `screen-reception-payment` [payments]. v1 shows the amount and checks in anyway (calendar Q1, check-in D2).
- Combining cards with credit, passes or vouchers (BKG-3) [credit, passes, vouchers]: none exists yet, and coverage as a settlement leaves room for them (§2.2).
- Benefit card numbers: not stored or searched (XC-14; closes the open question "Benefit card numbers as a search identifier").
- Declaring cards in the desk booking dialog: a card is added at check-in (§2.5).
- Mobile screens (the client regenerates in `verify`).

## 2. Domain model

### 2.1 Provider and coverage (BEN-1)
- A **provider** is a per-centre row (ERD Choice 11): name, a calendar mark of up to 3 characters ("MS"), enabled. "Studentská potvrzení" is simply another row (spec open question 8).
- **Coverage** is one live row per provider × activity: `minutesPerCard`. No row = the scheme does not cover that sport. A save takes effect at once for new bookings and is audited with old and new values (XC-26). A booking keeps the `minutesPerCard` it was declared with (snapshot on the use), so no version history is needed (§3.3, Choice 70).
- **Offered** = provider enabled and a coverage row for the activity; that row is how the admin chooses that an activity offers the method (BKG-3). Turning a provider off, or clearing a coverage cell, stops new declarations only; existing uses run their course.
- Providers are never deleted or archived: the toggle is the end of a scheme's life, and rows stay for the report (Choice 71).

### 2.2 Coverage is a settlement, not a discount (BKG-13)
- `OrderLine`s stay at the full price at the customer's own group rate. Cards never add a line and never change the fingerprint (PRC-7).
- **Before check-in nothing is settled.** The booking is `confirmed_unpaid`, `payLater: true` (BKG-5 "by nature"). Its use carries the declared cards.
- **At check-in** the confirmed `coveredMinor` counts as settled through `SETTLEMENT` (the port's comment already names benefit cards; §7.1). Outstanding = total − settled, as every reader computes it.
- A late cancellation or no-show therefore has its fee computed on the booking's lines, the full price at the group rate, and the unsettled fee becomes debt. **No fee code changes.**

### 2.3 What a card covers, and how cards spread over courts (ADR-0052)
Pure, in `src/benefit-cards/coverage/card-coverage.ts`:
- `maxCards(minutes, mpc) = ceil(minutes / mpc)`. No more cards than the court time needs.
- `coveredMinutes = min(cards × mpc, minutes)`.
- `playMinor` = the booking's current-revision `court_time` + `surcharge` lines. **Add-ons are never covered:** they are extras the customer chose, not play.
- `coveredMinor = min(halfUp(playMinor × coveredMinutes / minutes), totalMinor − settledByOthersMinor)`, floored at 0, in integer arithmetic. Pro rata over the booking, so a booking across two price bands needs no minute walking and the result does not depend on which minutes are "first". At full coverage it equals `playMinor` exactly. In v1 `settledByOthersMinor` is 0; the cap is the seam for Payments (§7.2).
- `remainderMinor = totalMinor − coveredMinor`.
- **Across courts:** the customer enters **one number for the order**. `allocateCards` walks the courts in display order (the order `settledByBooking` allocates in, booking §18.5), giving each `min(cards left, maxCards(court))`. From then on each booking owns its share: one use row per booking, its own stepper at the desk, its own remainder. Cancelling or no-showing one court never touches the other's cards. One provider per order, and per booking (Choice 72).

Example: Squash, 30 min per card, 300 Kč per 60 min.

| Order | Cards | Allocated | Covered | Remainder |
|---|---|---|---|---|
| 1 court, 60 min | 2 | 2 | 300 | 0 |
| 1 court, 60 min | 1 | 1 | 150 | 150 |
| 2 courts, 60 min | 3 | Kurt 1: 2, Kurt 2: 1 | 300 + 150 | 0 + 150 |
| 1 court, 90 min, 450 Kč | 3 | 3 | 450 (`min(90, 90)`) | 0 |
| 1 court, 60 min + racket 50 Kč | 2 | 2 | 300 | 50 |

### 2.4 Checkout and the remainder (BEN-2, BKG-5; ADR draft B)
`BookingCheckoutService` stays the one rule. Its answer gains `benefitOffers` (the offered providers with `minutesPerCard`, `maxCards` over the order's courts).
- **The hold** is refused (409 `ONLINE_PAYMENT_UNAVAILABLE`, as today) only when there are no `remainderMethods` **and** no offers: a customer who must prepay can still finish with cards.
- **With cards chosen:** `remainderMinor = 0` → `remainderMethods [pay_later]`, `payLaterReason benefit_card` (pay later by nature). `remainderMinor > 0` → the customer's ordinary `remainderMethods` (BEN-2: "at the desk if the activity allows pay later").
- So a customer who must prepay, with a remainder left, gets `remainderMethods []`: the screen says so and asks for more cards or a booking at reception (G-B4). The confirmation refuses it with 409 `PAYMENT_METHOD_UNAVAILABLE`. Payments adds `gateway` to the ordinary methods and this case opens with no other change.
- **Confirmation** re-reads the coverage, recomputes in its own transaction and compares `expectedRemainderMinor` (409 `BENEFIT_COVERAGE_CHANGED [remainderMinor]`, the same treatment as `PRICE_CHANGED`). It writes the uses in the freeze transaction; a hold writes none, so release and expiry need no cleanup.

### 2.5 At the desk (BEN-3, CHK-0, CHK-2; ADR draft A)
- **Reason.** `BenefitReasonSource` yields `verify_benefit` for a booking with an unconfirmed use. `amountMinor` = the remainder at the declared cards.
- **`verify_benefit` replaces `unpaid` for that booking.** The payment source would report the full price, which is false while cards are pending. The merge in `CheckInReasonsService` drops the `unpaid` of a booking that has `verify_benefit`. `debt` stays.
- **The confirmation is the check-in.** There is no separate route. `CheckInDto` gains `benefitCards` (check-in §4.2 reserved it): one entry per booking in the action. The panel shows one stepper per booking, starting at the declared cards, with the remainder beside it from server-provided `options` (one row per possible count, so tapping needs no request and the client computes nothing, XC-8). A booking in the action with an unconfirmed use and no entry → 409 `BENEFIT_CARDS_UNCONFIRMED [bookingId]`.
- **`cardsUsed`** may be 0 up to `maxCards`, below or above the declared number. 0 keeps the row with nothing covered, and is not a visit in the report. The whole price is then outstanding.
- **Adding at the desk.** A booking with no use, something outstanding and nothing settled, at an activity with an offer, shows the text button "Přidat kartu". The entry creates the use with `cardsDeclared 0`. This covers phone bookings, walk-ins, and online bookings whose customer turns out to hold a card, with one mechanism and no change to the desk booking dialog. Refused when anything is already settled on the booking (409 `BENEFIT_NOT_APPLICABLE`): covering a paid booking would need a refund.
- **Undo** (check-in §2.6) clears the confirmation in the same transaction: `cardsUsed`, `coveredMinutes`, `coveredMinor`, `confirmedAt`, `confirmedByStaffId` go null, and a row with `cardsDeclared 0` is hard-deleted (the event keeps what happened). The booking is back to needing the desk, and the report no longer counts it.
- **Late check-in** works as today (no upper bound at the desk), so `completeIfDone` is never needed here: a confirmed booking is always `checked_in`. This answers check-in §7.1 and §7.5.
- **Self check-in** cannot confirm cards: `verify_benefit` is a reason, so the kiosk answers `SELF_CHECK_IN_NEEDS_DESK`.
- **Calendar.** `attentionOf` gains `pendingBenefit`; `verify_benefit` comes before `unpaid`, as the type already orders them, and applies to active `confirmed_*` bookings, past ones too. After check-in with a remainder the block is `unpaid` like any other.

### 2.6 Not checked in (BEN-4, BKG-7, BKG-9, BKG-13)
- **Staff mark the no-show;** nothing does it automatically (check-in call 6 stands). BEN-4 cites BKG-9, which is a staff action. An automatic no-show would charge a fee, add a strike and may block online booking because a busy desk forgot to tap, for someone who probably played and was probably counted by the provider. The cost of the other mistake is one stale mark.
- **The mark does not fade away.** `when_needed` never completes such a booking (it has a reason); `everyone` never completes anything. `GET /reception/check-ins/unresolved-cards` lists ended bookings with unconfirmed cards from the last 62 days, oldest first. The check-in screen shows it as one row under the arrivals, "Karty k dořešení (3)", which opens the list; each item opens the panel with "Odbavit" and the calendar's existing no-show action. The report states the month's count too (§2.7).
- The no-show uses `BookingFeesService` unchanged. The use row stays with `cardsUsed` null and counts as a no-show in the report.

**Check-in `off` cannot coexist with benefit cards.** Under `off` nothing can be confirmed and the sweep completes everything, so BEN-3 and BEN-4 would have no path. The rules save refuses `mode off` while a provider is enabled or an unconfirmed use exists on a `confirmed_*` booking; enabling a provider under `off` is refused too (409 `BENEFIT_NEEDS_CHECK_IN`). Both run under `ConfigScope.lock()`, and a declaration takes `lockShared()`, so the rule holds under races. `BookingRulesDto.checkIn` gains `offBlockedByBenefit` to disable that option with its reason.

### 2.7 Report (BEN-5)
Month = the centre-local date of play (`booking.startsAt` within the month's local bounds, `local-time.ts`, ADR-0037). Per provider, then per activity:
- **Návštěv** bookings with `cardsUsed > 0`. A two-court order is two visits: each court was verified on its own.
- **Použitých karet** Σ `cardsUsed`.
- **Nedostavení** uses on `no_show` bookings.
- **K doplacení** Σ remainder of the visits (total − `coveredMinor`). Billed, not collected: nothing records a collection before Payments (D3).
- **Neuzavřených** uses with `cardsUsed` null on ended `confirmed_*` bookings, shown as an inline count under the table, so a difference from the provider's statement has an explanation.

The CSV has one row per visit: date, start, activity, court, provider, cards, minutes, remainder. **No customer names:** date, time and court find the booking in the calendar, and the report needs no personal-data log (XC-16, XC-14; Choice 75).

## 3. Schema delta and ERD delta

### 3.1 Prisma
Tenant-scoped, audit block verbatim, `@@unique([centreId, id])`, composite tenant FKs, `onDelete: Restrict`.

| Model | Fields |
|---|---|
| `BenefitProvider` → `benefit_provider` | `id uuid(7)`, `name`, `mark`, `enabled Boolean @default(false)` |
| `BenefitCoverage` → `benefit_coverage` | `id Int autoincrement`, `providerId`, `activityId`, `minutesPerCard Int`; `@@unique([centreId, providerId, activityId])` |
| `BenefitCardUse` → `benefit_card_use` | `id Int autoincrement`, `bookingId`, `providerId`, `cardsDeclared Int`, `minutesPerCard Int` (snapshot), `cardsUsed Int?`, `coveredMinutes Int?`, `coveredMinor Int?`, `confirmedByStaffId String?`, `confirmedAt Timestamptz(3)?`; `@@unique([centreId, bookingId])`, `@@index([centreId, providerId])` |

Back-relations: `Centre`, `Activity`, `Booking`, `StaffMember`. No new Prisma enum, no new `BookingEventKind`, no new `DataAccessKind`. `PayLaterReasonEnum` gains `BENEFIT_CARD` (a DTO enum).

### 3.2 Migration (generated; never edit an applied one)
`*_benefit_cards` (`npm run migrations-generate --name=benefit_cards`; PowerShell: `npx prisma migrate dev --create-only --name benefit_cards`), plus hand-SQL in the same migration:
- Backfill before enabling RLS (the `centre_settings` pattern): `INSERT INTO benefit_provider (id, centre_id, name, mark, enabled, updated_at) SELECT gen_random_uuid(), c.id, 'MultiSport', 'MS', false, now() FROM centre c`.
- `SELECT app_enable_tenant_rls('benefit_provider')`, `…('benefit_coverage')`, `…('benefit_card_use')` (ADR-0010).
- Partial unique `benefit_provider_name (centre_id, lower(name)) WHERE deleted_at IS NULL` (P2002 mapped by the model written, ADR-0042 → `BENEFIT_PROVIDER_NAME_TAKEN`).
- CHECK `benefit_provider_mark`: `char_length(mark) BETWEEN 1 AND 3`.
- CHECK `benefit_coverage_minutes`: `minutes_per_card BETWEEN 1 AND 480`.
- CHECK `benefit_card_use_amounts`: `cards_declared >= 0 AND minutes_per_card BETWEEN 1 AND 480 AND coalesce(cards_used, 0) >= 0 AND coalesce(covered_minutes, 0) >= 0 AND coalesce(covered_minor, 0) >= 0`.
- CHECK `benefit_card_use_confirmed`: `cards_used`, `covered_minutes`, `covered_minor`, `confirmed_at` are all null or all set.
- Risk: additive; roll-forward only. Existing bookings have no uses.
- `api/test/booking/booking-constraints.e2e-spec.ts` gains one violating statement per constraint by name.
- `defaultBookingRows` (`src/booking/rules/default-booking-rules.ts`) adds the disabled MultiSport row for every new centre, so a new centre and a migrated one match.

### 3.3 ERD fragments (`api-dev` lands them with the schema, T1)
Diagram 3: `Booking ||--o{ BenefitCardUse` becomes `Booking ||--o| BenefitCardUse : "is paid with"`. Replace the three blocks:
```mermaid
  BenefitProvider {
    uuid id PK
    uuid centreId FK
    string name "UK per centre, case-insensitive"
    string mark "up to 3 characters, the calendar mark"
    bool enabled
  }
  BenefitCoverage {
    int id PK
    uuid centreId FK
    uuid providerId FK "UK with activityId"
    uuid activityId FK "Activity, diagram 2"
    int minutesPerCard
  }
  BenefitCardUse {
    int id PK
    uuid centreId FK
    uuid bookingId FK "UK; one provider per booking"
    uuid providerId FK
    uuid confirmedByStaffId FK "nullable"
    int cardsDeclared "0 when first shown at the desk"
    int minutesPerCard "snapshot at declaration"
    int cardsUsed "null until check-in"
    int coveredMinutes "null until check-in"
    int coveredMinor "null until check-in; counts as settled"
    timestamptz confirmedAt "null until check-in"
  }
```
**Entities rows** (replace):
- `BenefitProvider` | `benefit_provider` | "A benefit-card scheme a centre accepts (MultiSport, student confirmations), with its calendar mark. Turned off, never deleted." | BEN-1
- `BenefitCoverage` | `benefit_coverage` | "Minutes of play one card covers, per provider × activity. No row: not covered. Applies to new bookings; a use keeps its own snapshot." | BEN-1, XC-26
- `BenefitCardUse` | `benefit_card_use` | "One booking's cards: declared at checkout or first shown at the desk, confirmed at check-in. The confirmed covered amount counts as settled; the row drives the remainder and the monthly report (a query)." | BEN-2–5

**Design choices to append** (numbers continue after 69; renumber at landing). Choices 70–73 change the approved model, with the reason each; the pending attributes they drop were never implemented:
70. **Coverage is one live row, without `validFrom`; the use snapshots `minutesPerCard`.** Alternative: dated versions, as approved. Why: a snapshot already keeps every booking true (XC-26), the audit log has old and new values, and nothing asks for a future-dated change.
71. **`BenefitProvider.archivedAt` is dropped;** a provider is turned off, never removed. Alternative: an archive with restore. Why: "enabled" already ends new use and a row in the report must keep resolving; two end states would mean two rules.
72. **One provider per booking** (`UK bookingId`, was `bookingId + providerId`). Alternative: several schemes on one court. Why: nothing asks for it, and the stricter key closes the race of two desks adding a card; a later need is one migration.
73. **`BenefitProvider.maxCourtsAtOnce` is dropped** (ERD Choice 59 "later"). Alternative: a card raises the court limit. Why: a card is only a claim until the desk verifies it, and the limit is an abuse cap decided before checkout; a self-declared claim must not raise it.
74. **Coverage is a settlement, not a discount line** (§2.2). Alternative: a negative line. Why: the fee base stays the full price at the group rate (BKG-13) without a special case, the fingerprint stays, and undo needs no line reversal.
75. **The report's CSV carries no customer names.** Alternative: names, with a personal-data log entry per customer per export. Why: date, time and court identify a visit; a month's export would otherwise write hundreds of log rows.

`Last updated: <date> — benefit-cards`.

## 4. API contract

**Placement (architect's call 1):** a new domain module `src/benefit-cards/`: `providers/` (admin), `coverage/card-coverage.ts` (pure), `uses/benefit-card-uses.service.ts`, `desk/benefit-reason.source.ts`, `report/`. It owns the benefit tables and never writes a booking. `src/booking/` calls it, because booking owns every booking write (check-in call 1). `src/benefit-cards/config.ts`: `BENEFIT_PROVIDERS_TAG = 'benefit-providers'`, `BENEFIT_REPORT_TAG = 'benefit-report'`, paths `BENEFIT_PROVIDERS_PATH = 'benefit-providers'`, `COVERAGE_PATH = 'coverage'`, `BENEFIT_REPORT_PATH = 'benefit-report'`, `VISITS_CSV_PATH = 'visits.csv'`, params `PROVIDER_PARAM = 'providerId'`, `ACTIVITY_PARAM = 'activityId'`.

### 4.1 Routes
**Access:** explicit on every route; no `@Public()`; no route declares `{ support: true }`. Centre scope `required`; suspended → 503 (ADR-0033). Admin answers carry `Cache-Control: no-store`.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /benefit-providers` | centre_admin | — | 200 `BenefitProvidersDto` |
| `POST /benefit-providers` | centre_admin | `CreateBenefitProviderDto` | 201 `BenefitProviderDto` |
| `PATCH /benefit-providers/:providerId` | centre_admin | `UpdateBenefitProviderDto` | 200 `BenefitProviderDto` |
| `PUT /benefit-providers/:providerId/coverage/:activityId` | centre_admin | `{ minutesPerCard: int \| null }` | 200 `BenefitProviderDto` |
| `GET /benefit-report` | centre_admin | `month` | 200 `BenefitReportDto` |
| `GET /benefit-report/visits.csv` | centre_admin | `month` | 200 `text/csv` |
| `POST /booking/price` (extended) | optional sign-in | + `benefitCards?` | + `benefit`, `checkout.benefitOffers` |
| `POST /bookings/orders/:orderId/confirm` (extended) | customer | + `benefitCards?` | `MyOrderDto` + `benefit` |
| `POST /reception/check-ins/lookup` (extended, check-in) | reception | unchanged | `CheckInViewDto` + `benefitCards` |
| `POST /reception/bookings/:bookingId/check-in` (extended, check-in) | reception | + `benefitCards?` | `CheckInViewDto` |
| `GET /reception/check-ins/unresolved-cards` (new, on `CheckInController`) | reception | — | 200 `ArrivalsDto` |

Reception reads coverage only through the views above, so it needs no provider route.

### 4.2 DTOs
Whitelisted, `forbidNonWhitelisted`; ids `ParseUUIDPipe` / `IsUUID`; money, minutes and counts integers; XC-19 raw text for names.
- **`BenefitProvidersDto`** `{ providers: BenefitProviderDto[], activities: { id, name }[] (live, in sort order), checkInOff: boolean }`. **`BenefitProviderDto`** `{ id, name, mark, enabled, coverage: { activityId, minutesPerCard }[] }`.
- **`CreateBenefitProviderDto`** `{ name: 1–80 trimmed, mark: 1–3 }`; created disabled; at most 20 providers per centre (409 `BENEFIT_PROVIDER_LIMIT_REACHED`).
- **`UpdateBenefitProviderDto`** `{ name?, mark?, enabled? }` (at least one; one field per autosave).
- **`SetCoverageDto`** `{ minutesPerCard: int 1–480 | null }` (null removes the row). Activity archived → 409 `CATALOGUE_ITEM_ARCHIVED`.
- **`BookingPriceRequestDto.benefitCards?`** `{ providerId: uuid, cards: int 1–480 }`.
- **`BookingPriceDto.benefit`** (null without `benefitCards` or for a guest) `{ providerId, providerName, minutesPerCard, maxCards, cards, coveredMinor, remainderMinor, courts: { resourceId, cards, coveredMinutes, coveredMinor, remainderMinor }[] }`. `checkout.remainderMethods` and `payLaterReason` answer for this remainder (§2.4).
- **`BookingCheckoutDto.benefitOffers`** `{ providerId, providerName, minutesPerCard, maxCards }[]` (`maxCards` for the priced courts).
- **`ConfirmOrderDto.benefitCards?`** `{ providerId: uuid, cards: int 1–480, expectedRemainderMinor: int ≥ 0 }`. `remainder` stays `pay_later`.
- **`CheckInDto.benefitCards?`** `{ bookingId: uuid, providerId: uuid, cardsUsed: int 0–480 }[]`, ≤ 8, distinct by booking. Each `bookingId` must be the scanned booking or a ticked sibling (else 400 `VALIDATION_FAILED`).
- **`CheckInViewDto.benefitCards`** one per booking of the view and its siblings that has a use or can add one: `{ bookingId, resourceName, provider: { id, name } | null, cardsDeclared, cardsUsed, offers: { providerId, providerName, maxCards, options: BenefitOptionDto[] }[] }`. An existing use has one entry in `offers`, its own provider with its snapshot. **`BenefitOptionDto`** `{ cards, coveredMinutes, coveredMinor, remainderMinor }`.
- **`CheckInReasonDto`** (kind `verify_benefit`) gains flat `providerName: string | null`, `cards: int | null`; `amountMinor` = the remainder at the declared cards. The port's `CheckInReason` gains the same two fields.
- **`ReceptionBookingDto.benefit`**, **`BookingHoverDto.benefit`**, **`MyBookingDto.benefit`**, **`MyBookingSummaryDto.benefit`**, null without a use: `{ providerName, cardsDeclared, cardsUsed, coveredMinor (the confirmed amount, else the amount at the declared cards), remainderMinor }`. **`MyOrderDto.benefit`** the same, summed over the order's bookings. **`CalendarBookingDto.benefitMark: string | null`** only while confirmation is pending.
- **`BookingRulesDto.checkIn`** gains `offBlockedByBenefit: boolean`.
- **`BookingHistoryDto.details`** gains `benefit?` (§6).
- **`BenefitReportQuery`** `month` `^\d{4}-(0[1-9]|1[0-2])$`, not after the current local month (else 400 `VALIDATION_FAILED`).
- **`BenefitReportDto`** `{ month, unresolved: int, providers: { providerId, name, visits, cards, noShows, remainderMinor, activities: { activityId, name, visits, cards, noShows, remainderMinor }[] }[] }`; every provider with a row in the month, enabled or not.

**Positional details** (ADR-0014): `BENEFIT_COVERAGE_CHANGED [remainderMinor]`, `BENEFIT_CARDS_TOO_MANY [maxCards]`, `BENEFIT_CARDS_UNCONFIRMED [bookingId]`.

**New `ErrorCode` values** (T1; cs + en copy owned by the web tasks): `BENEFIT_PROVIDER_NAME_TAKEN`, `BENEFIT_PROVIDER_LIMIT_REACHED`, `BENEFIT_NOT_COVERED`, `BENEFIT_COVERAGE_CHANGED`, `BENEFIT_CARDS_TOO_MANY`, `BENEFIT_CARDS_UNCONFIRMED`, `BENEFIT_NOT_APPLICABLE`, `BENEFIT_NEEDS_CHECK_IN`. Reused: `PAYMENT_METHOD_UNAVAILABLE`, `ONLINE_PAYMENT_UNAVAILABLE`, `BOOKING_CHANGED`, `CATALOGUE_ITEM_ARCHIVED`, `VALIDATION_FAILED`, `NOT_FOUND`.

**Mappers:** `BenefitProvidersMapper.toDto(row, extra: { coverage })`, `BenefitReportMapper.toDto(rows, extra: { totals })`, `BenefitUseMapper.toSummary(use, extra: { court })` (shared by reception, hover and my bookings); no mapper touches the database.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`.

### 4.3 Query budget
- `POST /booking/price` with cards: +1 (the provider's coverage). Lookup: +2 (uses, offers). Calendar day: +1 (`usesOf` the day's booking ids), inside the NFR-2 budget of calendar §5. My bookings page: +1.
- Report: uses of the month joined to bookings (1), `orderLine.groupBy` totals (1), served by `booking_centre_starts` and `benefit_card_use (centre_id, provider_id)`. Budget p95 ≤ 300 ms at 1 000 visits a month, measured in T5.

## 5. Business rules per service

### 5.1 Providers (`BenefitProvidersService`, T2)
Every write takes `ConfigScope.lock()` first. `enabled: true` under check-in `off` → 409 `BENEFIT_NEEDS_CHECK_IN`. Foreign provider or activity → 404. Audited through `AuditService` (`BenefitProvider` changed fields; `BenefitCoverage` old and new `minutesPerCard`). Coverage: upsert on a value, delete on null, no-op (no audit) when unchanged.

### 5.2 Uses (`BenefitCardUsesService`, T3, T4)
```ts
offers(tx, activityId): Promise<BenefitOffer[]>                             // enabled + coverage row
coverageOfOrder(tx, { providerId, cards, courts: CoverageCourt[] }): Promise<OrderCoverage> // BENEFIT_NOT_COVERED, _TOO_MANY
declare(tx, { order: OrderCoverage, providerId, centreId, updatedBy }): Promise<void>       // lockShared first
confirm(tx, { booking: CoverageCourt, providerId, cardsUsed, staffId, now, updatedBy }): Promise<ConfirmedUse>
revert(tx, bookingId, updatedBy): Promise<RevertedUse | null>
bookingMoved(tx, { bookingId, minutes, updatedBy }): Promise<{ from: number; to: number } | null>
usesOf(tx, bookingIds): Promise<Map<string, BenefitUse>>
```
`CoverageCourt` = `{ bookingId, resourceId, minutes, playMinor, totalMinor, settledByOthersMinor }`. Booking builds it: from quotes at checkout (`src/booking/bookings/coverage-courts.ts`), from `currentPriceLines` + `TOTAL_LINE_KINDS` + the paid part of settlement at the desk. The benefit module imports nothing from sales.

### 5.3 Checkout (`BookingAvailabilityService`, `BookingCheckoutService`, `BookingsService`, T3)
- `options` adds `benefitOffers`; pure `withCards(options, remainderMinor)` in `checkout.service.ts` applies §2.4. Nothing branches on a method that does not exist.
- `hold`: the gate of §2.4. The rest is unchanged.
- `confirm`, after the fingerprint check: `coverageOfOrder` over the priced courts; `expectedRemainderMinor` compared; `withCards` decides the method (no cards: the existing check); `declare` after `freeze`. A provider turned off during the hold → 409 `BENEFIT_NOT_COVERED`. Event `status_changed` details gain `benefit { providerId, cards }` per booking.

### 5.4 Check-in (`CheckInService`, check-in; T4)
In `checkInCore`, desk path, after the status update of each booking, in the same transaction:
- Validate `benefitCards` before any write: an unconfirmed use with no entry → 409 `BENEFIT_CARDS_UNCONFIRMED`; provider ≠ the use's → 409 `BENEFIT_NOT_APPLICABLE`; no use, entry with `cardsUsed > 0`: outstanding > 0, nothing settled, and offered, else 409 `BENEFIT_NOT_APPLICABLE` / `BENEFIT_NOT_COVERED`; `cardsUsed > maxCards` → 409 `BENEFIT_CARDS_TOO_MANY [max]`. No use and `cardsUsed 0` → no row.
- `confirm`: compute with the use's snapshot, write under `where { id, cardsUsed: null }`. A lost race on a new row: P2002 mapped by the model written (ADR-0042) → 409 `BOOKING_CHANGED`.
- `settlement.benefitCardsConfirmed(tx, …)`; event details gain `benefit { providerId, cardsDeclared, cardsUsed, coveredMinor }`.
- Undo: `revert`, `settlement.benefitCardsUndone(tx, …)`, event details `benefit { providerId, cardsUsed: null }`.
- Reasons are evaluated once, before the writes (check-in §5.3), so the event records `verify_benefit`.

### 5.5 Move (`BookingMoveService`, T4)
Moves apply only to `confirmed_*` bookings (calendar call 6), so a use being moved is never confirmed. After the revision, `bookingMoved`: `cardsDeclared = min(cardsDeclared, maxCards(new minutes, snapshot))`. A change goes in the `moved` event details. Options are computed live from the new revision's lines, so the desk always sees the moved price. A longer booking keeps the declared cards and shows a larger remainder.

### 5.6 Rules (`BookingRulesService`, T2)
§2.6: `checkIn.mode off` with an enabled provider or a pending use → 409 `BENEFIT_NEEDS_CHECK_IN`. It reads the benefit tables through Prisma only, under the lock the save already takes.

### 5.7 Report (`BenefitReportService`, T5)
§2.7. CSV: UTF-8 with BOM, `;` separator (Excel in Czech), `Content-Disposition: attachment; filename="benefit-visits-<month>.csv"`. A text cell starting with `=`, `+`, `-` or `@`, or containing a separator, quote or newline, is quoted and neutralised with a leading apostrophe where it starts with one of those characters, because activity, court and provider names are centre-entered.

## 6. Concurrency, tenancy and audit
- **RLS:** three forced-RLS tables with composite FKs; every read and write inside the request's tenant transaction; snapshot and restore cover them through the catalog (ADR-0034). A foreign `providerId`, `activityId` or `bookingId` → 404 (XC-3).
- **Races:** check-in is version-checked per booking (check-in §6), and a confirmation can only follow it in one transaction. Coverage changed during a hold → `BENEFIT_COVERAGE_CHANGED`. Two desks on one booking: one wins, the other 409 `BOOKING_CHANGED`, never two uses. Mode `off` against a declaration: §2.6. Proven on real PostgreSQL in `api/test/pg/check-in-concurrency.e2e-spec.ts` (two desks adding a card to one booking; `off` ∥ declaration).
- **Audit:** booking facts in `BookingEvent` (who, when, cards, covered amount: ids and integers only); configuration through `AuditService`. No personal data in events, audit rows or logs. No new personal-data view: the report and the CSV hold no customer data, and the unresolved list shows names like the arrivals list (check-in call 12).
- **Merge:** a use belongs to a booking, not a profile, so no merge step is needed (closes the benefit-card part of "Merge steps for later data"). GDPR anonymisation: nothing to anonymise. Import (XC-27): imported visits can write confirmed uses directly; the importer card owns `ExternalRef`.

## 7. Seams and integration points

### 7.1 Settlement (`src/sales/settlement/settlement.port.ts`, additive; T1)
```ts
/** Cards confirmed at check-in (benefit-cards design §5.4). */
benefitCardsConfirmed(tx: TenantTx, e: { orderId: string; bookingId: string; providerId: string; coveredMinor: number }): Promise<void>
/** The same check-in was undone. */
benefitCardsUndone(tx: TenantTx, e: { orderId: string; bookingId: string; providerId: string; coveredMinor: number }): Promise<void>
```
- **Interim binding:** the hooks post nothing. `settled` and `settledByBooking` add Σ `benefitCardUse.coveredMinor` of confirmed uses. It reads the table through Prisma only (depcruise `sales-not-to-booking` is untouched, and sales imports nothing from benefit-cards).
- **Posting contract for the ledger binding:** `benefitCardsConfirmed` posts `benefit_settlement`, Dr `benefit_provider` (the provider's account) / Cr `order`, for `coveredMinor` against the charge part; `benefitCardsUndone` reverses it. `owedPastDue` must not count the charge part of a booking with an unconfirmed use: an ended, unverified benefit booking is the desk's to resolve (§2.6), not the customer's debt.

### 7.2 Payments (binding notes)
- `withCards` (§5.3): Payments adds `gateway` to the ordinary `remainderMethods`, and the prepay-with-remainder case then pays online. The screen's G-B4 state goes away with no benefit change.
- `settledByOthersMinor` (§2.3): an online-paid remainder caps coverage at the desk, so a customer who brings more cards than declared never produces a settled amount above the total. Payments decides whether that surplus is refunded.
- "Přijmout" on the `unpaid` row (`reasonRows.ts`, check-in §7.4) settles the remainder.
- `screen-reception-payment` draws MultiSport as a method in the payment dialog. It must call `BenefitCardUsesService.confirm`, or drop the method. There is one path for confirming cards.

### 7.3 Reason source (`src/benefit-cards/desk/benefit-reason.source.ts`)
`implements CheckInReasonSource`, `name = 'benefit'`, injects nothing, provided and listed beside the other sources in `check-in-reasons.module.ts` (class file only, ADR-0038). The port's `kind` `verify_benefit` already exists; the two flat fields of §4.2 are added.

### 7.4 Web seams
- `web/src/components/check-in/reasonRows.ts` (check-in): `verify_benefit` renders `BenefitCardsBlock`.
- `CheckInPanel`'s `useCheckIn` (check-in) sends `benefitCards`.
- `web/src/features/checkout/PaymentMethods.tsx`: gains the benefit method; its comment already expects later cards.
- `web/src/features/reception-calendar/CalendarLegend.tsx` and the block use the existing `verify_benefit` state; the block shows `benefitMark`.

### 7.5 Later cards
- **passes, credit, vouchers:** combined settlement (BKG-3) reads `settledByOthersMinor`.
- **notifications:** `booking_confirmed` lists the cards and the remainder from `MyOrderDto.benefit`. Nothing else from this card.
- **BEN-6 (P9):** `confirm` is the one write a partner integration would follow.

## 8. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)

| Rule | From | To (forbidden) |
|---|---|---|
| `benefit-coverage-pure` (new) | `^src/benefit-cards/coverage/card-coverage\.ts$` | `^(src/\|generated\|node_modules/@nestjs\|node_modules/@prisma)` |
| `benefit-cards-public-surface` (new) | `^src/(?!benefit-cards/)` | `^src/benefit-cards/(?!(benefit-cards\.module\|uses/benefit-card-uses\.service\|coverage/card-coverage\|desk/benefit-reason\.source)\.ts$)` |
| `benefit-cards-not-to-domain` (new) | `^src/benefit-cards/` | `^src/(booking/(?!check-in/check-in-reasons\.port\.ts$)\|sales/(?!settlement/settlement\.port\.ts$)\|customer-desk/\|pricing/)` |

The new rule `benefit-cards-public-surface` is the boundary. `booking-public-surface` is unchanged: it already allows `check-in/check-in-reasons.port`. Web: `features/benefit-cards` is isolated through `features-not-to-each-other`; `BenefitCardsBlock` lives in `web/src/components/check-in/`.

## 9. Seed (`api/prisma/seed/benefit-cards.seed.ts`, after check-in in `index.ts`; T6)

Idempotent: fixed ids (`BENEFIT_IDS` in `seed/people.ids.ts`), instants from the run's centre-local today `D` and now, the booking seed's cancel-overlapping-first rule. A new desk profile "Radek Beneš" has no groups, so the Všichni rate applies. `NP` = the first Padel slot boundary ≥ now (seed between 8:00 and 20:00, as check-in §9). Squash today stays clear: it is the calendar's full day.

**Configuration (jih):** MultiSport enabled: Squash 30, Padel 15, Tenis none. "Studentská potvrzení" (mark `SP`) enabled: Badminton 30 (2 units per hour). **sever:** the default disabled MultiSport row.

**jih bookings:**
- **C1** next Monday Squash 10:00, 60 min, 300 Kč, 2 declared → fully covered (BEN-2).
- **C2** next Monday Squash 11:00, 60 min, 1 declared → expected remainder 150 Kč (BEN-2).
- **C3** today Padel court 1, `[NP − 60 min, NP)`, 2 declared → confirm 1 at the desk → remainder payable (BEN-3).
- **C4** today, one order: Padel courts 1 and 2 at `NP`, 60 min, 4 cards each → the sibling case with two steppers.
- **C5** yesterday Squash, 2 declared, `no_show` by test-reception with the policy's fee → fee at the Všichni rate (BEN-4, BKG-13).
- **C6** two days ago Squash, 2 declared, `confirmed_unpaid` → the unresolved list (§2.6).
- **Last month:** 37 MultiSport visits on Squash and 12 on Padel, of which 3 with a remainder; 2 MultiSport no-shows; 5 Studentská potvrzení visits on Badminton. Status `checked_in`, confirmed uses, attendance rows (every seeded `checked_in` has attendance, check-in §9).
- `test-customer-watch` (must prepay, Squash not pay later) has no booking here: QE uses it for §2.4.

## 10. Web (strict)

**Routes:** `ADMIN_BENEFIT_CARDS_ROUTE = '/admin/benefit-cards'` (centre admin), "Benefitní karty" in `StaffLayout` after "Pravidla rezervací" (the drawn "Produkty" between them is not built yet).

**`screen-admin-benefit-cards`** → `web/src/features/benefit-cards/`:
- `BenefitCardsView.tsx`: the title, the caption "Smlouvu s poskytovatelem má centrum, ne systém", "Přidat poskytovatele", no "Uložit změny".
- `ProviderCard.tsx`: name and mark as autosave fields, the "Přijímáme" toggle, activity rows with `CoverageCell.tsx` ("30 min", empty = "nepokryto"), each saved by itself with `useFieldAutosave` (loader → check, X with a tooltip on failure). A check-in `off` centre gets the toggle disabled with its reason.
- `AddProviderDialog.tsx`: name and mark.
- `report/BenefitReport.tsx`: the month `AppSelect` (the last 24 months down to the centre's first), "Stáhnout CSV", the table with activity sub-rows, the inline "Neuzavřených návštěv: 3" caption.

**`screen-booking-checkout`** → `web/src/features/checkout/`:
- `PaymentMethods.tsx`: "Na recepci při příchodu" when a remainder method exists, and the benefit method beside it: the provider's name when there is one offer, "Benefitní karta" with an `AppSelect` of providers when several (open-ended list, a dropdown).
- `BenefitCardsField.tsx`: "Kolik karet přinesete?", the stepper from 1 to `maxCards`, starting at `maxCards`; the caption "Karty a doklady ukážete na recepci. Když jich přinesete méně, rozdíl doplatíte na místě."; the per-court split when there are several courts.
- `PriceSummary.tsx`: "MultiSport pokryje −300 Kč", "Doplatit 150 Kč", both from `price.benefit`, "Doplatit 0 Kč" when nothing is left.
- `checkout.queries.ts` / `useSelectionCheckout.ts`: `prepay` = no remainder methods **and** no offers.
- `CheckoutForm.tsx`: sends `benefitCards`; `BENEFIT_COVERAGE_CHANGED` is handled like `PRICE_CHANGED` (G-B5).
- `ConfirmedView.tsx` and `features/my-bookings/*`: the use row: "MultiSport · 2 karty, ukážete je na recepci", "Doplatit na recepci 150 Kč".

**`screen-reception-check-in`** → `web/src/components/check-in/`:
- `BenefitCardsBlock.tsx`: "Ověřte 2× MultiSport", "Karty a doklady totožnosti", the stepper "Použito karet: 2 z 2" and the remainder from `options`; one row per booking when siblings are ticked; "Přidat kartu" for a booking without a use. D1 of the check-in design is lifted.
- `features/check-in/arrivals/UnresolvedCards.tsx`: the row and list (§2.6).

**Calendar:** the block's mark, `hoverRows.ts` and the panel's payment rows; `BookingHistory.tsx` details ("Použito 1 z 2 karet MultiSport").

**Rules card:** `CheckInCard.tsx` (check-in): "Vypnuto" disabled with "Benefitní karty potřebují check-in" under `offBlockedByBenefit`; caption D4 of check-in gains "karty k ověření".

**i18n:** `benefitCards.*`, `checkout.benefit.*`, `checkIn.benefit.*`, `errors.<CODE>` in cs and en. **Checklist (strict):** tokens only; `--mui-*` asserted on the `Doplatit` row, the outlined block and the block's mark; ≥ 44 px on stepper and toggles (≥ 64 px "Odbavit"); the total glides with `NumberGlide`; states in G-B1–G-B13.

### 10.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** Checkout shows "Na recepci" as the only way to settle the remainder; Google Pay and credit stay hidden (booking D2). No copy mentions paying online.
- **D2** The drawn phone shows "−185 Kč" for 2 cards at 30 min per card on 60 min of 370 Kč. Those cards cover everything; the figures come from the server (G-B3 redraws it).
- **D3** The report's "Doplaceno zákazníky" reads **"K doplacení"**: v1 records no collection, so "paid" would be false. Payments restores the drawn column.
- **D4** "Ověřit 2× MultiSport v aplikaci MultiSport" reads "Ověřte 2× MultiSport" with a generic caption: a provider may have no app (student confirmations), and copy promises only what is true.
- **D5** Per-field autosave replaces "Uložit změny" (owner rule). The provider's descriptive subtitle ("Univerzitní poukázky…") is not stored and is dropped.
- **D6** `screen-reception-payment` is not built here (payments, §7.2). The remainder appears as the `unpaid` row with no "Přijmout" (check-in D2).
- **D7** The report table gains activity sub-rows (the card's "37 on Squash, 12 on Padel") and the unresolved count.

### 10.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before the web tasks)
Admin (before T7):
- **G-B1** A provider card with autosave states (saving, saved, failed with X), an empty coverage cell "nepokryto", the disabled toggle under check-in off, the "Přidat poskytovatele" dialog with name and mark, the taken-name error.
- **G-B2** The report: activity sub-rows, an empty month ("V tomto měsíci žádné návštěvy"), loading, error, the unresolved count, the month dropdown, a provider that is off but has rows.

Checkout (before T8):
- **G-B3** Phone and desktop: one provider, fully covered, "Doplatit 0 Kč"; one card short with the remainder; a racket add-on left to pay.
- **G-B4** A customer who must prepay: only the benefit method, a remainder left, the button disabled with "Zbytek 150 Kč u tohoto sportu nejde zaplatit na recepci. Přidejte kartu, nebo rezervujte přímo na recepci."
- **G-B5** Coverage changed at confirmation; the provider turned off during the hold.
- **G-B6** Two courts: the per-court split, one covered and one with a remainder; the stepper at its maximum.
- **G-B7** Several providers: "Benefitní karta" with the dropdown.
- **G-B8** Confirmed view and "Moje rezervace" with the use: pending, after check-in with a remainder, after check-in fully covered, no-show.

Desk (before T9):
- **G-B9** The check-in panel's block: the stepper at, below and above the declared cards, with the live remainder; 0 cards; the state after "Odbavit" ("Použito 1 z 2 karet · k doplacení 225 Kč"); after "Vrátit check-in".
- **G-B10** Two steppers with a ticked sibling; a sibling with no cards.
- **G-B11** "Přidat kartu" on a booking without a use, with one provider and with a dropdown.
- **G-B12** "Karty k dořešení (3)" under the arrivals and its list; a list item opened in the panel with "Odbavit" and the no-show action.
- **G-B13** The calendar: the block with `MS` on a future and a past booking, the hover row, the panel's payment rows, the history row; the rules card's disabled "Vypnuto".

## 11. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3 ∥ T5. Phase C: T4. Phase D: T6. **Gap drawings G-B1–G-B13 before phase E.** Phase E: T7 ∥ T8 ∥ T9. Phase F: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once"). **Per-task gate:** `npm run ts:check`, `npm run lint:check`, `npm run knip` in the touched workspace plus the touched test files; the full `node scripts/verify.mjs` (and `npm run test:e2e:pg` in `api/`) runs at each phase end.

**Tokens:** as the calendar design §12 (`tok`, `ctok`, `$ADMIN`, `$REC`, `$CUST`, `$SREC`, `J='-H "Host: jih.localhost"'`, `S='-H "Host: sever.localhost"'`), plus `$WATCH=$(ctok test-customer-watch)`.

**T1 (api-dev): schema, migration, ERD, seams.**
- Files: `api/prisma/schema.prisma` + `*_benefit_cards` (§3.2); `docs/erd.md` (§3.3, Choices 70–75, `Last updated`); `src/benefit-cards/{config.ts, benefit-cards.module.ts, coverage/card-coverage.ts}`; `src/common/dto/error.dto.ts` (8 codes); `src/sales/settlement/{settlement.port.ts, interim-settlement.ts}` (§7.1); `src/booking/rules/default-booking-rules.ts`; `src/app.module.ts`; `api/.dependency-cruiser.cjs` (§8).
- Interfaces: `maxCards(minutes, mpc)`, `coverageOf(court, cards, mpc): CourtCoverage`, `allocateCards(courts, cards, mpc): CourtCoverage[]`, `coverageOptions(court, mpc): CourtCoverage[]`; §7.1.
- Tests: `test/benefit-cards/card-coverage.e2e-spec.ts` (probe, pure): every row of §2.3; half-up at odd minutes (290 Kč, 1 card of 3 at 20 min); add-ons excluded; a surcharge included; a cap at `totalMinor − settledByOthersMinor`; a 7-minute coverage; zero cards. `booking-constraints.e2e-spec.ts` (§3.2). `test/sales/interim-settlement.e2e-spec.ts`: a confirmed use counts in `settled` and `settledByBooking`, per booking; a pending use does not; `owedPastDue` unchanged; `feesCovered` of a no-show court is not reduced by a covered sibling. `tenancy-invariants` green unchanged.
- Accept: drift check empty; a new centre has one disabled MultiSport row.
- Evidence (psql, real stack): `\d+ benefit_card_use` shows the checks and the unique; `select count(*) from benefit_provider` as `bts_app` without `app.centre_id` → 0; per centre one `MultiSport | MS | f`; a row with `cards_used` set and `confirmed_at` null → CHECK violation.

**T2 (api-dev; after T1): providers and the check-in-off rule.**
- Files: `src/benefit-cards/providers/{benefit-providers.controller.ts, benefit-providers.service.ts, benefit-providers.dto.ts, benefit-providers.mapper.ts}`; `src/audit/audit.service.ts`; `src/booking/rules/{booking-rules.service.ts, booking-rules.dto.ts, booking-rules.mapper.ts}`; tests `test/benefit-cards/benefit-providers.e2e-spec.ts`, `test/booking/booking-rules.e2e-spec.ts`, `test/auth/route-access-inventory.e2e-spec.ts`.
- Tests: list, create (taken name case-insensitive 409, the 21st 409, whitespace trimmed), patch each field, coverage set, replace, clear, unchanged no audit, archived activity 409; `enabled` under `off` 409; `off` with an enabled provider 409, with a pending use on a disabled provider 409, otherwise 200; the lock asserted (`jest.spyOn`); audit values; §11.1.
- Evidence (`$J`): `PATCH /benefit-providers/<ms> {"enabled":true}` as `$ADMIN` → 200; `PUT …/coverage/<squash> {"minutesPerCard":30}` → 200, `coverage` has it; `… {"minutesPerCard":null}` → 200, gone; `PUT /booking/rules` with `checkIn.mode off` → 409 `BENEFIT_NEEDS_CHECK_IN`; `GET /benefit-providers` as `$REC` → 403; psql: the audit rows with old and new.

**T3 (api-dev; after T1): checkout.**
- Files: `src/benefit-cards/uses/benefit-card-uses.service.ts`; `src/booking/bookings/{checkout.service.ts, bookings.service.ts, bookings.dto.ts, coverage-courts.ts, pay-later.ts}`; `src/booking/availability/{booking-availability.service.ts, booking-availability.dto.ts, booking-availability.mapper.ts}`; `src/booking/me/{my-bookings.dto.ts, my-bookings.mapper.ts, my-bookings.service.ts, my-orders.service.ts}`; `src/booking/booking.module.ts`; tests `test/booking/benefit-checkout.e2e-spec.ts`.
- Interfaces: §5.2; `withCards(options, remainderMinor): CheckoutOptions`; `buildCoverageCourts(priced): CoverageCourt[]`.
- Tests: the price with and without cards, as a guest (`benefit` null), for a provider that is off (409); cards above the maximum; hold allowed for a prepay customer with an offer, refused without one; confirm fully covered by a prepay customer (`payLaterReason benefit_card`); prepay with remainder 409; pay-later customer with remainder OK; `expectedRemainderMinor` mismatch 409 after a coverage change; two courts of different lengths, allocation in display order; add-ons left to pay; snapshot kept after a coverage change; hold released or expired leaves no use; the fingerprint unchanged by cards; `MyOrderDto.benefit`; BKG-13: cancel a pending benefit booking → fee at the group rate on the full lines (a Studenti member's price), debt.
- Evidence (`$J`, `$WATCH`): a hold on Squash, next Monday 10:00, 60 min, without pay later → 201 with `checkout.benefitOffers [MultiSport]`; `POST /booking/price` with `benefitCards {cards:1}` → `remainderMinor 15000`, `remainderMethods []`; with `{cards:2}` → `remainderMinor 0`, `[pay_later]`, `benefit_card`; confirm with 1 → 409 `PAYMENT_METHOD_UNAVAILABLE`; with 2 → 200 and `benefit.remainderMinor 0`; psql: one `benefit_card_use` per booking, `cards_used` null, `minutes_per_card 30`.

**T4 (api-dev; after T3): the desk.** Requires check-in T2, T5, T6.
- Files: `src/benefit-cards/desk/benefit-reason.source.ts`; `src/booking/check-in/{check-in-reasons.port.ts, check-in-reasons.module.ts, check-in-reasons.service.ts, reason-rules.ts, check-in.service.ts, check-in.dto.ts, check-in-view.mapper.ts, check-in.controller.ts, arrivals.service.ts}` (check-in); `src/booking/calendar/{attention.ts, calendar.service.ts, calendar.mapper.ts, calendar.dto.ts}`; `src/booking/desk/{booking-move.service.ts, reception-booking.mapper.ts, reception-booking.dto.ts, reception-bookings.service.ts, booking-hover.mapper.ts, booking-hover.dto.ts, booking-hover.service.ts}`; tests `test/booking/benefit-desk.e2e-spec.ts`, `test/booking/booking-fees.e2e-spec.ts`, `test/booking/self-check-in.e2e-spec.ts`, `test/pg/check-in-concurrency.e2e-spec.ts`, `test/logging/logging-pii.e2e-spec.ts`.
- Interfaces: `BenefitReasonSource.evaluate`; `attentionOf(booking, day, outstandingMinor, pendingBenefit, now)`; `settlement.benefitCardsConfirmed`.
- Tests: `verify_benefit` replaces `unpaid`, `debt` stays; the options table; every §5.4 rule; used below, at and above declared; 0 used; add at the desk, refused when settled; two siblings with their own counts, a stale one rolling all back; undo clears everything and deletes a declared-0 row; re-check-in after undo; payment state and outstanding after confirm on the calendar, the panel, hover and my bookings; the kiosk refuses; no-show of a pending booking (fee, strike, debt, `cardsUsed` null); the sweep leaves it open under `when_needed`; unresolved window and limit; a move shortens and clamps; a late check-in beyond 48 h; the attention precedence; no card count or token in logs.
- Evidence (`$J`, `$REC`): `POST /reception/check-ins/lookup {"bookingId":"<c3>"}` → `verify_benefit`, no `unpaid`, 5 options (0–4 cards); `POST /reception/bookings/<c3>/check-in` with `benefitCards [{bookingId:<c3>, providerId:<ms>, cardsUsed:1}]` → `checked_in`, the fresh view's reasons `[unpaid]` at ¾ of the price; psql: the event's `details.reasons [verify_benefit]` and `benefit.cardsUsed 1`; `GET /calendar` → that block `unpaid`, outstanding = ¾ of the price; `…/undo` → back; psql: the use cleared, the events hold both; `<c4>` with its sibling, 3 and 4 cards → two uses; `GET /reception/check-ins/unresolved-cards` → C6; `POST /reception/bookings/<c6>/no-show` with its preview fee → 200 and the fee as debt; rerun the seed.

**T5 (api-dev; after T1): report.**
- Files: `src/benefit-cards/report/{benefit-report.controller.ts, benefit-report.service.ts, benefit-report.dto.ts, benefit-report.mapper.ts, visits-csv.ts}`; tests `test/benefit-cards/benefit-report.e2e-spec.ts`.
- Interfaces: `BenefitReportService.report(tx, month, now)`, `visits(tx, month): VisitRow[]`; pure `toVisitsCsv(rows): string`.
- Tests: the month's bounds in centre time (a booking at 23:30 on the last day, and 00:30 on the first, across a DST month); 0 used is no visit; undone is no visit; a two-court order is two visits; no-show and unresolved counts; a disabled provider still listed; the future month 400; the CSV's BOM, separator, quoting and a provider named `=SUM(A1)`; no customer data in either answer; query budget (numbers in the notes).
- Evidence (`$J`, `$ADMIN`, after T6): `GET /benefit-report?month=<last month>` → MultiSport 49 visits, Squash 37, Padel 12, 2 no-shows; Studentská potvrzení 5; `curl -i …/visits.csv?month=` → `text/csv`, 54 data rows.

**T6 (api-dev; after T4 and T5): seed.** Files: `api/prisma/seed/{benefit-cards.seed.ts, index.ts, people.ids.ts}`; the `.wiki` lines go to the report. Accept: seed twice → identical counts; a confirmed, undone or no-showed seed booking is restored by a rerun. Evidence: psql per §9 (C1–C6 statuses and uses; last month's counts).

**T7 (web-dev; after T2, T5, G-B1, G-B2): admin screen.** Files: §10 `features/benefit-cards/*`, routes, `app/router.tsx`, `StaffLayout.tsx`, `features/booking-rules/CheckInCard.tsx`, i18n, tests (autosave states with fake timers; a failed save's X; the CSV link; the empty month; the disabled toggle). Evidence (agent-browser, test-centre-admin + TOTP, `http://jih.localhost:5173/admin/benefit-cards`): clear Tenis, set 30, each field shows the check; reload keeps it; add a provider with a taken name → the error; the report for last month matches §9; the CSV downloads; `--mui-*` on the table's figures; rerun the seed.

**T8 (web-dev; after T3, G-B3–G-B8): checkout and my bookings.** Files: §10 `features/checkout/*`, `features/booking/useSelectionCheckout.ts`, `features/my-bookings/*`, i18n, tests (the stepper's bounds; the far-timezone pattern; no client computation: the figures are the MSW answer's; G-B4 disabled; `BENEFIT_COVERAGE_CHANGED`). Evidence (agent-browser): as test-customer, Squash 60 min → MultiSport → 2 cards → "Doplatit 0 Kč" → confirm → my booking shows the row; 1 card → half the shown price to pay; as test-customer-watch, 1 card → the G-B4 text, 2 cards → confirm; two courts → the split; no text anywhere offers paying online.

**T9 (web-dev; after T4, G-B9–G-B13): desk.** Files: `web/src/components/check-in/{BenefitCardsBlock.tsx, reasonRows.ts, CheckInPanel.tsx, useCheckIn.ts}`, `features/check-in/arrivals/UnresolvedCards.tsx`, calendar's block, `CalendarLegend.tsx`, `hover/hoverRows.ts`, the detail panel, `BookingHistory.tsx`, i18n, `docs/testing-guide.md` ("Benefit cards"), tests. Evidence (agent-browser, test-reception + TOTP): the calendar shows `MS` on C3 and C4; C3's panel → stepper 2, remainder ½ → 1, remainder ¾ → "Odbavit" → unpaid row; "Vrátit check-in" → the block is back; C4 with its sibling; "Přidat kartu" on a booking without a use; "Karty k dořešení" → C6 → the no-show action; `--mui-*` asserted on the outline and the remainder row; 375 px bottom sheet.

**QE (phase end, quality-engineer):** runs `npm run test:e2e`, `npm run test:e2e:pg` and `node scripts/verify.mjs`, then the real stack per the doctrine (seed between 8:00 and 20:00). Authors and commits `e2e/web/specs/benefit-cards.spec.ts`; reruns the seed in `afterAll`. Flows:
- BEN-1: enable, set, clear; a new activity row; the toggle off hides the offer at checkout.
- BEN-2: full and partial; the prepay customer; two courts; a coverage change during the hold.
- BEN-3: fewer, more, none, added at the desk; undo; siblings.
- BEN-4: C6 to no-show; the customer's debt blocks online booking (BKG-13); the strike counts (BKG-7).
- BEN-5: last month against §9; the CSV opened and asserted.
- CHK-0: the kiosk sends a benefit booking to the desk; `off` refused on the rules screen.
- CAL-7: the mark and its removal after check-in.
- XC-3: another centre's provider and booking ids → 404.
- The 8-item checklist on `screen-admin-benefit-cards`, checkout and the panel at 375, 768, 1024 and 1440 px.
- Device handoff: none beyond check-in's own camera handoff.

### 11.1 Security test plan
- **Staff routes** (`expectStaffProtected`, the provider, coverage and report routes): no token 401; a customer token → the unknown-route 404; foreign-centre staff → 404; no `otp` → 403 `TWO_FACTOR_REQUIRED`; reception → 403 on every one of them.
- **Check-in routes:** check-in's plan still applies with `benefitCards`; a customer token cannot reach them; the kiosk token cannot.
- **Support** (`expectSupportProtected`): an active grant holder gets 404 on all; the inventory's four support routes stay pinned.
- **XC-3** (`expectForeignCentre404`): `providerId`, `activityId` and `bookingId` of another centre in every body and path.
- **Customer boundary:** confirm with another customer's order 404 (existing); `providerId` of a provider that is off or does not cover the activity → 409; cards as a guest on the price → `benefit` null.
- **Whitelist 400s:** `coveredMinor`, `minutesPerCard`, `remainderMinor`, `status` on the confirm's `benefitCards`; `coveredMinor`, `coveredMinutes`, `staffId`, `confirmedAt` on check-in's; `id`, `centreId`, `enabled` on provider create; a `cards` of 0, −1, 481, 1.5; a `month` of `2026-13`.
- **XC-8:** no route accepts a covered or remainder figure other than `expectedRemainderMinor`, which only ever refuses.
- **CSV:** the injection case; `Cache-Control: no-store`; no customer data (asserted against the seeded names).
- **Logs:** no card count tied to a person, no name; `logging-pii.e2e-spec.ts` extended.

## 12. Review focus
- Lines are never changed by cards; the fee path has no benefit branch; coverage reaches money only through `SETTLEMENT`.
- All coverage figures from `card-coverage.ts`; no figure from the client beyond the expected remainder compared.
- `confirm` and `revert` only inside check-in and undo; no other path writes `cardsUsed`.
- `verify_benefit` replaces `unpaid` in one place, the merge of `CheckInReasonsService`.
- `off` and benefit cards cannot coexist, on both write paths, under the lock.
- Copy: no online payment, no partner app claim, "K doplacení" not "Doplaceno", no gendered forms.
- Web: no arithmetic on money in `features/checkout` or `BenefitCardsBlock` beyond rendering the server's options.

## 13. The cases most likely to bite
1. **Subtracting coverage from the lines** "to make the total right". It breaks BKG-13 (fee on a share of the full price), the fingerprint and undo. Coverage is settlement, only.
2. **The full price shown as unpaid before verification.** A pending booking has outstanding = total for every reader. The check-in row, the hover and my bookings must show the expected remainder from the use; the calendar's mark must be `verify_benefit`, not `unpaid`.
3. **Undo that forgets the use.** Status back to `confirmed_unpaid` with `coveredMinor` still set would show it as paid and count it in the report. T4 proves it; both happen in one transaction.
4. **Check-in `off`.** The sweep would complete an unverified booking and hide a real visit, so the combination is refused on both write paths, including a provider turned off with pending uses.
5. **A customer who must prepay.** The hold's gate must let them in with an offer, the confirm must refuse a remainder, and the screen must not suggest paying online. The picker's `prepay` checks (two call sites) must agree.
6. **Multi-court edge cases.** Different lengths per court, one court cancelled, siblings not starting together (each checked in alone), one sibling ticked off (it keeps its own pending use). Allocation runs once, at confirmation. No code re-allocates later.
7. **A coverage change during a hold,** and between declaration and check-in: the first refuses with the new figure; the second has no effect, because the use has its snapshot and the desk's options use it.
8. **A move** shortens below the declared cards: clamp, record it, recompute options. A move never touches a confirmed use, because a checked-in booking cannot move.
9. **Rounding.** Half-up per booking, once; full coverage must give exactly `playMinor`. A court total is never split into card-sized parts, so no sum drifts.
10. **Month bounds.** The local date of play, not `confirmedAt` and not UTC. A late check-in in the next month still belongs to the month of play.
11. **Add-on only outstanding.** A fully covered court with a racket shows 50 Kč outstanding after check-in and is `unpaid` on the calendar. That is correct, and a prepay customer's add-on is a remainder: G-B4 applies.
12. **Ledger binding.** The interim binding counts fee parts only, so a remainder is not debt today. The ledger binding must not turn a pending benefit booking's charge into debt (§7.1).
13. **Provider names in the CSV:** formula injection in Excel at the centre's own desk.

## 14. Questions for the owner
None. Every decision follows from the spec or is recorded below, with the reason.

### 14.1 Architect's calls (recorded, overrulable)
1. A new module `src/benefit-cards/` owns providers, coverage, uses and the report; booking calls it and keeps every booking write.
2. Coverage is a settlement recorded at check-in, never a line or a discount (Choice 74).
3. The customer enters one number per order; it is allocated in court display order, and each court then owns its share. *Why:* one question at checkout, as drawn; the desk verifies per court anyway.
4. A card never exceeds what the court time needs (`maxCards`).
5. Coverage applies pro rata to court time and surcharges, and never to add-ons. *Why:* the drawn "60 min → whole price" reads the booking's play as covered; no partner rule says otherwise, and a surcharge is part of the play the customer cannot decline.
6. Remainder at the desk only where pay later is allowed for that customer (BEN-2), otherwise refused until Payments. A fully covered booking is pay later by nature (BKG-5).
7. The card confirmation is part of the check-in action and has no route of its own. *Why:* BEN-3 "at check-in, in one click", and one writer for `cardsUsed`.
8. Cards may be added at check-in with `cardsDeclared 0`; the desk booking dialog is not changed.
9. Any count from 0 to `maxCards` may be confirmed, above the declared number too.
10. A no-show of a benefit booking is staff-marked (BEN-4 cites BKG-9); it stays visible through the calendar mark, the unresolved list and the report's count. The stakes favour this: the alternative charges a fee and may block a customer for a desk's lapse.
11. Check-in `off` and enabled benefit cards exclude each other.
12. Coverage has no versions, and providers have no archive (Choices 70, 71). `maxCourtsAtOnce` is dropped (Choice 73).
13. One provider per booking (Choice 72).
14. A visit is a booking with `cardsUsed > 0`, in the month of play. The report's CSV has no customer names (Choice 75).
15. "K doplacení" replaces "Doplaceno zákazníky" until Payments can know (D3).
16. The stepper starts at `maxCards`: the common case is a covered booking, and it is the only case open to a prepay customer.

## 15. ADR drafts (draft, number at wiki-sync; after check-in's)
- **ADR-A — Benefit cards settle at check-in.** A benefit-card use records cards declared (checkout, or 0 when first shown at the desk) and cards confirmed, with `minutesPerCard` snapshotted at declaration. Lines stay at the full price at the customer's group rate, so fees need no special case (BKG-13). The confirmed `coveredMinor` is written only by the desk check-in action, reversed by its undo, and reaches money only through `SETTLEMENT` (interim: summed into `settled` and `settledByBooking`; ledger: `benefit_settlement`, Dr `benefit_provider` / Cr `order`). All figures come from the pure `card-coverage.ts`: pro rata over court time and surcharges, half-up once per booking, never add-ons. An order's cards are allocated once in court display order; each court then owns its share. `verify_benefit` replaces `unpaid` until confirmed; a self check-in cannot confirm. Staff mark no-shows. Implements BEN-2–BEN-4, XC-8, CHK-0; extends ADR-0053 and ADR-0052; ERD Choices 70–74.
- **ADR-B — The remainder follows the customer's own methods.** With cards chosen, no remainder means `pay_later` by nature (`payLaterReason benefit_card`); a remainder takes the customer's ordinary `remainderMethods`, none meaning the confirmation is refused. A hold is refused only with no methods and no offers. Payments adds `gateway` in the one rule (`withCards`, `BookingCheckoutService`) and nothing else changes. Copy never promises online payment before then. Implements BEN-2, BKG-5; extends the customer-booking design §7.2.
- **ADR-C — Benefit cards need check-in.** A provider cannot be enabled, and check-in cannot be turned off, while the other holds or a use is unconfirmed; checked under `ConfigScope.lock()` on both paths, with declarations on the shared lock. *Why:* under `off` the sweep would complete unverified bookings, and BEN-3 and BEN-4 would have no path. Clarifies check-in ADR-A.

## 16. Open questions

**This card closes:**
- Benefit card numbers as a search identifier: not stored (XC-14).
- Merge steps for benefit-card uses: none needed (§6).
- BEN-4 and the completion rule (check-in §7.5): §2.6.
- `completeIfDone` for benefit cards (check-in §7.3, §7.5): not needed (§2.5); the hook stays for payments.
- The MultiSport check-in block and seed line reassigned by check-in.
- `verify_benefit` reserved in the calendar and the port: produced.

**New:**
- A remainder cannot be recorded as paid before Payments, as for every pay-later booking (calendar Q1). Owner: payments.
- The ledger binding's treatment of a pending benefit booking's charge (§7.1). Owner: payments.
- A provider's statement format, if a centre shares one: the CSV's columns may need to follow it. Owner: design, when a real statement arrives.
- Whether surcharges should be coverable per provider, if a centre's contract says otherwise (call 5). Owner: design, when asked.
- Spec open question 8 ("student confirmations"): stays open; the same mechanism serves it.

**Unchanged:** MultiSport partner API access (BEN-6).

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **Mockup anchors:** unchanged; add the gap drawings G-B1–G-B13 once drawn.
- **API surface:** replace the indicative list with §4.1: `/benefit-providers`, `/benefit-providers/:providerId/coverage/:activityId`, `/benefit-report`, `/benefit-report/visits.csv`, `benefitCards` on `POST /booking/price`, on the confirm and on check-in, `GET /reception/check-ins/unresolved-cards`. The drawn `POST /quotes` and `…/benefit-cards/confirm` are dropped.
- **ADRs affecting this feature:** the drafts A–C once landed, plus ADR-0014, ADR-0016, ADR-0038, ADR-0042, ADR-0047, ADR-0052, ADR-0053, ADR-0055, and the check-in drafts once landed.
- **Binding invariants:**
  - Cards never change order lines; coverage is settled only by check-in and reversed only by its undo.
  - All coverage figures come from `card-coverage.ts` on the server.
  - One provider per booking, one allocation at confirmation; a court owns its share afterwards.
  - The use snapshots `minutesPerCard`; later coverage changes never touch it.
  - Check-in `off` and benefit cards exclude each other.
  - No online payment in copy before Payments; no card numbers stored.
- **Seed lines:** as §9.
- **Deviations D1–D7 and gap drawings G-B1–G-B13:** as §10.
