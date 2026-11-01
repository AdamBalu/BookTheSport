# Reception calendar — design (2026-10-30)

Card: `.wiki/features/reception-calendar.md`. Effective fidelity: **strict** (card `inherit`, CLAUDE.md `VISUAL_FIDELITY: strict`). ERD: `docs/erd.md` (Approved 2026-10-29), diagrams 1, 3 and 4. Earlier designs this one builds on and never redesigns: `docs/superpowers/specs/2026-10-30-customer-booking-design.md` (bookings, holds, the XC-7 exclusion, `BookingsService`, `HoldExpiryService`, free time, the cancellation policy and fee engine, orders, `SETTLEMENT`; cited below as "booking §n"), `2026-10-30-customers-design.md` (the picker, `CustomerProfileLock`, `PersonalDataAccess`, notes, `CustomerBookingsReader`, the card's action row; "customers §n"), `2026-10-30-pricing-design.md` (`POST /pricing/desk-quotes`, `quote()`; "pricing §n") and `2026-10-30-resources-opening-hours-design.md` (the resolver, closures, `CLOSURE_IMPACT`; ADR-0038, ADR-0039). Every call below was made by the architect without the owner and is recorded as a decision (§15.1); the two questions that need the owner are in §15.

**Dependency.** This card starts after customer-booking T5 (`cancellation/cancellation-fee.ts`, `CancellationService`) and customers T1, T3, T5 and T8 (`DataAccessKind`, `PersonalDataAccessService`, `CustomerNote`, `CustomerProfileLock`, `bookings/strikes.ts`, `CustomerSearchField` pick mode) are on `main`. Both cards are being implemented now; every file of theirs cited here is marked "(customers)" or "(booking T5)" where it does not exist on `main` yet.

## 1. Intent, goals, non-goals

**Intent.** Reception sees a whole sold-out day of one sport on one screen, reads at a glance which bookings need them (unpaid, no-show, under a closure), books a walk-in in a few clicks, moves or cancels a booking with the price difference and fee shown before acting, and sees online bookings arrive within seconds, while the database still makes a double booking impossible.

**In scope**
- **CAL-1, CAL-7, BKG-17** the day view per activity: courts as columns, compact half-hour rows over the whole opening day, the now line, blocks with the customer name only, colour and a mark only where reception must act, past faded, closures and closed time drawn.
- **CAL-2, XC-16** the hover card (name, phone, groups valid on the day, paid and outstanding, debt, notes) as a logged view (`hover_view`); the detail panel as a logged view (`booking_view`).
- **CAL-3, BKG-8, AUTH-5** a desk booking from an empty slot or the header button, for a found customer or a walk-in (name and phone), with the desk price and pay later per BKG-5; move by drag and drop, by move mode or by keyboard, re-priced, the difference shown and recorded.
- **BKG-9, BKG-7, BKG-13** no-show with the policy's no-show fee and a strike; staff cancellation with the tier fee, free under a closure or outside shortened hours, fee waiver by the centre admin (spec §2.2).
- **CAL-4, NFR-2** instant day and activity switching (cache and prefetch) and live updates within 5 s (a polled change stamp, ADR draft B).
- **CAL-5** the week view of one court.
- **CAL-6, NFR-5** desktop and tablet; full keyboard use.
- **RES-7** bookings under a closure flagged (derived, ADR-0038), and the open question "flag bookings outside shortened hours" answered the same way (§2.6).
- The desk side of the customers card: the card's "Nová rezervace" action (customers §7.5) and the reassigned "reception can still book Petr Dvořák" line.
- Screens: `screen-reception-calendar`, `screen-reception-calendar-full`, `screen-reception-week`, `screen-reception-new-booking`, `screen-reception-booking-detail`, plus the gap drawings of §11.2.

**Out of scope (owner card)**
- Recording desk payments, "Přijmout platbu", receipts, the daily payments screen (PAY-2, PAY-4, PAY-5, `screen-reception-payment`, `screen-reception-daily-payments`) [payments]. v1 records no payment (§1.1, owner question Q1).
- Check-in from the calendar and the hover card's "Check-in" button (CHK-2, CHK-3, `screen-reception-check-in`) [check-in]. Completing bookings when they end [check-in].
- MultiSport marks, "ověřit karty", the hover card's MultiSport badge (CAL-7 "MS", BEN-3) [benefit-cards]; the `verify_benefit` attention value is reserved (§7.4).
- Credit and pass rows in the hover card and the panel (CRD-*, PAS-*) [credit, passes-memberships-vouchers].
- Sending the "booking moved" and "cancelled" e-mails [notifications]: this card writes their outbox rows.
- Bookings outside opening hours or across activities (open questions, §17). Recurring and multi-court bookings (BKG-12, P4).
- The search overlay calendar (`rcal-search`) [customers]. Mobile screens (the client regenerates in `verify`).

### 1.1 What "without desk payments" means in v1 (architect's call 1, owner question Q1)
- A desk booking is created `confirmed_unpaid` in every case. "Zaplatit později" sets `payLater = true` and the charge falls due at the end (ERD Choice 5); "Zaplatit teď" sets `payLater = false` and the charge falls due at the end too (owner's change, payments design §13.10; it first fell due at once). In v1 both show "Nezaplaceno · Kč" until Payments records the money; Payments opens "Přijmout platbu" right after a "Zaplatit teď" create (seam §7.3).
- Nothing becomes paid through the calendar. "Paid" is only `SETTLEMENT.settled`, which before Payments only the seed reaches (booking §1.1).
- A move to a cheaper time of a paid booking, a no-show or cancellation that would refund money needs the refund seam; the interim binding answers `unsupported`, so those actions answer 409 `REFUND_UNAVAILABLE`. In v1 they can only happen to seeded paid bookings.

## 2. Domain model

No new tables. The calendar is a staff view over `Booking`, `Order*`, `BookingEvent`, the availability resolver and the customer tables; desk bookings are `Booking` rows with `source = desk` and `createdByStaffId`.

### 2.1 What the calendar shows
- **Shown bookings** of a day or week: every booking on the shown resources overlapping the window whose effective status (`effectiveStatus`, `src/booking/bookings/booking-status.ts`) is not `cancelled` or `expired`, `deletedAt` null, **whatever its activity** (a booking of Nohejbal on the shared Hřiště blocks the Tenis column; it carries its activity name, G-R5). `imported_history` rows are shown faded and read-only. Stale holds are not shown (they are free, booking §2.1).
- **Held** bookings (an online checkout in progress) are shown with a dashed outline and "Rezervuje online" (G-R3); they are read-only in the calendar and block the time like any active booking.
- **Overlapping blocks** occur only with imported history (outside XC-7); `gridLayout.ts` puts overlapping blocks side by side in lanes of the column.

### 2.2 Attention and marks (CAL-1, CAL-7)
One `attention` per booking, the first that applies:
1. `no_show` — status `no_show` (red, ✕).
2. `closure` — an active closure of its resource overlaps it (RES-7, derived from the resolver's closures, never stored, ERD Choice 35).
3. `outside_hours` — it lies partly outside its resource's `open` ranges that day (shortened hours, a new closed day, a shortened season; §2.6).
4. `verify_benefit` — reserved for benefit-cards (MS); never produced in v1.
5. `unpaid` — active, not `held`, and `outstanding > 0` (amber, Kč).
6. none.

Independently, `checkedIn` (status `checked_in`) draws the check mark, and `past` (`endsAt ≤ now`, recomputed every minute on the web from `serverNow`) fades the block. Payment figures come only from `SETTLEMENT.settled` and the order lines: `totalMinor` = Σ the booking's price lines (§2.4), `outstanding = max(0, total − settled)`, `state` = `paid` (settled ≥ total), `partly_paid`, `unpaid`.

### 2.3 Desk booking (CAL-3, BKG-8, AUTH-5)
- **For whom:** an existing live profile of the centre (picked through the customers picker), or a **walk-in** (first name, last name, phone) created in the same transaction through `WalkInService.create` (`src/customer/walk-in.service.ts`), so a failed booking leaves no orphan profile (architect's call 2).
- **Length** (architect's call 3): any multiple of `slotMinutes` in `[minMinutes, maxMinutes]` (the desk is not limited to the online `offeredMinutes`); the start on the slot grid from local midnight.
- **When** (architect's call 4): inside the resource's **staff** `bookable` time on its local date (`AvailabilityService.resolve`, audience `staff`: open minus closures, no horizon) and not before the slot that contains now (`startsAt + slotMinutes > now`, so a walk-in who is already on court can still be recorded). A window crossing local midnight is refused like online.
- **Price:** `PricingQuoteService.quote` with the profile (`null` for a walk-in, the default group), `onlineOnly: false` (desk add-ons allowed), compared with the fingerprint the dialog showed (409 `PRICE_CHANGED`, ADR-0043).
- **Payment:** `pay_later` only when `BookingCheckoutService.options` allows it for the profile, activity and date (BKG-5; a walk-in has only the activity reason) — else 409 `PAYMENT_METHOD_UNAVAILABLE`; `at_desk` always (§1.1).
- **No online eligibility** (architect's call 5): debt, the BKG-7 limit and the staff block (CUS-7) never stop a desk booking; the dialog shows them as warnings from the picker hit's `standing` and `owedMinor` (G-R15). The desk path never calls `BookingEligibilityService` or `OnlineStandingService` (customers §2.5).
- **Status** `confirmed_unpaid` at once (no hold; the staff member is present), `source desk`, `createdByStaffId` = the actor's membership, `cancellationPolicyId` = the current version, `qrToken`, `pricingTrace`; one participant (the booker's self person); event `created` (actor staff, `toStatus confirmed_unpaid`); outbox `booking_confirmed` (dedupe `booking_confirmed:<id>`; notifications skips a profile without an e-mail); `SETTLEMENT.bookingConfirmed`.

### 2.4 Move and the price revision (BKG-8, architect's calls 6–8)
- **Allowed** for a booking whose stored status is `confirmed_unpaid` or `confirmed_paid` and that has not ended (`endsAt > now`); others → 409 `BOOKING_NOT_MOVABLE` `details [reason]` (`held`, `ended`, `not_active`). A `checked_in` booking is not moved in v1 (check-in decides).
- **Target:** a resource serving the **booking's activity** (400 `RESOURCE_NOT_FOR_ACTIVITY` otherwise), any date, a start and length by the desk rules of §2.3 (`minutes` defaults to the current length). Moving across activities is not supported (§17).
- **Re-price:** a fresh `quote()` for the booker's profile at `now` for the target, with the booking's current add-ons and quantities. The quote is the new price even when the window is unchanged in price terms (BKG-8 "the price is recalculated").
- **Lines are append-only from confirmation.** `OrderLine` gains `revision` (the booking's price revision, 0 at confirmation or desk create). A move to revision `r + 1` appends, for each price line (`court_time`, `surcharge`, `add_on`) of revision `r`, a **`reversal`** line (new `OrderLineKind`; same label, quantity, VAT rate and pricing references, `unitPriceMinor` and `amountMinor` negated) and then the new quote's lines at `r + 1`. The **current lines** of a booking are its price lines of the highest revision; **total** = Σ price and reversal lines (= Σ current lines). A fee line (`cancellation_fee`, `no_show_fee`) has the revision current when it was written and is never reversed.
- **The charge is re-planned in place:** the order's single `charge` due part gets `amountMinor = new total` and, when `payLater`, `dueAt = new endsAt` (else unchanged). Due parts stay non-negative and a settlement allocated to the part stays attached (ERD Choice 61). An active booking's order has exactly one due part (fee parts arrive only with a cancellation or no-show, which end the booking).
- **Difference:** `settled = SETTLEMENT.settled(orderId)`; `newTotal ≥ settled` → the outstanding simply follows (the seeded 300 → 400 move leaves 100 due); `newTotal < settled` → `SETTLEMENT.refund(tx, { orderId, amountMinor: settled − newTotal, target: policy.refundTarget })`, which needs the Refund permission (centre admin or `canRefund`, else 403 `FORBIDDEN`) and in v1 answers `unsupported` → 409 `REFUND_UNAVAILABLE`.
- **Writes:** booking `resourceId`, `startsAt`, `endsAt`, `pricingTrace`, `version + 1` (where `id, version = expectedVersion`; P2025 → 409 `BOOKING_CHANGED`, never the global 404); event `moved` (actor staff, `details { fromResourceId, fromStartsAt, fromEndsAt, fromTotalMinor, toTotalMinor, revision }`: ids, instants and amounts, no personal data); outbox `booking_moved` (dedupe `booking_moved:<id>:<revision>`); the freed time (old window minus the new one on the same resource) notifies watchers through `watchSlotFreeRows` (`src/booking/watches/watch-notify.ts`); `SETTLEMENT.bookingMoved` (§7.1).
- The XC-7 exclusion checks the updated range; the 23P01 → 409 `SLOT_TAKEN` (`rethrowBookingOverlap`).

### 2.5 No-show and staff cancellation (BKG-9, BKG-6, BKG-13, BKG-7; architect's calls 9–12)
**Fee engine:** `src/booking/cancellation/cancellation-fee.ts` (booking T5), with the booking's own policy version (XC-26) and base = the booking's total (§2.4).

**No-show** (`POST …/no-show`):
- Allowed for stored status `confirmed_unpaid` / `confirmed_paid` once `startsAt ≤ now`, without an upper bound (a forgotten no-show can be marked the next day); before the start → 409 `NO_SHOW_NOT_ALLOWED` `[not_started]`; other statuses → `[not_active]`. Check-in's later completion rule must leave this possible (binding note, §17).
- Fee = the no-show tier (`percent` of the base, or `fixed` capped at the base). `expectedFeeMinor` must equal it (409 `FEE_CHANGED [feeMinor]`).
- `settled`; refund = `max(0, settled − fee)` through `SETTLEMENT.refund` (Refund permission when > 0; v1 `unsupported` → 409 `REFUND_UNAVAILABLE`); fee > 0 → `OrdersService.addFee` with a `no_show_fee` line and a `fee` due part for `fee − min(fee, settled)`, `dueAt = now` (BKG-13 debt).
- Booking `no_show`, version-checked; event `status_changed` with `limitStrike = true` (BKG-9 "counts towards BKG-7", even at a 0 % fee) and `details { feeMinor, refundMinor }`; no e-mail (NOT-1 lists none); `SETTLEMENT.bookingNoShow` (§7.1). The order stays `open` while a fee part exists, else it is `cancelled` (the charge is no longer owed).

**Staff cancellation** (`POST …/cancel`):
- Allowed for an active, confirmed booking before its start (`startsAt > now`); after the start → 409 `CANCELLATION_NOT_ALLOWED [started]` (reception marks a no-show instead); held → `[not_active]`. A booking flagged `closure` or `outside_hours` may also be cancelled after its start, until its end.
- **Fee:** flagged `closure` or `outside_hours` → 0, reason `closure` / `outside_hours`, no strike (RES-7 "cancels it with a full refund and no fee"; the customer is not at fault). Otherwise the tier at `now` as for the customer. `waiveFee: true` (centre admin only, spec §2.2; else 403 `FORBIDDEN`) → 0, no strike, plus an event `fee_waived` `details { waivedFeeMinor }`.
- `expectedFeeMinor` must equal the fee (409 `FEE_CHANGED`); refunds and debt exactly as the customer's cancel (booking §5.3) with the Refund permission rule above.
- The one cancellation core: T6 extracts `CancellationService.cancelCore(tx, booking, { feeMinor, strike, actor, reason })` from the customer path without changing its behaviour; both paths call it, so fee lines, parts, events (`status_changed`, `limitStrike`, `details { feeMinor, refundMinor, tierBeforeStartMinutes, reason }`), the `booking_cancelled` outbox row, watch rows and `SETTLEMENT.bookingCancelled` are written in one place.

**Strike preview:** `strikes.ts` (customers T3) counts the profile's current strikes; the preview says whether this action adds one and whether it reaches the centre's limit ("1. přestupek z 2", G-R21).

### 2.6 Outside shortened hours (closes the resources-opening-hours open question)
A shown booking that is not inside the union of its resource's `open` ranges of that day (staff audience) is flagged `outside_hours` unless already `closure`. Derived on every read, never stored, never e-mailed (no outbox kind exists and nothing was asked). The remedy is the same as for a closure: move, or cancel free of fee.

### 2.7 Live updates (CAL-4, NFR-2; ADR draft B)
- **Change stamp** of a window: sha256 (hex, first 16 characters) of, over the shown resources and window, the bookings' `count(*)` and `max(updated_at)` (all statuses, deleted included, so any write that touches a row changes it), the number of `held` rows whose `hold_expires_at ≤ now` (a hold going stale changes the view without a write), and the closures' `count(*)` and `max(updated_at)` (soft-deleted included). One SQL statement over `booking (centre_id, resource_id, starts_at)` and the closure table.
- The web polls the stamp every 4 s while the tab is visible and refetches the view when it changes; every view refetches in full every 60 s and on window focus (names, groups and catalogue changes have no stamp).
- **Touch rule** (binding for later cards): a write that changes how a booking looks on the calendar without updating its row (a payment, a check-in, a benefit-card use) calls `BookingTouch.touch(tx, bookingIds)` (`src/booking/calendar/booking-touch.ts`, exported), which sets `updatedAt`/`updatedBy` on those rows.

### 2.8 Personal-data views (XC-16, CUS-5; ADR draft E)
- The day and week grids show the booker's name only, as the search shows the minimum to pick a person; they are not logged (the customers Q1 principle; if the owner answers that question otherwise, this follows).
- `GET …/summary` (hover card) writes `hover_view`; `GET /reception/bookings/:id` (panel) writes `booking_view` (new `DataAccessKind` value), each coalesced per actor, profile and kind per 5 minutes through `PersonalDataAccessService.recordView(tx, profileId, kind)` (added beside `recordCardView`, customers §2.10).
- The web asks for a summary only after 400 ms of hover or focus (hover intent), so a pointer sweeping across a full day writes nothing, and never prefetches a summary or a panel.

## 3. Schema delta and ERD delta

### 3.1 Prisma
| Model / enum | Change |
|---|---|
| `OrderLine` (`sales_order_line`) | `revision Int @default(0)`; index `(centreId, bookingId, revision)` |
| `OrderLineKind` | `+ reversal` |
| `DataAccessKind` (customers) | `+ booking_view` |

Nothing else: `BookingSource.desk`, `Booking.createdByStaffId`, `Order.createdByStaffId`, `BookingEventKind.moved` and `fee_waived`, `NotificationKind.booking_moved` exist since customer-booking.

### 3.2 Migrations (generated; never edit an applied one)
- `*_reception_calendar`: the enum values, the column, the index. PostgreSQL cannot use an enum value in the transaction that adds it, so the CHECK goes into a second migration.
- `*_reception_calendar_checks` (hand-SQL in a generated `--create-only` migration): drop and re-add `sales_order_line_amounts` with one more branch, `WHEN 'reversal' THEN unit_price_minor BETWEEN -100000000 AND 0 AND amount_minor BETWEEN -100000000 AND 0` (the others unchanged), and `sales_order_line_revision CHECK (revision >= 0)`. It supersedes the customer-booking migration's CHECK; that migration stays as applied.
- Risk: additive; the CHECK swap takes a brief lock on `sales_order_line`; roll-forward only.
- `api/test/booking/booking-constraints.e2e-spec.ts` gains: a positive `reversal` amount → rejected; a negative `court_time` → rejected; `revision -1` → rejected.

### 3.3 ERD fragments (`api-dev` lands them with the schema, T1)
Diagram 4: the `OrderLine` block replaces the approved one (relations unchanged):

```mermaid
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
    OrderLineKind kind "reversal negates a moved revision; imported = source amount as-is"
    string label "the quoted name of a surcharge or add-on"
    int revision "the booking's price revision; a move adds one"
    int quantity
    int unitPriceMinor
    int amountMinor
    int vatRateBp
  }
```

**Enums:** `OrderLineKind` gains `reversal`; `DataAccessKind` gains `booking_view`.

**Entities rows** (replace):
- `OrderLine` | `sales_order_line` | (approved text, with the sentence "Together they form the PRC-7 snapshot and are never edited: a move or fee adds lines." made exact:) "Together they form the PRC-7 snapshot and are never edited: a move appends `reversal` lines for the previous revision and the new revision's lines; a fee adds one line. Replaced only while the booking is held." | PRC-5–8, BKG-6, BKG-8, BKG-13
- `OrderDuePart` | `sales_order_due_part` | (current text) + "A move re-plans the booking's charge part (amount, and the due time when paid later) in place; fee parts never change." | XC-25, BKG-5, BKG-8, BKG-13
- `PersonalDataAccess` | `audit_personal_data_access` | (customers' text) + "hover cards and booking panels of the reception calendar (hover_view, booking_view, coalesced like card opens)." | XC-16, CUS-5, CAL-2, XC-20, XC-25

**Design choices to append** (numbers continue after customers' 51–58; renumber at landing):
59. **Calendar flags are derived, including "outside shortened hours".** A booking outside its resource's open hours of the day is flagged like one under a closure (Choice 35), never stored or e-mailed. Why: one mechanism; hours change rarely and the flag clears itself when the booking moves or the hours return.
60. **A move appends `reversal` lines and the next revision's lines** (`OrderLine.revision`). Alternative: edit the lines; a new order per move; a `reversesLineId` FK (impossible: `OrderLine` has an int key, Choice 41). Why: the confirmed price stays provable (PRC-7) and the current price is one filter.
61. **A move re-plans the charge due part in place.** Alternative: append signed adjustment parts. Why: due parts stay non-negative, the pay-later due time follows the new end, and a settlement allocated to the part stays attached.
62. **Desk bookings are confirmed at once** (`source desk`, `createdByStaffId`, no hold). Why: the staff member is present; holds exist to stop customers parking courts (XC-12).

Seed counts in `api/prisma/seed/index.ts` include the reception rows.

## 4. API contract

**Placement (architect's call 13, ADR draft A):** inside the booking module, which owns every booking write (XC-7, holds, fees, orders): `api/src/booking/calendar/` (reads, stamps, touch) and `api/src/booking/desk/` (desk create, detail, summary, move, no-show, cancel). `BookingModule` already imports `AuditModule`, `CustomerModule`, `CatalogueModule`, `PricingModule`, `SalesModule`; customer-desk tables (`CustomerNote`) and pricing tables (memberships, groups) are read through Prisma, as customers reads pricing's. `src/booking/config.ts` adds `RECEPTION_PATH = 'reception'`, tags `RECEPTION_CALENDAR_TAG = 'reception-calendar'`, `RECEPTION_BOOKINGS_TAG = 'reception-bookings'`, and the paths `CALENDAR_PATH`, `ACTIVITIES_PATH` (reused), `DAY_PATH` (reused), `WEEK_PATH`, `STAMP_PATH`, `PAY_LATER_PATH`, `SUMMARY_PATH`, `MOVE_PREVIEW_PATH`, `MOVE_PATH`, `NO_SHOW_PATH`, `CANCEL_PATH`; `BOOKING_PARAM` reused.

### 4.1 Routes
**Access:** class level `Access.staff(StaffRoleEnum.RECEPTION)` on both controllers; no route declares `{ support: true }` (support reads stay pinned to customers' four). Centre scope `required`; suspended → 503 (ADR-0033). Every reception response carries `Cache-Control: no-store` (`NoStoreInterceptor`, customers). Path params are ids only; no personal data in any URL.

| Verb + route | Access | Body / query | Response |
|---|---|---|---|
| `GET /reception/calendar/activities` | reception | — | 200 `ReceptionActivityDto[]` |
| `GET /reception/calendar/day` | reception | `activityId, date` | 200 `ReceptionDayDto` |
| `GET /reception/calendar/day/stamp` | reception | `activityId, date` | 200 `{ stamp }` |
| `GET /reception/calendar/week` | reception | `activityId, resourceId, date` (any day of the week) | 200 `ReceptionWeekDto` |
| `GET /reception/calendar/week/stamp` | reception | as the week | 200 `{ stamp }` |
| `GET /reception/bookings/pay-later` | reception | `activityId, date, customerProfileId?` | 200 `DeskPayLaterDto` |
| `POST /reception/bookings` | reception | `CreateDeskBookingDto` | 201 `ReceptionBookingDto` |
| `GET /reception/bookings/:bookingId` | reception | — | 200 `ReceptionBookingDto` (`booking_view`) |
| `GET /reception/bookings/:bookingId/summary` | reception | — | 200 `BookingHoverDto` (`hover_view`) |
| `POST /reception/bookings/:bookingId/move-preview` | reception | `MoveTargetDto` | 200 `MovePreviewDto` |
| `POST /reception/bookings/:bookingId/move` | reception | `MoveBookingDto` | 200 `ReceptionBookingDto` |
| `POST /reception/bookings/:bookingId/no-show` | reception | `{ expectedFeeMinor: int, expectedVersion: int }` | 200 `ReceptionBookingDto` |
| `POST /reception/bookings/:bookingId/cancel` | reception (`waiveFee: true` → centre_admin) | `StaffCancelDto` | 200 `ReceptionBookingDto` |

`GET /reception/bookings/pay-later` is declared before the `:bookingId` routes (its own controller method first), so the literal segment never reaches `ParseUUIDPipe`.

The desk price is pricing's existing `POST /pricing/desk-quotes` (reception; `appliedGroups`, `regularTotalMinor`, `fingerprint`; pricing §4), never a second price route.

### 4.2 DTOs
Whitelisted, `forbidNonWhitelisted`; dates `IsLocalDate`; instants ISO with offset; ids `ParseUUIDPipe`; minutes and money integers. The web never builds an instant: every `startsAt` it sends comes from a `grid` of a view answer (ADR-0037).
- **`ReceptionActivityDto`** `{ id, name, slotMinutes, minMinutes, maxMinutes, deskMinutes: int[] (multiples of the slot in [min, max]), resources: { id, name, surface, indoor, floodlights }[] (live, display order) }`; live activities with ≥ 1 live resource, by `sortOrder`.
- **`ReceptionDayDto`** `{ activityId, date, state: open | closed, slotMinutes, span: { startMinute, endMinute } | null (the union of the resources' open ranges, whole half hours), nowMinute: int | null (today only), serverNow, stamp, grid: { minute, startsAt }[] (the activity's slot starts over the span), resources: CalendarResourceDto[], bookings: CalendarBookingDto[] }`.
  - **`CalendarResourceDto`** `{ id, name, surface, indoor, floodlights, open: MinuteRange[], closures: { closureId, startMinute, endMinute, reasonKind, reason }[], bookable: MinuteRange[] (staff: open minus closures) }` (minutes of the local day, clipped; `reason` read from `catalogue_resource_closure` by the resolver's ids, rendered as text).
  - **`CalendarBookingDto`** `{ id, version, resourceId, activityId, activityName: string | null (only when ≠ the shown activity), startMinute, endMinute, status (effective), source, origin, customerName, attention: no_show | closure | outside_hours | verify_benefit | unpaid | null, checkedIn, holdExpiresAt: string | null, payment: { state, outstandingMinor } }`.
- **`ReceptionWeekDto`** `{ activityId, resource: { id, name, surface, indoor, floodlights }, weekStart (Monday, centre calendar), todayDate, nowMinute, serverNow, stamp, span (union over the seven days), days: { date, state, open, closures, bookable, grid }[], bookings: (CalendarBookingDto & { date })[] }`. 400 `RESOURCE_NOT_FOR_ACTIVITY` when the resource does not serve the activity.
- **`DeskPayLaterDto`** `{ allowed, reason: activity | group | trusted | null, groupName: string | null }` (`customerProfileId` omitted = a walk-in: the activity reason only).
- **`CreateDeskBookingDto`** `{ activityId, resourceId, startsAt, minutes, addOns: { addOnId, quantity 1–20 }[] (≤ 30, distinct), customerProfileId?: uuid, walkIn?: { firstName, lastName (PlainName 1–100), phone }, payment: pay_later | at_desk, expectedFingerprint: string (64 hex) }`; exactly one of `customerProfileId` / `walkIn` (400 `VALIDATION_FAILED`).
- **`ReceptionBookingDto`** (the panel) `{ id, version, status (effective), attention, flags: { closure: { closureId, reasonKind, reason } | null, outsideHours: boolean }, customer: { id, name, phoneE164: string | null, hasAccount }, activity: { id, name }, resource: { id, name }, date, startMinute, endMinute, minutes, startsAt, endsAt, source, origin, createdByName: string | null, payLater, lines: BookingLineDto[] (current revision), totalMinor, payment: { state, settledMinor, outstandingMinor }, customerDebtMinor (`SETTLEMENT.owedPastDue`), actions: { move: { allowed, reason }, noShow: NoShowPreviewDto, cancel: StaffCancelPreviewDto }, history: BookingHistoryDto[] (oldest last) }`. `BookingLineDto` is booking's (§4).
- **`NoShowPreviewDto`** `{ allowed, reason: not_started | not_active | null, feeKind, feeValue, feeMinor, debtMinor, refundMinor, refundAllowed (viewer may refund), strike: StrikePreviewDto }`.
- **`StaffCancelPreviewDto`** `{ allowed, reason: started | not_active | null, feeMinor, tierBeforeStartMinutes: int | null, free: closure | outside_hours | null, waivable (viewer is centre admin and feeMinor > 0), debtMinor, refundMinor, refundTarget, refundAllowed, strike: StrikePreviewDto }`.
- **`StrikePreviewDto`** `{ ruleOn, adds: boolean, strikesAfter: int, limitCount: int, reachesLimit: boolean }`.
- **`BookingHistoryDto`** `{ kind, fromStatus, toStatus, actorKind, actorName: string | null (staff: first name and last initial; null for customer, system, import), at, details: { fromResourceName?, fromStartMinute?, fromDate?, feeMinor?, refundMinor?, waivedFeeMinor?, reason? } }` (names and minutes are resolved by the mapper from the event's ids and instants).
- **`BookingHoverDto`** `{ bookingId, customer: { id, name, phoneE164: string | null, hasAccount }, groups: { name, joinRule, validUntil: date | null }[] (valid on the booking's date, by sortOrder, ≤ 3), booking: { date, startMinute, endMinute, resourceName, activityName }, status, holdExpiresAt, payment: { state, totalMinor, settledMinor, outstandingMinor, payLater }, debtMinor, standing: blocked | limited | null, notes: { text, authorName: string | null, createdAt }[] (newest 2, live), noteCount }`.
- **`MoveTargetDto`** `{ resourceId, startsAt, minutes? }`; **`MovePreviewDto`** `{ allowed, reason: BOOKING_NOT_MOVABLE reason | null, target: { resourceId, resourceName, date, startMinute, endMinute, minutes }, fromTotalMinor, toTotalMinor, differenceMinor (signed), settledMinor, outstandingAfterMinor, refundMinor, refundAllowed, lines: BookingLineDto[], fingerprint, slotFree: boolean }` (read-only; checks availability and overlap as a courtesy; errors as the move).
- **`MoveBookingDto`** = `MoveTargetDto & { expectedFingerprint, expectedVersion: int }`.
- **`StaffCancelDto`** `{ expectedFeeMinor: int, expectedVersion: int, waiveFee: boolean (default false) }`.

**Positional details** (ADR-0014): `BOOKING_NOT_MOVABLE [reason]`, `NO_SHOW_NOT_ALLOWED [reason]`, `BOOKING_CHANGED [version]` (the current one, so the panel refreshes); reused `PRICE_CHANGED [totalMinor, fingerprint]`, `FEE_CHANGED [feeMinor]`, `CANCELLATION_NOT_ALLOWED [reason]`, `CUSTOMER_MERGED [survivorId]`.

**New `ErrorCode` values** (T1; cs + en copy owned by the web tasks): `BOOKING_NOT_MOVABLE`, `NO_SHOW_NOT_ALLOWED`, `BOOKING_CHANGED`. Reused: `SLOT_TAKEN`, `SLOT_UNAVAILABLE`, `PRICE_CHANGED`, `PRICE_UNAVAILABLE`, `FEE_CHANGED`, `REFUND_UNAVAILABLE`, `CANCELLATION_NOT_ALLOWED`, `PAYMENT_METHOD_UNAVAILABLE`, `INVALID_BOOKING_LENGTHS`, `RESOURCE_NOT_FOR_ACTIVITY`, `ADD_ON_NOT_OFFERED`, `CATALOGUE_ITEM_ARCHIVED`, `CUSTOMER_MERGED`, `EMAIL_TAKEN`, `INVALID_PHONE`, `VALIDATION_FAILED`, `FORBIDDEN`, `NOT_FOUND`.

**Mappers** (`src/booking/calendar/**`, `src/booking/desk/**`): `CalendarMapper.toDay(extra: { days, bookings, settled, closures, now, timezone })` / `toWeek`, `ReceptionBookingMapper.toDto(row, extra: { settled, owed, previews, staffNames, resourceNames, now, timezone })`, `BookingHoverMapper.toDto(row, extra: { groups, notes, settled, owed, standing })`. `attention` is computed by the pure `calendar/attention.ts` the mappers call; no mapper touches the database.

**Client impact:** web `npm run generate-api`; mobile regenerates in `verify`.

## 5. Performance plan (NFR-2)

### 5.1 One day in a bounded number of queries
`GET /reception/calendar/day`, in the request transaction: (1) the activity and its live resources; (2) one `AvailabilityService.resolve` (audience `staff`, one day; ADR-0039); (3) the closure reasons by id (≤ the resolver's closures); (4) one bookings query (`resourceId in`, overlapping the day, status not cancelled/expired, `deletedAt` null, selecting the block fields and the booker's self person's names; served by `booking (centre_id, resource_id, starts_at)`); (5) one `orderLine.groupBy` for the totals (price and reversal kinds); (6) one `SETTLEMENT.settled(orderIds)`. The week is the same with a 7-day resolve on one resource. The stamp is one statement (§2.7).

### 5.2 Budget and proof
- **Budget:** p95 ≤ 300 ms server time for the day at 40 courts and 1 200 bookings on the day; p95 ≤ 30 ms for the stamp; 1 s from navigation to a painted grid on the dev stack (the NFR-2 figure, with headroom for the web).
- **Proof on real PostgreSQL** (`api/test/pg/reception-day-performance.e2e-spec.ts`, run by `npm run test:e2e:pg`): generates by SQL in the run's migrated database one activity with 40 resources at jih, 1 200 confirmed bookings on one day with orders and lines, 20 000 bookings on other days and 50 000 desk profiles (customers' generator pattern, other centres' rows present); `ANALYZE`; 20 warm-up calls, then 200 sequential day requests and 200 stamps as test-reception; asserts both p95 and prints p50 / p95 / max into the running notes.
- **Web:** day answers are cached (TanStack Query, `staleTime` 30 s, `placeholderData: keepPreviousData`), the previous and next day are prefetched after a day renders, and the loading indicator follows the 300 ms / 400 ms rule (design-language §5.3), so switching days and activities is instant (CAL-4).

## 6. Concurrency, tenancy and audit

- **XC-7:** desk create and move write under the exclusion; both expire overlapping stale holds first (`HoldExpiryService.expireStale`) and pre-check overlap (excluding the moved row) as a courtesy; 23P01 → 409 `SLOT_TAKEN`. Proven on real PostgreSQL in `api/test/pg/reception-concurrency.e2e-spec.ts`: a desk create and 5 online holds for one slot in parallel → exactly one 2xx; two moves of different bookings into one slot → one 200, one 409 `SLOT_TAKEN`; a move racing the customer's cancel of the same booking → one wins, the loser 409 (`BOOKING_CHANGED` or the customer's own code), never 404 or 500.
- **Optimistic version** (`expectedVersion` on move, no-show and cancel, from the panel's `version`; a mismatch is refused before any write): the loser of a race gets 409 `BOOKING_CHANGED [version]`, never the global P2025 → 404 (caught at the call site).
- **Profile lock:** a desk create for an existing profile takes `CustomerProfileLock.share(tx, profileId)` (customers §6.1) before its first read, so it never lands on a profile being merged away (merged → 409 `CUSTOMER_MERGED [survivorId]`). Move, no-show and cancel act on an existing booking; the merge step re-points it without a version bump (customers §7.3), so they need no lock.
- **No hard locks** on bookings; no configuration lock (nothing here writes configuration).
- **Tenancy:** every read and write in the tenant transaction under RLS; foreign `activityId`, `resourceId`, `customerProfileId`, `addOnId`, `bookingId` → 404 (XC-3); the stamp is a hash, never row data.
- **Audit:** bookings are audited by `BookingEvent` (who, when, from → to; append-only by grant), as customer-booking decided; no `AuditService` entry for booking operations. Personal-data views per §2.8. No personal data in events, outbox payloads, the stamp or logs; `logging-pii.e2e-spec.ts` gains a summary and a panel request and asserts no name or phone appears.

## 7. Seams and integration points

### 7.1 Settlement (`src/sales/settlement/settlement.port.ts`, additive)
```ts
/** A move re-priced the booking (§2.4): the ledger binding posts the delta to the order account. */
bookingMoved(tx: TenantTx, e: { orderId: string; fromTotalMinor: number; toTotalMinor: number; chargeDuePartId: string }): Promise<void>
/** A no-show ended the booking (§2.5): posted like a cancellation without a refund request of its own. */
bookingNoShow(tx: TenantTx, e: { orderId: string; feeMinor: number; refundMinor: number; feeDuePartId: string | null }): Promise<void>
```
- Interim binding: both no-ops; `settled` counts only **revision 0** price lines of a booking that reached `confirmed_paid` (the seed pays at revision 0), so a moved paid booking keeps its paid amount and the difference is outstanding.
- **Posting contract for the ledger binding** (extends booking §7.1): `bookingMoved` → Dr order / Cr revenue for a positive delta, the reverse for a negative one (the refund itself is `refund`); `bookingNoShow` → write the charge part down by its outstanding and charge the fee to the fee part, as `bookingCancelled`.
- `src/sales/orders/orders.service.ts` gains `appendRevision(tx, orderId, { bookingId, reversals, lines, revision, updatedBy })` and `replanCharge(tx, orderId, { amountMinor, dueAt })` (refuses unless the order's bookings are confirmed and the order has exactly one `charge` part), and exports `PRICE_LINE_KINDS` and `TOTAL_LINE_KINDS` (price kinds + `reversal`) so every reader sums the same kinds (`InterimSettlement`, `MyBookingsMapper`, `CustomerBookingsReader`, the fee base).

### 7.2 Readers that must follow the revision rule (binding, T1)
- `src/booking/me/my-bookings.mapper.ts` shows the current revision's lines; `totalMinor` = Σ `TOTAL_LINE_KINDS`.
- `src/booking/customer-summary/customer-bookings.reader.ts` (customers) and the fee base of `cancellation-fee.ts` (booking T5) sum `TOTAL_LINE_KINDS`.

### 7.3 Web action seams
- `web/src/features/reception-calendar/detail/bookingActions.ts`: an ordered list of `{ key, label, icon, variant: primary | secondary | list, visible(booking, viewer), onSelect }` for the panel. This card ships "Přesunout", "Označit jako nedostavil se" and "Zrušit rezervaci"; check-in adds "Check-in" (the filled button), payments "Přijmout platbu", benefit-cards "Ověřit karty".
- `web/src/features/reception-calendar/hover/hoverRows.ts`: extra rows of the hover card (credit, pass) and its buttons (check-in); empty in v1.
- `NewBookingDialog`'s `onCreated(booking, payment)` hook: payments opens "Přijmout platbu" for `at_desk`.
- Customers' `web/src/features/customers/card/cardActions.ts` (customers) gets "Nová rezervace": it opens `/calendar` with router state `{ pickCustomerId }`, and the next empty-slot click prefills that customer.

### 7.4 Later cards (binding notes)
- **check-in:** writes `checked_in` / `completed`, calls `BookingTouch.touch`; completing a booking when it ends must still let reception mark a no-show (§2.5), e.g. by completing only after a grace period or allowing `completed → no_show`.
- **benefit-cards:** produces `attention = verify_benefit` (MS) in `calendar/attention.ts`, the MultiSport legend entry and hover badge.
- **payments:** "Přijmout platbu" in `bookingActions.ts`, `onCreated` for `at_desk`, `BookingTouch.touch` on every settlement; desk payments of played pay-later bookings (booking §16).
- **notifications:** delivers `booking_moved` and the staff `booking_cancelled` rows.

## 8. Business rules per service

### 8.1 Reads (`CalendarService`, `CalendarStampService`, T2)
- Activities: live activities with live resources (`deskMinutes` computed).
- Day: §5.1; `state closed` when no resource has an open range; `span` = the union of open ranges rounded out to whole half hours (rows are 30 minutes, BKG-17); `grid` = the slot starts over the span via `local-time.ts` (DST days: a 23- or 25-hour day has as many rows as it has).
- Week: the Monday of the given date in the centre's calendar; one resolve for 7 days on the resource; bookings of every activity on it.
- Attention and payment per §2.2 (`attention.ts`, pure).

### 8.2 Desk create (`DeskBookingsService.create`, T3)
In the request transaction: (1) actor's staff membership; (2) customer: `CustomerProfileLock.share` + `LIVE_PROFILE` (customers) for `customerProfileId`, else `WalkInService.create` (P2002 on e-mail is impossible: walk-in carries no e-mail here; `INVALID_PHONE` passes through); (3) activity and resource live and linked, length and grid (§2.3; 400 `INVALID_BOOKING_LENGTHS`); (4) staff bookable and not before the current slot (409 `SLOT_UNAVAILABLE`); (5) payment rule (409 `PAYMENT_METHOD_UNAVAILABLE`); (6) `expireStale`; (7) overlap pre-check (409 `SLOT_TAKEN`); (8) quote (`onlineOnly: false`) and fingerprint (409 `PRICE_CHANGED`); (9) `OrdersService.createDraft` (`createdByStaffId`, charge part `dueAt` = end or now) → booking insert (`rethrowBookingOverlap`) → the revision-0 lines (`OrdersService.writeConfirmed(tx, orderId, { lines, updatedBy })`, new: the lines of an order whose booking was created confirmed; refuses an order that already has lines) → participant → event → outbox → `SETTLEMENT.bookingConfirmed`; (10) answer the panel DTO (without writing `booking_view`: the creator just entered the data).

### 8.3 Detail and summary (`ReceptionBookingsService.detail`, `BookingHoverService`, T4)
- `findFirst({ where: { id } })` → null → 404; previews per §2.5 at `now`; history with staff names (`StaffMember → UserAccount`, ADR-0023: null until activated) and resource names for moved events.
- Summary: groups valid on the booking's date from `pricing_group_membership` (non-revoked, `validFrom ≤ date ≤ validUntil` or open), live notes from `customer_note` (newest 2, count), standing (`blockedAt` → blocked; else the eligibility limit check → limited), `owedPastDue`.
- Then `recordView(tx, profileId, booking_view | hover_view)`.

### 8.4 Move (`BookingMoveService`, T5)
§2.4 in this order: booking (404) and movability; target checks (desk rules); `expireStale` on the target; overlap pre-check excluding itself; quote and fingerprint; refund rule; `appendRevision`, `replanCharge`; the version-checked update (P2025 → `BOOKING_CHANGED`, 23P01 → `SLOT_TAKEN`); event, outbox, watch rows, `bookingMoved`. The preview runs the same reads without writing.

### 8.5 No-show and cancel (`BookingFeesService`, T6)
§2.5; the previews in the panel and the actions share `staff-fee-preview.ts` (pure: fee, debt, refund, strike from the fee engine's result, the settled amount, the flags and the viewer's permissions), so the shown fee is the charged fee.

## 9. Dependency-cruiser rules (`api/.dependency-cruiser.cjs`, T1)

| Rule | From | To (forbidden) |
|---|---|---|
| `reception-calendar-pure` (new) | `^src/booking/(calendar/(attention\|grid-span)\|desk/(staff-fee-preview\|desk-rules))\.ts$` | `^(src/(?!booking/(bookings/booking-status\|cancellation/cancellation-fee)\.ts$\|catalogue/availability/(availability\.types\|local-time)\.ts$\|pricing/engine/(money\|pricing\.types)\.ts$)\|generated\|node_modules/@nestjs\|node_modules/@prisma)` |

Changed: `booking-public-surface` allows `calendar/booking-touch` among its targets (check-in, payments and benefit-cards call it). No other module boundary is new: the reception code is inside `src/booking/`. The web gets no new rule: `features/reception-calendar` stays apart from `features/customers` through `features-not-to-each-other`; the picker is in `components/customer-search/`, and the card's "Nová rezervace" entry navigates by route and router state only.

## 10. Seed (`api/prisma/seed/reception.seed.ts`, after customers in `index.ts`; T7)

Idempotent: fixed ids (`RECEPTION_IDS`), instants from the run's centre-local today `D` and now, the booking seed's cancel-overlapping-first rule (booking §10). Every run restores moved, cancelled and no-show-marked seed bookings to their seeded state (revision 0 lines only, the charge part as seeded, events replaced), so QE's moves and fees never leave the seed changed.

**Keycloak + identities (T1, ADR draft F):** `test-sever-reception` (password = username, fixed subject …109, after customers' …107 and …108), reception at sever only.

**Today, jih Squash (CAL-1, CAL-7, BKG-17):**
- 15:00–22:00 on Kurt 1–6 is fully booked with 36 bookings of 30, 60 and 90 minutes: 32 `confirmed_paid` (neutral) and 4 `confirmed_unpaid` (amber). The customers seed's two today bookings (Jiří Novák 19:00 unpaid, Eva Svobodová) are among the 36; the reception seed's desk fillers make up the rest and the totals.
- 8:00–12:00 on Kurt 1–6: 6 `checked_in` and 1 `no_show` (fee line and fee part as a desk no-show would write; the profile is a filler, not a test user, so no test customer becomes blocked). They are written with those statuses only when they have ended by the run's now; a run before 12:00 writes them `confirmed_paid` (dev-environment note: QE runs the seed after 12:00 for the CAL-7 flow).
- One live `held` online hold (Jana Dvořáková, test-customer-trusted: pay later by the trusted flag, so the hold is one the app could have made; G-R3 evidence) on a free Squash slot later today when one exists, else tomorrow 8:00 Kurt 6; `holdExpiresAt = now + 14 min`.
- Eva Svobodová's today booking (customers seed) is the CAL-2 hover target; it must lie on Squash between 15:00 and 22:00, so T7 moves it to Kurt 2 18:00–19:00 (the drawn pinned card) when customers placed it elsewhere, keeping its status: Studenti until 2026-12-31 (pricing seed), 150 Kč debt (customers seed), notes "Preferuje kurt 6" (customers) and **"Platí vždy hotově"** (this seed, by test-reception).

**Tomorrow:** jih Squash Kurt 2 9:00–10:00 free (the walk-in "Petr Novák, +420 777 123 456"; that phone already belongs to the accounts seed's walk-in Petr Novák, so the dialog shows the phone-match notice and offers to pick him: CAL-3, AUTH-5).

**Move (BKG-8):** on the first Monday on or after D+5, Squash Kurt 5 9:00–10:00 `confirmed_paid` at 300 Kč for a desk profile "Karel Svoboda" (default group: Po–Pá 7–15 at 300/h), seeded paid at revision 0; Kurt 5 18:00–19:00 that day free (the 400 band) → moving it leaves 100 Kč outstanding.

**Week (CAL-5):** jih Tenis Kurt 1 in the week containing today: exactly 12 active bookings across the 7 days (the booking seed's test-customer D+6 Tenis Kurt 1 booking counts when it falls in the week); past ones `completed`, the rest `confirmed_paid` / `confirmed_unpaid`.

**Closure (RES-7):** the booking seed's two `confirmed_unpaid` bookings under the Squash Kurt 4 closure (next Wednesday 15:00–18:00) are the flag evidence; no closure is added today (the card's "closure today" line is reassigned to that seeded closure, as resources-opening-hours already noted).

**Outside hours (§2.6):** no seeded row; QE shortens a day's hours through the opening-hours screen over a QE booking and restores them.

**Reassigned seed lines (with reasons):**
- "2 MultiSport to verify" → benefit-cards (no benefit tables yet); their two slots are paid fillers.
- "Squash court 4 closure today" → the seeded next-Wednesday closure (resources-opening-hours note on the card).
- "Petr Dvořák can still be booked at the desk" (customers) → this card's T3 evidence and QE flow.

## 11. Web (strict)

**Routes** (`web/src/app/routes.ts`): `RECEPTION_CALENDAR_ROUTE = '/calendar'` with search params `view=day|week`, `date`, `activity`, `resource` (week), `booking` (the open panel): ids and dates only. `STAFF_HOME_ROUTE` (`/admin`) redirects to `/calendar` (architect's call 14: the drawn sidebar starts with Kalendář).

**Navigation:** `StaffLayout` "Kalendář" first (reception and up), before "Zákazníky" as drawn; the header's `CustomerSearchField` (customers) in navigate mode with the "/" key.

**`screen-reception-calendar` / `-calendar-full` / `-week`** → `web/src/features/reception-calendar/`:
- `ReceptionCalendarView.tsx`: header row (search field, "Nová rezervace" small filled button), date row (‹, "Čtvrtek 30. října" `t-card` that opens the staff date picker G-R7, ›, "Dnes" text button; `ActivitySelect` = `AppSelect`; `SegmentedControl` Den / Týden), `CalendarLegend.tsx` (Zaplaceno, Nezaplaceno Kč, Přišel ✓, Nedostavil se, Proběhlo, Zavřeno; MultiSport hidden, D3). Last activity remembered per device (`localStorage` `bts-reception-activity`, wrapped in try/catch).
- `day/DayGrid.tsx`: CSS grid `64px repeat(n, minmax(96px, 1fr))`, sticky court headers with RES-8 attribute icons (the attribute icons of `web/src/components/select/OptionAttributes.tsx` with their tooltips; booking T7 shares the same icons), half-hour rows (28 px on a fine pointer, 44 px on a coarse pointer, D8 / Q2), dashed half-hour lines, closed time striped, closures as `ClosureBlock` (reason text), the now line, `SlotCell` buttons with "+" on hover and focus only inside staff bookable time from the current slot on, `BookingBlock` (name; longer blocks add "16:30–18:00 · nezaplaceno" etc., D9; marks `kc`, `ns`, `ok`; `past` fade; `held` dashed). Horizontal scroll with a sticky time column beyond the width (tablet, many courts).
- `grid/gridLayout.ts` (pure, tested: minutes → rows, lanes for overlaps), `grid/useGridKeyboard.ts` (roving tabindex: arrows move between cells and blocks, Enter opens, Esc closes the panel or leaves move mode).
- `week/WeekGrid.tsx` (7 day columns, today tinted with the now line, `ResourceSelect.tsx` = `AppSelect` over the activity's courts) reusing the grid parts.
- `hover/BookingHoverCard.tsx`: MUI `Popper` beside the block (290 px, as drawn), opened after 400 ms of hover or keyboard focus, closed on leave or Esc; avatar initials, name, phone (`tel:` link through `contactLinks.ts`), badges (groups "Student do 31. 12. 2026" `b-student` for `desk_verified`, others `b-paid`; debt `b-unpaid` "Dluh 150 Kč"; standing), rows Rezervace / Zaplaceno / Zbývá zaplatit / Poznámka, "Otevřít" secondary button; rows from `hoverRows.ts`.
- `detail/BookingPanel.tsx`: the side panel beside the grid on wide screens; below 1100 px a right `Drawer` over the grid (G-R9); the header with the state badge and close; the customer row linking to `/customers/:id` (customers); when and where; the lines, Zaplaceno, Zbývá zaplatit, the caption (payment way, other debt); actions from `bookingActions.ts`; `NoShowDialog.tsx`, `CancelDialog.tsx` (fee, debt or refund line, strike line, "Prominout poplatek" switch for centre admins, the confirm interaction 5.2/2); the closure / outside-hours banner; `BookingHistory.tsx`.
- `move/useMoveMode.ts` ("Přesunout" → the grid highlights the cells where the booking fits, the panel shows "Vyberte nový termín" and "Zrušit přesun"; days and the activity's courts can change while in move mode), `move/useBlockDrag.ts` (native Pointer Events, no new dependency; a long press of 250 ms on touch; snaps to the slot grid; an invalid drop springs back), `move/MoveConfirmDialog.tsx` (from → to, the new price with `NumberGlide`, "+100 Kč k doplacení" / "stejná cena" / refund unavailable, "Přesunout" confirm).
- `new/NewBookingDialog.tsx` (`screen-reception-new-booking`): the slot card "Squash · Kurt 3 / Čt 30. 10. · od 17:00" with "Změnit" (court and start dropdowns, G-R12), "Délka" `SegmentedControl` from `deskMinutes` when ≤ 6 options, else an `AppSelect` (lengths that do not fit are disabled with a tooltip, G-R13), the customer field = `CustomerSearchField` pick mode with `limit` 6 and no "Zobrazit všech" (D7), the picked customer card (avatar, name, phone, group badges, standing warnings G-R15, remove), "Walk-in bez účtu" → `WalkInFields.tsx` (Jméno, Příjmení, Telefon; D4; the phone-match notice through `POST /customers/search` with the parsed phone, "Vybrat" picks the match, G-R14), add-ons (G-R18), the price row ("Cena · 17:00–18:00", the caption from `appliedGroups` / "Běžná cena", `NumberGlide`; from `POST /pricing/desk-quotes`, debounced 200 ms), the two `SelectableCard`s "Zaplatit teď" / "Zaplatit později" (the reason caption from `/reception/bookings/pay-later`, disabled with its reason, D6), "Zrušit" text and "Vytvořit rezervaci" filled with the confirm interaction.
- `live/useCalendarStamp.ts`: the stamp query (`refetchInterval` 4 s, `refetchIntervalInBackground: false`); a changed stamp invalidates the view; blocks that appear by a live update enter with the 8 px rise once (G-R8), nothing else re-animates; a failed poll shows the quiet "Neaktuální · obnovit" line after 3 failures (G-R8).

**Shared:** `web/src/utils/bookingFormat.ts` (booking T7; created here if it has not landed) for "Čt 30. 10. · 18:30–19:30"; `web/src/utils/localTime.ts` (centre zone); the staff-name formatter "Petra K." moves from the customers feature to `web/src/utils/staffName.ts` on this second use; `NumberGlide`, `AppSelect`, `SegmentedControl`, `SelectableCard`, `AppDialog`, `StatusBadge` as built.

**i18n:** `receptionCalendar.*`, `receptionBooking.*`, `errors.<CODE>` in cs and en. **Checklist (strict):** tokens only, `--mui-*` asserted on block states (paid, unpaid, no-show, held, past opacity, closure stripe), marks and badges; ≥ 44 px for slot cells and blocks on a coarse pointer, for dialog controls and panel actions everywhere; loading / empty / error states per the gap list; blocks enter column by column on the day view and day by day on the week view on first view only (design-language §5.3), never on a refetch or an interaction; hover tracks with `track-in` / `track-out`; reduced motion respected; full keyboard use (NFR-5).

### 11.1 Deviations from the mockups (each gets its strict-mode line in the running notes)
- **D1** The hover card hides "Kredit", "Permanentka", the MultiSport badge and the "Check-in" button until credit, passes, benefit-cards and check-in; "Otevřít" stays (as a single full-width secondary button).
- **D2** The panel hides "Check-in" and "Přijmout platbu" (so "Přesunout" spans the row) and the "kredit 240 Kč" part of the customer row.
- **D3** The legend omits "MultiSport MS" until benefit-cards.
- **D4** The walk-in has separate "Jméno" and "Příjmení" fields (names live on `Person` as first and last; one drawn field cannot be split reliably).
- **D5** The price caption reads the applied groups as data: "Cena skupiny Studenti, nejnižší ze skupin Studenti a Členové" instead of the drawn "Studentská cena, nejnižší ze skupin Student a Člen".
- **D6** "Zaplatit teď" reads "Na recepci" under its label instead of "Hotově, terminál, kredit" (no method is recorded before payments); "Zaplatit později" shows the actual reason ("Povoleno pro skupinu Členové", "Povoleno pro squash", "Důvěryhodný zákazník") or why not.
- **D7** The picker in the dialog shows "6 z 37 · upřesněte jménem nebo telefonem" without "Zobrazit všech 37": leaving the dialog would lose the booking, and the query may not travel in a URL (customers architect's call 1).
- **D8** On a coarse pointer (tablet) the rows are 44 px and the day scrolls vertically; on a fine pointer they are 28 px as drawn (owner question Q2).
- **D9** Second lines of longer blocks show the time and only the states the system knows ("zaplaceno", "nezaplaceno", "přišel", "nedostavil se"), not the drawn payment ways ("kreditem", "faktura", "kartou online", "permanentka").
- **D10** "Nová rezervace" in the header opens the dialog with the court and start to choose (the dialog is drawn only from a slot).

### 11.2 Gap drawings (the orchestrator draws them with `/generate-mockups` in gap mode before the web tasks)
Grid (before T8):
- **G-R1** Loading skeleton of the day and week grids; the error state with "Zkusit znovu".
- **G-R2** A closed day ("V neděli 2. 11. je squash zavřený" + the next open day link); an activity with no live courts; a centre with no activity (empty state).
- **G-R3** A held booking block (dashed outline, "Rezervuje online", the hold's end in the hover card).
- **G-R4** A booking under a closure (warning mark, the closure block beside it) and a booking outside shortened hours; their hover card line.
- **G-R5** A booking of another activity on a shared court ("Nohejbal" caption).
- **G-R6** Past empty time without "+", a court with shorter hours (striped rows inside the day), the focused-cell state for keyboard use, overlapping imported-history blocks in lanes.
- **G-R7** The date title opening the staff date picker (no horizon, past days allowed); "Dnes" on today.
- **G-R8** A live-arrived block entering; the "Neaktuální · obnovit" line after failed polls.
- **G-R9** Tablet widths (768 and 1024 px, 44 px rows), the panel as a right drawer, many courts with horizontal scroll.
- **G-R10** Week view: a fully closed day, the court dropdown open, a day of a 60-minute activity (Tenis) on half-hour rows.

Hover card (before T8):
- **G-R11** The v1 card (D1): paid, unpaid with outstanding, no phone, a desk profile, no notes, more than 2 notes ("+3 další"), blocked and limited badges, a held booking.

New booking (before T9):
- **G-R12** From the header: date, court and start dropdowns; "Změnit" open from a slot.
- **G-R13** Lengths that do not fit disabled; the length dropdown when there are more than 6.
- **G-R14** The walk-in state with Jméno / Příjmení / Telefon (D4) and the phone-match notice "Tento telefon už má Petr Novák · Vybrat"; `INVALID_PHONE` on the field.
- **G-R15** A picked customer with warnings that do not stop the desk: "Online rezervace zablokované", "Rezervace jen se zálohou", "Dluh 150 Kč".
- **G-R16** Errors: time just taken (toast and grid refresh), price changed (banner with the new price), unpriced slot ("Bez ceny", create disabled).
- **G-R17** v1 payment cards (D6): "Zaplatit později" allowed with each reason, and disabled with "Pro tohoto zákazníka nepovoleno" / "Pro walk-in nepovoleno".
- **G-R18** Add-ons in the dialog (toggle and quantity per add-on, desk-only add-ons included).

Panel, move and fees (before T10):
- **G-R19** The v1 panel (D2) for: unpaid, paid, past, held (read-only), cancelled, no-show and expired (no actions), a walk-in, imported history.
- **G-R20** Move mode (highlighted fitting cells, the panel line "Vyberte nový termín" + "Zrušit přesun"), the drag ghost and an invalid drop, `MoveConfirmDialog` with "+100 Kč k doplacení", "stejná cena", and the refund-unavailable state.
- **G-R21** No-show dialog: unpaid (fee becomes debt), paid (fee from the payment), strike "1. přestupek z 2" and "Tím dosáhne limitu", 0 % fee, before the start (action disabled, "Až po začátku hry").
- **G-R22** Cancel dialog: tier fee, free under a closure / outside hours, "Prominout poplatek" for centre admins, refund unavailable, after the start (disabled, "Hra už začala · označte nedostavení").
- **G-R23** `FEE_CHANGED` and `BOOKING_CHANGED` (the panel refreshed with a short note).
- **G-R24** The closure / outside-hours banner in the panel ("Kurt je v tu dobu zavřený: Údržba kurtu. Přesuňte rezervaci, nebo ji zrušte bez poplatku.").
- **G-R25** History rows per event kind: created online / at the desk, confirmed, moved ("Přesunuto z Kurt 3 · 17:30 na Kurt 5 · 18:30"), cancelled with or without fee, fee waived, no-show, expired, released.
- **G-R26** The customer card's action row with "Nová rezervace" (customers D2 hides the row while it is empty), and the calendar's "Vyberte termín pro Evu Svobodovou" line while a customer is preselected.

## 12. Tasks

At most 3 in parallel. Phase A: T1. Phase B: T2 ∥ T3 ∥ T4. Phase C: T5 ∥ T6 ∥ T7. **Gap drawings G-R1–G-R26 before phase D.** Phase D: T8 ∥ T9. Phase E: T10. Phase F: QE. Each task appends to the LOCKED plan's `## Implementation notes (running)` as it works and commits from a private index (`.wiki/dev-environment.md`, "Several agents at once"). **Per-task gate:** `npm run ts:check`, `npm run lint:check`, `npm run knip` in the touched workspace plus the touched test files; the full `node scripts/verify.mjs` (and `npm run test:e2e:pg` in `api/`) runs at each phase end.

**Tokens:** as the pricing design §9, the booking design §11 and the customers design §12 (`tok`, `ctok`, `$ADMIN`, `$REC`, `$CUST`, `J='-H "Host: jih.localhost"'`), plus `REF=$(tok test-reception-refund); SREC=$(tok test-sever-reception); S='-H "Host: sever.localhost"'`.

**T1 (api-dev): schema, migrations, ERD, seams.**
- Files: `api/prisma/schema.prisma` + migrations `*_reception_calendar`, `*_reception_calendar_checks` (§3.2); `docs/erd.md` (§3.3, Choices 59–62, `Last updated`); `keycloak/realm-export.json` (`test-sever-reception`), `api/prisma/seed/identities.seed.ts`, `people.ids.ts`; `src/common/dto/error.dto.ts` (3 codes); `src/sales/settlement/{settlement.port.ts, interim-settlement.ts}` (§7.1); `src/sales/orders/orders.service.ts` (`appendRevision`, `replanCharge`, `writeConfirmed`, the kind lists); `src/booking/me/my-bookings.mapper.ts` (current revision); `src/booking/calendar/booking-touch.ts`; `src/booking/config.ts`; `src/booking/booking.module.ts` (export `BookingTouch`); `src/customer/customer.module.ts` (export `WalkInService`); `src/audit/personal-data-access.service.ts` (`recordView`; customers' file); `api/.dependency-cruiser.cjs` (§9).
- Interfaces: `BookingTouch.touch(tx, bookingIds: readonly string[], updatedBy: string | null): Promise<void>`; `OrdersService.appendRevision(tx, orderId, { bookingId, revision, reversals: OrderLineDraft[], lines: OrderLineDraft[], updatedBy })`, `replanCharge(tx, orderId, { amountMinor, dueAt, updatedBy }): Promise<{ duePartId }>`, `writeConfirmed(tx, orderId, { lines, updatedBy })`; `reversalOf(line): OrderLineDraft` (pure, `order-lines.ts`); `PersonalDataAccessService.recordView(tx, profileId, kind: 'hover_view' | 'booking_view')`.
- Tests: `booking-constraints.e2e-spec.ts` (§3.2); `test/sales/orders.e2e-spec.ts` (new: append, replan refusals, kind lists); `test/sales/interim-settlement.e2e-spec.ts` (revision 0 only); `test/booking/my-bookings.e2e-spec.ts` (booking T5's; a moved booking shows the current lines) or a T1 probe when T5 has not landed; `personal-data-access.e2e-spec.ts` (coalescing per kind).
- Accept: drift check empty; seed twice → identical counts; `tenancy-invariants` green.
- Evidence (psql, real stack): `\d+ sales_order_line` shows `revision` and `sales_order_line_amounts` with the `reversal` branch; `INSERT … kind 'reversal', amount_minor 100` → CHECK violation; `select unnest(enum_range(null::data_access_kind))` lists `booking_view`; a token for `test-sever-reception` from Keycloak (`tok`) succeeds.

**T2 (api-dev; after T1): calendar reads and stamps.**
- Files: `src/booking/calendar/{calendar.controller.ts, calendar.service.ts, calendar-stamp.service.ts, calendar.dto.ts, calendar.mapper.ts, attention.ts, grid-span.ts}`; tests `test/booking/{reception-calendar.e2e-spec.ts, calendar-attention.e2e-spec.ts (probe, pure)}`, `test/pg/reception-day-performance.e2e-spec.ts`; `api/test/config/jest-e2e-pg.json`.
- Tests: shown set (statuses, stale holds hidden, other activities on a shared court, imported history); attention precedence each case; payment state through the interim settlement (paid seed vs unpaid, a moved booking via a fixture); span and grid on DST days (2026-10-25, 2027-03-28) and a closed day; closures with reasons; outside hours after an exception shortens the day; week Monday computation across a month end; stamp changes on insert, status change, move out of the window, a hold going stale (frozen clock), a closure soft delete, and not otherwise; foreign ids 404; resource not for activity 400.
- Evidence (`$J`, `$REC`): `GET /reception/calendar/day?activityId=<squash>&date=<D>` → 6 resources, 36 bookings in 15–22 (+7 in the morning), 4 with `attention unpaid`, 1 `no_show`, 6 `checkedIn`; `GET …/day/stamp` twice → same; `POST /bookings` online hold by `$CUST` on a free Squash slot → the next stamp differs and the day shows a `held` block; `GET …/day?date=<next Wednesday>` → two Kurt 4 bookings with `attention closure`; `GET /reception/calendar/week?activityId=<tenis>&resourceId=<tenis kurt 1>&date=<D>` → 12 bookings; `$SREC` on `$J` → 404; `npm run test:e2e:pg` prints the day p95 < 300 ms and stamp p95 < 30 ms.

**T3 (api-dev; after T1): desk create and pay later.**
- Files: `src/booking/desk/{desk-bookings.controller.ts, desk-bookings.service.ts, desk-bookings.dto.ts, reception-booking.mapper.ts (the create answer; T4 extends it), desk-rules.ts (pure lengths and start rule)}`; tests `test/booking/desk-bookings.e2e-spec.ts`; `test/pg/reception-concurrency.e2e-spec.ts` (the create race).
- Tests: §2.3 and §8.2 each rule and error; walk-in and booking atomic (a `SLOT_TAKEN` leaves no profile); merged profile → 409; lock call asserted (`jest.spyOn`, PGlite); debt, limited and blocked customers booked at the desk; pay later reasons and refusal; `at_desk` due now; desk add-on; price changed; the event, outbox and participant rows; a stale hold under the slot expired first.
- Evidence (`$J`, `$REC`): `POST /pricing/desk-quotes` Squash Kurt 2 tomorrow 9:00 60 min `customerProfileId null` → total and fingerprint; `POST /reception/bookings` with `walkIn { "firstName":"Martin", "lastName":"Šťastný", "phone":"+420 608 220 000" }`, `payment at_desk` → 201 `confirmed_unpaid`, `source desk`; psql: one new profile, one booking with `created_by_staff_id` of test-reception, its `booking_confirmed` row; the same window again → 409 `SLOT_TAKEN`; `GET /reception/bookings/pay-later?activityId=<squash>&date=<D+3>&customerProfileId=<test-customer>` → `allowed, group, Členové`; `POST /reception/bookings` for Petr Dvořák (blocked, customers seed) on a free slot → 201 (CUS-7 "reception can still serve them").

**T4 (api-dev; after T1): panel and hover summary.**
- Files: `src/booking/desk/{reception-bookings.controller.ts, reception-bookings.service.ts, reception-booking.dto.ts, booking-hover.service.ts, booking-hover.mapper.ts, staff-fee-preview.ts}`, `reception-booking.mapper.ts`; tests `test/booking/{reception-booking-detail.e2e-spec.ts, booking-hover.e2e-spec.ts, staff-fee-preview.e2e-spec.ts (probe, pure)}`; `test/logging/logging-pii.e2e-spec.ts` (summary and panel requests).
- Tests: every DTO field from the seed shapes; current lines after a fixture move; previews for each §2.5 case (paid, unpaid, flagged, 0 %, waivable only for admins, refund permission); history names and moved details; groups valid on the booking's date (not today); notes newest 2 and count, deleted notes excluded; one `hover_view` / `booking_view` per 5 minutes per kind (frozen clock); `Cache-Control: no-store`.
- Evidence (`$REC`): `GET /reception/bookings/<eva today>/summary` → Studenti until 2026-12-31, `debtMinor 15000`, notes "Platí vždy hotově" and "Preferuje kurt 6"; psql: one `hover_view` row by test-reception; again within 5 min → still one; `GET /reception/bookings/<eva today>` → one `booking_view`, `actions.noShow.allowed false` (`not_started`) before the start.

**T5 (api-dev; after T3): move.**
- Files: `src/booking/desk/{booking-move.service.ts, booking-move.dto.ts}` (+ routes on `reception-bookings.controller.ts`); tests `test/booking/booking-move.e2e-spec.ts`, `test/pg/reception-concurrency.e2e-spec.ts` (move races).
- Tests: §2.4 each rule: movable statuses; target rules; same price, higher, lower (unpaid: part follows; paid lower: 403 without the permission, 409 `REFUND_UNAVAILABLE` with it); reversal lines and revisions after two moves; current lines and total; due part re-planned (amount, `dueAt` for pay later only); version race → 409 `BOOKING_CHANGED`; 23P01 → `SLOT_TAKEN`; outbox dedupe per revision; watch rows for the freed part only; preview equals the move.
- Evidence (`$REC`): `POST /reception/bookings/<karel monday>/move-preview {"resourceId":"<kurt5>","startsAt":"<monday 18:00 from the day grid>"}` → `fromTotalMinor 30000, toTotalMinor 40000, differenceMinor 10000, outstandingAfterMinor 10000`; `POST …/move` with its fingerprint and version → 200, `payment { settledMinor 30000, outstandingMinor 10000 }`; psql: 1 `reversal` line −30000 and 1 `court_time` 40000 at revision 1, the charge part 40000, a `moved` event, one `booking_moved` row; the same move again with the old version → 409 `BOOKING_CHANGED`; rerun the seed → the booking is back at 9:00, revision 0.

**T6 (api-dev; after T4): no-show and staff cancel.**
- Files: `src/booking/desk/{booking-fees.service.ts, booking-fees.dto.ts}` (+ routes); `src/booking/cancellation/cancellation.service.ts` (booking T5; `cancelCore` extracted); tests `test/booking/booking-fees.e2e-spec.ts`, `test/booking/cancellation.e2e-spec.ts` (booking T5's; unchanged behaviour of the customer path).
- Tests: §2.5 each rule: no-show before start, after start, a day later; fee kinds; unpaid → fee part, the customer then has debt and is blocked online; strike written at 0 %; paid with fee < settled → refund rule; staff cancel tiers at each boundary (frozen clock), flagged free and strike-free, waiver by admin and 403 for reception with a `fee_waived` event, after the start refused (flagged allowed); `FEE_CHANGED`; version race; outbox and watch rows on cancel only.
- Evidence (`$REC`, `$ADMIN`): create a booking in the current slot for a walk-in "QE Nedostavil" (`POST /reception/bookings`), then `POST …/no-show {"expectedFeeMinor":<preview>,"expectedVersion":<version>}` → 200 `no_show`; `GET /reception/bookings/<id>/summary` → `debtMinor` = the fee (a QE walk-in, so no test customer stays in debt); psql: `limit_strike true`; cancel one of the next-Wednesday closure bookings as `$REC` with `expectedFeeMinor 0` → 200 `cancelled`, no strike, `details.reason closure`; cancel a QE booking 10 h ahead with `waiveFee true` as `$REC` → 403, as `$ADMIN` → 200 and a `fee_waived` event; rerun the seed afterwards.

**T7 (api-dev; after T1): seed.** Files: `api/prisma/seed/{reception.seed.ts, index.ts, people.ids.ts}`; `.wiki` lines go to the report (dev-environment: run the seed after 12:00 for the morning statuses; `test-sever-reception`). Accept: seed twice → identical counts; a moved, cancelled or no-show-marked seed booking is restored by a rerun; the T2–T6 evidence numbers hold on a fresh seed. Evidence: psql counts per status for today's Squash 15–22 (32 paid, 4 unpaid) and the morning (6 checked in, 1 no-show after 12:00); 12 Tenis Kurt 1 bookings this week; the Monday Karel Svoboda booking at 30000 revision 0.

**T8 (web-dev; after T2, T4 and G-R1–G-R11): day and week grids, live updates, hover card.** Files: §11 `features/reception-calendar/{ReceptionCalendarView.tsx, CalendarLegend.tsx, day/*, week/*, grid/*, hover/*, live/*}`, routes, `StaffLayout.tsx` nav and the `/admin` redirect, `web/src/utils/staffName.ts` (moved), i18n, RTL + MSW tests (the far-timezone pattern; `gridLayout.ts` unit cases; stamp-driven refetch with fake timers; hover intent: no summary request under 400 ms). Evidence (agent-browser, test-reception + TOTP, `http://jih.localhost:5173/calendar`): today's Squash as drawn (the counts above, amber Kč on 4, red on the no-show, ✓ on 6, past faded, the now line), `--mui-*` asserted on the block states; hover Eva's block 500 ms → the card with Studenti, Dluh 150 Kč and both notes; a quick sweep across 10 blocks → no summary request in the network log; "›" then "‹" with no visible load; a booking made online in a second tab (test-customer) appears within 5 s with its enter animation; the next Wednesday shows Kurt 4's two flagged bookings; Týden + Tenis Kurt 1 → 12 blocks; keyboard: Tab into the grid, arrows, Enter on a block opens the panel stub; at 768 px the rows are 44 px.

**T9 (web-dev; after T3 and G-R12–G-R18): new booking.** Files: §11 `new/*`, the `limit` prop on `web/src/components/customer-search/CustomerSearchField.tsx` if customers did not ship it, i18n, tests. Evidence (agent-browser, test-reception): tomorrow's Squash Kurt 2 9:00 "+" → the dialog prefilled; 60 min; "Walk-in bez účtu", "Petr" / "Novák" / "+420 777 123 456" → the phone-match notice → "Vybrat" → Petr Novák picked → "Zaplatit teď" → "Vytvořit rezervaci" → the confirm state, the block appears amber; a second booking for test-customer on a free slot shows "Cena skupiny …, nejnižší ze skupin Studenti a Členové" and "Zaplatit později · Povoleno pro skupinu Členové"; Petr Dvořák picked shows the block warning and still books.

**T10 (web-dev; after T5, T6, T8 and G-R19–G-R26): panel, move, fees, card action.** Files: §11 `detail/*`, `move/*`, `customers/card/cardActions.ts` entry (customers' file, one entry), i18n, tests. Evidence (agent-browser): click Karel Svoboda's Monday booking → the panel as drawn under D2 with "Zaplaceno"; "Přesunout" → move mode → Kurt 5 18:00 → "+100 Kč k doplacení" → confirm → the panel shows "Zbývá zaplatit 100 Kč" and the history "Přesunuto z Kurt 5 · 9:00 na Kurt 5 · 18:00 · Petra K."; drag a QE booking to another court and confirm; no-show on a started QE booking with the fee and strike lines; cancel a closure-flagged booking free; as test-centre-admin waive a fee; from Eva's card "Nová rezervace" → the calendar with "Vyberte termín pro Evu Svobodovou" → a slot → the dialog with Eva picked.

**QE (phase end, quality-engineer):** runs `npm run test:e2e`, `npm run test:e2e:pg` and `node scripts/verify.mjs`, then the real stack per the doctrine (seed after 12:00). Authors and commits `e2e/web/specs/reception-calendar.spec.ts`, `reception-new-booking.spec.ts`, `reception-move.spec.ts`, `reception-fees.spec.ts`, each cleaning up (QE bookings cancelled, the seed rerun in `afterAll` for moved seed rows, hours restored). Flows:
- CAL-1/7, BKG-17: the T8 grid checks at 1280 px and 1024 px; the 8-item checklist.
- CAL-2/XC-16: hover card content; exactly one `hover_view` per first hover and one `booking_view` per first panel open (psql); none for a sweep or the grid.
- CAL-3/BKG-8/AUTH-5: the T9 flows; the walk-in claim path stays (the created desk profile is claimable by phone at the desk, customers).
- BKG-8 move: the Monday 300 → 400 case; a drag across courts; a move into a taken slot refused with the toast.
- BKG-9/7/13: no-show on an unpaid booking of a QE walk-in → its debt in the hover card and on its customer card, the strike counted; cancel tiers; waiver by the admin only.
- RES-7 and §2.6: the closure-flagged bookings; shorten a day's hours over a QE booking → `outside_hours`, then restore.
- CAL-4/NFR-2: a second browser context books online → visible in ≤ 5 s; day switch time and first paint < 1 s (Performance API marks in the report).
- CAL-5: the Tenis week; CAL-6: 768 px with touch emulation (44 px rows, drawer panel, long-press drag).
- XC-3: test-sever-reception sees sever only; jih booking ids on the sever host → 404; a jih booking id in the sever web URL → the not-found state.
- Every displayed amount came from a calendar, panel, preview or desk-quote DTO (network log, XC-8).

### 12.1 Security test plan
- **Staff routes** (`expectStaffProtected`, every reception route): no token 401; a customer token → the unknown-route 404; foreign-centre staff (test-sever-reception on jih) → 404; no `otp` → 403 `TWO_FACTOR_REQUIRED`; reception with `waiveFee: true` → 403 `FORBIDDEN`; a refund > 0 (move to a cheaper slot of a paid booking, a paid no-show below 100 %) as reception without `canRefund` → 403, as test-reception-refund → 409 `REFUND_UNAVAILABLE` (v1).
- **Support** (`expectSupportProtected`, customers): an active support grant holder gets 404 on every reception route; the route inventory still pins exactly customers' four support routes.
- **XC-3** (`expectForeignCentre404`): `bookingId` in every path, `activityId`, `resourceId`, `customerProfileId`, `addOnId` in bodies and queries with sever's ids on jih.
- **Whitelist 400s:** `status`, `source`, `origin`, `createdByStaffId`, `bookerProfileId`, `orderId`, `payLater`, `priceMinor`, `totalMinor`, `amountMinor`, `qrToken`, `holdExpiresAt`, `cancellationPolicyId`, `revision` on create and move; `feeMinor`, `refundMinor`, `strike` on no-show and cancel; both `customerProfileId` and `walkIn`, neither; `walkIn.email`; minutes off the grid or out of range; naive instants; quantities out of range.
- **XC-8:** create and move never trust a client total: only the fingerprint is compared and the server's quote is stored; fees: only `expectedFeeMinor` is compared.
- **XC-7:** the pg concurrency spec (§6); a move overlapping itself partially (same resource, shifted by one slot) succeeds.
- **No PII leaks:** events, outbox payloads and the stamp hold ids, instants, minutes and amounts only (asserted on the written rows); `logging-pii.e2e-spec.ts` (summary, panel, create with a walk-in); `Cache-Control: no-store` on every reception answer; the web puts only ids and dates in `/calendar` URLs (RTL asserts the router state for the preselected customer).
- **Personal-data log:** append-only (customers' grant); hover and panel rows written per §2.8; the grid writes none.

## 13. Review focus
- The shown-bookings predicate and the active predicate equal customer-booking's (`effectiveStatus`, `INACTIVE_STATUSES`, imported history), and every desk insert and move expires stale overlapping holds first.
- 23P01 and P2025 mapped at the call site by the model written (ADR-0042): `SLOT_TAKEN`, `BOOKING_CHANGED`; never 404 or 500 on a race.
- Lines append-only from confirmation: no code path deletes or updates a line of a confirmed booking; `reversal` negates exactly revision r; every reader sums `TOTAL_LINE_KINDS`; the interim settlement counts revision 0 only.
- The charge part is re-planned only by `replanCharge`, only for a confirmed booking with one charge part; fee parts never change.
- Fees: the shown fee is the charged fee (one pure preview); flagged cancellations are free and strike-free; the waiver is centre admin only; refunds need the permission and go through `SETTLEMENT` only.
- The desk path never calls the online eligibility or block checks; it takes the profile share lock.
- Personal-data views: logged only for the summary and the panel, coalesced; no prefetch of either; names only in the grids.
- The stamp covers every write that changes a booking's look (the touch rule) and leaks nothing.
- Web: no instant built in the browser (all from `grid`); no money computed in the browser; copy promises no payment, check-in or e-mail the system does not make (D1, D2, D6).

## 14. Risks
- **Two in-flight cards underneath.** This design edits booking T5's and customers' files additively (`cancellation.service.ts`, `my-bookings.mapper.ts`, `customer-bookings.reader.ts`, `personal-data-access.service.ts`, `cardActions.ts`, `CustomerSearchField.tsx`). Mitigation: it starts after both are on `main` (Dependency, top); T1 lists every touched foreign file.
- **The revision model touches money readers.** Mitigation: one exported kind list; a spec per reader; the ledger card inherits the posting contract (§7.1).
- **Polling load** (one stamp per open reception tab every 4 s). Mitigation: the stamp is one indexed statement (p95 ≤ 30 ms); visible tabs only; per-IP limits have room (ADR-0012: 600 per minute, a tab uses 15); SSE is the documented upgrade if hosting measures otherwise (§17).
- **Tablet ergonomics** (28 px rows vs 44 px targets). Mitigation: Q2 with a recommendation; D8 already applies it.
- **No desk payments before P2** (Q1): the calendar shows played pay-later bookings amber; the first live centre needs payments.
- **Seed time dependence** (the morning statuses). Mitigation: the rule in §10 and the dev-environment note; QE runs after 12:00.

## 15. Questions for the owner
1. **Until online and desk payments ship (P2), reception cannot record in the app that a booking was paid at the desk**; a booking stays "Nezaplaceno · Kč" after the customer paid in cash. A temporary "mark paid" flag would create money records the ledger later cannot reconcile. Is that acceptable for the internal builds before P2? **Recommendation:** yes; Payments is the next money card and the first live centre needs it anyway.
2. **The reception day view's rows are 28 px (the drawn "fits about one screen"), below the 44 px touch target of NFR-5.** **Recommendation:** keep 28 px with a mouse and use 44 px on a touch screen (tablet), where the day scrolls vertically; desktop reception keeps the whole day on one screen.

### 15.1 Architect's calls (recorded, overrulable)
1. v1 records no desk payment; desk bookings are `confirmed_unpaid`; "Zaplatit teď" only opens the payment at once; the charge falls due at the end of the slot (§1.1, payments design §13.10).
2. A walk-in is created in the booking's transaction, never before it.
3. Desk lengths are any multiple of the slot between the activity's minimum and maximum.
4. The desk books inside staff-bookable time (open minus closures, no horizon), from the slot that contains now.
5. Debt, the BKG-7 limit and the staff block never stop a desk booking; they are shown as warnings.
6. A move stays within the booking's activity, on a booking that is confirmed and has not ended; checked-in bookings are not moved in v1.
7. A move appends reversal lines and the next revision's lines; it re-plans the one charge part in place.
8. A move is always re-priced at the current price lists and the booker's current groups.
9. No-show from the start on, without an upper bound; it always counts as a strike, even at a 0 % fee.
10. A no-show refunds what was prepaid beyond the fee, like a cancellation (v1: unsupported → refused).
11. Staff cancel before the start; a booking under a closure or outside shortened hours may be cancelled until its end, free of fee and strike.
12. A fee waiver is the centre admin's (spec §2.2); a refund needs the Refund permission.
13. The reception code lives in the booking module (`src/booking/calendar/`, `src/booking/desk/`), which owns every booking write.
14. `/admin` redirects staff to `/calendar`, the sidebar's first item.
15. Live updates poll a change stamp every 4 s; a full refetch every 60 s and on focus.
16. Grid names are not logged; the hover card and the panel are logged views, coalesced per 5 minutes.
17. Bookings of other activities on a shared court are shown in its column.
18. Bookings outside shortened hours are flagged like closures (derived, no e-mail).
19. Held online bookings are shown read-only with a dashed outline.
20. The hover card opens after 400 ms of hover or focus.
21. The walk-in has first and last name fields; the picker in the dialog shows 6 rows without the full-list link.
22. Drag and drop uses native Pointer Events (no new dependency), long press on touch.

## 16. ADR drafts (draft, number at wiki-sync; after customers')
- **ADR-A — Reception writes live in the booking module; desk bookings confirm at once.** Desk create, move, no-show and staff cancellation are `src/booking/desk/`, calendar reads `src/booking/calendar/`, so one module writes every booking under XC-7 with the same stale-hold expiry, overlap mapping (ADR-0042) and version checks (409, never 404). A desk booking is `confirmed_unpaid` at once (`source desk`, `createdByStaffId`), for a picked live profile under the shared profile lock or a walk-in created in the same transaction; it ignores the online eligibility checks. Staff and customer cancellations share one core; the shown fee is the charged fee. Implements BKG-8, BKG-9, CAL-3; ERD Choice 62.
- **ADR-B — Live calendar by a polled change stamp.** Day and week views have a stamp (a hash of the window's booking and closure counts and latest updates, plus holds gone stale); the web polls it every 4 s while visible and refetches on change, with a full refetch every 60 s and on focus. Any write that changes a booking's look without touching its row calls `BookingTouch.touch`. Why: no long-lived connections, nothing to fan out across replicas, works through any ingress and with bearer tokens; meets NFR-2's 5 s. SSE stays the upgrade path. Implements CAL-4, NFR-2.
- **ADR-C — A move re-prices by appending a revision.** From confirmation, order lines are append-only: a move appends `reversal` lines negating the current revision and the new quote's lines at the next revision (`OrderLine.revision`); the current price is the highest revision. The single charge due part is re-planned in place. A lower price than what was settled is a refund through `SETTLEMENT` (Refund permission; unsupported until credit or payments). `SETTLEMENT` gains `bookingMoved` and `bookingNoShow`, with the posting contract of the reception-calendar design §7.1. Extends the customer-booking settlement ADR draft and ADR-0043; ERD Choices 60, 61.
- **ADR-D — Staff fee rules.** No-show from the start on, a strike always, the policy's no-show fee; staff cancellation before the start with the tier fee; a booking under a closure or outside shortened hours is cancelled free of fee and strike (RES-7); only the centre admin waives a fee; a refund needs the Refund permission. Flags (closure, outside hours) are derived, never stored. Implements BKG-9, BKG-6 at the desk, RES-7, spec §2.2; extends ADR-0038; ERD Choice 59.
- **ADR-E — Personal-data views in the calendar.** The day and week grids show the booker's name without logging; the hover card (`hover_view`) and the booking panel (`booking_view`) are logged, coalesced per actor, profile and kind per 5 minutes; the web asks for a hover card only after 400 ms and never prefetches it or the panel. Extends the customers personal-data ADR draft; implements XC-16 for CAL-2.
- **ADR-F — Dev realm: a sever reception user.** `test-sever-reception` (password = username, subject …109), reception at sever only, for the cross-centre checks of the calendar. Extends ADR-0020.

## 17. Open questions

**This card closes:**
- Flag bookings left outside shortened hours, a new closed day or a shortened season (resources-opening-hours): yes, derived, no e-mail (§2.6, ADR draft D).
- The reception desk booking must take `CustomerProfileLock.share` (customers): §6.
- The hover view `hover_view` (customers reassigned): §2.8.
- Petr Dvořák's desk booking (customers reassigned): T3 evidence.

**New:**
- Staff bookings outside opening hours (private events, a tournament set-up) are refused in v1. Owner: design, when a centre asks.
- Moving a booking to another activity on a shared court (Tenis → Nohejbal) is refused in v1. Owner: design.
- Check-in's completion rule must leave a no-show possible after the end (§7.4). Owner: check-in.
- Every write that changes a booking's look calls `BookingTouch.touch` (payments, check-in, benefit-cards). Owner: those cards.
- `booking_moved` and staff `booking_cancelled` e-mails are written, not sent. Owner: notifications.
- SSE or websockets instead of polling, if hosting measures the polling load. Owner: hosting.
- Printing the day (some desks print the day sheet). Owner: design, when a centre asks.
- A remembered default activity per staff member (the device remembers it now). Owner: design.

**Reassigned:** the MultiSport marks and seed rows → benefit-cards; check-in from the calendar → check-in; "Přijmout platbu" and desk payment recording → payments; credit and pass rows of the hover card → credit and passes-memberships-vouchers; the "closure today" seed line → the seeded next-Wednesday closure.

## Card update for `/wiki-sync`

- **Status:** Discovery → In progress when `/team-lead` locks the plan; link the LOCKED plan doc.
- **Mockup anchors:** unchanged; add the gap drawings G-R1–G-R26 once drawn.
- **ADRs affecting this feature:** the drafts A–F once landed, plus ADR-0037, ADR-0038, ADR-0039, ADR-0042, ADR-0043, and the customer-booking and customers drafts (settlement, holds, personal-data views, merge) once landed.
- **Binding invariants:**
  - Every booking write goes through the booking module under XC-7; desk create and move expire stale holds first; races answer 409, never 404.
  - From confirmation, order lines are append-only; a move appends a reversal and a new revision; the charge part is re-planned only by a move; "paid", "owed" and refunds only through `SETTLEMENT`.
  - The shown fee is the charged fee; flagged (closure, outside hours) cancellations are free and strike-free; waivers are the centre admin's; refunds need the Refund permission.
  - Desk paths never apply online eligibility or the staff block; they take the profile share lock.
  - Hover card and panel are logged views (coalesced); the grids are not; no personal data in URLs, events, outbox payloads, stamps or logs.
  - Live updates through the stamp; every write that changes a booking's look touches the booking row.
- **Seed lines:** as §10 (reassigned lines listed there).
- **Deviations D1–D10 and gap drawings G-R1–G-R26:** as §11.
- **Notes (user-editable section, kept verbatim):** append one line saying that the resources-opening-hours note (closure flag derived from the resolver, never stored) is implemented by §2.2 and that the "closure today" seed line uses the next-Wednesday closure.
