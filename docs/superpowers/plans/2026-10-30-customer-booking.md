# Customer Booking Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** a customer picks a free time on a court (calendar or time-slot mode), holds it, confirms it with pay later, and sees, cancels and exports their bookings. The admin sets the booking rules.

**Architecture:** see the design. In short:
- `src/booking` holds the bookings, the pure free-time and slot-grid definitions, holds that expire lazily and are swept by cron, cancellation-policy versions and watches;
- `src/sales` holds the orders, lines and due parts behind a `SETTLEMENT` port, with an interim binding until a card posts money;
- the database's `booking_no_overlap` exclusion constraint is the only overlap guarantee (XC-7).

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, React 19, MUI 9, TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-customer-booking-design.md`. It is binding and cited as §N. Its §11 is the task list: files, interfaces, tests and evidence per task. This plan does not repeat it.
- Spec IDs: BKG-1–BKG-11, BKG-13–BKG-18, XC-7, XC-12, XC-25, NFR-3, NFR-4, PRC-7.
- Mockups: the anchors on `.wiki/features/customer-booking.md`.

## Global Constraints

- **Effective fidelity: strict.**
  - Gap drawings G1–G31 (§9.2) land before phase D.
  - Each deviation D1–D8 (§9.1) is recorded by the web task that ships it.
- **No online payment in v1 (§1.1).**
  - A hold is made only if pay later can finish it; otherwise 409 `ONLINE_PAYMENT_UNAVAILABLE`.
  - Refunds give 409 `REFUND_UNAVAILABLE`.
  - Settlement only goes through the port (§7.1).
- **Copy:**
  - All copy goes through `t()`, in cs and en.
  - Copy promises only what the system does. E-mail delivery belongs to the notifications card, so never claim it was sent.
- **Data rules:**
  - Never edit an applied migration.
  - `docs/erd.md` changes in the same commit as the schema.
  - Every mutation writes exactly one audit entry.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, and the touched feature's tests only.
  - The full `node scripts/verify.mjs` runs at phase end, before QE.
  - The real-runtime evidence named in §11 is still required per task.
- **Parallel agents:**
  - Work in your own worktree of origin/main and commit from it.
  - Advance main with `git update-ref refs/heads/main NEW OLD`, check `HEAD^ == OLD`, then push.
  - Never touch `git stash`.
  - Never use ports 4173 or 8113–8115 (the owner's live copy).
  - No booking task touches `web/src/features/price-lists/`.

## Owner questions (§14)

1. Prepaid bookings send the customer to the desk until Payments ships. Proceeding with the recommended **yes**, pending the owner.
2. New-centre defaults: no cancellation fees, no-show fee 0 %, hold 15 min, the repeat-canceller rule off, refunds to credit. Proceeding with the recommended **yes**, pending the owner.

## Phases

- **A:** T1.
- **B:** T2, T3 and T6 in parallel.
- **C:** T4 and T5 in parallel.
- **D:** T7, T8 and T10 in parallel. Needs G1–G31 drawn.
- **E:** T9.
- **F:** QE.

## Implementation notes (running)

### Design decisions

- T1: `Access.optionalSignIn()`: only a request with **no** `Authorization` header is a guest (`ActorContextStore.find()` → null); any header present, an empty one included, goes through the JWT strategy, so a garbage, expired or empty token answers 401. The route inventory knows the kind and requires the default `required` centre scope. `test/utils/security.utils.ts` gains `expectOptionalSignIn` (guest not 401; garbage / expired / empty → 401) and `getAuthHeader` an `expired` option, for T2's routes.
- T1: the imported-history trigger lets a change through only for `current_user = 'bts_platform'` **and** `app.platform_restore = 'on'` (the platform-administration design §14 binding); `bts_app` setting the flag is still refused (asserted in `booking-constraints.e2e-spec.ts`).
- T1: `sales_order_line_amounts` bounds every kind to 0–100 000 000, except `discount` (−100 000 000–0) and `imported` (either sign, the source's amount as-is); it also bounds `vat_rate_bp` to 0–10 000 like `pricing_price_list_vat`.
- T1: `OrdersService` methods take the caller's tenant `tx`, an explicit `centreId` on create and the actor's `updatedBy` (`UserAccount` id, null for the sweep): the cron sweep has no request centre or actor. `linesFromQuote` is re-exported from `orders.service.ts`, the one `src/sales/orders/` file `sales-public-surface` opens.
- T1: the interim `owedPastDue` subtracts what an order settled **per order** (`max(0, fee parts past due − settled)`), so a paid booking's fee (the seeded paid no-show) is no debt.
- T6: the seed prices every booking with the real engine (`quote` + `linesFromQuote`) over the seeded lists, read the way `PricingConfigLoader` reads them, so the amounts follow the lists for the weekday (and holiday) each booking falls on. Each booking's story (`stale_hold`, `timed_out`, `unpaid`, `paid`, `played_*`, `cancelled_free`, `cancelled_late_paid`, `no_show_*`) decides its status, events, fee line and due parts. A paid booking is one with a `toStatus confirmed_paid` event; that is how the interim settlement sees it. A fee taken from a payment is a line with no due part (`addFee`'s rule), and an unpaid no-show adds a `fee` part due at the end.
- T6: the D+1 / D+2 fillers are Martin Krátký's desk bookings, at most 2 hours each. They are cut from the day's real hours (the public-holiday exception, else the schedule in force), less the named bookings and the Kurt 4 closure window. The closure's date comes from the stored closure, so the closure's affected count stays 2 whichever weekday "next Wednesday" falls on. Fillers that one run does not write (another weekday, other hours) are deleted with their orders, so counts never drift with the clock.
- T6: jih's seeded policy has a fixed id (`b00c…0040001`) and is the current version after every run: any other current version (the backfilled default, a T4 or QE save) is archived, the seeded one is un-archived and its tiers are replaced. The pay-later and limit columns (`Activity`/`CustomerGroup.payLaterAllowed`, `CustomerProfile.trustedPayLater`/`bookingLimitLiftedAt`) are written with `update` on those columns only, never an upsert of the other seeds' rows. `qrToken` is random on create and kept on later runs.
- T6 (T1 review M4): `seedDefaultBookingRules` (in `booking.seed.ts`) writes `defaultBookingRows` for every seeded centre (jih, sever, skript, zapad) when they are missing. `npm run seed` and `seedTestCentres` both run it, so a spec gets every centre's settings and current policy and no longer writes them itself. `booking-constraints` and `booking-foundations` drop their hand-written rows. `real-postgres` keeps its find-or-create, because it does not use `seedTestCentres`. This resolves T1's open question.
- T2: `BookingEligibilityService` (`bookings/eligibility.service.ts`, pushed first as a0cd92b for T3) has `blockOf(tx, profileId, now)` → `BookingBlock | null` (the read behind `me.blocked`) and `assertCanBook(tx, profileId, now)` (the 409 `BOOKING_BLOCKED_DEBT [owedMinor]` / `BOOKING_BLOCKED_LIMIT [strikes, depositMinor]` the hold and the confirmation throw). Strikes are `limitStrike` events of the profile's bookings whose **event** `createdAt` is ≥ max(now − period, `bookingLimitLiftedAt`). Taken literally from §2.7, a rule with deposit 0 never blocks (credit 0 is not below 0).
- T2: free time works on a wall-clock grid of the local day (`instantAt(date, k × slot)`). A wall slot whose instants are not `slotMinutes` apart (the doubled or the missing hour of a DST night) is always `closed`, so opening hours that cover the night lose those slots rather than gain a 90-minute or a 0-minute one. The span of a day is the first to the last slot inside some court's open hours; runs and chips live inside it.
- T2: `POST /booking/price` lands with the reads, in `booking-availability.controller.ts` (`pay-later.ts` is in T2's file list and the answer's `checkout` needs it): `PricingQuoteService.quote` for the caller's profile with online add-ons only, then `checkout = { remainderMethods: reason ? [pay_later] : [], payLaterReason }` from `payLaterReason(tx, { profileId, activityId, date of play, now })`, null without a profile. T3's `BookingCheckoutService.remainderMethods` can take that rule over and the route call it. `BookingPriceDto`, `BookingLineDto` (its quantity is `linesFromQuote`'s), `WatchDto` and the enums `BookingLineKindEnum`, `RemainderMethodEnum`, `WatchPartEnum` live in `availability/booking-availability.{dto,enum}.ts` for T3 (`HeldBookingDto.price`) and T5 (`MyBookingDto.lines`, watches) to import. `BookingAvailabilityMapper.mapWatchToDto` is public for T5.
- T2: `PricingQuoteService.priceSlots({ activityId, date, resources: { id, slotStarts }[], customerProfileId, minutes? })` → `Map<resourceId, Map<startsAtIso, priceMinor | null>>`. `minutes` (default: the slot) is an addition, so the nearest free times are priced for the default length. `PricingConfigLoader` gains `loadForResources` and shares the lists, groups, memberships and holidays read with `load` (`loadShared`), in the same order of reads. The window is `date … date + 1`, so a start late in the day that runs past midnight still finds its lists and holidays.
- T2: the shared `IsBookingStart()` (`src/common/validation/is-booking-start.decorator.ts`: ISO 8601 with an offset, and the start plus `minutes` in 2000–2100) moves out of `quotes.dto.ts`, so the booking price check and T3's hold validate an instant the way the pricing quote does. The messages and their order are unchanged (the quotes spec passes unchanged).
- T3 (T1 review M1): `OrdersService.replaceDraft` takes `now` and refuses (409 `BOOKING_NOT_HELD`) unless every booking of the order is a **live** hold (`held` and `holdExpiresAt > now`), so a stale hold's draft is never rewritten before the sweep. The guard is a read: it holds only because the caller updates the booking in the same transaction with `version` and `status: held` in `where` (confirm does; a lost race → 409 and the whole transaction, the replacement included, rolls back). JSDoc says so; `booking-foundations` covers the stale hold, `bookings.e2e-spec` the confirm race.
- T3 (T1 review M2): `OrdersService.addFee` accepts only `cancellation_fee` / `no_show_fee` lines and only on the order of a booking that is no longer `held` (else 409 `CONFLICT`, English sentence); `booking-foundations` asserts both refusals write nothing.
- T3: `HoldExpiryService` owns every end of a hold (`expireStale`, `expireBatch`, `endHold`): one version-checked `updateMany` (`id`, `version`, `status = held`, and `holdExpiresAt ≤ now` for timeouts), then the event, the order `cancelled` (an `updateMany` on `status = open`, not `OrdersService`, since the service injects nothing), the `booking_expired` row for timeouts and, from the sweep only, the watch rows (`watches/watch-notify.ts`, pure). A customer's release and step 6's "other live holds" use it with kind `hold_released`, actor customer, no e-mail.
- T3: `BookingCheckoutService.options(tx, { profileId, activityId, date, now })` is the one remainder rule (`[pay_later]` iff `payLaterReason` is non-null): T2's `POST /booking/price` now calls it (its mapper takes the options as they are), the hold refuses `[]` with 409 `ONLINE_PAYMENT_UNAVAILABLE`, the confirmation refuses a `remainder` outside it with 409 `PAYMENT_METHOD_UNAVAILABLE`. `HeldBookingDto.price` is T2's `BookingPriceDto` through `BookingAvailabilityMapper.mapPriceToDto`.
- T3: confirmation re-quotes with the add-ons, compares the fingerprint, replaces the draft (`dueAt = endsAt`), then `booking.update({ where: { id, version, status: held } })`; P2025 → 409 `BOOKING_NOT_HELD` (never the global 404). It also stores the confirmed quote's trace as `pricingTrace`, so the trace matches the frozen lines; `MyBookingDto`'s court-time windows come from the trace lines in order (one court-time line without a trace: the booking's window).
- T3: `PROFILE_NOT_FOUND` on the booking routes is 409 as the design says (the `/me` routes answer it 404). A stale hold the customer releases also becomes `hold_released` (hidden from history), as §5.2 says for `DELETE …/hold`.
- T3: `booking-status.ts` exports `effectiveStatus` (for `MyBookingsMapper` and the confirmation's `HOLD_EXPIRED`).
- Fix (resolves T6's `priceRowId` open question): `pricing.seed.ts` keeps its rows by fixed ids (`9c1c0000-…-00000003<list nn × 10 + index + 1>`), upserts cells by row and group and surcharges by list and name, and deletes only the rows, cells and surcharges the seed no longer has; a row an order line references is never deleted. `booking.seed.ts` therefore writes `priceRowId` on its engine-priced lines again (Badminton's unlisted line stays null).
- Fix (T1 review L2): `booking_imported_history_guard` also refuses an update that turns a booking into `imported_history` (it would leave the XC-7 exclusion and become immutable), outside the platform restore, and pins `search_path = pg_catalog, public`. New migration `20261030131000_tighten_booking_guards` (with L1's `REVOKE UPDATE ON booking_event FROM bts_platform`; DELETE stays for the restore); the applied `customer_booking` migration is untouched.
- Fix (T1 review L3): `linesFromQuote` on a `per_hour` add-on: the line's `quantity` is the add-on quantity; the booked minutes come from the booking, and the engine has already priced them into `amountMinor`.
- Fix (resolves T6's tenancy-invariants open question): the two seed tests derive their expectations from `TEST_IDENTITIES` and `PEOPLE_IDS` (which now also names the sever customer, the walk-in and the claim fixture), so a new test identity changes the expectation in one place.

### Deviations

- T1: `OrdersService.createDraft(tx, { centreId, payerProfileId, currency, createdByStaffId, part, updatedBy })` takes **no lines**: order → booking (`orderId`) → line (`bookingId`) is a foreign-key cycle, so a booking's lines can only be written after the booking. T3 writes `createDraft` → the booking → `replaceDraft(tx, orderId, { lines: linesFromQuote(quote, booking.id), part, updatedBy })`. `replaceDraft` refuses (409 `BOOKING_NOT_HELD`) unless the order has bookings and all are `held`.
- T1: `BookingWatch.date` is the Prisma field name (design §3 table, `SaveWatchDto.date`); the ERD fragment's `date day` is written `date date` so the diagram names the field.
- T1: `src/booking/config.ts` is not created: T1 has no route, and knip fails on unused exported constants. T2 creates it with the first controller.
- T1: the four realm users (ADR draft G) reached the running dev Keycloak through the admin API's `partialImport` (users only, `ifResourceExists: SKIP`), not `docker compose up -d --force-recreate keycloak`: the container bind-mounts the realm file and the login theme from the main checkout, which a task worktree must not write, and recreating it from a worktree would bind paths that vanish with the worktree. Same end state, no Keycloak downtime, no runtime-added hosts dropped; `keycloak/realm-export.json` carries the users, so the next re-import from main yields the same realm. All eight customer and staff test users signed in afterwards, and `web-hosts-ensure` ran (22 centres).
- T6: test-customer's D+6 Tenis booking is on **Kurt 3** (indoor carpet, "Zima kryté" 15–21 at 550 Kč), not Kurt 1. Kurt 1 is outdoor clay, and no seeded list prices it before May (Zima is indoor-only, Léto starts 2027-05-01), so its lines could not equal a seeded list.
- T6: Badminton has no seeded list (pricing §8), so its two bookings (D+3, D−1) get one court-time line at the design's 320 Kč an hour, with `priceListId` null. Any other unpriced seeded booking fails the seed loudly.
- T6: seeded order lines carry `priceListId` and `customerGroupId` but **`priceRowId` null**. `pricing.seed.ts` deletes and recreates its rows on every run, and `sales_order_line.price_row_id` is `ON DELETE RESTRICT`, so a set row id would make the next `npm run seed` fail in the pricing step.
- T6: the debt no-show (D−6, else D−7 / D−8: the latest weekday without a holiday) is a **desk** booking (test-reception, pay later). Petr has no group, is not trusted and Squash is not pay-later, so the app would not have given him pay later online. Holds (`stale_hold`, `timed_out`) carry `payLater false`, because pay later is chosen at confirmation.
- T2: the court surface, pick mode and watch part are mirrored in `booking-availability.enum.ts` (`BookingSurfaceEnum`, `PickModeEnum`, `WatchPartEnum`) under the OpenAPI names `CourtSurface`, `BookingPickMode` and `WatchPart`, because the catalogue's enums lie outside `catalogue-public-surface`. The values are identical, so the schemas match. `BookingActivityDto.surfaces` lists them in court display order (§4), where catalogue's `ActivityDto` uses enum order.
- T2: the sold-out day's nearest free times look at most 31 days ahead (today … min(horizon end, today + 30)), the resolver's window bound (§5.1). With the seeded 14-day horizons that is the whole horizon.
- T2: `GET /booking/activities` and the alternatives make one resolve plus one bookings query per activity (§5.1). The `today` free count is computed for every activity, archived courts excluded; an activity without a live court is not listed.
- T3: confirm answers `MyBookingDto` without `cancellation` (the preview needs T5's `cancellation-fee.ts`); T5 adds the property (additive) and fills it. `MyBookingDto`, `MyBookingsMapper` and `MY_BOOKING_SELECT` land in `src/booking/me/` now because the confirmation returns them; `fee.outstandingMinor` is passed in (0 at confirmation) for T5 to compute. `watches/watch-part.ts` (T5's file) lands with `overlapsWatch` only, because the sweep's watch rows need the windows.
- T3: `HoldExpiryService.expireBatch(tx, centre, now, limit)` takes the centre's timezone (the watch windows are local minutes, and the cron has no `CentreContextStore`); the design wrote `expireBatch(tx, now, 200)`.
- T3: `test/utils/booking.utils.ts` (not in §11): `jihAt` and `ownerBooking` (an owner-written booking with its order and `created` event), shared by the three T3 specs.
- Fix (T1 review M3, strict mode): `booking-public-surface` and `sales-public-surface` take `from` = every file outside the module, with no importer exempt; design §8's regexes exempted `app.module.ts`, `src/cron/`, `closure-impact.module.ts` and `platform-centres.service.ts`. Nothing failed: those files already import only the allow-listed `to` files.
- Fix: surcharges and cells have serial ids, so `pricing.seed.ts` keys them by their natural keys (list + name, row + group) instead of fixed ids; only rows, which order lines reference, get fixed uuids.

### Tradeoffs

- T1: the specs write the jih / sever default booking rows themselves (`defaultBookingRows`): the migration's backfill runs before the test centres exist. T6's seed must write them the same way for the seeded centres (as `pricing.seed.ts` does for the default group). PGlite's test owner is a superuser, which bypasses even FORCE RLS, so owner reads in specs filter `centreId` explicitly.
- T6: jih's seed runs in one transaction with a 60 s timeout, not the interactive default of 5 s: about 85 bookings are priced one by one (about 7 s for the whole `npm run seed` locally). The seed's price-list read repeats `PricingConfigLoader`'s select (jscpd counts it, still under the threshold). The loader's select is private to `src/pricing/` and T6 does not touch pricing.
- T2: `BookingPriceRequestDto` repeats `QuoteRequestDto`'s fields (two jscpd clones, 0.86 % in total, still under the threshold): `quotes.dto.ts` is private to `src/pricing/` (`pricing-public-surface`), and widening that boundary would need an ADR. The shared instant validator moved to `src/common/validation/`; the plain field decorators stay repeated.
- T2 (NFR-3, measured on the real stack against the seeded jih, 20 sequential guest calls on localhost): `GET /booking/activities` p50 44 ms, p95 46 ms; `GET /booking/day` on the sold-out D+2 (alternatives: one 15-day resolve plus four other activities) p50 79 ms, p95 86 ms. That is far under the 2 s budget, so nothing is cached.
- T2: `openapi.json` reorders its paths, because `BookingModule` comes before `CatalogueModule` in `AppModule`. The spec's content is unchanged except for the five booking routes.
- T3: PGlite cannot race, so `bookings.e2e-spec` proves the confirm race by spying `OrdersService.replaceDraft` to bump the version in the same transaction (409, draft rolled back), and the 23P01 mapping by feeding `rethrowBookingOverlap` a real exclusion error; `test/pg/booking-concurrency.e2e-spec.ts` races on the real PostgreSQL (10 holds → 1 × 201 + 9 × 409; two overlapping windows → one 201; a stale hold under a new one).
- Fix: a stale row (not in the seed) that an order line references stays in its seeded list as it is, so a re-seed never fails on it; it keeps pricing in that list until the line or the row is removed by hand. Only rows from before the fixed ids can be stale today, and the first run deletes them while nothing references them.
- Fix: `booking-constraints` now also runs under `test:e2e:pg` (T1 review L4). The dev cluster's owner is a superuser as well, so its header says FORCE RLS is bypassed there too (L5).

### Open questions

- T1 (for T6): on a brand-new dev database the migration's backfill runs before `npm run seed` creates the centres, so jih / sever / skript have no `centre_settings` or policy until `booking.seed.ts` writes them through `defaultBookingRows` when missing (the existing dev DB has them: 22 centres, 22 settings, 22 current policies).
- T1 (for `/wiki-sync`): `.wiki/dev-environment.md`'s test-user table should list `test-customer-trusted`, `-limited`, `-debt`, `-watch` (jih profiles 103–106, no realm role) and the desk profile Martin Krátký (ADR draft G); its "realm re-import" line could name the admin-API `partialImport` as the no-downtime path for added users.
- T1: no route uses `Access.optionalSignIn()` yet; the real-runtime 401 evidence ran on a probe route mounted on the real `AppModule` (scratch script, not committed). T2's first public read gives it a real route.
- T6 (for T3 / QE): once the app writes bookings on Squash, Tenis or Nohejbal, their order lines reference the seeded lists' `priceRowId`. `pricing.seed.ts` then fails on rerun, because it deletes its rows and `price_row_id` is `ON DELETE RESTRICT`. The booking seed runs too late to protect it. Pricing's seed should either keep its rows by fixed id or null the references; the cancel-overlapping step does not cover this.
- T6 (pre-existing, for the orchestrator): `test/tenancy/tenancy-invariants.e2e-spec.ts` fails on main since T1. "Seeding twice leaves the same rows" and "the seed links each test identity" still expect the counts and identities from before the four booking users and Martin Krátký (accounts 8→12, profiles 4→9). T6's change does not cause it.
- T2 (for T3): `POST /booking/price` is in T2's controller. If T3 meant to own it with `BookingCheckoutService`, T3 moves the `checkout` rule into that service and keeps the route and DTO as they are (web contract unchanged).
- T2 (answers T1's last open question): the `Access.optionalSignIn()` 401 now has a real route. A garbage token on `GET /booking/activities` against the running api answers 401 `UNAUTHORIZED`, and `expectOptionalSignIn` covers all five routes in `booking-availability.e2e-spec.ts`.
- T3: a released hold (`DELETE …/hold`, or one released by the customer's next hold) writes no `watch_slot_free` rows, while a timed-out one does (§2.8 names cancellations and expiries). A watcher of a sold-out evening is not told when someone abandons a checkout there. Owner: design (one line in `HoldExpiryService` if wanted).
- T3 (observation on T2's `blockOf`): with `lateCancelDepositMinor = 0` a customer at the strike limit is never blocked (`creditBalance 0 ≥ 0`), so the BKG-7 rule only works with a deposit > 0. Literal to §2.7; worth a design check (the seed uses 1 000 Kč).
