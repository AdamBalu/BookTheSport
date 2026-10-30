# Reception Calendar Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Reception sees a whole day of one sport on one screen, reads at a glance which bookings need them, books a walk-in in a few clicks, moves or cancels a booking with the price difference and the fee shown before acting, and sees online bookings arrive within 5 s.

**Architecture:** see the design. In short:
- Everything lives in the booking module, which already owns every booking write under XC-7:
  - `src/booking/calendar/` holds the reads, the change stamp and `BookingTouch`;
  - `src/booking/desk/` holds desk create, the panel, the hover summary, move, no-show and staff cancel.
- A move appends `reversal` lines and the next revision's lines (`OrderLine.revision`) and re-plans the one charge part in place. Money facts come only from `SETTLEMENT`.
- The web polls a change stamp every 4 s. The hover card and the panel are logged personal-data views.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26, React 19, MUI 9 (cssVariables), TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-reception-calendar-design.md`. It is binding and cited as §N.
- Its §12 is the task list (files, interfaces, tests and evidence per task). This plan does not repeat it; it adds only the decisions below.
- Spec IDs: CAL-1–CAL-7, BKG-8, BKG-9, BKG-13, BKG-17, RES-7, AUTH-5, XC-16, NFR-2, NFR-5.
- Mockups: the anchors on `.wiki/features/reception-calendar.md`, plus the gap drawings G-R1–G-R26 in `docs/html/files/mockups.html` (`data-gap`, drawn in 2810ea8).

## Global Constraints

- **Dependencies are on main.** Every file the design marks "(customers)" or "(booking T5)" exists on origin/main as of this plan: `cancellation-fee.ts`, `cancellation.service.ts`, `strikes.ts`, `profile-lock.ts`, `walk-in.service.ts`, `personal-data-access.service.ts`, `customer-bookings.reader.ts`, `cardActions.ts`, `CustomerSearchField.tsx`, `bookingFormat.ts`. Edit them additively and never redesign them.
- **Fidelity and copy:**
  - Effective fidelity: strict. Each deviation D1–D10 (§11.1), plus D11 below, is recorded by the web task that ships it.
  - All copy goes through `t()`, cs + en, and is **gender-neutral** (the system stores no gender; owner rule). Use noun forms: legend "Nedostavení" and "Na místě ✓", action "Označit nedostavení". Where a mockup shows a declined name ("Vyberte termín pro Evu Svobodovou"), use the name in the nominative after a separator: "Vyberte termín · Eva Svobodová". Each of these is a D11 line.
  - Copy promises only what v1 does: no payment recorded, no check-in, no e-mail sent, no credit (D1, D2, D6).
  - Open-ended lists use dropdowns; chips only for short fixed sets. No explainer cards and no KPI or stat tiles.
- **Data and audit:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema (T1; never its line 3).
  - No personal data in URLs, events, outbox payloads, stamps or logs.
  - The web never builds an instant: every `startsAt` it sends comes from a view's `grid`.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, `depcruise` in the touched workspace, plus only the touched or added suites. Use `npm run test:e2e -- --testPathPatterns=<yours>`; pg-only specs use `npm run test:e2e:pg -- --testPathPatterns=<yours>`.
  - The full `node scripts/verify.mjs` and the full `npm run test:e2e:pg` run **once, at card end** (QE), not per phase. This overrides §12's "at each phase end".
  - Every task still needs the real-runtime evidence named in §12. Use `test-reception` with TOTP (and `test-centre-admin` / `test-reception-refund` where §12 names them) against the agent's own api and Vite on free ports, never 4173 or 8113–8115. If agent-browser hangs, use the Playwright fallback in `.wiki/dev-environment.md`.
  - Reviews never block the next task.
- **Parallel agents:**
  - **At most 2 tasks at once** (this overrides §12's 3).
  - Each agent works in its own worktree of origin/main, with `node_modules` junctioned. It removes the junctions before `git worktree remove`.
  - Commit from a private `GIT_INDEX_FILE`, then advance main with `git update-ref refs/heads/main NEW OLD` after checking `HEAD^ == OLD`, then push. A commit made with `commit-tree` skips the hooks, so run ts:check and lint first.
  - Never touch `git stash`. Never delete rows from the shared dev database; restore with `npm run seed`, which is idempotent (d1730fe).
  - Stop every api and Vite process before reporting.

## Owner questions (§15)

1. **No desk payment recording before Payments (P2).** Proceeding with the recommended **yes**; pending the owner.
2. **Row height.** Rows are 28 px with a mouse and 44 px on a touch screen (D8). Proceeding with the recommendation; pending the owner.

## Plan decisions (beyond the design)

- **P1 — Span covers what is shown.** `span` is the union of the resources' open ranges **and** the extent of the shown bookings, rounded out to whole half hours. This applies to §4.2 `ReceptionDayDto.span` and to the week. A day whose hours were shortened or closed after bookings were made would otherwise hide exactly the `outside_hours` bookings §2.6 flags. When nothing is open but such bookings exist, `state` stays `closed` and the grid still shows them. T2 tests it (Review Focus 1).
- **P2 — Phases for two parallel agents.** T5 adds its routes to T4's `reception-bookings.controller.ts`, so it runs after T4 as well as T3.
- **P3 — `/admin` redirect.** Since customers T8, `/admin` renders `StaffHomeView` inside the pathless staff shell. T8 here replaces that element with a redirect to `/calendar` (architect's call 14) and deletes `StaffHomeView` if nothing else uses it.

## Phases

- **A:** T1.
- **B1:** T2 ∥ T3.
- **B2:** T4 ∥ T7.
- **C:** T5 ∥ T6. T5 needs T3 and T4; T6 needs T4.
- **D:** T8 ∥ T9. T8 needs T2 and T4; T9 needs T3. The gap drawings are already done.
- **E:** T10. It needs T5, T6 and T8.
- **F:** QE, then `/wiki-sync`.

Dependency summary: T1 → {T2, T3, T4, T7}; T3 + T4 → T5; T4 → T6; T2 + T4 → T8; T3 → T9; T5 + T6 + T8 → T10; all → QE.

## Review Focus

1. **A day shortened or closed after bookings exist:** the `outside_hours` bookings must still be visible and cancellable free.
   - T2 test: create an exception that closes Squash on a day with a confirmed booking. The day answers `state closed`, the booking is present with `attention outside_hours`, and `span` covers it (P1).
   - T8 RTL test: a `closed` day with bookings renders the grid, not only the closed empty state.
2. **A live refetch while reception is mid-action:** a stamp change must not steal keyboard focus, close an open hover card or panel, or re-animate blocks.
   - T8 RTL test: with the focus on a cell and a hover card open, a stamp change refetches. The same cell keeps focus (roving tabindex keyed by resource + minute) and the card stays open, and only newly arrived block ids get the enter class.
3. **The panel is stale when an action is confirmed:** another tab or the customer changed the booking.
   - T10 RTL test: no-show, cancel and move answer 409 `BOOKING_CHANGED [version]`. The panel refetches, shows the short G-R23 note, keeps the dialog closed, and the next attempt sends the new version.
4. **The target is taken during move mode or a drag:** an online booking lands there first.
   - T10 RTL test: the move answers 409 `SLOT_TAKEN`. The block springs back, the error toast shows, the day refetches, and move mode stays on so another target can be picked.
5. **Walk-in input as typed at a desk:**
   - T9 RTL test 1: the phone typed in local form "777 123 456" still finds the match (the search parses it as +420), and "Vybrat" picks Petr Novák.
   - T9 RTL test 2: a picked profile merged meanwhile (409 `CUSTOMER_MERGED [survivorId]`) swaps to the survivor with a toast and keeps the slot, length and add-ons.

## Implementation notes (running)

### Design decisions

- T1: `PRICE_LINE_KINDS`, `TOTAL_LINE_KINDS`, `reversalOf` and `currentPriceLines` (the price lines of the highest revision) live in the pure `src/sales/orders/order-lines.ts` and are re-exported by `orders.service.ts`, the only sales file booking may import (`sales-public-surface`). Every reader that summed price lines sums `TOTAL_LINE_KINDS`: `my-bookings.mapper.ts`, `customer-bookings.reader.ts`, and the fee base `baseOf` in `cancellation.service.ts` (the base is computed there; `cancellation-fee.ts` only receives it). `MyBookingsMapper` lists the current price lines plus fee lines; reversals and older revisions are never shown to the customer.
- T1: `appendRevision` refuses (409 `CONFLICT`) unless the booking belongs to the order and is stored `confirmed_unpaid` / `confirmed_paid`, `revision` = current + 1, the reversals are `reversal` lines of the booking matching the current lines in count and negating their sum, and every new line is a price line of the booking. `replanCharge` refuses unless every booking of the order is confirmed and the order's only due part is a `charge`; `dueAt: null` keeps the due time (T5 passes the new end only for pay later); a negative amount throws. `writeConfirmed` takes price lines only and refuses an order that has lines or a booking that is not confirmed.
- T1: `BookingTouch.touch` sets `updatedAt` explicitly with `updatedBy` and leaves `version` alone, so a payment or check-in never makes an open panel answer `BOOKING_CHANGED`.
- T1: `recordView` is staff only (fails closed without a staff actor, also under a support grant: no support route reaches the calendar) and shares the 5-minute coalescing with `recordCardView` through one private writer, per actor, profile and kind.
- T1: the interim settlement's `settled` and `settledByBooking` count price lines of revision 0 only (§7.1); `bookingMoved` and `bookingNoShow` are no-ops there.
- T3: `ReceptionBookingDto` lives in `desk/reception-booking.dto.ts` (T4's file) and extends booking's `BookingWhenDto` (`resource` also carries `surface` and `indoor`). T3 ships the fields a create can fill: `id`, the span, `version`, `status`, `customer`, `createdByName` ("Test R.": first name and last initial, null until activated), `payLater`, `lines`, `totalMinor`, `payment { state, settledMinor, outstandingMinor }`. T4 adds `attention`, `flags`, `source`, `origin`, `customerDebtMinor`, `actions` and `history`, and reuses T2's source and origin enums instead of declaring a second pair.
- T3: the mapper reuses booking's helpers instead of copying them. `MyBookingsMapper.mapLines` is now public and typed on `BookingLinesRow` (window, court, trace, lines), and `paymentOf` and `STATUSES` are exported. T2 exports `STATUSES` with the same one-line change.
- T3: the walk-in goes through `WalkInService.create` with a body that has no e-mail; the desk DTO's `walkIn` rejects `email` (400 `walkIn.property email should not exist`). The rule "exactly one of `customerProfileId` and `walkIn`" is a `ValidateBy` on `payment`, which every body is validated for (class-validator has no class-level rule). Its message is "Send exactly one of customerProfileId and walkIn."
- T3: `desk-rules.ts` (pure) holds `deskMinutes` (multiples of the slot in [min, max]), `isOnSlotGrid` and `startsInTime` (`startsAt + slot > now`). T2's `deskMinutes` in `ReceptionActivityDto` can call it.
- T3: `GET /reception/bookings/pay-later` names the group of a `group` reason as the first non-archived pay-later group (by `sortOrder`) holding a membership valid on the date. A walk-in gets only the activity's own rule. A foreign or unknown profile or activity answers 404.
- T3: the order's charge part is due at the booking's end for pay later and at `now` for at the desk. `Booking.payLater` is true only for pay later; online confirmation always writes true.
- T2: `RECEPTION_CALENDAR_PATH = 'calendar'`, `RECEPTION_CALENDAR_TAG`, `WEEK_PATH` and `STAMP_PATH` in `src/booking/config.ts`, beside T3's `RECEPTION_PATH`; the stamps are `day/stamp` and `week/stamp`. The calendar's `CalendarBookingSourceEnum` / `CalendarBookingOriginEnum` (`calendar/calendar.enum.ts`, OpenAPI `BookingSource` / `BookingOrigin`) are the pair T4 reuses.
- T2: minutes are wall-clock minutes of the local day (1440 = the next midnight), as `customer-bookings.reader.ts` computes them. `grid` is walked in instants from the first slot start in the span, so the autumn DST day (2026-10-25) repeats the minutes 120–179 with different `startsAt` and the spring day (2027-03-28) skips 120–179; the web keys rows by `startsAt`, never by minute.
- T2: `attention` is `null` for imported history (read-only, faded) and for a block that no longer blocks time; `closure` and `outside_hours` apply to every other shown booking (held, played and checked-in included); `unpaid` skips `held`. `outside_hours` = not inside the union of the resource's staff `open` ranges that day (adjacent ranges merged).
- T2: the payment figures per block use `SETTLEMENT.settledByBooking` (not `settled(orderIds)` of §5.1), so a multi-court order's courts each show their own share (customer-booking §18.5), as `customer-bookings.reader.ts` does. `totalMinor` = Σ `TOTAL_LINE_KINDS`, read as a filtered `orderLines` relation of the bookings query (one JOIN) instead of §5.1's separate `groupBy`: at 1 200 bookings the `groupBy` over 1 200 ids cost about 57 ms, the join about 10 ms.
- T2: `ReceptionActivityDto.deskMinutes` calls T3's `deskMinutes` (`desk/desk-rules.ts`), so the lengths the dialog offers are the lengths the create accepts.
- T2: an archived activity or week resource answers 409 `CATALOGUE_ITEM_ARCHIVED`, as the booking reads do; a live resource not serving the activity 400 `RESOURCE_NOT_FOR_ACTIVITY`; unknown or foreign ids 404.
- T7: `reception.seed.ts` runs after the customers seed and reuses the booking seed's writer instead of copying it. `booking.seed.ts` now exports `bookingRows` (with an `orderIdOf` parameter), `priceLines`, `openRange`, `courtLookup`, `loadActors`, `cancelOverlapping` (over spans and an `owned` id list) and `writeBookings` (own rows out of the overlap constraint, foreign overlaps cancelled with reason `seed`, own events, participants, lines and due parts replaced, upsert). The stories gain `live_hold` (created a minute ago, hold until now + 14 min) and `checked_in` (paid at the desk, `confirmed_paid → checked_in` five minutes before the start). `customers.seed.ts` exports `desk`, `DeskProfile` and `seedDeskProfile`.
- T7: ids. `RECEPTION_IDS` in `people.ids.ts`: 8 desk profiles `…0401–0408` (Karel Svoboda; Ondřej Malý, the no-show; six fillers), Eva's note `c4000000-…0002`, `karelMonday` and `liveHold`. The day and week bookings are `bec00000-…-0000000<kind><nnnn>` by position (5 afternoon, 6 morning, 7 Tenis week); their orders are `5ec0…`, so no order id can equal one of the booking seed's `5a1e…` orders.
- T7: the morning no-show is a pay-later booking, so it gets the fee line and a fee part (§2.5: a paid booking's 100 % fee is covered and leaves no part). Its debt sits on Ondřej Malý, a desk profile, and no test customer is blocked.
- T7: the seed keeps two slots free by cancelling foreign active bookings in them (reason `seed`, as the overlap rule does): tomorrow's Squash Kurt 2 9:00–10:00 (the walk-in) and Karel's Monday Kurt 5 18:00–19:00 (the move target). On the dev DB this cancelled T3's leftover walk-in booking `01a18e9d-…` (2026-10-31 9:00 Kurt 2); the row is kept.
- T4: `ReceptionBookingsService.panel(tx, bookingId, now)` builds the panel without logging a view; `GET …/:bookingId` calls it and then `recordView(booking_view)`, and the desk create (T3) answers it, so the create's 201 carries every panel field (attention, flags, previews, history) with no view written. Both read `SETTLEMENT.settledByBooking`, as T2 does; T3's create used `settled(orderId)`, equal for its one-booking order.
- T4: `staff-fee-preview.ts` (pure) exports `noShowPreview(booking, strikes, viewer, now)` and `staffCancelPreview(booking, free, strikes, viewer, now)`; T6's actions call the same two, so the shown fee is the charged fee. A refused preview (`allowed false`) carries 0 for fee, debt and refund and `strike.adds false`; the no-show still names the policy's tier (`feeKind`, `feeValue`). Debt = `fee − min(fee, settled)`, refund = `max(0, settled − fee)`. `refundAllowed` is the viewer's permission (centre admin or `canRefund`), whatever the amount; the web shows the refund warning when `refundMinor > 0 && !refundAllowed`. `waivable` = centre admin and `feeMinor > 0`. `strike.reachesLimit` = adds, rule on and `strikesAfter ≥ limitCount`. A no-show with no no-show tier in the policy is free (percent 0) and still a strike.
- T4: only a `confirmed_unpaid` / `confirmed_paid` booking of `native` or `imported` origin is no-showed, cancelled or moved by staff; imported history is `not_active` for all three. Movability is `moveBlockOf` in `desk-rules.ts` (`held`, `ended`, `not_active`; enum `BookingMoveBlock`), for T5 to reuse.
- T4: `free` (fee 0, no strike, cancellable until the end) follows the attention (`closure` or `outside_hours`), so a no-show-marked booking is never free. `flags` are computed independently of the precedence: `closure` is the first resolver closure overlapping the booking (reason text read from `catalogue_resource_closure`), `outsideHours` is T2's `attentionOf` on the day's open hours without closures.
- T4: the history is newest first (oldest last) by `createdAt`, then id. A staff event is named through the actor's membership at the centre (first name and last initial, null until activated); customer, system and import events have no name. `details` carries only names, local minutes and amounts: `moved` → `fromResourceName`, `fromStartMinute`, `fromDate`; any `feeMinor`, `refundMinor`, `waivedFeeMinor`, `reason` present on the event. `tierBeforeStartMinutes` and ids are never passed on.
- T4: hover groups are the booker's memberships valid on the booking's local date (`validMembershipsOn`, so not revoked by now) in non-archived groups, one entry per group with its latest end (open-ended wins), by group sort order, at most 3. Standing: `blockedAt` → `blocked`, else `CustomerBookingsReader.limitOf(...).limited` → `limited`. Notes: the newest 2 live ones (soft delete filters deleted) with the author's short name; `noteCount` counts the live ones.
- T6: the actions take their figures from `ReceptionBookingsService.previewsOf(tx, row, now)`, the method the panel itself now calls (attention, flags, settled, strikes, viewer, and the move, no-show and cancel previews), not from a second call of `staff-fee-preview.ts`: the shown fee is the charged fee by construction.
- T6: `CancellationService.cancelCore(tx, row, input)` is the one cancellation core: the version-guarded update, the refund, the fee line and part, the order's close, the `status_changed` event (+ `fee_waived` when the admin waived), the `booking_cancelled` row, the watch rows and `SETTLEMENT.bookingCancelled`. The customer path keeps its own checks and messages and calls it. Its parts `lockOrder`, `end`, `refund`, `addFee` and `closeOrderIfDone` are public, and the no-show uses them (with `no_show_fee`, `bookingNoShow`, no outbox and no watch rows).
- T6: order of checks, all before any write: 404, then (order locked, booking read again) `BOOKING_CHANGED [version]`, then for cancel `waiveFee` by a non-admin → 403, then `NO_SHOW_NOT_ALLOWED` / `CANCELLATION_NOT_ALLOWED [reason]`, then `FEE_CHANGED [fee]`, then a refund above 0 without the Refund permission → 403. The version-guarded update losing a race → `BOOKING_CHANGED` with the current version. Only after it wins is `SETTLEMENT.refund` asked (v1: 409 `REFUND_UNAVAILABLE`, rolled back).
- T6: with `waiveFee`, `expectedFeeMinor` is the fee the preview shows (the fee being waived), so a waiver of a fee that changed meanwhile is refused too. A waived cancellation charges 0, writes no strike, refunds whatever was settled and writes `fee_waived { waivedFeeMinor }`; a waiver of a 0 fee writes no `fee_waived`. The staff `status_changed` carries `details { feeMinor, refundMinor, tierBeforeStartMinutes, reason }`, `reason` only when free (`closure`, `outside_hours`); the customer's stays without it.
- T6: `NoShowBookingDto extends CancelBookingDto` (`expectedFeeMinor`, `expectedVersion`) and `StaffCancelDto extends NoShowBookingDto` (`waiveFee?`), in `desk/booking-fees.dto.ts`. `NO_SHOW_PATH = 'no-show'`; the cancel route reuses `CANCEL_PATH`.
- T9: T8 opens the dialog as `<NewBookingDialog target={…} onClose onCreated />` (`features/reception-calendar/new/`). `target` (`NewBookingTarget`, `newBooking.model.ts`) is `{ activityId, date, resourceId?, startsAt?, customer? }`: a slot's "+" passes the court and the row's `startsAt` from the day's `grid`; the header's "Nová rezervace" passes only the activity and day (D10: Den, Začátek and Kurt are chosen in the dialog); T10 passes the preselected `customer` (`PickedCustomer`). `onCreated(booking, payment)` is the §7.3 hook. null closes it; each new target remounts the form.
- T9: until T8 lands, a DEV-only route `DEV_NEW_BOOKING_ROUTE = '/dev/new-booking'` inside the staff shell (`features/reception-calendar/dev/NewBookingHarness.tsx`, its copy bundled like the component showcase's) opens the dialog from a chosen slot or as the header would. T8 deletes the route and the folder when the grid opens the dialog.
- T9: the dialog reads what the calendar already caches (`GET /reception/calendar/activities`, `…/day`) plus the activity's add-ons (`GET /catalogue/activities/:id/add-ons`, reception, desk-only ones captioned "jen na recepci"). Which starts, courts and lengths fit is computed by the pure `newBooking.model.ts` from the day's staff `bookable` ranges and its bookings (all shown bookings hold time except imported history); every instant sent is a `grid` row's `startsAt`.
- T9: `POST /pricing/desk-quotes` is generated as a query (`orval.config.ts`: `Quotes_deskQuote` `useQuery`, like the search; it is a read sent as POST), debounced 200 ms. "Vytvořit rezervaci" is enabled only while the shown quote belongs to the current choice, so the `expectedFingerprint` sent is always the shown price's.
- T9: answers handled in place: `SLOT_TAKEN` / `SLOT_UNAVAILABLE` (toast, every calendar and customer query invalidated, the slot card ringed red "už obsazeno", create held until the slot changes; G-R16), `PRICE_CHANGED` (the banner with `details[0]`, the quote refetched), `CUSTOMER_MERGED [survivorId]` (the survivor read through `GET /customers/:id/card` and picked, slot, length and add-ons kept, info toast; Review Focus 5), `INVALID_PHONE` (on the walk-in phone), `PAYMENT_METHOD_UNAVAILABLE` (toast, pay later re-read). A created booking invalidates the day, week, both stamps, the customer search, list and duplicates, and the customer's card and bookings.
- T9: second uses promoted: checkout's `AddOnsList` to `components/add-ons/` (an item may carry a `note`), the phone-match notice of `NewCustomerDialog` to `components/customer-search/PhoneHolderNotice.tsx` (both dialogs show it), the amount matcher `exactly` of the checkout test to `src/test/exactly.ts`. Shared components gained, additively: `SegmentedControl` options with `disabledReason` (aria-disabled, the reason as tooltip, skipped by the arrows; G-R13), `FormSelectField` `icon`, `CustomerSearchField` `limit` (6 in the dialog, D7), and `PickedCustomer` now carries the phone, groups, debt and standing a dialog shows (a created walk-in maps to it).

### Deviations

- T1: `test-sever-reception` has subject …206, not …109. In the realm and `identities.seed.ts` subjects 1xx are customers and 2xx staff (…205 is test-sever-admin); …109 would put a staff user in the customer range.
- T1: `people.ids.ts` is unchanged: staff members carry no fixed ids there. T7 adds the reception seed ids.
- T1: `src/booking/config.ts` is unchanged. `CALENDAR_PATH` already exists (`'calendar.ics'`, my bookings), and knip fails on unused exports, so T2/T3 add `RECEPTION_PATH`, the tags and the paths with the controllers that use them; the calendar segment needs another name (e.g. `RECEPTION_CALENDAR_PATH = 'calendar'`).
- T1: `reception-calendar-pure` also lets the four pure files import each other (as `booking-free-time-pure` does), which §9's pattern omitted.
- T1: the 3 new `ErrorCode` values change `openapi.json` (the `ErrorCode` enum only); web copy for them comes with T8–T10.
- T1: the `test-sever-reception` user was added to the running dev Keycloak by `partialImport` (users only, `ifResourceExists: SKIP`), and to the dev DB by `npm run seed`.
- T3: the desk `booking_confirmed` outbox row is per order, as the online one is: dedupe `booking_confirmed:<orderId>`, payload `{ orderId }`. §2.3 says `booking_confirmed:<id>`. A desk order has exactly one booking, and notifications renders every confirmation from the order.
- T3: the audit `updatedBy` and the event's `actorAccountId` are the staff member's `UserAccount` id, as every booking write does (NFR-11). It is not the e-mail.
- T3: the logging-pii walk-in case of §12.1 is left to T4, which owns `test/logging/logging-pii.e2e-spec.ts`. Request bodies are logged only with `LOG_BODY_ENABLED` (false in `.example.env`; true in tests).
- T7: `booking.seed.ts` and `customers.seed.ts` are touched (exports, two stories, the `orderIdOf` parameter, the unlisted-price fallback). §12 lists only the reception seed, `index.ts` and `people.ids.ts`; copying the booking writer would have been a jscpd clone.
- T7: the booking seed's test-customer D+6 Tenis booking is on Kurt 3, not Kurt 1 (§10 says Kurt 1), so it never counts in the Tenis Kurt 1 week. The 12 are all this seed's.
- T7: Tenis Kurt 1 (outdoor clay) has no seeded price list from October to April (the winter list is indoor only), so the engine prices nothing there. The week bookings get one flat court-time line at 400 Kč an hour, the winter list's day rate. `BookingSeed.unlistedHourlyMinor` generalises the Badminton fallback.
- T7: Eva Svobodová's today booking is already at Squash Kurt 2 18:00–19:00 in the customers seed, so T7 does not move it.
- T7: the morning bookings take their final status each on its own end (`endsAt ≤ now`), not all at 12:00. A run before a morning booking's end writes `confirmed_paid` for the check-ins and `confirmed_unpaid` for the no-show (it is pay later), so a run before 12:00 shows 5 unpaid, not 4.
- T7: a day the jih hours do not cover (a public holiday's 8–20, a closed holiday) drops the seed's blocks outside them, as the booking seed's fillers are cut to the hours; the counts of §12 then do not hold for that day.
- T4: the logging-pii case (a walk-in create, its panel and its hover card) runs with body logging off, as the config schema forces it in stage and production; with it on, the create's body (name, phone) is logged, which the spec was checked to catch. Nothing else in those three requests logs a name or phone.
- T4: the hover DTOs live in `desk/booking-hover.dto.ts` (one DTO file per resource, as every module does) rather than in `reception-booking.dto.ts`; the panel's enums in `desk/reception-booking.enum.ts`. `GroupJoinRule` and `CustomerStanding` are declared again in booking (`HoverJoinRuleEnum`, `HoverStandingEnum`, same values and schema names), as the customer desk does, since booking may not import pricing's or the desk's.
- T4: the attention is computed in `ReceptionBookingsService` (the cancel preview needs it) and handed to the mapper, rather than the mapper calling `attention.ts` (§4.2 "Mappers"); the mapper stays a pure mapping.
- T4: `feeOf` in `cancellation-fee.ts` (booking T5) is now exported, so the no-show tier is charged by the same rounding and cap as the cancellation tiers.
- T6: `no_show` now counts as ended for closing an order: `endedOrderWhere` (`src/sales/orders/orders.service.ts`, not in §12's T6 list) and the cancellation core's `ENDED` list it beside `cancelled` and `expired`. Without that, §2.5's "else it is cancelled" could never happen for a 0 % no-show. The customer path changes only for an order with a no-show sibling, which no earlier code could write.
- T6: the staff cancel's 409 `REFUND_UNAVAILABLE` says "This booking was paid, and refunds are not available yet." The customer's message ("… online yet; cancel it at the reception.") would send reception to itself.
- T6: real-runtime evidence used seeded bookings instead of a new walk-in in the current slot (the run was at 23:07, after Squash closes): the no-show on today's unpaid 16:30 booking of a desk profile (Jakub Veselý), the waiver on a booking-seed filler tomorrow 15:00. `npm run seed` restored all of them afterwards. `kurt4Closure` moved into `reception-fixtures.ts`, so T4's detail spec and this spec share it instead of a jscpd clone.
- T9 (strict): G-R12 draws "Kurty" as a multi-select (owner decision 2026-10-30: several courts at the same time make one order with one booking per court, "Vytvořit 2 rezervace"). T3's `POST /reception/bookings` takes one `resourceId` and `POST /pricing/desk-quotes` one court, so the dialog has a single-select "Kurt" and creates one booking. Multi-court at the desk needs an api change (open question below); the dialog's state already keys the slot by court, so the select can become `AppMultiSelect` then.
- T9 (strict): the walk-in drawings (G-R14, the screen's second state) show the slot card without "Změnit" and with the window ("9:00–10:00"); the dialog keeps the primary frame's card ("od 17:00", "Změnit") in both modes, so the slot can still be changed for a walk-in. The primary frame also keeps the search field above the picked customer; the gap drawings (G-R12, G-R15, G-R16) show the picked card alone, which the dialog follows (removing the customer brings the field back).
- T9 (strict): D4, D5 ("Cena skupiny Členové, nejnižší ze skupin Student a Členové": the applied groups among the picked customer's), D6 ("Na recepci"; the pay-later reason or why not, locked), D7 (6 rows, no "Zobrazit všech"; the footer keeps the shared picker's "Zobrazeno 6 z 37 · upřesněte hledání" instead of the drawn "6 z 37 · upřesněte jménem nebo telefonem") and D10 are as §11.1.
- T9 (D11): the taken-slot toast reads "Kurt 3 v 17:00: termín je mezitím obsazený. Vyberte jiný čas." instead of the drawn "Kurt 3 v 17:00 je mezitím obsazený" (the adjective would follow the court's name, e.g. "Hřiště"). G-R15's limited badge is the picker's own "Omezená online rezervace"; the note under it reads the drawn "Rezervace jen se zálohou".
- T9: no element of the dialog is role-gated (it is reception's; the route and the grid gate it), so its spec has no role-gating case; "Nový zákazník" in the picker keeps the customers card's gating and tests.

### Tradeoffs

- T1: `npx prisma migrate dev --create-only` for the second migration applied the first one to the shared dev database (Prisma applies pending migrations first). It is additive and committed byte-for-byte as applied.
- T2: the bookings query and the stamp bound `starts_at` below by the window start minus one day, so `booking (centre_id, resource_id, starts_at)` serves them instead of scanning every past booking of the courts. Native bookings never cross a local midnight and last at most 480 minutes; an imported row longer than a day starting before the previous day would not be shown (none exists; the import card must keep the bound true).
- T2: the stamp hashes `max(updated_at)` at millisecond precision; two writes to the window in the same millisecond that leave the count unchanged are caught by the 60 s full refetch. `updated_at` is the client's clock, so the stamp spec advances its frozen clock before every write.
- T2: performance on the dev PostgreSQL (`test/pg/reception-day-performance.e2e-spec.ts`, 40 courts, 1 200 bookings on the day, 20 400 on 17 other days, 50 000 jih and 20 000 sever profiles, 200 requests each after 20 warm-ups): day p50 157 ms, p95 200 ms, max 221 ms; stamp p50 15 ms, p95 20 ms, max 37 ms. Of the day, the interim `SETTLEMENT.settledByBooking` over 1 200 ids takes about 55 ms (its relation filter on `booking_event`); the ledger binding replaces it, so it was left as it is.
- T7: owned rows are restored by replacing their child rows (events, participants, lines, due parts), as the booking and customers seeds do. A T5 move's `reversal` and revision-1 lines and a T6 fee line are therefore deleted on the rerun; no row the seed did not write is deleted, only cancelled.
- T7: the live hold lasts 14 minutes after a run. A later calendar read shows it as a stale hold (hidden); rerun the seed to see G-R3.

- T4: the panel resolves availability once for the booking's court and date (open hours and closures) and reads the strikes through `CustomerBookingsReader.limitOf` (which also reads the credit balance) on every open; about a dozen reads, fine for one booking. The hover card reads the limit only when no staff block wins over it.
- T9: a merged profile's survivor is read through its card (`GET /customers/:id/card`), which logs one coalesced `card_view` by the staff member; no other read returns a profile by id with its groups and standing.

### Open questions

- T9: multi-court desk bookings (G-R12, owner 2026-10-30): `POST /reception/bookings` and `POST /pricing/desk-quotes` take one court. Owner: api (a `resourceIds[]` create making one order with one booking per court, priced per court, as the online hold does), then the dialog's court field becomes a multi-select.
