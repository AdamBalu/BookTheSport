# Customer booking — design (2026-10-30)

Card: `.wiki/features/customer-booking.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagrams 1, 3 and 4. Previous cards: `docs/superpowers/specs/2026-10-30-pricing-design.md` (its ADR drafts are cited by their draft topic, since pricing numbers them first) and `2026-10-30-resources-opening-hours-design.md` (ADR-0036–0040 landed). Every call below was made by the architect without the owner and is recorded as a decision; the two questions that need the owner are in §14.

## 1. Intent, goals, non-goals

**Intent.** A customer finds a free court in seconds on a mostly sold-out schedule, holds it, confirms it, and later sees, adds to the calendar or cancels it under the centre's rules, while the database makes a double booking impossible. Version 1 of this card runs **without online payment**: Payments (P2), credit, passes, vouchers and benefit cards plug in later through two seams (§7) without a rewrite.

**In scope**
- **BKG-1, BKG-17** calendar mode: the horizontal timeline of runs (free / booked / past / closed) per resource, slot prices for the caller's groups (default group for guests), the now line.
- **BKG-14** time slots mode: the fixed chip grid with assigned court and "změnit kurt"; the per-device and per-account pick-mode memory.
- **BKG-15** date chips with free-time counts / "plno", the month picker's per-day dots (ARC-6), and the sold-out day's alternatives (nearest free times, other activities).
- **BKG-16** watches on a sold-out day or part of it; the e-mail rows when a booking in the window is cancelled or expires.
- **BKG-18** activity, court and surface choice through dropdowns.
- **BKG-2, BKG-4, XC-12** the hold, its expiry (lazy on every write and read, plus a sweep), one active hold per customer, confirmation.
- **BKG-3 (v1 subset)** checkout with the one method that exists before P2: pay later. The tender seam for the other methods (§7.2).
- **BKG-5** pay later per activity, per customer group and per trusted customer.
- **BKG-6** cancellation by the customer with fee tiers by time before start (general tiers, XC-25), the fee preview, refund target as a policy setting.
- **BKG-7** repeat late cancellers and no-shows: strikes, period, deposit rule (the deposit reads the credit balance through the seam; 0 until credit lands).
- **BKG-13 (v1 subset)** a fee on an unpaid booking is an unpaid due part; owing blocks online booking.
- **BKG-10** one status per booking, every change in `BookingEvent` with who and when.
- **BKG-11, CHK-1** my bookings (upcoming / past), detail with QR token, `.ics`.
- **PRC-7** the price shown is the price charged: the quote's lines become immutable `OrderLine`s at confirmation, the trace is `Booking.pricingTrace`, the fingerprint is compared at confirmation.
- **XC-7** the exclusion constraint, its 23P01 → 409 mapping, its concurrency proof on real PostgreSQL.
- **XC-25** booker and attendee apart (`BookingParticipant` → `Person`), orders with due parts, general cancellation tiers.
- **RES-7** the `CLOSURE_IMPACT` binding (ADR-0038); **RES-8** the visible surface filter; the public home's activity cards.
- Re-consent to a bumped terms version at checkout (handed over by centre-look).
- Screens: `screen-booking-calendar`, `-full-day`, `-timeslots`, `-checkout`, `-confirmed`, `screen-account-bookings`, `screen-booking-detail`, `screen-admin-booking-rules`, plus the activity cards on `screen-public-home`.

**Out of scope (owner card)**
- Online payment, the gateway, Payment rows, receipts, refunds to the original method (XC-9, XC-11, XC-13, XC-23, PAY-*) [payments]. The ledger core (ADR-0005) [the first card that posts money, see ADR draft B]. Credit top-ups, spending, the wallet (CRD-*) [credit]. Passes, vouchers, discount codes [passes-memberships-vouchers]. MultiSport at checkout and check-in (BEN-*) [benefit-cards].
- Reception booking, moves, no-show marking, fee waivers, lifting the BKG-7 limit, the closure flag in the day view (BKG-8, BKG-9, CAL-*) [reception-calendar, customers]. Staff block of a customer (CUS-7) [customers: adds `CustomerProfile.blockedAt` and one check in `BookingEligibilityService`].
- Completing bookings when they end and check-in (CHK-0–CHK-3) [check-in]. The check-in section of `screen-admin-booking-rules` [check-in].
- Sending e-mail (NOT-1–3) [notifications]: this card writes `NotificationOutbox` rows in the cause's transaction; the worker belongs to notifications.
- BKG-12 (P4). Per-activity cancellation policies (`Activity.cancellationPolicyId`, ERD Choice 33): one centre-wide policy in v1 (architect's call 1). Flagging bookings outside shortened hours (resources open question) [reception-calendar, same derived mechanism as the closure flag].

### 1.1 What "without online payment" means in v1 (architect's call 2)

- A hold is created only when the customer can finish it. Before P2 the only way to finish is **pay later**; a customer who is not eligible for pay later gets 409 `ONLINE_PAYMENT_UNAVAILABLE` on the price check and on the hold, with copy that sends them to the desk. No fake gateway, no dev-only "mark paid".
- **Nothing becomes paid through the app before P2.** `confirmed_paid` is reached only through the settlement seam (Payments). The seed writes some bookings as paid so the paid UI states can be built and checked (§10).
- Refunds: a cancellation that would refund money needs the settlement seam; the interim binding answers "unsupported", so such a cancellation is refused with 409 `REFUND_UNAVAILABLE`. In v1 it can only happen to seeded paid bookings.
- Debt (BKG-13): until desk payments exist, a played pay-later booking cannot be settled, so the interim binding counts **only fee due parts** as debt (otherwise every pay-later customer would be blocked after their first game). The ledger binding counts every outstanding due part past due (ERD Choice 5).

## 2. Domain model

### 2.1 Booking (`booking`)
- One resource, one activity, `[startsAt, endsAt)` instants (ADR-0037), `bookerProfileId` (booker and payer), `orderId`, `cancellationPolicyId` (the version in force at hold time, XC-26), `createdByStaffId?` (desk bookings, reception-calendar), `status BookingStatus`, `source` (`online` here), `origin` (`native` here; `imported` / `imported_history` for XC-27), `holdExpiresAt?`, `payLater`, `qrToken`, `pricingTrace jsonb` (`PricingTraceV1`), `version`.
- **Statuses (BKG-10):** `held` → `confirmed_unpaid` (pay later) | `confirmed_paid` (settlement, P2) → `checked_in` / `completed` / `no_show` (check-in, reception) ; `held` → `expired` (timed out or released) ; `confirmed_*` → `cancelled`. This card writes `held`, `confirmed_unpaid`, `expired`, `cancelled`.
- **Effective status:** a `held` row whose `holdExpiresAt ≤ now` is expired for every reader before the sweep writes it: availability treats it as free, every mapper answers `expired` (`effectiveStatus(row, now)` in `bookings/booking-status.ts`, pure).
- **Active** (blocks time, XC-7): status not in (`cancelled`, `expired`) and not a stale hold, `origin <> imported_history`.
- **Upcoming** (my bookings): active and `endsAt > now`, excluding `held`. **Past:** the rest, excluding holds the customer released (`BookingEvent.kind = hold_released`); holds that timed out are shown (the customer gets the "expired" e-mail).
- `qrToken`: 32 random bytes, base64url, unique per centre; returned only to the booker, only while the booking is upcoming and active; never logged, never in a URL. Check-in resolves it.
- Duration: `minutes ∈ activity.offeredMinutes` online (RES-4); the start on the activity's slot grid from local midnight; one resource serving the activity; inside the customer's `bookable` time (now → horizon end, opening hours, season, closures; `AvailabilityService.resolve`, audience `customer`).

### 2.2 Participants and events
- `BookingParticipant`: booking × `Person`. v1 writes one row, the booker's `self` person (XC-25). The detail's "Hráč" shows participants.
- `BookingEvent` (append-only: no UPDATE/DELETE for `bts_app`): `kind` (`created`, `status_changed`, `hold_released`, `moved`, `fee_waived`, `limit_lifted`), `fromStatus?`, `toStatus?`, `actorKind`, `actorAccountId?`, `limitStrike`, `details jsonb` (ids, minutes, minor amounts and reason codes only; no personal data).
- **`limitStrike`** = true for a cancellation that fell into a fee tier with a fee > 0 (a late cancellation) and for a no-show (reception-calendar writes those). BKG-7 counts strikes, never re-derives them (architect's call 3: a strike is fixed when it happens, so a later policy change never rewrites the count, XC-26).

### 2.3 Orders (`src/sales/`)
- `Order` (`sales_order`): payer profile, `status OrderStatus` (`open` at hold; `cancelled` when its booking expires or is cancelled; `settled` is written by the settlement binding, P2), `currency` (= centre currency).
- `OrderLine`: one per quote line (pricing design §6.4): `kind` (`court_time`, `surcharge`, `add_on` here; `cancellation_fee` on a late cancel), `bookingId`, `priceListId?`, `priceRowId?`, `customerGroupId?`, `addOnId?`, `label?` (the surcharge or add-on name as quoted, so a rename never changes a past booking), `quantity` (minutes for per-hour lines, slots for per-slot, the add-on quantity), `unitPriceMinor`, `amountMinor`, `vatRateBp`.
- `OrderDuePart`: `seq`, `purpose` (`charge` | `fee`), `amountMinor`, `dueAt`.
  - At hold: one `charge` part = the quote total, `dueAt = holdExpiresAt`.
  - At confirmation with pay later: the part is replaced by one with the confirmed total, `dueAt = endsAt` (ERD Choice 5).
  - A late cancellation of an unpaid booking adds a `fee` part, `dueAt = now`.
- **Lines and parts are replaced only while the booking is `held`; from confirmation they are immutable** (architect's call 4: the hold is a draft order; PRC-7 binds what was confirmed).

### 2.4 Cancellation policy (`booking_cancellation_policy`, `booking_cancellation_tier`)
- One non-archived policy per centre; a booking references the version in force when held. Any change of tiers, no-show fee or refund target inserts a new version (`supersedesId`) and archives the previous one in the same transaction (ADR-0006). No in-place edit even when unused (one rule).
- Tier: `beforeStart` + `beforeStartUnit TimeUnit` (`minutes`, `hours`, `days`), `feeKind` (`percent` in basis points | `fixed` minor), `feeValue`, `noShow`. Exactly one `noShow` tier per policy (partial unique); the no-show tier has no threshold.
- **Fee at time t** (pure `cancellation/cancellation-fee.ts`): `remaining = startsAt − t`. `remaining ≤ 0` → not cancellable online (409 `CANCELLATION_NOT_ALLOWED`, reason `started`). Otherwise the applicable tier is the one with the **smallest threshold greater than `remaining`** ("méně než 12 h" at 10 h → that tier); none → free. Base = Σ the booking's order lines (court time + surcharges + add-ons, i.e. the customer's own group price; BKG-13). `percent` → `roundHalfUp(base × bp, 10 000)` (`src/pricing/engine/money.ts`); `fixed` → `min(value, base)` (camps' non-refundable deposits, XC-25).
- **Refund target** (`credit` default | `original_method`) lives on the policy (the ERD's `CentreSettings.defaultRefundTarget` is dropped, Choice 46). `original_method` cannot be chosen until Payments (409 `REFUND_TARGET_UNAVAILABLE`).
- **Defaults for every centre** (migration backfill + centre create): one policy with no tiers, no-show 0 %, target credit (owner question Q2).

### 2.5 Centre booking settings (`centre_settings`)
- 1:1 with the centre; this card adds only its own columns: `holdMinutes` (5–60, default 15), `lateCancelLimitCount` (0–20, 0 = rule off, default 0), `lateCancelPeriodDays` (1–365, default 90), `lateCancelDepositMinor` (0–10 000 000, default 0). Other ERD columns arrive with their cards (check-in, notifications, credit, GDPR; Choice 33).
- Live values, audited, never versioned (ADR-0006 (d)): a change applies to holds created after it; an existing hold keeps its `holdExpiresAt`.

### 2.6 Pay later (BKG-5)
- **Allowed for (profile, activity, date of play)** ⇔ `Activity.payLaterAllowed` ∨ `CustomerProfile.trustedPayLater` ∨ the profile has a membership valid on the date of play (pricing Choice 37) in a non-archived group with `CustomerGroup.payLaterAllowed`. Union of the three (architect's call 5). Benefit cards add their own reason [benefit-cards].
- `trustedPayLater` is set on the customer card [customers]; this card adds the column, reads it, shows the count on the rules screen, and the seed sets it.

### 2.7 Eligibility to book online (`BookingEligibilityService`)
In order, under the request transaction:
1. **Debt (BKG-13):** `SETTLEMENT.owedPastDue(profile, now) > 0` → 409 `BOOKING_BLOCKED_DEBT`, `details [owedMinor]`.
2. **Repeat late cancellers (BKG-7):** when `lateCancelLimitCount > 0`: strikes = `BookingEvent.limitStrike` of the profile's bookings with `createdAt ≥ max(now − periodDays, profile.bookingLimitLiftedAt)`; strikes ≥ count and `SETTLEMENT.creditBalance(profile) < lateCancelDepositMinor` → 409 `BOOKING_BLOCKED_LIMIT`, `details [strikes, depositMinor]`. `bookingLimitLiftedAt` is written by staff [customers]; this card adds the column.
3. (customers adds the staff block, 409 `BOOKING_BLOCKED`.)
The same result is served read-only in `me.blocked` of the day and slots answers, so the picker shows the block before a selection.

### 2.8 Watches (BKG-16, `booking_watch`)
- Per (profile, activity, local date) at most one live watch (partial unique, soft-deleted per ERD Choice 7): `part WatchPart` = `all_day` | `afternoon` (12:00–17:00) | `evening` (17:00–24:00) (architect's call 6; the window is code, `watches/watch-part.ts`).
- Allowed only for a date in [today, today + horizon] on which the chosen part has no free start for the activity's shortest offered length (409 `WATCH_NOT_NEEDED`); at most 10 live watches per profile (409 `WATCH_LIMIT_REACHED`). A watch on a past date is dead: every read filters `date ≥ today`; no cleanup job.
- **Trigger:** in the transaction that cancels a booking or expires a hold (the sweep, or a confirm/hold path that materialises it), for every live watch of another profile on the booking's local date whose window overlaps the booking and whose activity is served by the booking's resource (a Hřiště cancellation frees Tenis and Nohejbal), write one outbox row `watch_slot_free`, dedupe `watch_slot_free:<watchId>:<bookingId>`, and set `notifiedAt`. A stale hold expired inside a hold insert for the same time is not announced (the time is taken in the same transaction). "The first to book gets it": the e-mail links to the day; nothing is reserved.

### 2.9 Free time (pure, `src/booking/availability/free-time.ts`)
- Input: the resolver's `ResourceDayAvailability[]` (audience `customer`), the active bookings overlapping the window, `slotMinutes`, `now`, timezone. A slot `[s, s + slot)` on the activity's grid (from local midnight, `local-time.ts`) is:
  - `free` iff inside `bookable` and overlapping no active booking;
  - `booked` iff inside `open`, not a closure, and overlapping an active booking;
  - `past` iff inside `open` and `s < now` (today only);
  - `closed` otherwise (outside hours, outside the season, under a closure).
- **A start time is free for length L** iff some resource has L / slot consecutive free slots from it.
- **Free count of a day** = the number of free start times for the activity's **shortest offered length**, on the slot grid (architect's call 7; the same number on date chips, the month dots and the home cards, D1).
- Day states: `past` (date < today), `beyond_horizon`, `closed` (no resource open), `sold_out` (open, free count 0), `free`.

### 2.10 Time slots grid (pure, `availability/slot-grid.ts`)
- Four chips per row (BKG-14); a row spans `4 × slotMinutes` and rows are aligned to multiples of it from local midnight, so a time keeps its column on every day (architect's call 8).
- Chip per grid start whose `[s, s + L)` lies inside the day's span: `free` (some court free for the whole length; `resourceIds` = the free courts in display order, the first is assigned), `taken` (inside open hours of some court, none free — the faint outline), `none` (past or outside every court's hours — an invisible placeholder). Leading and trailing all-`none` rows are dropped, so today starts at the row containing now.
- Optional surface filter (`surface`) restricts the courts (RES-8); shown only when the activity's courts differ in surface (`surfaces.length > 1`).

### 2.11 Alternatives on a sold-out day (pure, `availability/alternatives.ts`; BKG-15)
- Only when the day state is `sold_out` (nothing competes with the main action otherwise).
- **Nearest free times:** walk days by distance from the chosen date (the earlier day first on a tie) within [today, horizon end]; take free starts for the default length (60 when offered, else the shortest) in time order, at most 2 per day, 3 in total; each with its assigned court and price (`priceMinor` null when unpriced).
- **Other activities with space that day:** every other live activity with a free count > 0 on that date, with its count and its first 4 free start times.

## 3. Schema delta and ERD delta

Every model is tenant-scoped with the audit block verbatim, `@@unique([centreId, id])`, composite tenant FKs, `onDelete: Restrict`. Keys: `uuid(7)` for everything another table may reference (Choice 41: a restore re-keys sequences); `Int`/`BigInt` autoincrement only where nothing references the row.

| Model → table | Fields (beyond centreId, audit block) |
|---|---|
| `CentreSettings` → `centre_settings` | `id uuid`, `holdMinutes Int @default(15)`, `lateCancelLimitCount Int @default(0)`, `lateCancelPeriodDays Int @default(90)`, `lateCancelDepositMinor Int @default(0)`; `@@unique([centreId])` |
| `CancellationPolicy` → `booking_cancellation_policy` | `id uuid`, `supersedesId?` (self), `refundTarget RefundTarget @default(credit)`, `archivedAt?` |
| `CancellationTier` → `booking_cancellation_tier` | `id Int`, `policyId`, `beforeStart Int?`, `beforeStartUnit TimeUnit?`, `feeKind FeeKind`, `feeValue Int`, `noShow Boolean @default(false)` |
| `Order` → `sales_order` | `id uuid`, `customerProfileId`, `createdByStaffId?`, `status OrderStatus @default(open)`, `currency Currency` |
| `OrderLine` → `sales_order_line` | `id Int`, `orderId`, `bookingId?`, `addOnId?`, `priceListId?`, `priceRowId?` (uuid, Choice 41), `customerGroupId?`, `kind OrderLineKind`, `label String?`, `quantity Int`, `unitPriceMinor Int`, `amountMinor Int`, `vatRateBp Int`; index `(centreId, orderId)` |
| `OrderDuePart` → `sales_order_due_part` | `id uuid`, `orderId`, `seq Int`, `purpose DuePartPurpose`, `amountMinor Int`, `dueAt Timestamptz`; `@@unique([centreId, orderId, seq])` |
| `Booking` → `booking` | `id uuid`, `resourceId`, `activityId`, `orderId`, `bookerProfileId`, `cancellationPolicyId`, `createdByStaffId?`, `status BookingStatus`, `source BookingSource`, `origin BookingOrigin @default(native)`, `startsAt`, `endsAt` (Timestamptz(3)), `holdExpiresAt?`, `payLater Boolean @default(false)`, `qrToken String`, `pricingTrace Json?`, `version Int @default(0)`; `@@unique([centreId, qrToken])`; indexes `(centreId, resourceId, startsAt)`, `(centreId, bookerProfileId, startsAt)`, `(centreId, status, holdExpiresAt)` |
| `BookingParticipant` → `booking_participant` | `id Int`, `bookingId`, `personId`; `@@unique([centreId, bookingId, personId])` |
| `BookingEvent` → `booking_event` | `id BigInt`, `bookingId`, `actorAccountId?` (→ `UserAccount`, SetNull like the audit log), `kind BookingEventKind`, `fromStatus BookingStatus?`, `toStatus BookingStatus?`, `actorKind ActorKind`, `limitStrike Boolean @default(false)`, `details Json?`; index `(centreId, bookingId)` |
| `BookingWatch` → `booking_watch` | `id uuid`, `customerProfileId`, `activityId`, `date @db.Date`, `part WatchPart`, `notifiedAt?`; index `(centreId, activityId, date)` |
| `NotificationOutbox` → `notification_outbox` | `id uuid`, `recipientProfileId`, `kind NotificationKind`, `language Language`, `dedupeKey String`, `status OutboxStatus @default(pending)`, `payload Json`, `sendAfter Timestamptz`; `@@unique([centreId, dedupeKey])`; index `(status, sendAfter)` |
| `Activity` (+) | `payLaterAllowed Boolean @default(false)` |
| `CustomerGroup` (+) | `payLaterAllowed Boolean @default(false)` |
| `CustomerProfile` (+) | `trustedPayLater Boolean @default(false)`, `bookingLimitLiftedAt Timestamptz?`, `preferredPickMode BookingPickMode?` |

**Enums** (as the ERD unless marked): `BookingStatus`, `BookingSource`, `BookingOrigin`, `BookingEventKind` (**+ `hold_released`**), `TimeUnit`, `FeeKind`, `RefundTarget`, `OrderStatus`, `OrderLineKind` (all ERD values; v1 writes four), **`DuePartPurpose`** (`charge`, `fee`; new), **`WatchPart`** (`all_day`, `afternoon`, `evening`; new), `NotificationKind`, `OutboxStatus`; `ConsentSource` **+ `checkout`**. `SOFT_DELETE_MODELS` gains `BookingWatch` (ADR-0041 rules apply).

**Hand-SQL in the generated migration `*_customer_booking`:**
- `SELECT app_enable_tenant_rls('<table>')` for the 11 new tables (ADR-0010).
- **XC-7:** `booking_no_overlap EXCLUDE USING gist (centre_id WITH =, resource_id WITH =, tstzrange(starts_at, ends_at, '[)') WITH &&) WHERE (status NOT IN ('cancelled', 'expired') AND origin <> 'imported_history' AND deleted_at IS NULL)` (`btree_gist` is enabled). A stale hold still blocks inside the database; every insert path expires the overlapping stale holds first (§5.2).
- **CHECKs:** `booking_window` (`starts_at < ends_at`); `booking_hold` (`status <> 'held' OR hold_expires_at IS NOT NULL`); `booking_cancellation_tier_shape` (`no_show` ⇔ both threshold columns null; else `before_start > 0`; `percent` 0–10 000, `fixed` 0–10 000 000); `centre_settings_ranges` (§2.5); `sales_order_line_amounts` (`quantity > 0`, `unit_price_minor` and `amount_minor` 0–100 000 000 for the four v1 kinds; `discount` may be negative, P3); `sales_order_due_part_amount` (≥ 0).
- **Partial uniques:** `booking_cancellation_policy_one_current (centre_id) WHERE archived_at IS NULL`; `booking_cancellation_tier_one_no_show (centre_id, policy_id) WHERE no_show`; `booking_watch_one_live (centre_id, customer_profile_id, activity_id, date) WHERE deleted_at IS NULL`.
- **Trigger** `booking_imported_history_immutable`: BEFORE UPDATE OR DELETE on `booking` raises when `OLD.origin = 'imported_history'` (ADR-0007).
- **Grants:** `REVOKE UPDATE, DELETE ON booking_event FROM bts_app` (append-only, like the audit log).
- **Backfill:** one `centre_settings` row and one default policy (no tiers, no-show tier 0 %) per existing centre, `ON CONFLICT DO NOTHING`. New centres get both in `PlatformCentresService.create`'s transaction via `defaultBookingRows(centreId)` (`src/booking/rules/default-booking-rules.ts`, exported for that one caller and the seed).
- Risk: additive plus backfill; roll-forward only.
- `api/test/booking/booking-constraints.e2e-spec.ts` asserts each constraint, the trigger and the grant by name with one violating statement; `tenancy-invariants.e2e-spec.ts` passes unchanged.

### ERD fragments (`api-dev` lands them with the schema, T1)

Diagram 3 relations and entity blocks replace the approved ones for these entities (BenefitProvider, BenefitCoverage, BenefitCardUse, Attendance unchanged):

```mermaid
  CancellationPolicy ||--|{ CancellationTier : "has tiers"
  CancellationPolicy |o--o| CancellationPolicy : supersedes
  CancellationPolicy ||--o{ Booking : governs
  Booking ||--|{ BookingParticipant : "is attended by"
  Booking ||--o{ BookingEvent : "has history"

  CancellationPolicy {
    uuid id PK
    uuid centreId FK
    uuid supersedesId FK "nullable"
    RefundTarget refundTarget "original_method only with payments"
    timestamptz archivedAt "one non-archived per centre"
  }
  CancellationTier {
    int id PK
    uuid centreId FK
    uuid policyId FK
    int beforeStart "null for the no-show tier"
    TimeUnit beforeStartUnit "null for the no-show tier"
    FeeKind feeKind
    int feeValue "bp or minor"
    bool noShow "exactly one per policy"
  }
  Booking {
    uuid id PK
    uuid centreId FK
    uuid resourceId FK
    uuid activityId FK
    uuid orderId FK
    uuid bookerProfileId FK "booker and payer"
    uuid cancellationPolicyId FK "version at hold time"
    uuid createdByStaffId FK "nullable"
    BookingStatus status
    BookingSource source
    BookingOrigin origin "imported_history is immutable and outside XC-7"
    timestamptz startsAt
    timestamptz endsAt "XC-7 exclusion over the range"
    timestamptz holdExpiresAt "set while held"
    bool payLater
    string qrToken "UK per centre"
    jsonb pricingTrace
    int version
  }
  BookingParticipant {
    int id PK
    uuid centreId FK
    uuid bookingId FK
    uuid personId FK "UK with bookingId"
  }
  BookingEvent {
    bigint id PK
    uuid centreId FK
    uuid bookingId FK
    uuid actorAccountId FK "nullable"
    BookingEventKind kind
    BookingStatus fromStatus
    BookingStatus toStatus
    ActorKind actorKind
    bool limitStrike "late cancel or no-show (BKG-7)"
    jsonb details
  }
  BookingWatch {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK
    uuid activityId FK
    date day "one live watch per profile, activity, day"
    WatchPart part
    timestamptz notifiedAt
  }
```

Diagram 4: `Order`, `OrderLine`, `OrderDuePart` replace the approved blocks (relations unchanged; the ledger, payment and billing entities stay approved and pending):

```mermaid
  Order {
    uuid id PK
    uuid centreId FK
    uuid customerProfileId FK "payer"
    uuid createdByStaffId FK "nullable"
    OrderStatus status
    Currency currency
  }
  OrderLine {
    int id PK
    uuid centreId FK
    uuid orderId FK
    uuid bookingId FK "nullable"
    uuid addOnId FK "nullable"
    uuid productId FK "nullable, pending: passes (P3)"
    uuid priceListId FK "nullable"
    uuid priceRowId FK "nullable"
    uuid customerGroupId FK "nullable"
    uuid discountRuleId FK "nullable, pending: passes (VOU-2)"
    OrderLineKind kind "imported = source amount, label and VAT as-is"
    string label "the quoted name of a surcharge or add-on"
    int quantity
    int unitPriceMinor
    int amountMinor
    int vatRateBp
  }
  OrderDuePart {
    uuid id PK
    uuid centreId FK
    uuid orderId FK
    int seq "UK with orderId"
    DuePartPurpose purpose
    int amountMinor
    timestamptz dueAt
  }
```

Diagram 1: `CentreSettings` keeps its approved block with notes: `holdMinutes "default 15"`, `lateCancelLimitCount "0 = off"`, `lateCancelPeriodDays`, `lateCancelDepositMinor`; `checkInMode`, `selfCheckInEnabled` "pending: check-in"; `reminderLeadHours` "pending: notifications"; `creditExpiryMonths`, `creditPayoutAllowed` "pending: credit"; `anonymiseAfterMonths` "pending: customer-data-gdpr"; `defaultRefundTarget` removed. `NotificationOutbox` unchanged (`dedupeKey` "UK per centre"). `CustomerProfile`: `blockedByStaffId`, `blockedAt`, `blockReason` "pending: customers (CUS-7)". Diagram 2: `Activity.payLaterAllowed` and `CustomerGroup.payLaterAllowed` lose "pending"; `Activity.cancellationPolicyId` "pending: per-activity policies (not v1)"; `paymentMethods` "pending: payments (BKG-3)".

**Entities rows** (replace or add):
- `CentreSettings` | `centre_settings` | 1:1 with the centre: the current booking rules (hold time, repeat late-canceller count, period, deposit); later cards add their columns. Live values, audited, never versioned. | BKG-4, BKG-7, XC-12
- `CancellationPolicy` | `booking_cancellation_policy` | The centre's fee tiers and refund target as a version; every change inserts a new version and archives the previous one; a booking keeps the version it was held under. | BKG-6, XC-25, XC-26
- `CancellationTier` | `booking_cancellation_tier` | A fee tier: before-start threshold in any unit, percent or fixed fee; exactly one no-show tier per policy. | BKG-6, BKG-9, XC-25
- `Booking` | `booking` | (approved text) + "A held row past its expiry counts as expired for every reader; insert paths expire overlapping stale holds before writing." | BKG-1–11, BKG-13, XC-7, XC-12, PRC-7, CHK-1, XC-27
- `BookingEvent` | `booking_event` | Append-only history of status changes, released holds, moves, fee waivers and lifted limits, with who and when; `limitStrike` marks late cancellations and no-shows counted by BKG-7. | BKG-10, BKG-7, BKG-8, BKG-9
- `BookingWatch` | `booking_watch` | A signed-in customer's watch on a sold-out day or part of it (afternoon, evening); one live watch per profile, activity and day; dead once the day passes. | BKG-16
- `OrderLine` | `sales_order_line` | (approved text) + "Replaced only while the booking is held; immutable from confirmation." | PRC-5–8, BKG-6, BKG-8, BKG-13
- `OrderDuePart` | `sales_order_due_part` | An instalment of an order: purpose (charge or fee), amount and due time. A pay-later charge falls due at the booking's end; a fee is due at once. Outstanding = amount − settlement allocated to it (ledger, P2). | XC-25, BKG-5, BKG-13

**Design choices to append** (numbers continue after pricing's; renumber at landing if pricing adds more):
43. **Holds expire lazily and by a sweep.** Readers treat a held row past `holdExpiresAt` as expired; insert paths expire overlapping stale holds in their transaction; a cron sweep writes the status, the event and the e-mails. Alternative: a constraint predicate on `now()` (impossible: not immutable), or the sweep alone. Why: correctness never depends on a scheduler, and hosting has no cron yet.
44. **Lines and due parts are a draft while the booking is held.** Alternative: freeze at hold. Why: add-ons are chosen on the checkout page, after the hold.
45. **`OrderDuePart` has a uuid key and a `purpose`.** Alternative: the approved `int` key, no purpose. Why: ledger entries and payments will reference it (Choice 41), and the interim debt rule counts fee parts only.
46. **The refund target lives on the cancellation policy only**; `CentreSettings.defaultRefundTarget` is dropped. Why: one place, versioned with the fees it belongs to.
47. **`BookingEvent.limitStrike` and kind `hold_released`.** Alternative: re-derive strikes from fees and policies; filter released holds by `details`. Why: a strike is a fact at the time it happens (XC-26), and both are indexable columns.
48. **A watch stores a named part of the day**, not a free time range. Alternative: the approved `fromTime` / `toTime`. Why: the mockup offers three fixed parts; minutes would invite ranges nobody can pick.
49. **The QR token is unique per centre**, not globally. Why: a single-centre restore (XC-6) must not collide with rows of another database; check-in always knows the centre.
50. **One centre-wide cancellation policy in v1.** Alternative: `Activity.cancellationPolicyId` now. Why: not drawn; the column stays pending (Choice 33).

Seed counts in `api/prisma/seed/index.ts` gain the new tables.

## 4. API contract

Module `api/src/booking/` (`booking.module.ts` in `src/app.module.ts`; imports `AuditModule`, `AuthModule`, `CatalogueModule`, `PricingModule`, `SalesModule`, `CustomerModule` (for `ConsentService`, now exported), `LoggingModule`, `TenancyModule`). `src/booking/config.ts`: tags `BOOKING_AVAILABILITY_TAG`, `BOOKINGS_TAG`, `MY_BOOKINGS_TAG`, `BOOKING_WATCHES_TAG`, `BOOKING_RULES_TAG`; paths `BOOKING_PATH = 'booking'`, `BOOKINGS_PATH = 'bookings'`, `MY_BOOKINGS_PATH = 'me/bookings'`, and the sub-path and param constants used below. Module `api/src/sales/` (`sales.module.ts`): `OrdersService` and the settlement port (§7).

**Access.** Public booking reads use the new **`Access.optionalSignIn()`** (ADR draft C): no `Authorization` header → guest; a valid token → the caller (a profile at this centre prices with its groups); an invalid or expired token → 401 (never a silent downgrade). Centre scope `required`; suspended → 503 (ADR-0033). Customer actions `Access.signedIn()` and always resolve the caller's own profile (none → 409 `PROFILE_NOT_FOUND`, which the web answers with onboarding). Rules: class `Access.staff(RECEPTION)`, `PUT` overrides `CENTRE_ADMIN`. No `@Public()` route.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /booking/activities` | optional | — | 200 `BookingActivityDto[]` (≤ 30, the catalogue limit) |
| `GET /booking/days` | optional | `activityId, from, to` (≤ 31 days) | 200 `BookingDaysDto` |
| `GET /booking/day` | optional | `activityId, date, surface?` | 200 `BookingDayDto` |
| `GET /booking/slots` | optional | `activityId, date, minutes, surface?` | 200 `BookingSlotsDto` |
| `POST /booking/price` | optional | `BookingPriceRequestDto` | 200 `BookingPriceDto` |
| `PUT /booking/watches` | signedIn | `SaveWatchDto` | 200 `WatchDto` (upsert by activity + date) |
| `DELETE /booking/watches/:watchId` | signedIn | — | 204 (idempotent) |
| `POST /bookings` | signedIn | `CreateHoldDto` | 201 `HeldBookingDto` |
| `POST /bookings/:bookingId/confirm` | signedIn | `ConfirmBookingDto` | 200 `MyBookingDto` |
| `DELETE /bookings/:bookingId/hold` | signedIn | — | 204 (idempotent; a confirmed booking → 409 `BOOKING_NOT_HELD`) |
| `GET /me/bookings` | signedIn | `PaginatedQuery & { scope: upcoming \| past }` | 200 `MyBookingPage` (upcoming by start ascending, past descending) |
| `GET /me/bookings/:bookingId` | signedIn | — | 200 `MyBookingDto` |
| `POST /me/bookings/:bookingId/cancel` | signedIn | `{ expectedFeeMinor: int }` | 200 `MyBookingDto` |
| `GET /me/bookings/:bookingId/calendar.ics` | signedIn | — | 200 `text/calendar; charset=utf-8`, `Content-Disposition: attachment; filename="booking.ics"` |
| `GET /booking/rules` | reception | — | 200 `BookingRulesDto` |
| `PUT /booking/rules` | centre_admin | `SaveBookingRulesDto` | 200 `BookingRulesDto` |

`PATCH /me/profile` (customer module) accepts `preferredPickMode: calendar | time_slots | null`; `MyProfileDto` returns it.

**DTOs** (whitelisted, `forbidNonWhitelisted`; dates `IsLocalDate`; instants ISO with offset; minutes integers; no client price is ever accepted, XC-8):
- **`BookingActivityDto`** `{ id, name, slotMinutes, offeredMinutes, defaultMinutes (60 if offered, else the shortest), defaultPickMode, calendarModeEnabled, timeSlotsModeEnabled, horizonDays, resourceCount, surfaces: CourtSurface[] (distinct, display order), today: { state: DayState, freeCount } }`. Live activities with ≥ 1 live resource, by `sortOrder`.
- **`DayState`** = `free | sold_out | closed | past | beyond_horizon`.
- **`BookingDaysDto`** `{ activityId, minutes, days: { date, state, freeCount }[] }`. 400 `INVALID_TIME_WINDOW` beyond 31 days.
- **`BookingDayDto`** `{ activityId, date, state, slotMinutes, span: { startMinute, endMinute } | null, nowMinute: int | null (today only), resources: DayResourceDto[], alternatives: AlternativesDto | null, me: DayMeDto | null }`.
  - `DayResourceDto { id, name, surface, indoor, floodlights, runs: { kind: free | booked | past | closed, startMinute, endMinute }[], freeSlots: { startMinute, startsAt, priceMinor: int | null }[] }`. `priceMinor` is the quote of that one slot (court time plus matching surcharges, no add-ons) for the caller's groups; null when unpriced. Runs are maximal stretches of one kind inside `span`.
  - `AlternativesDto { nearest: { date, startMinute, startsAt, minutes, resourceId, resourceName, priceMinor: int | null }[], otherActivities: { activityId, name, freeCount, firstStartMinutes: int[] }[] }`.
  - `DayMeDto { watch: WatchDto | null, blocked: { reason: debt | limit, owedMinor: int | null, strikes: int | null, depositMinor: int | null } | null }` (null for guests and for callers without a profile).
- **`BookingSlotsDto`** `{ activityId, date, minutes, state, columns: 4, rows: { chips: { startMinute, endMinute, state: free | taken | none, startsAt: string | null, resourceIds: uuid[] }[] }[], resources: { id, name, surface, indoor }[], alternatives, me }`. `minutes ∉ offeredMinutes` → 400 `INVALID_BOOKING_LENGTHS`.
- **`BookingPriceRequestDto`** `{ activityId, resourceId, startsAt, minutes, addOns: { addOnId, quantity 1–20 }[] (≤ 30, distinct, online-enabled) }`.
- **`BookingPriceDto`** `{ currency, totalMinor, lines: BookingLineDto[], vat: { rateBp, grossMinor, vatMinor }[], fingerprint, checkout: { remainderMethods: RemainderMethod[], payLaterReason: activity | group | trusted | null } | null }` (`checkout` null for guests and profile-less callers). Errors as the pricing quote: 400 `INVALID_BOOKING_LENGTHS`, `RESOURCE_NOT_FOR_ACTIVITY`, `ADD_ON_NOT_OFFERED`; 404 foreign ids; 409 `CATALOGUE_ITEM_ARCHIVED`, `PRICE_UNAVAILABLE`. It never checks availability.
- **`BookingLineDto`** `{ kind: court_time | surcharge | add_on | cancellation_fee | no_show_fee, label: string | null, addOnId: uuid | null, quantity, unitPriceMinor, amountMinor, vatRateBp, startsAt: string | null, endsAt: string | null }` (court-time lines carry their window; the web labels them "Kurt 2 · 60 min").
- **`RemainderMethod`** = `pay_later` (v1). Payments adds `gateway` (additive enum value).
- **`CreateHoldDto`** `{ activityId, resourceId, startsAt, minutes }`.
- **`HeldBookingDto`** `{ id, status: held, activity: { id, name }, resource: { id, name, surface, indoor }, date, startMinute, endMinute, startsAt, endsAt, minutes, holdExpiresAt, serverNow, price: BookingPriceDto, addOns: { addOnId, name, unit, priceMinor }[] (online-enabled, live, this activity), termsConsent: { version: int } | null }`. `termsConsent` set when the caller's latest terms consent is older than `CentreSite.termsVersion`.
- **`ConfirmBookingDto`** `{ remainder: RemainderMethod, addOns: { addOnId, quantity }[], expectedFingerprint: string (64 hex), acceptTermsVersion: int | null }`. Later cards add an optional `tenders` array (credit, pass, voucher, benefit card) applied before the remainder (additive).
- **`MyBookingDto`** `{ id, status (effective), activity, resource, date, startMinute, endMinute, startsAt, endsAt, minutes, participants: { firstName, lastName }[], lines: BookingLineDto[], totalMinor, payment: { state: paid | partly_paid | unpaid, payLater, settledMinor, outstandingMinor }, fee: { amountMinor, outstandingMinor } | null, qrToken: string | null, cancellation: CancellationPreviewDto | null, emailQueued: boolean }`. `emailQueued` = a `booking_confirmed` outbox row exists (drives "Potvrzení jsme poslali na …").
- **`CancellationPreviewDto`** `{ allowed, reason: started | not_active | refund_unavailable | null, tiers: { beforeStartMinutes, feeKind, feeValue, current }[], noShow: { feeKind, feeValue }, feeMinor, refundMinor, refundTarget, becomesDebt: boolean, freeUntil: string | null }`. `beforeStartMinutes` normalises the unit for display; `freeUntil` = start − the largest threshold (null without tiers); `becomesDebt` = unpaid and `feeMinor > 0`. Present for active bookings; null for others.
- **`MyBookingSummaryDto`** (page item): `id, status, activity, resource, date, startMinute, endMinute, totalMinor, payment.state, payLater, fee` (no QR, no lines).
- **`SaveWatchDto`** `{ activityId, date, part: WatchPart }`; **`WatchDto`** `{ id, activityId, date, part, notifiedAt: string | null }`.
- **`BookingRulesDto`** `{ currency, holdMinutes, payLater: { activityIds, groupIds, trustedProfileCount }, cancellation: { policyId, refundTarget, refundTargets: RefundTarget[] (selectable now: [credit]), tiers: TierDto[], noShow: { feeKind, feeValue } }, lateCancel: { count, periodDays, depositMinor } }`; `TierDto { beforeStart, unit: TimeUnit, feeKind, feeValue }`, sorted by threshold descending (the mockup's order).
- **`SaveBookingRulesDto`** = the same minus `currency`, `policyId`, `trustedProfileCount`, `refundTargets`. Validation: `holdMinutes` 5–60; ≤ 10 tiers, thresholds > 0 and distinct after normalisation (400 `INVALID_CANCELLATION_TIERS`); percent 0–10 000, fixed 0–10 000 000; `lateCancel` as §2.5; `activityIds` / `groupIds` distinct, ≤ 50, live and own (404 foreign/unknown, 409 `CATALOGUE_ITEM_ARCHIVED` / `CUSTOMER_GROUP_ARCHIVED`); `original_method` → 409 `REFUND_TARGET_UNAVAILABLE`.

**Positional details** (ADR-0014 `details`, strings): `BOOKING_BLOCKED_DEBT [owedMinor]`; `BOOKING_BLOCKED_LIMIT [strikes, depositMinor]`; `PRICE_CHANGED [totalMinor, fingerprint]` (the new quote, so the web shows it without a second call); `FEE_CHANGED [feeMinor]`; `PRICE_UNAVAILABLE [reason, date, minute]` (pricing's).

**New `ErrorCode` values** (T1; cs + en copy owned by the web tasks): `SLOT_UNAVAILABLE` (not bookable for the customer: past, beyond horizon, closed), `SLOT_TAKEN` (an active booking overlaps; pre-check or 23P01), `HOLD_EXPIRED`, `BOOKING_NOT_HELD`, `PRICE_CHANGED`, `ONLINE_PAYMENT_UNAVAILABLE`, `PAYMENT_METHOD_UNAVAILABLE`, `BOOKING_BLOCKED_DEBT`, `BOOKING_BLOCKED_LIMIT`, `TERMS_CONSENT_REQUIRED`, `CANCELLATION_NOT_ALLOWED`, `FEE_CHANGED`, `REFUND_UNAVAILABLE`, `REFUND_TARGET_UNAVAILABLE`, `INVALID_CANCELLATION_TIERS`, `WATCH_NOT_NEEDED`, `WATCH_LIMIT_REACHED`. Reused: `PROFILE_NOT_FOUND`, `INVALID_BOOKING_LENGTHS`, `RESOURCE_NOT_FOR_ACTIVITY`, `ADD_ON_NOT_OFFERED`, `PRICE_UNAVAILABLE`, `CATALOGUE_ITEM_ARCHIVED`, `CUSTOMER_GROUP_ARCHIVED`, `INVALID_TIME_WINDOW`, `NOT_FOUND`.

**Mappers:** `BookingAvailabilityMapper` (day, slots, days, activities), `BookingsMapper.toHeld(row, extra: { quote, addOns, termsConsent, serverNow })`, `MyBookingsMapper.toDto(row & { order lines, participants }, extra: { settled, fee, preview, emailQueued, now })` / `toSummary`, `WatchesMapper`, `BookingRulesMapper`. No mapper touches the database; `effectiveStatus` is applied in the mappers.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`.

## 5. Business rules per service

### 5.1 Reads (`BookingAvailabilityService`, T2)
- One request = one `AvailabilityService.resolve(tx, { audience: customer, activityId, from, to, now })` (ADR-0039) + one bookings query (`resourceId in`, overlapping the window, status not cancelled/expired, `origin <> imported_history`, `deletedAt: null`, selecting `status, holdExpiresAt, startsAt, endsAt, resourceId`) → `free-time.ts`. `surface` filters resources after the resolve.
- Prices: new **`PricingQuoteService.priceSlots(input)`** (T2 in `src/pricing/quotes/`): `{ activityId, date, resources: { id, slotStarts: Date[] }[], customerProfileId | null }` → `Map<resourceId, Map<startsAtIso, priceMinor | null>>`; one config load per call (lists, groups, memberships, holidays once; resource attributes per resource) and one `quote()` per slot. `customerProfileId` = the caller's profile (optional sign-in) or null.
- Alternatives: on `sold_out` only; nearest = one more resolve over [today, horizon end] (≤ 31 days, the window bound) for the activity; other activities = one resolve per other live activity for the date (≤ 29, only on sold-out days).
- `GET /booking/activities` resolves today per activity (one resolve each) for `today`; the public home and the picker share it (NFR-3: budget ≤ 2 s on 4G; T2 measures the seeded jih at p95 with 20 sequential calls and records it).

### 5.2 Holds and confirmation (`BookingsService`, `HoldExpiryService`, T3)
**`POST /bookings`**, in the request transaction:
1. Own profile (409 `PROFILE_NOT_FOUND`); eligibility (§2.7).
2. Activity live, resource live and serving it (404 / 409 `CATALOGUE_ITEM_ARCHIVED` / 400 `RESOURCE_NOT_FOR_ACTIVITY`); `minutes ∈ offeredMinutes`, start on the grid (400 `INVALID_BOOKING_LENGTHS`).
3. The window lies inside the resource's customer `bookable` time on its date (`resolve` for that resource and date; else 409 `SLOT_UNAVAILABLE`). A window crossing local midnight is refused the same way (online lengths never need it).
4. Pay later allowed (§2.6), else 409 `ONLINE_PAYMENT_UNAVAILABLE` (v1: the only remainder method).
5. `HoldExpiryService.expireStale(tx, { resourceId, startsAt, endsAt }, now)` (expires overlapping stale holds: status, event, outbox `booking_expired`; no watch e-mail).
6. Release the caller's other live holds (status `expired`, event `hold_released`, order `cancelled`; no e-mail).
7. Pre-check overlap among active bookings → 409 `SLOT_TAKEN`.
8. Quote (`PricingQuoteService.quote`, the caller's profile, no add-ons; 409 `PRICE_UNAVAILABLE` passes through).
9. Write: `OrdersService.createDraft(tx, { payer, currency, lines: fromQuote(quote, bookingId), part: charge/total/holdExpiresAt })`; booking (`held`, `holdExpiresAt = now + holdMinutes`, policy = the current version, `pricingTrace`, `qrToken`); participant (self person); event `created` (actor customer).
10. The insert's P2039/23P01 → 409 `SLOT_TAKEN`, mapped **by the model written** (`rethrowBookingOverlap`, ADR-0042 pattern; constraint name only as a cross-check).

**`POST /bookings/:id/confirm`:** own held booking (others' / foreign → 404; not held → 409 `BOOKING_NOT_HELD`; stale → 409 `HOLD_EXPIRED`); eligibility again; `remainder` must be among the booking's remainder methods (409 `PAYMENT_METHOD_UNAVAILABLE`); terms: if a newer `termsVersion` exists, `acceptTermsVersion` must equal it (else 409 `TERMS_CONSENT_REQUIRED`) and `ConsentService.recordTerms(profile, version, source checkout)` writes it; re-quote with the add-ons (online only) and compare `fingerprint` (≠ → 409 `PRICE_CHANGED` with the new total and fingerprint); replace lines and the due part (`dueAt = endsAt`); booking `confirmed_unpaid`, `payLater = true`, `holdExpiresAt = null`, `version + 1` with the check in `where` (P2025 → catch and 409 `BOOKING_NOT_HELD`, never the global 404); event `status_changed`; outbox `booking_confirmed` (dedupe `booking_confirmed:<id>`); `SETTLEMENT.bookingConfirmed(tx, …)` (§7.1).

**`DELETE /bookings/:id/hold`:** own booking; held (or stale) → `expired` + `hold_released` event, order `cancelled`; already expired → 204; confirmed → 409 `BOOKING_NOT_HELD`.

**Sweep:** `src/booking/cron/booking-holds-expire.task.ts` (`BookingHoldsExpireTask`) run by `src/cron/booking-holds-expire.ts` through `runTask(BookingCronModule, BookingHoldsExpireTask)` (ADR draft F). It lists centres (`centre` is readable by `bts_app`, ADR-0010), skips suspended ones, and per centre loops `TenantDb.run(centreId, tx => HoldExpiryService.expireBatch(tx, now, 200))` until a batch returns fewer than 200: each stale hold → `expired` (event `status_changed`, actor `system`), order `cancelled`, outbox `booking_expired` (dedupe `booking_expired:<id>`), watch rows (§2.8). Idempotent: the update's `where` repeats `status = held AND holdExpiresAt ≤ now`. Schedule: every minute (`* * * * *`); the deployment entry joins the hosting open question with the other cron jobs. Dev: `node -r ts-node/register -r dotenv/config src/cron/booking-holds-expire.ts`.

`HoldExpiryService` is a plain injectable that takes `tx` arguments and depends on nothing but pure helpers (`outbox/outbox.ts`, `watches/watch-notify.ts`), so `BookingModule` and `BookingCronModule` both provide it. `BookingCronModule` imports `clsRootModule({ mountMiddleware: false })`, `PrismaModule`, `AppConfigModule`, `LoggingModule`, `TenancyModule` (as `PlatformCronModule` does) and provides `HoldExpiryService` and `BookingHoldsExpireTask`; `test/booking/hold-expiry.e2e-spec.ts` boots it, not `AppModule`.

### 5.3 My bookings and cancellation (`MyBookingsService`, `CancellationService`, T5)
- Every by-id read is `findFirst({ where: { id, bookerProfileId: ownProfileId } })` → null → 404 (XC-3; another customer's booking is as unknown as a made-up id).
- Cancel: own, active, confirmed (`held` → 409 `CANCELLATION_NOT_ALLOWED` `not_active`; started → `started`); compute the fee with the booking's own policy version at `now`; `expectedFeeMinor ≠ fee` → 409 `FEE_CHANGED` with the current fee (the sheet refreshes; the shown fee is the charged fee). Then:
  - settled = `SETTLEMENT.settled(orderId)`; refund = `max(0, settled − fee)`; refund > 0 → `SETTLEMENT.refund(tx, { orderId, amountMinor: refund, target })`, `unsupported` → 409 `REFUND_UNAVAILABLE` (v1: seeded paid bookings).
  - fee > 0: add a `cancellation_fee` line (label null, quantity 1); when `fee − min(fee, settled) > 0`, add a `fee` due part for that remainder, `dueAt = now` (BKG-13 debt).
  - booking `cancelled` (version check → 409 on a race), order `cancelled` when fee = 0; event `status_changed` with `limitStrike = fee > 0`, `details { feeMinor, refundMinor, tierBeforeStartMinutes }`; outbox `booking_cancelled`; watch rows; `SETTLEMENT.bookingCancelled(tx, …)`.
- `.ics` (`me/ics.ts`, pure): one `VEVENT`, `UID <bookingId>@<centre slug>`, `DTSTAMP`, `DTSTART`/`DTEND` in UTC, `SUMMARY "<activity> · <resource>"`, `LOCATION` = the centre's address lines (centre data, RFC 5545 escaped), no QR token, no personal data; only for upcoming active bookings (else 404).

### 5.4 Watches (`WatchesService`, T5) and closure impact (T5)
- `PUT` upserts the live watch (part changes in place); `DELETE` soft-deletes (`.softDelete()`, ADR-0041).
- **`BookingClosureImpact`** (`src/booking/closure-impact/booking-closure-impact.ts`) implements the port exactly as `closure-impact.port.ts` defines "affected" and the outbox contract (kind `resource_closure`, dedupe `resource_closure:<closureId>:<bookingId>`, payload `{ closureId, bookingId }`, recipient = the booker, language = the booker's profile language); counts by one `tstzrange` query per window (`countAffectedMany` in one query with `unnest`); stale holds count as not affected (they are expired). `closureRemoved` writes nothing. It injects nothing (the tx comes as an argument) and imports only pure helpers; `closure-impact.module.ts` swaps `useClass` to it, importing its class file only (ADR-0038). The catalogue `closure-impact.e2e-spec.ts` gains the non-zero cases.

### 5.5 Rules (`BookingRulesService`, T4)
- `ConfigScope.lock()` first (shared configuration lock; activities and groups are written here).
- Writes only what changed: `CentreSettings` fields; `Activity.payLaterAllowed` / `CustomerGroup.payLaterAllowed` (set for the listed ids, cleared for the rest); a new policy version when tiers, no-show or target changed (insert new with tiers, archive the current; the partial unique backs the race → 409 `CONFLICT` mapped by model).
- Audit (ADR-0028): `CentreSettings` (changed fields), `CancellationPolicy` (create with tiers; archive of the predecessor), `Activity` / `CustomerGroup` (`payLaterAllowed`); none for a no-op.

## 6. Concurrency, tenancy, audit

- **XC-7:** the exclusion constraint is the guarantee; the pre-check is a courtesy. Proven on real PostgreSQL in `api/test/pg/booking-concurrency.e2e-spec.ts` (jest-e2e-pg): 10 parallel `POST /bookings` for one slot by 10 profiles → exactly one 201 and nine 409 `SLOT_TAKEN`; two overlapping (not equal) windows in parallel → one 201; a stale hold under a new hold → 201 and the stale one `expired`. PGlite (one connection) only asserts the mapping.
- **Optimistic version** on confirm, cancel and the sweep's update: the loser of a race gets 409, never 404.
- **No hard locks** on bookings. Rules writes take `ConfigScope.lock()`.
- **Tenancy:** all 11 tables forced-RLS, composite FKs; the cron task sets the centre per `TenantDb.run`; `NotificationOutbox` rows carry their centre. Foreign ids in bodies (`activityId`, `resourceId`, `addOnId`, ids in rules) and paths → 404.
- **Audit:** configuration through `AuditService` (§5.5). Bookings are audited by `BookingEvent` (who, when, from → to), append-only by grant. No personal data in events, outbox payloads, the trace or logs; the QR token is never logged (the logging interceptor logs paths, and the token never appears in one).

## 7. Seams for Payments, credit, passes, benefit cards

### 7.1 Settlement (`src/sales/settlement/settlement.port.ts`, ADR draft B)
```ts
export const SETTLEMENT = Symbol('SETTLEMENT')
export interface Settlement {
  /** Minor units settled per order (payments, credit, passes, vouchers, benefit cards). */
  settled(tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, number>>
  /** Σ outstanding due parts past their due time of the profile's orders (BKG-13 debt). */
  owedPastDue(tx: TenantTx, profileId: string, now: Date): Promise<number>
  /** The customer's credit balance (BKG-7 deposit). */
  creditBalance(tx: TenantTx, profileId: string): Promise<number>
  /** Returns the amount to the target; 'unsupported' when the target cannot be served yet. */
  refund(tx: TenantTx, req: { orderId: string; amountMinor: number; target: RefundTarget }): Promise<'done' | 'unsupported'>
  /** Hooks in the booking's transaction: the ledger binding posts here. */
  bookingConfirmed(tx: TenantTx, e: { orderId: string; totalMinor: number }): Promise<void>
  bookingCancelled(tx: TenantTx, e: { orderId: string; feeMinor: number; refundMinor: number; feeDuePartId: string | null }): Promise<void>
}
```
- `SettlementModule` (global) binds `InterimSettlement` (`interim-settlement.ts`) until the ledger lands; the ledger card swaps `useClass` in that one file.
- **Interim semantics (v1):** `settled(order)` = Σ the booking's `court_time`, `surcharge` and `add_on` lines when the booking ever reached `confirmed_paid` (a `BookingEvent.toStatus`), else 0 — only the seed reaches it before P2; `owedPastDue` = Σ `fee` due parts with `dueAt ≤ now` minus `settled`, ≥ 0; `creditBalance` = 0; `refund` = `'unsupported'` for any amount > 0; hooks do nothing. The interim class reads booking tables through Prisma only (depcruise `sales-not-to-booking`).
- **Posting contract for the ledger binding** (binding for that card, ADR-0005): `bookingConfirmed` → `order_charge` Dr order / Cr revenue (total). Settlements credit the order account allocated to a due part. `bookingCancelled` → write the booking's charge parts down by their outstanding (Dr revenue / Cr order), charge the fee to the fee part, and post the refund to its target. `owedPastDue` counts every outstanding due part past due (charge parts included, ERD Choice 5). Expired holds post nothing.

### 7.2 Tenders and remainder methods
- `BookingCheckoutService.remainderMethods(ctx)` returns `[pay_later]` when allowed (§2.6), else `[]`. Payments adds `gateway` (always available once a gateway account exists): the confirm with `remainder = gateway` keeps the booking `held`, returns a payment start through its own route, and the settlement moves it to `confirmed_paid`; Payments may extend `holdExpiresAt` while a payment is pending.
- Credit, passes, vouchers and benefit cards add `tenders?: TenderDto[]` to `ConfirmBookingDto` and an option list to `HeldBookingDto`; each tender settles part of the total and never changes a price (pricing design §6.6). A benefit-card booking becomes pay-later by nature through `payLaterReason: benefit_card` [benefit-cards].
- Nothing in v1 code branches on a method that does not exist; the seams are the port, the enum and the optional array.

## 8. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)

| Rule | From | To (forbidden) |
|---|---|---|
| `booking-free-time-pure` | `^src/booking/availability/(free-time\|slot-grid\|alternatives)\.ts$`, `^src/booking/(cancellation/cancellation-fee\|bookings/booking-status\|me/ics\|watches/watch-part)\.ts$` | `^(src/(?!booking/(availability/(free-time\|slot-grid\|alternatives)\|bookings/booking-status\|cancellation/cancellation-fee\|watches/watch-part)\.ts$\|catalogue/availability/(availability\.types\|local-time)\.ts$\|pricing/engine/(money\|pricing\.types)\.ts$)\|generated\|node_modules/@nestjs\|node_modules/@prisma)` |
| `booking-public-surface` | `^src/(?!booking/\|app\.module\.ts$\|cron/\|catalogue/closures/closure-impact\.module\.ts$\|platform/centres/platform-centres\.service\.ts$)` | `^src/booking/(?!(booking\.module\|closure-impact/booking-closure-impact\|cron/(booking-cron\.module\|booking-holds-expire\.task)\|rules/default-booking-rules)\.ts$)` |
| `sales-public-surface` | `^src/(?!sales/\|app\.module\.ts$)` | `^src/sales/(?!(sales\.module\|orders/orders\.service\|settlement/settlement\.(port\|module))\.ts$)` |
| `sales-not-to-booking` | `^src/sales/` | `^src/booking/` |

The web gets no new rule: features stay apart through `features-not-to-each-other`; shared booking formatting lives in `web/src/utils/bookingFormat.ts`.

## 9. Web (strict)

**Routes** (`web/src/app/routes.ts`): `BOOK_ROUTE = '/book'` (`/book/:activityId?date=&mode=&start=&minutes=&resource=`, the last three restore a selection after sign-in), `CHECKOUT_ROUTE = '/book/checkout/:bookingId'`, `BOOKING_CONFIRMED_ROUTE = '/book/confirmed/:bookingId'`, `MY_BOOKINGS_ROUTE = '/bookings'`, `MY_BOOKING_ROUTE = '/bookings/:bookingId'`, `ADMIN_BOOKING_RULES_ROUTE = '/admin/booking-rules'`. `/book` without an activity opens the last activity of this device, else the first.

**Navigation:** `CustomerLayout` tabs Rezervace (`/book`) and Moje / "Moje rezervace" (`/bookings`, signed in) before Profil, as drawn; Kredit hidden until credit (D4). `StaffLayout` "Pravidla rezervací" after "Skupiny zákazníků" (`RequireStaff minRole="centre_admin"`).

**Shared:** `web/src/utils/bookingFormat.ts` (`formatBookingWhen(date, startMinute, endMinute)` → "Čt 30. 10. · 18:00–19:00", "Dnes · …"; `formatTierThreshold(minutes)` → "24 h", "2 dny"); `web/src/components/QrCode.tsx` (renders `qrToken` as an SVG QR through the `qrcode` package, `aria-label` "Kód pro recepci"); `web/src/utils/downloadFile.ts` (fetch with the bearer, save as blob); `NumberGlide` from pricing (`web/src/components/motion/NumberGlide.tsx`); `AvailabilityDatePicker` and `AppSelect` as built.

**`screen-booking-calendar` / `-timeslots` / `-full-day`** → `web/src/features/booking/`:
- `BookingView.tsx`: header (activity name `t-page`, `ActivitySelect` = `AppSelect`), `DateChips.tsx` (7 days from `/booking/days`: weekday, day, "4 volné" / "plno"; trailing "Jiné datum" opens `AvailabilityDatePicker` fed by `/booking/days` for the shown month, ≤ 31 days per request), `PickModeToggle.tsx` (`SegmentedControl` Kalendář / Časy; hidden when one mode is off; remembered in `localStorage` key `bts-pick-mode` and, signed in, `PATCH /me/profile`), legend.
- `Timeline.tsx` (calendar): rows = courts with attribute icons (`AttrIcon` + tooltip; RES-8), columns = slots of `span`; runs as drawn (`.run.free` outlined band with ticks, `.busy` quiet, `.past` hatched, `closed` drawn as `busy`), the now line, horizontal scroll on phones opening at now; free cells are buttons (≥ 44 px, `aria-label` "Volno 18:30, Kurt 2", title "18:30 · Kurt 2 · 185 Kč / 30 min" from `freeSlots`); tap = start, next tap on the same court extends up to the longest offered length; contiguity and offered lengths checked from `freeSlots` (the api re-checks).
- `SlotGrid.tsx` (time slots): `Délka hry` `SegmentedControl` from `offeredMinutes` (short fixed set), optional "Povrch" `AppSelect` (when `surfaces.length > 1`), chips "9:30 / do 10:30" (free), faint outline (taken), placeholder (none); no prices on chips.
- `SelectionSummary.tsx`: phone dock / desktop "Vaše rezervace" card: "18:00–19:00 · Kurt 2", date, `NumberGlide` price from `POST /booking/price` (debounced 200 ms), "změnit kurt" (`CourtSelect` = `AppSelect` over the chip's `resourceIds`, G7), "Pokračovat" → signed in: `POST /bookings` → checkout; guest: sign-in with the restore params (G1).
- `SoldOutCard.tsx` + `WatchCard.tsx` ("Hlídat uvolnění", parts Celý den / Odpoledne / Večer as chips = short fixed set) + `NearestTimes.tsx` (cards → open that day with the selection) + `OtherActivityCard.tsx`; shown instead of the grid when `state = sold_out`, in both modes.
- Blocked customer: `BlockedCard.tsx` above the grid from `me.blocked` (G12); hold errors map to copy (`errors.<CODE>`), `SLOT_TAKEN` refreshes the day.
- Public home: `web/src/features/public-site/ActivityCards.tsx` ("Squash", "6 kurtů · dnes 2 volné" / "dnes plno" / "dnes zavřeno") above the hours card, linking to `/book/<id>` in the activity's default mode.

**`screen-booking-checkout` / `-confirmed`** → `web/src/features/checkout/`:
- `CheckoutView.tsx`: "Shrnutí a platba", `HoldCountdown.tsx` ("Kurt držíme ještě 14:32" from `holdExpiresAt` and the `serverNow` offset; at 0 → G15), the booking card, `AddOnsList.tsx` (toggle per add-on, quantity stepper 1–20 for per-booking add-ons; re-prices through `/booking/price`), `PaymentMethods.tsx` (v1: one selected card "Na recepci při příchodu", G13), terms consent card (G16), the total with `NumberGlide`, the single filled button "Potvrdit rezervaci" (confirm interaction 5.2/2), `PRICE_CHANGED` banner (G14). Leaving the page (Zpět) calls `DELETE …/hold`.
- `ConfirmedView.tsx`: "Rezervováno", "Potvrzení jsme poslali na <e-mail>" only when `emailQueued`, `QrCode`, "Squash · Kurt 2", when, payment line (pay later variant G18), "Přidat do kalendáře" (`.ics`), "Moje rezervace" (text button; no filled button, as drawn).

**`screen-account-bookings` / `screen-booking-detail`** → `web/src/features/my-bookings/`:
- `MyBookingsView.tsx`: "Moje rezervace", `SegmentedControl` Nadcházející / Proběhlé, `BookingCard.tsx` (when, activity · court, badge: `b-paid` "Zaplaceno", `b-unpaid` "Nezaplaceno · 320 Kč", past statuses G20), paging by "Načíst další" (pageSize 20), empty states G19, skeleton.
- `BookingDetailView.tsx`: as drawn (QR, Hráč, Doplňky, Platba, the tier line "Teď je storno 50 %. Zdarma šlo zrušit do St 29. 10. 18:00." / "Zrušení je teď zdarma, do St 29. 10. 18:00." (G23)), "Přidat do kalendáře", "Zrušit rezervaci" (danger text) → `CancelSheet.tsx` (bottom sheet / dialog: "Rušíte 10 h předem: storno 50 % = 185 Kč", refund line or the debt line (G22), the tier table with "· teď", "Zrušit a vrátit 185 Kč" / "Zrušit rezervaci" / "Zrušit a zapsat poplatek 185 Kč", "Ponechat rezervaci"; `FEE_CHANGED` refreshes (G26)); inactive variants G24, G25.

**`screen-admin-booking-rules`** → `web/src/features/booking-rules/`:
- `BookingRulesView.tsx` (react-hook-form + zod `bookingRules.schema.ts` = `SaveBookingRulesDto`): header "Pravidla rezervací" + caption as drawn, "Uložit změny" (disabled when clean, G31); cards: "Nezaplacená rezervace" (Držet termín během platby, minutes input); "Platba později" (Podle sportu / Podle skupiny rows with "Upravit" → `PayLaterPickerDialog.tsx`, G27; "Důvěryhodní zákazníci · N zákazníků" read-only); "Kam vracet peníze po stornu" (two `SelectableCard`s, original method disabled, G30); "Storno poplatky" (`TierRows.tsx`: "Méně než" hours input + "Poplatek" percent input per row, "Přidat stupeň", delete, the fixed "Nedostavil se" row last, G28) + the note as drawn; "Opakovaná pozdní storna" (count, period days, deposit money input; count 0 → "Vypnuto", G29) + note; the final info line. Check-in card and MultiSport line omitted (D5).

**i18n:** `booking.*`, `checkout.*`, `myBookings.*`, `bookingRules.*`, `errors.<CODE>` in cs and en. **Checklist (strict):** tokens only, `--mui-*` asserted on runs, chips (free / taken / selected), badges and the selected payment card; ≥ 44 px for timeline cells, chips, steppers; loading / empty / error states; timeline rows and chips enter as the load-in map says (row by row, 45 ms, capped at 8), never on re-render; the price glides; reduced motion respected.

### 9.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** Date chips count free start times for the shortest offered length in both modes (the mockup draws "Ne 2 · 5 volných" in calendar mode and "2 volné" in time slots mode for the same day).
- **D2** Checkout payment methods: only "Na recepci při příchodu" before Payments; Google Pay, card, credit, pass, MultiSport and the voucher field are hidden until their cards (copy promises only what the system does). The button reads "Potvrdit rezervaci" (the drawn MultiSport-state label) instead of "Zaplatit 370 Kč".
- **D3** The add-on row "Osvětlení kurtu · v ceně po 17:00 · 0 Kč" is dropped: surcharges are summary lines ("Osvětlení 50 Kč") only when they apply.
- **D4** The "Kredit" tab is hidden until credit.
- **D5** The rules screen omits the "Check-in" card (check-in) and the line "Rezervace s MultiSport kartou se platí na místě vždy." (benefit-cards).
- **D6** The detail's "Zaplaceno kreditem · 370 Kč" reads "Zaplaceno · 370 Kč" until the settlement binding knows the method.
- **D7** The calendar hover reads "<price> / <slot> min" with the activity's slot (Tenis "/ 60 min").
- **D8** The confirmed page shows "Potvrzení jsme poslali na …" only when the confirmation e-mail row was written (always, in v1); the e-mail is sent once notifications ships (§13 risk).

### 9.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before the web tasks)
Picker (before T7):
- **G1** Guest selection: the dock / summary with "Přihlásit se a pokračovat"; the restored selection after sign-in.
- **G2** Calendar selection shorter than the shortest offered length or not an offered length: dock "Vyberte aspoň 60 min", button disabled.
- **G3** Unpriced selection: "Bez ceny", button disabled; hover title without price.
- **G4** Closed day (`state closed`): a calm card "V sobotu 1. 11. je zavřeno" with the nearest free times, in both modes.
- **G5** Date chips and month picker: `past` faded, `beyond_horizon` disabled with the caption "Rezervace jsou otevřené 14 dní dopředu".
- **G6** Time slots first row today with placeholders before now; a day with no taken chip; a 60-minute-slot activity (Tenis) grid.
- **G7** "změnit kurt" open: the free courts at that time with their attribute icons.
- **G8** Watch states: watching ("Hlídáme pátek večer" + "Zrušit hlídání"), a guest tapping "Hlídat uvolnění" (sign-in), the limit reached.
- **G9** Loading skeletons (timeline rows, chip grid, date chips) and the error state.
- **G10** An activity with one mode off (no toggle); a centre with no bookable activity (empty state).
- **G11** Home activity cards "dnes plno" and "dnes zavřeno"; skeleton.
- **G12** Blocked and refused states above the grid / in the dock: debt ("Dlužíte 150 Kč. Online rezervovat můžete po zaplacení na recepci."), repeat late cancels ("Máte 2 pozdní storna za 90 dní. Teď rezervujte na recepci."), prepayment required ("Tuto rezervaci je potřeba zaplatit předem. Online platbu zatím nenabízíme, rezervujte na recepci."), time just taken (toast + refresh), onboarding needed.

Checkout and confirmed (before T8):
- **G13** v1 payment section: the single selected "Na recepci při příchodu" card, "Potvrdit rezervaci", the caption under the button ("Zaplatíte na recepci při příchodu.").
- **G14** Price changed: banner "Cena se mezitím změnila na 400 Kč" with the total updated; confirm again.
- **G15** Hold expired: countdown at 0, the card "Čas na dokončení vypršel" with "Vybrat znovu" back to the picker.
- **G16** Terms re-consent card (as the onboarding consent card) above the button.
- **G17** Add-on rows: selected state, the quantity stepper for a per-booking add-on, an archived add-on gone between hold and confirm (`ADD_ON_NOT_OFFERED` note).
- **G18** Confirmed, pay later: the payment line "Na recepci · 370 Kč".

My bookings and detail (before T9):
- **G19** Empty Nadcházející ("Nemáte žádnou nadcházející rezervaci." + "Rezervovat") and empty Proběhlé.
- **G20** Past cards: Proběhlo, Zrušeno (with "storno 185 Kč" when charged), Nedostavil se, Vypršela; the debt badge "Dluh 150 Kč".
- **G22** Detail of an unpaid booking ("Platba: Na recepci · 370 Kč") and its cancel sheet with the debt line ("Poplatek 185 Kč se zapíše jako dluh. Online rezervace se pozastaví, dokud ho nezaplatíte.").
- **G23** Free cancellation: the tier line and a sheet without a fee; a centre with no tiers (no table).
- **G24** Not cancellable online: started booking; paid booking whose refund is unavailable ("Zaplacenou rezervaci teď zrušíte jen na recepci.").
- **G25** Detail of a cancelled / expired / no-show booking (no QR, no actions, the fee if any).
- **G26** Fee changed while the sheet was open (the sheet refreshed with a short note).

Rules (before T10):
- **G27** "Upravit" dialogs for pay later by sport and by group: a multi-select dropdown (open-ended list, BKG-18) with the chosen items as removable rows.
- **G28** Tier editing: a new empty row, delete, the validation error for a duplicate threshold.
- **G29** The repeat-canceller rule off (count 0 → "Vypnuto", period and deposit disabled).
- **G30** "Původní platební metodou" disabled with the caption "Dostupné po zapnutí online plateb".
- **G31** Save states: dirty, saving, saved toast; the note "Změny poplatků platí pro nové rezervace. Už vytvořené si ponechají své podmínky." (XC-26).

## 10. Seed (`api/prisma/seed/booking.seed.ts`, after pricing in `index.ts`; T6)

Idempotent: fixed ids (`BOOKING_IDS`), instants recomputed from the run's centre-local today (like the Kurt 4 closure). One transaction per centre: first every seeded booking is set `cancelled` (outside the constraint), then each is upserted with its final values; active non-seed bookings overlapping a seeded window are set `cancelled` with event `details.reason = 'seed'` (dev only, so a QE leftover never blocks a rerun). Orders, lines, parts, participants and events are replaced per seeded booking. `D` = centre-local today.

**Keycloak + identities (T1, ADR draft G):** `test-customer-trusted` (Jana Dvořáková, 103), `test-customer-limited` (Tomáš Pokorný, 104), `test-customer-debt` (Petr Dlužník, 105), `test-customer-watch` (Lucie Malá, 106) with fixed subjects, profiles and self persons at jih; plus a desk profile "Martin Krátký" (filler bookings).

**Rules (jih):** hold 15 min; pay later for activities Tenis and Beach volejbal and for groups Členové and VŠ liga (the mockup); Jana trusted; policy: < 24 h 25 %, < 12 h 50 %, < 6 h 75 %, no-show 100 %, target credit; late cancels 2 / 90 days / deposit 1 000 Kč. sever: defaults.

**Bookings (jih):**
- **D+1 Squash:** Kurt 1–5 booked 15:00–22:00 (filler: Martin Krátký, `source desk`, `createdByStaffId` test-reception, `confirmed_unpaid`), Kurt 6 booked 15:00–18:30 and 19:00–22:00 → time slots for 30 min offer 18:30 only; 60 min offers none in 15–22 (BKG-14, BKG-15, BKG-17).
- **D+1 Squash, held 16 min ago:** test-customer-trusted (Jana; pay later by the trusted flag, so the hold is one the app could have made), Kurt 6 18:30–19:00, `holdExpiresAt = now − 1 min` → the slot shows free; the sweep expires it (BKG-4).
- **D+2 Squash sold out 7:00–22:00** on all 6 courts (fillers), including Jana's `confirmed_unpaid` Kurt 2 19:00–20:00; watches on D+2 Squash `evening` by test-customer and test-customer-watch (BKG-16); Badminton D+2 has free times (the other-activity card); D+3 and D+4 Squash have free evening times (nearest).
- **test-customer** (Studenti + Členové): upcoming — D+3 Badminton Kurt 1 10:00–11:00 `confirmed_unpaid` 320 Kč; D+4 Squash Kurt 3 17:00–18:00 `confirmed_paid` at the list price (seeded paid, the BKG-6 preview); D+6 Tenis Kurt 1 16:00–17:00 `confirmed_unpaid`; past — D−2 Squash `completed` (paid), D−3 Squash `completed` (pay later), D−5 Squash `cancelled` 30 h before (free, no strike), D−8 Squash `no_show` (paid; fee taken from the payment, no debt), D−1 Badminton timed-out hold `expired`.
- **test-customer-limited:** two `cancelled` bookings with `limitStrike` at D−20 and D−40, rule 2 / 90 → blocked (BKG-7).
- **test-customer-debt:** D−6 Squash 30 min pay-later `no_show` at 150 Kč (Po–Pá 7–15 300/h; if D−6 is a weekend, D−7 or D−8, the latest weekday) with a `no_show_fee` line 150 and a `fee` due part due at its end → owes 150 → blocked (BKG-13).
- **Closure (RES-7):** two `confirmed_unpaid` bookings under the seeded Squash Kurt 4 closure (next Wednesday 15:00–16:00 and 16:30–17:30; Jana and Martin Krátký) with their `resource_closure` outbox rows (written with `outboxRow`, as `closureSaved` would) → the closure list shows 2; none cancelled.
- **DST (platform-foundation):** Jana — 2027-03-27 10:00–11:00 and 2027-03-28 10:00–11:00 Tenis Kurt 3 (stored `09:00Z` and `08:00Z`), shown as 10:00 both.
- Orders and lines are written with amounts equal to the seeded price lists for the weekday each booking falls on (Squash Po–Pá 7–15 300, 15–22 400, So–Ne 360 per hour; the profile's lowest group price, pricing §6.1); `pricingTrace` null for seeded rows (the snapshot contract applies to rows the engine priced).

**Reassigned seed lines (with reasons):**
- "A customer with 1 200 CZK credit can book despite BKG-7" → credit (the interim balance is 0).
- "200 CZK refunded to credit" → credit; this card proves the preview (fee 200, refund 200, target credit) on the seeded paid booking with a frozen clock in the e2e spec, and `REFUND_UNAVAILABLE` on the real stack.
- "A cancellation e-mails both watchers": the two outbox rows are this card's; delivery is notifications'.
- Pricing's PRC-7 line "a confirmed booking at 300 still shows 300 after the list changes to 350" is QE's flow on Badminton (§11).
- The ledger seed (+1 000 / −250 / −120 = 630 CZK) → the card that lands the ledger.

## 11. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3 ∥ T6. Phase C: T4 ∥ T5. **Gap drawings G1–G31 before phase D.** Phase D: T7 ∥ T8 ∥ T10. Phase E: T9. Phase F: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once"). Pricing's last web screen runs in parallel: no booking task touches `web/src/features/price-lists/`.

**Tokens:** as the pricing design §9 (`tok`, `ctok`, `$ADMIN`, `$REC`, `$CUST`, `J='-H "Host: jih.localhost"'`), plus `TRUST=$(ctok test-customer-trusted); LIM=$(ctok test-customer-limited); DEBT=$(ctok test-customer-debt); WATCH=$(ctok test-customer-watch)`.

**T1 (api-dev): schema, migration, ERD, foundations.**
- Files: `api/prisma/schema.prisma` + migration `*_customer_booking` (§3 hand-SQL, backfill); `docs/erd.md` (fragments, Entities, Enums, Choices 43–50, `Last updated`); `keycloak/realm-export.json` (4 users, ADR draft G); `api/prisma/seed/identities.seed.ts`, `people.ids.ts`; `src/common/dto/error.dto.ts` (17 codes); `src/audit/audit.service.ts` (`CentreSettings`, `CancellationPolicy`); `src/prisma/soft-delete.extension.ts` (`BookingWatch`); `src/auth/authorization/access.decorator.ts`, `access.guard.ts`, `src/auth/authentication/jwt-auth.guard.ts`, `src/auth/route-access.ts` (`Access.optionalSignIn()`, ADR draft C) + `test/auth/route-access-inventory.e2e-spec.ts` (the new kind) + `test/auth/access.e2e-spec.ts` cases (no header → guest; valid → actor; invalid → 401); `src/sales/{sales.module.ts, orders/orders.service.ts, orders/order-lines.ts, settlement/settlement.port.ts, settlement/settlement.module.ts, settlement/interim-settlement.ts}`; `src/booking/{booking.module.ts, config.ts, outbox/outbox.ts, rules/default-booking-rules.ts}`; `src/platform/centres/platform-centres.service.ts`; `src/app.module.ts`; `api/.dependency-cruiser.cjs` (§8); `test/booking/booking-constraints.e2e-spec.ts`; a platform spec case (a created centre has its settings and policy).
- `OrdersService`: `createDraft(tx, { payerProfileId, currency, lines, part })`, `replaceDraft(tx, orderId, { lines, part })` (refuses unless the booking is held), `addFee(tx, orderId, { line, part | null })`, `cancel(tx, orderId)`; `order-lines.ts` (pure): `linesFromQuote(quote, bookingId)` per pricing §6.4.
- Accept: `verify` green; drift check empty; seed twice → identical counts; each constraint rejects as named; the overlap → P2039 shape asserted on PGlite and in `test/pg/real-postgres.e2e-spec.ts`.
- Evidence (psql, real stack): `\d+ booking` shows `booking_no_overlap`; two overlapping `held` inserts → 23P01; the second with status `cancelled` → accepted (then removed); `select count(*) from centre_settings` = centres; `UPDATE booking_event …` as `bts_app` → permission denied; a `bts_app` read without `app.centre_id` → 0 rows; a curl with an expired token on a route marked `optionalSignIn` (the inventory probe) → 401.

**T2 (api-dev; after T1): availability reads and prices.**
- Files: `src/booking/availability/{booking-availability.controller.ts, booking-availability.service.ts, booking-availability.dto.ts, booking-availability.mapper.ts, free-time.ts, slot-grid.ts, alternatives.ts}`, `src/booking/bookings/booking-status.ts`, `src/booking/bookings/eligibility.service.ts` (read part, reused by T3), `src/booking/bookings/pay-later.ts`; `src/pricing/quotes/pricing-quote.service.ts` (`priceSlots`); `test/booking/{free-time.e2e-spec.ts (probe controller, the local-time pattern), booking-availability.e2e-spec.ts}`; `test/pricing/quotes.e2e-spec.ts` (`priceSlots` cases).
- Tests: run kinds incl. closures and seasons; stale holds free; customer horizon and now; DST days (2026-10-25, 2027-03-28) on the grid; free counts; chip grid alignment and trimming; surface filter; alternatives only on sold-out days, ordering and limits; guest vs signed-in prices (Studenti 220 vs Všichni 300); `me.blocked` for debt and limit; 400s.
- Evidence (`$J`): `GET /booking/day?activityId=<squash>&date=<D+1>` as guest → Kurt 6 runs booked / free 18:30–19:00 / booked, `freeSlots[0].priceMinor` 20000 on a weekday (Po–Pá 15–22 at 400/h; 18000 on a weekend); the same with `$CUST` → Členové 16000 (15000 on a weekend); `GET /booking/slots … minutes=30` → one free chip 18:30 with `resourceIds [kurt6]`; `minutes=60` → no free chip in 15–22; `GET /booking/days` for D…D+6 → D+2 `sold_out`; `GET /booking/day` D+2 → `alternatives` with Badminton and 3 nearest; `GET /booking/activities` → Squash `resourceCount 6`; with `$DEBT` → `me.blocked.reason debt, owedMinor 15000`; with `$LIM` → `limit, strikes 2, depositMinor 100000`.

**T3 (api-dev; after T1): holds, confirmation, expiry.**
- Files: `src/booking/bookings/{bookings.controller.ts, bookings.service.ts, bookings.dto.ts, bookings.mapper.ts, bookings.enum.ts, hold-expiry.service.ts, booking-overlap.ts, checkout.service.ts}`, `src/booking/watches/watch-notify.ts`, `src/booking/cron/{booking-cron.module.ts, booking-holds-expire.task.ts}`, `src/cron/booking-holds-expire.ts`; `src/customer/{customer.module.ts (export ConsentService), consent.service.ts (latestTermsVersion, recordTerms)}`; `test/booking/{bookings.e2e-spec.ts, hold-expiry.e2e-spec.ts}`, `test/pg/booking-concurrency.e2e-spec.ts`.
- Tests: every §5.2 step and error; one live hold per profile; stale overlapping hold expired on insert; release idempotent; confirm happy path writes lines, part, event, outbox; `PRICE_CHANGED` (a published superseding list between hold and confirm, frozen clock); add-ons online only; terms re-consent; version race on confirm → 409; the sweep (two centres, batches, idempotent rerun, watch rows); PRC-7 (confirmed lines unchanged after a list change).
- Evidence (`$J`): `POST /booking/price` Squash Kurt 1 D+3 19:00 60 min with `$WATCH` → `checkout.remainderMethods []`; `POST /bookings` the same → 409 `ONLINE_PAYMENT_UNAVAILABLE`; with `$CUST` → 201 `held`, `holdExpiresAt` = now + 15 min; a second `POST /bookings` for the same window with `$TRUST` → 409 `SLOT_TAKEN`; confirm with the fingerprint and `remainder pay_later` → 200 `confirmed_unpaid`; `psql`: one `booking_confirmed` outbox row; the seeded 16-minute hold: `GET /booking/day` shows Kurt 6 18:30 free, then `node … src/cron/booking-holds-expire.ts` → its status `expired`, one `booking_expired` row; `$LIM` and `$DEBT` holds → 409 `BOOKING_BLOCKED_LIMIT` / `_DEBT`; `npm run test:e2e:pg` green with the concurrency spec.

**T4 (api-dev; after T1): booking rules.**
- Files: `src/booking/rules/{booking-rules.controller.ts, booking-rules.service.ts, booking-rules.dto.ts, booking-rules.mapper.ts}`, `test/booking/booking-rules.e2e-spec.ts`; `catalogue-write-lock.e2e-spec.ts` gains the rules write.
- Tests: read; each field change audited once; policy versioning (new version + archived predecessor; an existing booking keeps its version); validation 400s; foreign ids 404; archived ids 409; `REFUND_TARGET_UNAVAILABLE`; no-op → no audit; reception 403 on `PUT`.
- Evidence (`$ADMIN`): `GET /booking/rules` → hold 15, Tenis + Beach, Členové + VŠ liga, `trustedProfileCount 1`, 3 tiers + no-show 100 %, 2 / 90 / 100000; `PUT` with the 12 h tier at 40 % → new `policyId`; psql: the old policy `archived_at` set, the seeded D+4 booking still references the old id; audit rows for `CancellationPolicy`; `PUT` as `$REC` → 403.

**T5 (api-dev; after T3): my bookings, cancellation, watches, closure impact, pick mode.**
- Files: `src/booking/me/{my-bookings.controller.ts, my-bookings.service.ts, my-bookings.dto.ts, my-bookings.mapper.ts, ics.ts}`, `src/booking/cancellation/{cancellation-fee.ts, cancellation.service.ts}`, `src/booking/watches/{watches.controller.ts, watches.service.ts, watches.dto.ts, watches.mapper.ts, watch-part.ts}`, `src/booking/closure-impact/booking-closure-impact.ts`, `src/catalogue/closures/closure-impact.module.ts` (the `useClass` swap only), `src/customer/{me.dto.ts, me.service.ts, me.mapper.ts}` (`preferredPickMode`); `test/booking/{my-bookings.e2e-spec.ts, cancellation.e2e-spec.ts, watches.e2e-spec.ts, ics.e2e-spec.ts}`, `test/catalogue/closure-impact.e2e-spec.ts` (non-zero cases), `test/customer/me.e2e-spec.ts`.
- Tests: list scopes and ordering, released holds hidden, timed-out shown; detail with effective status; another customer's id → 404; fee tiers at each boundary (frozen clock), fixed fees, no tiers; `FEE_CHANGED`; unpaid late cancel → fee line + fee part → the customer is then blocked; strike written; paid → `REFUND_UNAVAILABLE`; the BKG-6 seed case (paid 400, 10 h before → fee 20000, refund 20000, target credit in the preview); `.ics` content and escaping; watches upsert / limit / not-needed / delete; cancellation writes `watch_slot_free` rows for others only; closure impact: count, many, e-mail only newly affected, held / stale / cancelled excluded.
- Evidence (`$J`): `GET /me/bookings?scope=upcoming` with `$CUST` → 3 items; `?scope=past` → 5 (no released hold); detail of the D+4 paid booking → `cancellation.feeMinor` per the current tier; `POST …/cancel` on it → 409 `REFUND_UNAVAILABLE`; as `$TRUST` cancel the D+2 19:00 booking with its preview fee → 200 `cancelled`; psql: 2 `watch_slot_free` rows (test-customer, test-customer-watch); `GET /me/bookings/<id>/calendar.ics` → `BEGIN:VCALENDAR` with `DTSTART:…Z`; as `$ADMIN` `GET /catalogue/resource-closures` → the seeded Kurt 4 closure with `affectedBookingCount 2`.

**T6 (api-dev; after T1): seed.** Files: `api/prisma/seed/{booking.seed.ts, index.ts}` (§10). Accept: seed twice → identical counts; the T2–T5 evidence numbers hold on a fresh seed; a QE-created overlapping booking does not break a rerun. Evidence: psql counts per status for test-customer (3 upcoming, 5 past) and the D+1 Kurt 6 rows.

**T7 (web-dev; after T2, T5 and G1–G12): picker and home cards.** Files: §9 `features/booking/*`, `features/public-site/ActivityCards.tsx` (+ `PublicHomeView.tsx`), `utils/bookingFormat.ts`, routes, `CustomerLayout.tsx` tabs, `features/account/ProfileCompleteView.tsx` (returns to the `returnTo` it was opened with, so `PROFILE_NOT_FOUND` on "Pokračovat" → onboarding → back to the selection), i18n, RTL + MSW tests (the far-timezone pattern). Evidence (agent-browser, `http://jih.localhost:5173`): guest home → Squash card "6 kurtů · dnes N volné" → `/book/<squash>` in calendar mode; D+1 shows Kurt 6's single free 30-minute band, hover "18:30 · Kurt 6 · 200 Kč / 30 min" (180 Kč on a weekend); Časy with 30 min → one free chip 18:30 assigned Kurt 6, 60 min → all faint; D+2 chip "plno" → the sold-out card with Badminton and 3 nearest; signed in as test-customer: the price for D+1 18:30 reads Členové's (160 Kč on a weekday, 150 Kč on a weekend), "Hlídat uvolnění · Večer" on D+2 shows the watching state; test-customer-debt sees the debt card; the toggle choice survives a reload and a second device (account).

**T8 (web-dev; after T3 and G13–G18): checkout and confirmed.** Files: §9 `features/checkout/*`, `components/QrCode.tsx` (+ `qrcode` dependency), `utils/downloadFile.ts`, routes, i18n, tests. Evidence (agent-browser, test-customer): pick D+3 Squash 19:00 60 min → checkout with the countdown, add "Zapůjčení rakety" → the total glides by 50 Kč, "Potvrdit rezervaci" → confirmed with QR, "Na recepci · <the quoted total incl. the racket>", the `.ics` downloads; test-customer-watch on Squash → the prepayment-required state before any hold; letting a hold run out (hold 5 min set by QE via the rules screen, restored after) → G15.

**T9 (web-dev; after T5, T8 and G19–G26): my bookings and detail.** Files: §9 `features/my-bookings/*`, routes, i18n, tests. Evidence (agent-browser): test-customer's Nadcházející (3) and Proběhlé (5 with the drawn and gap badges); the D+3 Badminton detail → cancel sheet with the current tier, cancelled, the card moves to Proběhlé with its fee; test-customer-debt's past no-show shows "Dluh 150 Kč".

**T10 (web-dev; after T4 and G27–G31): booking rules.** Files: §9 `features/booking-rules/*`, route, `StaffLayout.tsx` nav, i18n, tests. Evidence (agent-browser, test-centre-admin + TOTP, `/admin/booking-rules`): the seeded values as drawn; add Padel to pay later via "Upravit", change the 12 h tier to 40 %, save → toast, reload shows them; the audit log shows the entries; restore the seeded values; test-reception sees no nav item.

**QE (phase end, quality-engineer):** runs `npm run test:e2e`, `npm run test:e2e:pg` and `node scripts/verify.mjs`, then the real stack per the doctrine. Authors and commits `e2e/web/specs/booking-picker.spec.ts`, `booking-checkout.spec.ts`, `my-bookings.spec.ts`, `admin-booking-rules.spec.ts`, each cleaning up (its bookings cancelled or released, rules restored; bookings only on D+3 or later on Badminton / Squash windows the seed leaves free). Flows:
- BKG-1/14/15/17: the T7 evidence, both modes, phone and desktop widths.
- BKG-4/XC-12: a held booking blocks others, expires after the limit (rules set to 5 min for the run), the slot returns; the sweep writes `expired`.
- XC-7: parallel holds through the api (10 requests) → one 201 (the real-PostgreSQL spec plus one QE run against the dev stack).
- PRC-7: publish a Badminton list at 300 from today (pricing's playground), book D+3 Badminton, publish a superseding 350 from tomorrow, the booking detail still says 300 Kč, a new price check says 350 Kč; clean up the lists as pricing's QE does.
- BKG-5: test-customer (group) and test-customer-trusted (trusted) get pay later on Squash; test-customer-watch does not; Tenis offers it to everyone.
- BKG-6/13: cancel an unpaid booking inside a fee tier → fee recorded, the customer is blocked (debt card), the late cancel counts as a strike.
- BKG-7: test-customer-limited blocked; the rule off (count 0) unblocks; restored.
- BKG-10/11: statuses and the `.ics`; QR shown only on upcoming bookings.
- BKG-16: watch, cancel by another customer → `watch_slot_free` rows (psql); e-mail delivery is marked "pending notifications", never claimed.
- RES-7: create a closure over a QE booking → the impact banner shows 1 and one `resource_closure` row; delete it.
- Every displayed amount came from `/booking/price`, `/booking/day` or a booking DTO (network log, XC-8). The 8-item checklist on every screen.

### 11.1 Security test plan
- **Optional sign-in routes:** no token → 200 with default prices and `me: null`; a valid customer token → own groups; an expired / malformed token → 401; a staff token → priced as a guest unless the staff member has a customer profile here.
- **Customer routes** (`expectSignedIn`): no token 401; a foreign centre's host with this centre's ids → 404 (RLS); another customer's booking id on every by-id route (detail, confirm, release, cancel, `.ics`, watch delete) → 404, never 403 (XC-3).
- **Staff routes** (`expectStaffProtected`): rules `GET` as reception 200, `PUT` as reception 403 `FORBIDDEN`; no `otp` → 403 `TWO_FACTOR_REQUIRED`; foreign-centre staff and customers → the unknown-route 404 (ADR-0016).
- **XC-3 in bodies** (`expectForeignCentre404`): `activityId`, `resourceId`, `addOnId`, rules `activityIds` / `groupIds` with sever's ids on jih.
- **Whitelist 400s:** `bookerProfileId`, `status`, `holdExpiresAt`, `payLater`, `priceMinor`, `totalMinor`, `amountMinor`, `qrToken`, `origin`, `source`, `cancellationPolicyId` on hold / confirm / cancel; `fee` on cancel; out-of-range minutes, quantities and money; bad dates and naive instants.
- **XC-8:** confirm never trusts a client total; only the fingerprint is compared and the server's quote is stored.
- **Abuse:** one live hold per profile; ≤ 10 watches; the per-centre rate limits (ADR-0012) apply to the public reads; windows ≤ 31 days bound the work.
- **RLS:** the 11 tables pass the tenancy invariants; the sweep never reads another centre's rows inside one `TenantDb.run` (spec with two centres).
- **Append-only:** `booking_event` UPDATE/DELETE denied for `bts_app` (constraints spec).
- **No PII leaks:** outbox payloads, events and the trace contain ids, minutes and amounts only (asserted on the written rows); the QR token is absent from logs (`logging-pii.e2e-spec.ts` gains a booking detail request).

## 12. Review focus

- The exclusion constraint's predicate equals the "active" definition everywhere it is restated (free time, closure impact, my bookings), and every insert path expires stale overlapping holds first.
- 23P01 and P2025 mapped at the call site by the model written (ADR-0042); the confirm/cancel version races answer 409, never 404.
- Lines and parts frozen after confirmation: no code path replaces them for a non-held booking.
- The interim settlement never claims money it does not hold: `refund` unsupported, credit 0, debt only from fee parts; nothing but the seed reaches `confirmed_paid`.
- `Access.optionalSignIn()` never downgrades an invalid token to a guest; the route inventory recognises it.
- `free-time.ts`, `slot-grid.ts`, `alternatives.ts`, `cancellation-fee.ts` stay pure (depcruise), DST days tested.
- `BookingClosureImpact` injects nothing and `closure-impact.module.ts` imports only its class file (no module cycle).
- Copy: nothing promises a payment method, a refund or an e-mail the system does not produce (D2, D5, D8, G24, G30).
- Web: no instant built in the browser (the web posts `startsAt` from the api's slot data); prices only from api responses; the selection's validity re-checked by the api.

## 13. Risks

- **Card size.** Ten tasks over api and web. Mitigation: pure cores (free time, grid, fees) with probe specs first; phases gate web on drawings.
- **NFR-3 on sold-out days** (alternatives add resolves). Mitigation: only on sold-out days; T2 records p95 on the seeded centre; caching is a later, measured step.
- **E-mails written but not sent** until notifications ships (confirmation copy, watches, closures). Mitigation: notifications follows this card; QE never claims delivery; the first live centre needs both.
- **Interim settlement vs the ledger.** Mitigation: the posting contract in §7.1 binds the ledger card; the port is the only reader of "paid".
- **Seed reruns against QE data.** Mitigation: the seed cancels overlapping non-seed bookings; QE books on windows the seed leaves free and cleans up.
- **Hosting has no cron.** Mitigation: correctness is lazy; the sweep only writes statuses and e-mails.

## 14. Questions for the owner

1. **Until online payment ships, a booking that must be prepaid cannot be finished online** (the customer is told to book at the desk; pay later works where the centre allows it). Is that acceptable for the internal builds before P2, or do you want a temporary test payment? **Recommendation:** accept it; a fake payment path is a risk to ship and Payments is the next money card.
2. **Defaults for a new centre:** no cancellation fees, no-show fee 0 %, hold 15 minutes, the repeat-canceller rule off, refunds to credit. The centre admin sets its own tiers. **Recommendation:** yes; the product should not invent fees on a centre's behalf (the seeded jih keeps the drawn 25 / 50 / 75 / 100 %).

### 14.1 Architect's calls (recorded, overrulable)
1. One centre-wide cancellation policy in v1 (not drawn per activity).
2. v1 without online payment: holds only when pay later can finish them; refunds unsupported; debt from fees only (§1.1).
3. Late-cancel strikes are stored on the event when they happen.
4. A hold is a draft order; lines and due parts freeze at confirmation.
5. Pay later = activity ∨ trusted ∨ a valid group membership on the date of play.
6. Watch parts: afternoon 12:00–17:00, evening 17:00–24:00.
7. One free-count definition: start times for the shortest offered length.
8. Chip rows aligned to multiples of four slots from midnight.
9. One live hold per customer; a new hold releases the previous one; released holds are hidden from history, timed-out ones shown.
10. Cancellation fee base = the booking's whole order lines (court time, surcharges, add-ons); fixed fees capped at the base; no online cancellation after the start.
11. A slot price on the timeline = the quote of that one slot including surcharges, no add-ons.
12. The ledger core moves to the first card that posts money (ADR draft B), superseding platform-foundation's assignment to "the first card that creates `Order`".

## 15. ADR drafts (draft, number at wiki-sync; from ADR-0043 upward, after pricing's)

- **ADR-A — Bookings: one constraint, lazy and swept hold expiry.** The XC-7 exclusion `booking_no_overlap` over `tstzrange(starts_at, ends_at, '[)')` for rows not cancelled or expired, not `imported_history`, not deleted, is the only guarantee; services pre-check as a courtesy and map 23P01 by the model written to 409 `SLOT_TAKEN`. A held row past `holdExpiresAt` is expired for every reader; every insert path expires the overlapping stale holds in its own transaction; `booking-holds-expire` (every minute) writes the statuses, events and e-mails. One live hold per customer; a new hold releases the previous one. Lines and due parts are a draft while held and immutable from confirmation, which re-quotes and compares the fingerprint (409 `PRICE_CHANGED`). Implements XC-7, XC-12, BKG-4, PRC-7; ERD Choices 43, 44.
- **ADR-B — Settlement behind a port until the ledger.** Orders, lines and due parts land with bookings in `src/sales/`; whether money was settled, owed, held as credit or refunded is answered only by `SETTLEMENT` (`src/sales/settlement/settlement.port.ts`). The interim binding settles only bookings that reached `confirmed_paid`, counts only fee parts as debt, reports credit 0 and refuses refunds. The ledger core (ADR-0005) lands with the first card that posts money and swaps the binding, honouring the posting contract of the customer-booking design §7.1. Supersedes the platform-foundation assignment of the ledger core to "the first card that creates `Order`". Why: no money moves before P2, and a ledger with only charge postings would be built twice.
- **ADR-C — Optional sign-in on public reads.** `Access.optionalSignIn()`: no `Authorization` header → a guest; a valid token → the actor; an invalid one → 401. Used by the public booking reads, which price for the caller's groups (BKG-1). The route inventory knows the kind. Extends ADR-0016.
- **ADR-D — Cancellation policies are versions; fees are fixed when shown.** One current policy per centre; any change inserts a superseding version and archives the previous one; a booking keeps the version it was held under. Tiers take any unit and a percent or fixed fee (XC-25); the applicable tier is the smallest threshold above the time left; the fee base is the booking's lines; the customer's cancel must quote the previewed fee (409 `FEE_CHANGED`). A late cancellation or no-show is a `limitStrike` on its event, counted by BKG-7. The refund target lives on the policy; `original_method` waits for Payments. Implements ADR-0006 for BKG-6/7; ERD Choices 46, 47, 50.
- **ADR-E — One definition of free time.** `src/booking/availability/free-time.ts` (pure, depcruise `booking-free-time-pure`) turns the availability resolver's bookable time minus active bookings into slot states, free start times per length, the day's free count (shortest offered length) and the day state; the chip grid and the sold-out alternatives build on it. Every customer screen, the home cards and the watch rule use it. Extends ADR-0039.
- **ADR-F — Tenant cron tasks in their domain.** A scheduled task over tenant data lives in `src/<domain>/cron/`, boots its own root module (never `AppModule`), lists centres and does each step in `TenantDb.run(centreId, …)`; `booking-holds-expire` is the first. Extends ADR-0031 (whose platform tasks use `PlatformDb`).
- **ADR-G — Dev realm: four booking test customers.** `test-customer-trusted`, `test-customer-limited`, `test-customer-debt`, `test-customer-watch` (password = username, fixed subjects …103–…106) with seeded jih profiles; `.wiki/dev-environment.md` lists them. Extends ADR-0020.

## 16. Open questions

**This card closes:**
- Re-consent after a terms version bump (centre-look): asked at checkout (§5.2).
- Resolver load on large windows (resources-opening-hours): the public card calls it per activity and day; alternatives bounded to sold-out days (§5.1).
- Court popover width (platform-foundation): "změnit kurt" uses the shared dropdown, content-width ≥ 260 px.

**New:**
- Deployment entry for `booking-holds-expire` (hosting, with the other cron jobs).
- Notifications must ship before the first live centre: confirmation, expiry, watch and closure rows are written but not sent.
- Per-activity cancellation policies (not drawn; `Activity.cancellationPolicyId` pending). Owner: design, when a centre asks.
- Holds while a gateway payment is pending: extend `holdExpiresAt`? Owner: payments.
- A played, unpaid pay-later booking becomes debt once the ledger binding lands (ERD Choice 5): reception must settle desk payments the same day. Owner: payments (desk payments).

**Reassigned:** the ledger core and its 630 CZK seed → the first money card; the credit-based seed lines → credit; e-mail delivery → notifications; the closure flag in the day view and the "outside shortened hours" flag → reception-calendar; staff block → customers.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **ADRs affecting this feature:** the drafts A–G once landed, plus ADR-0038 (closure impact) and ADR-0039 (resolver).
- **Binding invariants:** the database refuses overlapping active bookings; a stale hold is expired for every reader and every insert path expires it first; one live hold per customer; lines and due parts immutable from confirmation, priced only by `quote()`; "paid", "owed", "credit" and refunds only through `SETTLEMENT`; another customer's booking answers 404; fees from the booking's own policy version, previewed fee = charged fee.
- **Seed lines** as §10 (reassigned lines listed there); **deviations D1–D8 and gap drawings G1–G31** as §9.

## 18. Multi-court booking (owner, 2026-10-30)

Owner decisions (2026-10-30): in v1 a customer picks several courts for the same time in one step, with one selection, one checkout and one confirmation ("We're regularly booking 2 courts if there's more of us."). How many courts a customer may book at once is an admin setting with a centre default and per-group overrides. This section is binding. It **supersedes** the parts of §2.3, §4, §5.2, §5.3, §7.1, §9, §11 and §14.1 call 9 that it names. Everything it does not name stands.

### 18.1 Selection
- A selection has 1 to `courtLimit` courts (§18.2): **one activity, one start, one length, and distinct courts** that each serve the activity. A different length per court is **not allowed**. Two lengths would mean two windows, two fingerprints for one decision and a confusing dock, and the customer can still make a second selection.
- The selection's day counts (D1), the free count, `sold_out` and the alternatives keep their **one-court** definitions (§2.9–2.11). A day with one free court is not sold out.
- The hold cap (`feat(api): let a customer hold several courts at once`, which uses a constant 4) counts **held bookings, not orders**. Let `live` be the caller's bookings with status `held` and `holdExpiresAt > now`. If `live + N > courtLimit`, the answer is 409 `HOLD_LIMIT_REACHED` with `details [courtLimit]` (the effective limit as a decimal string, superseding the constant `["4"]`). A new hold never releases the others. This **supersedes §5.2 step 6 and §14.1 call 9**, and with them the ADR-A sentence "One live hold per customer; a new hold releases the previous one".

### 18.2 Court limit setting (one setting, not two)
- **One setting, `maxCourtsAtOnce`.** It bounds both the courts in one selection and the caller's live held bookings. Why one: a selection becomes N holds, so a selection limit above the hold limit could never be held, and a hold limit above the selection limit only matters for parallel tabs. That is the abuse case the cap exists for. Two numbers would describe one fact.
- **Centre default** `CentreSettings.maxCourtsAtOnce Int @default(4)`, range 1–8.
- **Per-group override** `CustomerGroup.maxCourtsAtOnce Int?`: null means no override. It is not allowed on the default (`automatic`) group, which answers 409 `DEFAULT_GROUP_LOCKED`, as T4 already does for pay later.
- **Effective limit** (pure `src/booking/bookings/court-limit.ts`, `effectiveCourtLimit(centreDefault, overrides: readonly number[])` = `max(centreDefault, ...overrides)`): the most permissive value among the centre default and the overrides of the groups the profile holds a membership in that is valid **on the date of play**. These are the same memberships as pay later (§2.6) and pricing. Guests and callers without a profile get the centre default.
- **Seam for benefit cards:** `overrides` is a list of numbers from sources. v1 has one source, groups. Benefit-cards adds `BenefitProvider.maxCourtsAtOnce Int?` (ERD pending column) for the providers the customer declares, and passes them into the same list. There is no other change.
- Live value, audited, never versioned (ADR-0006 (d)). A change applies to the next hold. Existing holds stay.

**Schema delta (T3b):**
```prisma
model CentreSettings {   // + after lateCancelDepositMinor
  /// §18.2: courts per selection and live held bookings per customer (1–8). Hand-SQL CHECK centre_settings_max_courts_range.
  maxCourtsAtOnce        Int    @default(4) @map("max_courts_at_once")
}
model CustomerGroup {    // + after payLaterAllowed
  /// §18.2: more courts at once for members valid on the date of play (1–8; null = the centre default). Hand-SQL CHECK customer_group_max_courts_range.
  maxCourtsAtOnce Int?   @map("max_courts_at_once")
}
```
Migration `*_court_limit` (`npm run migrations-generate --name=court_limit`), plus the two documented hand-SQL CHECKs: `max_courts_at_once BETWEEN 1 AND 8` and `max_courts_at_once IS NULL OR max_courts_at_once BETWEEN 1 AND 8`. Existing rows take the column default 4, so no backfill is needed. `defaultBookingRows` needs no change.

**ERD delta (`docs/erd.md`, same commit):** `CentreSettings { … int maxCourtsAtOnce "default 4; 1–8" }`; `CustomerGroup { … int maxCourtsAtOnce "nullable; 1–8" }`; `BenefitProvider { … int maxCourtsAtOnce "nullable; pending: benefit-cards" }`; relation `Order ||--|{ Booking` labelled "holds" (already one-to-many in the schema: `booking.order_id` is indexed, not unique; the diagram states it). Add Choice **51**: *One court limit, per group, most permissive wins.* Alternative: separate selection and hold limits, or a per-activity limit. Why: a selection is held as N holds, so one number describes both; groups already carry pay later and prices for the date of play. `Last updated: … — multi-court booking`.

### 18.3 API contract (supersedes the §4 rows named here)
Routes on `bookings.controller.ts` (`config.ts` gains `ORDERS_PATH = 'orders'`, `ORDER_PARAM = 'orderId'`, `MY_ORDERS_PATH = 'me/orders'`):

| Verb + route | Access | Body | Response |
|---|---|---|---|
| `POST /bookings` | signedIn | `CreateHoldDto` (changed) | 201 `HeldOrderDto` |
| `GET /bookings/orders/:orderId` | signedIn | — | 200 `HeldOrderDto` (checkout reload) |
| `POST /bookings/orders/:orderId/confirm` | signedIn | `ConfirmOrderDto` | 200 `MyOrderDto` |
| `DELETE /bookings/orders/:orderId/hold` | signedIn | — | 204 (idempotent; any booking of it confirmed → 409 `BOOKING_NOT_HELD`) |
| `GET /me/orders/:orderId` | signedIn | — | 200 `MyOrderDto` (the confirmed page) |
| `GET /me/orders/:orderId/calendar.ics` | signedIn | — | 200 `text/calendar`, one file with one `VEVENT` per upcoming active booking of the order (none → 404) |

**Removed:** `POST /bookings/:bookingId/confirm`, `DELETE /bookings/:bookingId/hold`, `HeldBookingDto` and `ConfirmBookingDto`. Neither shape has shipped, and a dual shape would stay forever. T8 is the only consumer and is restructured in §18.9. Every order route is own-only: another customer's order, or a foreign one, answers 404 (XC-3).

**DTOs:**
- `CreateHoldDto { activityId, resourceIds: uuid[] (1–8, distinct), startsAt, minutes }`. `resourceId` is removed, and sending it is a whitelist 400.
- `HeldOrderDto { orderId, status: held, activity, date, startMinute, endMinute, startsAt, endsAt, minutes, holdExpiresAt, serverNow, bookings: { id, resource: BookingResourceRefDto }[] (court display order), price: BookingPriceDto (the order quote, no add-ons), addOns: HeldAddOnDto[], termsConsent }`.
- `ConfirmOrderDto { remainder, addOns: { bookingId, addOnId, quantity 1–20 }[] (≤ 30 in total, distinct by (bookingId, addOnId)), expectedFingerprint (64 hex), acceptTermsVersion: int | null }`. A `bookingId` outside the order → 404. Add-ons are **per booking**. Each court's lines stay self-contained, so the cancellation fee base (§2.4) and PRC-7 stay per booking.
- `MyOrderDto { orderId, bookings: MyBookingDto[] (display order), totalMinor, payment: { state, payLater, settledMinor, outstandingMinor }, emailQueued }`.
- `MyBookingDto` and `MyBookingSummaryDto` gain (additively) `orderId` and `siblings: { id, resourceName }[]`, the order's other **active** bookings (empty for one court).
- **`POST /booking/price` (additive):** `BookingPriceRequestDto` gains `courts?: { resourceId, addOns }[]` (1–8, distinct resourceIds). Send either `resourceId` (+ optional `addOns`), as today, or `courts` without the top-level `resourceId` and `addOns`. Both or neither → 400 `VALIDATION_FAILED`. `BookingPriceDto` gains `courts: { resourceId, totalMinor, fingerprint, lines }[]` (always present, display order; one entry for the single form). The top-level `totalMinor`, `lines` (concatenated), `vat` (summed per rate) and `fingerprint` are the **order** values. `BookingLineDto` gains `resourceId: uuid | null`, which is set on court-time, surcharge and add-on lines. `checkout` is computed once (same profile, activity and date of play).
- **Order fingerprint** (pure `src/booking/bookings/order-fingerprint.ts`): N = 1 → the court quote's fingerprint, unchanged, so T2's parity assertions and existing clients stay valid. N > 1 → sha256 of the canonical JSON `{ v: 1, kind: "order", currency, courts: [{ resourceId, fingerprint }] (display order), totalMinor }`. It covers every line of every court through the per-court fingerprints. Confirmation recomputes it from the fresh per-booking quotes, in booking display order (the ADR-0043 assent-token rule, plan notes T3 review M1).
- `BookingDayDto` and `BookingSlotsDto` gain `courtLimit: int`, the caller's effective limit for that date (§18.2; the centre default for guests).
- `BookingRulesDto` gains `courtLimit: { centre: int, groups: { groupId, limit }[] }`, and `SaveBookingRulesDto` takes the same. Validation: 1–8; groups distinct, ≤ 50, live and own (404 / 409 `CUSTOMER_GROUP_ARCHIVED`); the default group → 409 `DEFAULT_GROUP_LOCKED`; a group limit ≤ the centre value → 400 `INVALID_COURT_LIMIT`. The whole form is validated together, so raising the centre value above a group's value is refused too, and an override never sits there doing nothing.

**Errors:** `SLOT_TAKEN` gains `details [resourceId, …]`, the taken courts in request order (the pre-check names every taken court; a 23P01 on insert names the court whose insert failed). `SLOT_UNAVAILABLE` gains `details [resourceId, …]` the same way. `HOLD_LIMIT_REACHED [courtLimit]`. New `ErrorCode` `INVALID_COURT_LIMIT`. Positional details are additive (ADR-0014).

### 18.4 Holds and confirmation per order (supersedes §5.2 for N courts)
**`POST /bookings`, in one transaction (atomic: any failure writes nothing):**
1. Own profile, then eligibility (§2.7), once.
2. Check the activity, then **every** resource: live and serving the activity (404 / 409 / 400 as §5.2 step 2). Check minutes and the grid.
3. Every window inside the resource's customer `bookable` time, else 409 `SLOT_UNAVAILABLE [ids]`.
4. Pay later allowed, once (409 `ONLINE_PAYMENT_UNAVAILABLE`).
5. Profile row lock (as built). Compute `courtLimit` for the date. If `live + N > courtLimit` → 409 `HOLD_LIMIT_REACHED [courtLimit]`.
6. `expireStale` for each resource window.
7. Pre-check overlap per resource → 409 `SLOT_TAKEN [ids of every taken court]`.
8. One `quote()` per resource (no add-ons).
9. Write `createDraft` (one order), then N bookings in court display order (each with its own `qrToken`, policy version, trace, participant, `created` event, and the same `holdExpiresAt`), then `replaceDraft(order, lines = ∪ linesFromQuote(quote_i, booking_i.id), part = one charge part Σ totals, dueAt holdExpiresAt)`.
10. A 23P01 on any insert → the transaction rolls back → 409 `SLOT_TAKEN [that resourceId]` (`rethrowBookingOverlap`, by the model written).

**Confirm** (`/bookings/orders/:orderId/confirm`):
- The order must be own and open, else 404.
- `whyNotHeld` applies per order: any booking stale or expired by timeout → `HOLD_EXPIRED`; released or confirmed → `BOOKING_NOT_HELD`.
- Eligibility, remainder (one for the order), terms (once).
- Re-quote **each booking** with its add-ons, then compare the order fingerprint (409 `PRICE_CHANGED [orderTotalMinor, orderFingerprint]`).
- `replaceDraft` with all lines and **one** charge part `Σ`, `dueAt = endsAt`.
- Each booking → `confirmed_unpaid`, version-checked (any P2025 → the transaction rolls back → re-read → 409 per `whyNotHeld`, never 404).
- One `status_changed` event per booking.
- **One** outbox row `booking_confirmed`, dedupe `booking_confirmed:<orderId>`, payload `{ orderId }` (supersedes the per-booking key; notifications renders all courts in one e-mail). `emailQueued` = that row exists.
- `SETTLEMENT.bookingConfirmed(tx, { orderId, totalMinor })` once.

**Release** (`DELETE /bookings/orders/:orderId/hold`): every held or stale booking → `expired` + `hold_released`, order `cancelled`. Already all expired → 204.

**Expiry and sweep (`HoldExpiryService`):**
- Bookings expire one by one, as built. The order becomes `cancelled` when its **last** live booking ends, which can happen in a later batch of the same run.
- `booking_expired` becomes one row per order: dedupe `booking_expired:<orderId>`, payload `{ orderId }`.
- Watch rows from an expiry become one per watch per order: dedupe `watch_slot_free:<watchId>:order:<orderId>`, payload `{ watchId, orderId }`. A cancellation keeps `watch_slot_free:<watchId>:<bookingId>` (§2.8).
- The rule (§2.8 window ∩ watch) is unchanged. It fires if any court of the order frees the watched window.

### 18.5 Order shape, settlement and cancellation (supersedes §2.3's one-booking reading and the §7.1 port where named)
- **One `Order`, N `Booking`s, lines per booking (`bookingId`), one charge due part per order** (no schema change on `OrderDuePart`). Pay later is decided once for the order: the same profile, activity and date of play give the same answer (§2.6).
- **Cancellation is per booking** (§5.3 unchanged in its steps). The fee is computed from that booking's own lines and policy version.
  - Order status: an order becomes `cancelled` only when **every** booking of it is `cancelled` or `expired` and the order carries no `fee` part. Otherwise it stays `open`.
  - The `cancellation_fee` line carries the cancelled booking's id.
- **Settlement port (additive, `settlement.port.ts`):**
  - `settledByBooking(tx, bookingIds): Promise<Map<string, number>>` (interim: Σ the booking's lines when it reached `confirmed_paid`, else 0). The cancellation computes `refund = max(0, settledByBooking(b) − fee)`.
  - `refund` requests gain `bookingId`.
  - `bookingCancelled` gains `bookingId`.
- **Posting contract additions (bind the ledger card):**
  - Cancelling one booking writes the order's charge part down by that booking's outstanding share, which is its line sum minus what is allocated to it.
  - Settlements on an order are allocated to its bookings in display order, each up to its line sum.
  - `owedPastDue` never counts the share of a cancelled or expired booking.

### 18.6 Afterwards
- **My bookings: separate cards**, one per booking. A booking has its own status, fee, QR and cancellation. Cards of one order sit next to each other: same start, tie broken by court display order. Each shows "spolu s Kurt 3" from `siblings`. The detail has a row "Rezervováno spolu s Kurt 3" linking to that sibling. The cancel sheet adds "Kurt 3 zůstane rezervovaný."
- **Confirmation page: one QR per booking.** Check-in validates booking `qrToken`s, each court checks in and no-shows on its own, and a cancelled court's code must die alone. An order QR would need check-in to resolve orders and partial states, which is a cross-card change for no gain. The page shows "Squash · 2 kurty" and one QR card per court, labelled with the court.
- **`.ics`: one file per order with N `VEVENT`s** (`UID <bookingId>@<slug>` each, so a later per-booking `.ics` updates the same event). The booking detail keeps its per-booking `.ics`.
- **Watches** stay one-court (§2.8). There is no "watch for 2 courts" in v1 (open question below). **Alternatives** stay one-court and appear only on `sold_out` days. When the stepper's count finds no time on an open day, the web shows G36. There is no api change for that.

### 18.7 Picker (supersedes the §9 picker lines named)
- **Time slots:** a "Počet kurtů" count stepper (`−  2  +`, ≥ 44 px, range 1…min(`courtLimit`, `resourceCount`)) sits next to "Délka hry". It is shown only when the activity has more than one court. A chip is `free` iff `resourceIds.length ≥ count` (computed in the web from the existing chip data). Otherwise it is drawn `taken`. **Chip positions never change (BKG-14):** only states change, exactly as when the length changes. The first `count` courts of `resourceIds` are assigned. "změnit kurty" (G33) picks exactly `count` of the chip's free courts.
- **Calendar:** a tap starts a selection on that court (as built). A tap on a free cell of **another** court in the selection's **start column** adds that court, if it is free for the whole window (else toast G34). A tap on another column starts a new selection. Extending (a later tap on any selected court) extends every selected court and is refused with G34 when one is not free. The dock lists the courts, each with a remove ×. At `courtLimit` a further add shows G35.
- Dock: "18:00–19:00 · Kurt 2, Kurt 3", the total from `POST /booking/price` with `courts`, and the caption "2 kurty · 60 min". Restore params after sign-in: `resources=<id>,<id>` (replaces `resource=`) and `courts=<n>`. "Pokračovat" calls `POST /bookings { resourceIds }` and goes to `/book/checkout/<orderId>`.
- Routes: `CHECKOUT_ROUTE = '/book/checkout/:orderId'` and `BOOKING_CONFIRMED_ROUTE = '/book/confirmed/:orderId'` (supersede the `:bookingId` forms).

### 18.8 Gap drawings (gap mode, before the tasks named; ids continue after G31)
Picker (before T7):
- **G32** Time slots with "Počet kurtů" at 2: chips with fewer than 2 free courts drawn faint. Dock "18:00–19:00 · Kurt 2, Kurt 3", "2 kurty · 60 min", "800 Kč". At count 1 the stepper's − is disabled; at the limit, + is disabled.
- **G33** "změnit kurty" open: the chip's free courts with attribute icons, checkboxes, helper "Vyberte 2 kurty", "Hotovo" disabled until exactly 2 are chosen.
- **G34** Calendar, two courts in one column (both bands selected). The dock lists "Kurt 2 ×" and "Kurt 5 ×". Toast for a refused add or extension: "Kurt 5 v 19:00 už volný není."
- **G35** Limit: toast "Najednou můžete vybrat nejvýš 4 kurty." (the number is `courtLimit`). `HOLD_LIMIT_REACHED` on "Pokračovat" shows in the dock: "Najednou můžete mít rozpracované nejvýš 4 kurty. Dokončete nebo zrušte předchozí výběr."
- **G36** An open day with nothing for the count: card "Na 2 kurty najednou tento den nic volného není." with the text button "Zkusit 1 kurt" (sets the count to 1). The date chips stay.
- **G37** `SLOT_TAKEN` on a multi-court hold: toast "Kurt 3 mezitím někdo obsadil. Vyberte znovu." and the day refreshes.

Checkout and confirmed (before T8):
- **G38** Checkout with 2 courts: "Kurty držíme ještě 14:32". The booking card has one row per court ("Kurt 2 · 18:00–19:00 · 400 Kč"). Add-ons are grouped per court ("Doplňky · Kurt 2", "Doplňky · Kurt 3"). The total reads "Celkem 800 Kč", then "Potvrdit rezervaci" and the G13 caption.
- **G39** Price changed for the order: "Cena se mezitím změnila na 840 Kč" (G14 with the order total).
- **G40** Hold expired for the order: "Čas na dokončení vypršel. Kurty jsme uvolnili." and "Vybrat znovu".
- **G41** Confirmed with 2 courts: "Rezervováno", "Squash · 2 kurty", when, then one QR card per court titled "Kurt 2" / "Kurt 3" (stacked on a phone, side by side on desktop), the caption "Každý kurt má na recepci svůj kód.", "Na recepci · 800 Kč" and "Přidat do kalendáře" (one file).

My bookings and detail (before T9):
- **G42** Two adjacent Nadcházející cards of one order, each with "spolu s Kurt 3" / "spolu s Kurt 2".
- **G43** Detail with the row "Rezervováno spolu s Kurt 3". The cancel sheet has the extra line "Kurt 3 zůstane rezervovaný.". After the cancel, the sibling's card loses its "spolu s" line.

Rules (T10, running):
- **G44** `screen-admin-booking-rules`, new card "Více kurtů najednou" (after "Nezaplacená rezervace"):
  - "Kurtů najednou" stepper 1–8, caption "Kolik kurtů si zákazník může vybrat a mít rozpracovaných najednou."
  - the row "Podle skupiny · Členové 4, Studenti 3" (or "Žádná skupina") with "Upravit".
- **G45** The "Upravit" dialog "Více kurtů podle skupiny" (on the rules screen, as G27; the customer-group dialog is not touched):
  - "Přidat skupinu" dropdown (open-ended list; the default group not offered); rows of group + stepper + remove.
  - the error "Musí být víc než výchozí počet (2)." (`INVALID_COURT_LIMIT`).
  - The save states are G31's.

### 18.9 Task impact
**T3b (api-dev; after the hold-cap commit lands; parallel with T5; before T8 regenerates).**
- Files:
  - `api/prisma/schema.prisma` + migration `*_court_limit` (§18.2); `docs/erd.md` (§18.2 delta, Choice 51).
  - `src/booking/bookings/{bookings.dto.ts, bookings.controller.ts, bookings.service.ts, bookings.mapper.ts, checkout.service.ts, hold-expiry.service.ts, booking-overlap.ts, court-limit.ts (new, pure), order-fingerprint.ts (new, pure)}`; `src/booking/config.ts`.
  - `src/booking/availability/{booking-availability.dto.ts, booking-availability.service.ts, booking-availability.mapper.ts}` (`courts`, `courtLimit`, `resourceId` on lines).
  - `src/booking/me/{my-orders.controller.ts, my-orders.service.ts (new; GET /me/orders/:orderId), my-bookings.mapper.ts (MyOrderDto)}`.
  - `src/booking/rules/{booking-rules.dto.ts, booking-rules.service.ts, booking-rules.mapper.ts}` (`courtLimit`, audit `CentreSettings.maxCourtsAtOnce` / `CustomerGroup.maxCourtsAtOnce`).
  - `src/sales/orders/orders.service.ts` (`cancel` only when every booking has ended); `src/sales/settlement/{settlement.port.ts, interim-settlement.ts}` (§18.5).
  - `src/common/dto/error.dto.ts` (`INVALID_COURT_LIMIT`); `api/prisma/seed/booking.seed.ts` (jih: centre 2, Členové 4, Studenti 3); `openapi.json`.
  - Add `booking-court-limit-pure` and `booking-order-fingerprint-pure` to `.dependency-cruiser.cjs` (from `^src/booking/bookings/(court-limit|order-fingerprint)\.ts$` to anything outside `^src/(common/|pricing/engine/money)` or a node built-in: forbidden), as `booking-free-time-pure`.
- Tests:
  - `test/booking/bookings.e2e-spec.ts`:
    - 1, 2 and 4 courts held atomically, one order with N bookings, lines per booking and one part;
    - any court taken → 409 `SLOT_TAKEN [id]` and nothing written;
    - `HOLD_LIMIT_REACHED [2]` / `[4]` by group, including live 2 + N 3 on a limit of 4;
    - a guest default; a membership valid on another date does not count;
    - distinct / 1–8 / `resourceId` whitelist 400s;
    - confirm with add-ons per booking, order fingerprint, `PRICE_CHANGED` with the order total;
    - a version race on one of N → 409 and every booking still held;
    - a foreign `bookingId` in the add-ons → 404;
    - release idempotent; GET reload states; one `booking_confirmed` row per order.
  - `hold-expiry.e2e-spec.ts`: an order split across batches → cancelled once; one `booking_expired` and one watch row per order.
  - `booking-availability.e2e-spec.ts`: `courts` price (N = 1 fingerprint equals the single form), `courtLimit` per caller.
  - `booking-rules.e2e-spec.ts`: save, audit, 400 / 404 / 409 cases.
  - `test/pg/booking-concurrency.e2e-spec.ts`: two customers each requesting {Kurt 1, Kurt 2} and {Kurt 2, Kurt 3} in parallel → exactly one 201, and the loser has no rows.
  - Security: own-only order routes (another customer's `orderId` → 404 on GET / confirm / release / `/me/orders`), no token 401.
- Evidence (`$J`, real stack):
  - `POST /bookings { resourceIds:[k1,k2] }` Squash D+3 19:00 60 min as `$CUST` → 201, `bookings.length 2`, one `orderId`;
  - psql: 2 `booking` rows with one `order_id`, 1 `sales_order_due_part`;
  - confirm with the order fingerprint → 200 `MyOrderDto`, 2 × `confirmed_unpaid`, 1 `booking_confirmed` row;
  - `$TRUST` (limit 2) 3 courts → 409 `HOLD_LIMIT_REACHED ["2"]`;
  - `$CUST` with k2 now taken → 409 `SLOT_TAKEN [k2]`, and psql shows no new row;
  - `PUT /booking/rules` with Studenti 1 on a centre default of 2 → 400 `INVALID_COURT_LIMIT`;
  - the run cleans up (release or cancel).

**T5 (running):**
- Cancellation per booking with `SETTLEMENT.settledByBooking` and `bookingId` on refund and `bookingCancelled`. The order stays `open` while a sibling is active (§18.5).
- `MyBookingDto` / `MyBookingSummaryDto` `orderId` + `siblings`; list ordering ties by court display order.
- `ics.ts` takes a list of events; `GET /me/orders/:orderId/calendar.ics` (`MY_ORDERS_PATH`).
- Whichever of T3b and T5 lands second adapts the other's call sites (port, `OrdersService.cancel`).
- Tests: cancel one of two → the order is `open`, the sibling keeps its QR; cancel both fee-free → the order is `cancelled`; the order `.ics` has 2 `VEVENT`s.
- Evidence: on the T3b order, cancel k1 → 200, `GET /me/bookings/<k2>` → `siblings []`; the order `.ics` shows one `VEVENT` afterwards.

**T7 (not started):** §18.7 and G32–G37: `SlotGrid.tsx` count stepper, `CourtSelect` multi-pick, `Timeline.tsx` multi-court, `SelectionSummary.tsx` court list and `courts` price, restore params, routes.
- Tests: chip state by count with unchanged positions; the calendar add / remove / extend rules; limit toasts.
- Evidence (agent-browser): test-customer Časy 60 min, count 2 → only chips with ≥ 2 free courts; select → the dock total equals Σ the two court prices; "Pokračovat" → checkout with 2 courts; Jana's + stops at 2.

**T8 (running): restructure, do not finish single-court.**
- Make the checkout order-shaped: `CheckoutView` keyed by `orderId` (`GET /bookings/orders/:orderId` on reload), `HoldCountdown` (plural copy by count), the booking card as a list of courts, `AddOnsList` per booking (sends `bookingId`), price via `courts`, confirm via `/bookings/orders/:orderId/confirm`, "Zpět" calls `DELETE /bookings/orders/:orderId/hold`.
- `ConfirmedView` reads `GET /me/orders/:orderId` and renders one `QrCode` card per booking, with "Přidat do kalendáře" from the order `.ics`.
- Build the components over `bookings[]` now, with N = 1 rendered as drawn. Regenerate the client once T3b's `openapi.json` is committed.
- Gaps G38–G41.
- Evidence: the 2-court flow, D+3 Squash 19:00, test-customer, racket on Kurt 2 only → the total rises by 50 Kč, confirmed with 2 QR codes, `.ics` with 2 events.

**T9 (after T5, T8):** G42–G43, the siblings line and row, and the cancel-sheet note.
- Evidence: cancel one of a 2-court order → its card moves to Proběhlé, and the other keeps its QR and loses "spolu s".

**T10 (running):** card G44 and dialog G45 on the rules screen; `bookingRules.schema.ts` gains `courtLimit` (the zod refine mirrors `INVALID_COURT_LIMIT`).
- Evidence: set the centre to 2 and Členové to 4, save, reload shows them, the audit log has 2 entries; restore the seeded values.

**QE additions:** a 2-court booking end to end (both modes); the limit by group (Jana 2, test-customer 4); per-booking cancel of one court; one QR per court resolves at check-in once that card lands (until then, distinct `qrToken`s are asserted in psql).

### 18.10 ADR draft and open questions
- **ADR-H (draft) — Multi-court orders and one court limit.**
  - One selection = one activity, start and length on 1–`courtLimit` distinct courts, held atomically as one `Order` with N `Booking`s (lines per booking, one charge part).
  - It is confirmed, released and fingerprinted per order (N = 1 keeps the court fingerprint).
  - It is cancelled, checked in and QR'd per booking.
  - `courtLimit` = max(`CentreSettings.maxCourtsAtOnce` (default 4), the overrides of the customer's groups valid on the date of play, and later benefit providers). It bounds both a selection and the caller's live held bookings (409 `HOLD_LIMIT_REACHED [limit]`); a new hold never releases others.
  - Supersedes ADR-A's "one live hold per customer" sentence and §14.1 call 9. Extends ADR-0043 (order fingerprint) and ADR draft B (per-booking settlement queries, posting allocation). ERD Choice 51.
- **New open questions:**
  - "Watch for N courts" (a watch that fires only when N courts free up together). Owner: design, when asked.
  - Nearest alternatives for N courts on an open day without N free courts (G36 offers 1 court only).
  - Desk multi-court booking (reception-calendar) should reuse `POST /bookings`' order shape. Owner: reception-calendar.
