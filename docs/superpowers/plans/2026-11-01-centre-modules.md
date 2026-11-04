# Centre Modules Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** designed, not started. Card: [centre-modules](../../../.wiki/features/centre-modules.md).

**Goal:** The platform operator switches parts of the system off per centre. What is off disappears from every screen and is refused by the api, and comes back untouched when switched on. A centre with no reservations sells passes and lets people in by a scan that takes one entry.

**Architecture:** Eight boolean columns on `centre`, carried by `ResolvedCentre` and the boot script. A fifth global guard reads a `Needs.*` tag that every route must declare. Off never writes a setting; everything reads effective values. One domain reader per module says what is live. An entry is `Attendance` with no booking.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, React 19, MUI 9 (cssVariables), TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-02-centre-modules-design.md`, binding and cited as §N. Import: `docs/superpowers/specs/2026-10-31-data-migration-design.md`. Racket rule: sport presets design §12.

## Context

Some centres take no reservations at all. At a bouldering gym, a person buys a program such as 10 entries, or has student status verified, and walks in. Today nothing lets a centre have a module off, and every home page, tab and staff screen assumes bookings exist.

Existing seams: a non-bookable activity (`bookable: false`, the seeded Sauna), passes bought online and at the desk, reception's "Odečíst vstup" (`PassUseKind.desk_visit`), student status, memberships, credit and vouchers, `Attendance.bookingId` nullable since XC-25, `AccessGuard` and the route inventory spec, the `offers` of the boot script.

## Decided by the owner

- The platform operator sets a centre's modules in the platform console. Centre admins have no switches and don't see what is off.
- Pricing tiers may come later, so the module set stays a plain per-centre record.

## Proposed, to confirm at design

All confirmed at design, per the owner's rule to decide and record. §2 has the reasons.

- **Modules:** Rezervace, Permanentky a členství, Poukazy a slevové kódy, Kredit, Online platby, Studentský status, Benefitní karty, Check-in. Discount codes go with vouchers, memberships with passes.
- **Dependencies:** Rezervace or Permanentky stays on. Benefit cards need Rezervace and Check-in. All else stands alone; Kredit with Online platby off tops up at the desk only.
- **Defaults:** all on, so existing centres don't change.
- **Switching off:** hides, never writes a setting, and refuses with 409 `MODULE_LIVE` naming what is live (§5). No cascade.
- **A single entry:** a 1× pass in the existing catalogue, sold on the spot. It needs nothing more.
- **Refusal:** 404 `MODULE_OFF`, after authentication and access. No one bypasses it.
- **Kiosk:** no entry with no booking at a tablet.

## Requested UI change

| Screen | Change |
|---|---|
| `screen-platform-centres` | ⋯ menu gains Moduly: eight switches, per-field autosave; a refusal says what is still live |
| `screen-public-home` | With Rezervace off, no "Rezervovat" and no court tiles; it leads with "Koupit" tiles |
| Customer tabs, `screen-account-wallet`, `screen-account-profile` | Only what is on: no "Moje rezervace", no Kredit, and so on |
| `screen-account-passes` | With Rezervace off and Check-in on, the customer's entry code above the holdings |
| `screen-booking-calendar` | Unreachable with Rezervace off, including by a direct link |
| `screen-reception-calendar` | With Rezervace off, staff land on "Vstupy" instead |
| `screen-reception-check-in` | With Rezervace off: a scan takes one entry off the customer's pass; several passes give a dropdown; today's list |
| Staff navigation, admin screens | Sections for what is off don't appear |

Open-ended lists are dropdowns. No explainer or KPI cards.

## Mockups

New frames G-CM1–G-CM14 (§14), drawn in T10 as a scoped manual edit of `docs/html/files/mockups.html`, not a regeneration, because the rest of the file holds owner-tuned screens.

## Acceptance

- The FE-visual-fidelity checklist applies against this document until the frames exist, and against the frames after. The card's fidelity is `guided`, because this changes implemented screens.
- With every module on, nothing changes: the existing browser suite passes untouched.
- A centre with Rezervace off: a customer can buy a 10× pass, have student status verified, and enter by a scan that takes one entry; no route, link or mail offers a booking.
- The api refuses a switched-off module's routes, not only the screens hiding them, and a new route with no tag fails a spec.
- Switching off refuses while something is live, and switching back on restores everything.
- Money, retention and erasure keep running; a customer's data copy keeps old data.
- An import never gets refused by a module without the report saying so.

## Global Constraints

- **Decisions are the design's.** No question goes to the owner except a legal or account one; none is open.
- **Git:** own worktree of origin/main; commit, rebase on origin/main, gate on tsc, push, then `git update-ref refs/heads/main <pushed commit>`, chained with `&&`. Author Adam Balušeskul. Conventional commits. Never `--no-verify`, `--amend`, `git stash`, or an edited applied migration. CI is disabled. `node scripts/test-stack.mjs unlink` before removing a worktree.
- **Stacks:** `node scripts/test-stack.mjs up <n>`, `source ~/.bts-test-stack/stacks/<n>/env.sh`, `down <n>` when done. Playwright with `E2E_BROWSER_CHANNEL=chrome`. Ports 4173, 8113–8115 and the database `bookthesport` are the owner's. Never reset the OTP of, or delete, a `test-*` user.
- **Checks by risk:** low: focused tests plus one browser check. Medium: affected specs (`node scripts/e2e-affected.mjs --base origin/main --run`) plus phone and desktop in both themes. High: as medium, plus an independent review (`code-quality-engineer`). Full suite once per batch.
- **Data:** `docs/erd.md` in the same commit as the schema, never its line 3. Off never writes a setting (§2, 17). No flag is written by anything but the platform route, the seed and a test.
- **Copy:** through `t()`, cs and en, exact text from §11. Colours through tokens; touch targets ≥ 44 px. No explainer or KPI cards. Don't edit `.wiki/`; report wiki points.
- **Parallel:** at most 3 tasks at once.
- **No screenshots to the owner:** refresh the live copy and say where to look, at batch end.

## Review Focus

1. **A route with the wrong tag.** The sweep proves a tag fires, not that it's the right one. A reviewer reads T2's diff against §7.2. The must-stay-core list (`comgate/notify`, refunds, `me/payments`, data copy, erasure) is pinned by name.
2. **A `checkInMode` reader that goes around `effectiveCheckInMode`.** `rg "checkInMode" api/src` after T3 must show every read through it or through `booking-rules`' stored value. A missed one acts on a mode that's off.
3. **Money with a module off.** A credit balance or a refund target reaching an off Kredit; a voucher tender with Poukazy off; a gateway payment finishing after Online platby went off; Comgate's push with everything off. T3, T4, T5.
4. **A second scan.** The camera reads the same code twice; two desks scan one person together; a double tap on confirm. One entry, one posting. T6.
5. **Undo's value.** A pass at its last use: the draw takes the account's remainder (`drawValue`'s E18), and the undo returns it through `adjustmentLedger`. Ledger balanced after each. T6.
6. **Restores.** Switch on after off: nothing rewritten anywhere. A `bookable` activity, a stored check-in mode, a gateway account, a provider. T3, T4.
7. **Flash and refused queries.** First paint at `stena` shows no calendar item, and a full walk logs zero `MODULE_OFF` responses. T11–T15, T16.
8. **The window.** A booking landing in the 60 s after off: visible as "Vypnuto, ale: …", one click from fixed. T4.
9. **An import's stale report.** Module changed between `check` and `commit`. T9.

## Batches

| Batch | Tasks | Order | Full suite at end |
|---|---|---|---|
| A, api foundation | T1 → T2 → T3 ∥ T4 ∥ T5 | T1, T2 first | api `npm run verify` |
| B, entry and seed | T6 → T7 ∥ T8 | needs T1, T2 | api `npm run verify` |
| C, import | T9 | needs T4, T8 | api `npm run verify` |
| D, web | T10 → T11 → T12 ∥ T13 ∥ T14 → T15 | needs T4, T7, T8 | web `npm run verify` |
| E, close | T16 | needs all | `node scripts/verify.mjs`; full browser suite once |

---

### Task 1: Schema, ERD, pure set, boot data

**Owner:** api-dev. **Risk:** high. **Test stack:** 120.

**Files:**
- Modify: `api/prisma/schema.prisma`, `docs/erd.md`, `docs/spec.md` (§19), `api/.dependency-cruiser.cjs`, `api/src/tenancy/centre-context.store.ts`, `api/src/tenancy/centre-resolver.service.ts`, `api/src/centre/centre-context.dto.ts`, `api/src/centre/centre-context.mapper.ts`, `api/src/centre/centre-context.service.ts`, `api/openapi.json`
- Create: `api/prisma/migrations/<ts>_centre_modules/migration.sql`, `api/src/tenancy/centre-modules.ts`
- Test: `api/test/centre/centre-modules.e2e-spec.ts`; add to `api/test/centre/centre-offers.e2e-spec.ts`, `api/test/centre/racket-sport.e2e-spec.ts`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts`, `api/test/platform/snapshots.e2e-spec.ts`

**Interfaces:**
- Produces: `CentreModuleEnum`, `CentreModuleSet`, `moduleSetOf`, `moduleColumnsOf`, `MODULE_DEPENDENCIES`, `violatesRules`, `effectiveCheckInMode`; `ResolvedCentre.modules`; `CentreContextDto.modules: CentreModulesDto`; `CentreOffersDto.documentGroup`; columns of §4.1; `requireModule(set, module)`.

- [ ] **Step 1: Write the failing spec.**
  - `moduleSetOf` of a row with every column maps to eight named keys, and `moduleColumnsOf` is its inverse. `Object.values(CentreModuleEnum)` has length 8.
  - `violatesRules`: all on: none; `reservations` and `passes` off: `core` true; `benefitCards` on with `checkIn` off: `needs: ['checkIn']`.
  - `effectiveCheckInMode('everyone', { moduleCheckIn: false })` → `off`; `('everyone', { moduleCheckIn: true })` → `everyone`.
  - Existing centres after migration: `GET /centre-context` on `jih` has eight `true`. A new centre through `POST /platform/centres`: eight `true`.
  - A raw `UPDATE centre` with `module_reservations` and `module_passes` false is refused; with `module_benefit_cards` true and `module_check_in` false is refused.
  - `bts_app` can't `UPDATE centre` the flags.
  - `CentreResolver`: the flags come back with the centre; a raw flag write plus `invalidateCentre` shows on the next request.
  - In `racket-sport`: `module_reservations` false at `jih` → `racketSport` false; back on → true.
  - In `centre-offers`: `passes` off → `offers.passes`, `memberships` false; `vouchers` off → `vouchers`, `voucherCodes`, `discountCodes` false; `documentGroup` true at `jih` with a live document group, false with `studentStatus` off or no such group. Exact objects.
  - In `snapshots`: a snapshot with Kredit off, flag changed, restore: flag back to off.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns="centre-modules|centre-offers|racket-sport"`. Expected: FAIL.
- [ ] **Step 3: Schema and migration.** §4.1 verbatim; generate, then append both CHECKs by hand.
- [ ] **Step 4: Implement** `centre-modules.ts`, the resolver's `select`, the store's type, `offersOf(timezone, modules)` ANDing each flag after the one statement (decision 25, still one `$queryRaw`), `documentGroup` inside it.
- [ ] **Step 5: Depcruise, ERD, spec.** `centre-modules-pure` (§15); §4.3's `Centre` part with the next Choice number; `Last updated`; MOD-1 to MOD-5 and §4.18 from §19.
- [ ] **Step 6: Dump the spec.** `npm run openapi:dump`; the diff holds only the new fields.
- [ ] **Step 7: Verify.** Spec passes; `ts:check`, `lint:check`, `knip`, `depcruise`; `tenancy`, `platform`, `centre` suites. Five existing centres' pinned objects get the new fields, exact.
- [ ] **Step 8: Commit.** `feat(api): give a centre its module flags and say so in the boot data`

**Real-runtime evidence:** on stack 120, `npm run migrations:run`, `\d centre` showing columns and CHECKs, a raw `UPDATE` refused, `curl jih.localhost…/centre-context.js` with eight `true`, then a raw flag off plus 60 s and `racketSport` false.

### Task 2: One guard, a tag on every route

**Owner:** api-dev. **Risk:** high. **Test stack:** 121.

**Files:**
- Create: `api/src/tenancy/needs.decorator.ts`, `api/src/tenancy/centre-module.guard.ts`, `api/test/centre/module-refusal.e2e-spec.ts`
- Modify: `api/src/auth/auth.module.ts`, `api/src/common/dto/error.dto.ts`, `api/test/utils/route-inventory.utils.ts`, `api/test/auth/route-access-inventory.e2e-spec.ts`, `api/openapi.json`, `web/src/i18n/locales/{cs,en}/translation.json` (`errors.MODULE_OFF`), and every one of the 78 controllers under `api/src` (`rg -l "@Controller" api/src`), each by §7.2

**Interfaces:**
- Consumes: T1.
- Produces: `Needs.core|all|any`, `getModuleRequirement`, `CentreModuleGuard`; `ErrorCodeEnum.MODULE_OFF`; `RouteEntry.modules`, problems `'no module tag'`, `'module tag without a required centre'`.

- [ ] **Step 1: Write the failing inventory.** In the utils and spec:
  - Every route has a tag: `problems(routes)` empty over the real app.
  - Probes: an untagged controller gives `'no module tag'`; `Needs.all(RESERVATIONS)` with `@CentreScope('none')` gives `'module tag without a required centre'`; a handler's `Needs.core()` overrides the class's `Needs.all`.
  - **Pinned must-stay-core, by name:** `POST /payments/comgate/notify`, `POST /payments/:paymentId/refunds`, `GET /refunds`, `POST /refunds/:refundId/resolve`, `GET /me/payments`, `POST /me/payments/:paymentId/refresh`, `POST /me/payments/:paymentId/cancel`, `POST /me/data-export`, `DELETE /me/account`, `POST /customers/:customerId/anonymise`, `GET /customer-data/retention`, `GET /centre-context`, `GET /site/public`, `GET /platform/centres`.
  - **Pinned per module, one list per module of §7.2** (`toEqual`), so a change is a visible diff.
- [ ] **Step 2: Write the failing sweep.** `module-refusal.e2e-spec.ts`, per §7.4, on a test centre with fixtures for each access kind:
  - `describe.each` over the inventory's tagged routes: with the module off (for `any`, all listed off) → 404, `body.code` `MODULE_OFF`.
  - With all on → `body.code` is not `MODULE_OFF`.
  - For `all` with two modules: refused with either off alone.
  - Order of answers: no token on an off module's staff route 401; a customer on it the unknown-route 404 with no `code` `MODULE_OFF`; reception on a centre-admin route of an off module 403; `prelive` guest on a public tagged route 503; `prelive` staff `MODULE_OFF`; a support reader on `GET /customers/:customerId/bookings` with Rezervace off `MODULE_OFF`; suspended 503.
  - A tagged route with a body that would fail validation answers `MODULE_OFF`, not 400.
  - A paired kiosk token on `POST /self-check-in` with Check-in off `MODULE_OFF`; no token 401.
- [ ] **Step 3: Run them.** `npm run test:e2e -- --testPathPatterns="route-access-inventory|module-refusal"`. Expected: FAIL.
- [ ] **Step 4: Implement.** The decorator, the guard, its place after `AccessGuard`, the code. The guard throws on a route with no tag, as `AccessGuard` does.
- [ ] **Step 5: Tag every controller** by §7.2, class level with handler overrides. Add the 404 to Swagger only where a tag isn't `core`, through one composed `@ApiNotFoundResponse({ type: ErrorDto })` already present on most. Dump the spec.
- [ ] **Step 6: Verify.** Both specs pass; `ts:check`, `lint:check`, `knip`, `depcruise`; `npm run test:e2e` whole, as this touches every route: with every module on, no other spec changes.
- [ ] **Step 7: Commit.** `feat(api): refuse a switched-off module's routes`

**Real-runtime evidence:** on stack 121 as `test-reception`, `curl` `GET /reception/calendar/day` at a centre with the flag written off: 404 `MODULE_OFF`; at `jih`: 200; no token: 401. Public `GET /booking/activities`, off: 404 `MODULE_OFF`.

### Task 3: What a tag can't see

**Owner:** api-dev. **Risk:** high. **Test stack:** 122.

**Files:**
- Modify (§7.3): `api/src/products/catalogue/products.service.ts`, `api/src/payments/products/product-orders.service.ts`, `api/src/payments/products/product-sales.service.ts`, `api/src/products/holdings/holdings.service.ts`, `api/src/products/holdings/holdings.mapper.ts`, `api/src/products/holdings/pass-desk.service.ts`, `api/src/payments/desk/desk-payments.service.ts`, `api/src/booking/bookings/bookings.service.ts`, the mappers that answer `paymentMethods`, `api/src/payments/refunds/manual-refunds.service.ts`, `refunds.dto.ts`, `api/src/payments/credit/credit.mapper.ts`, `api/src/booking/rules/booking-rules.service.ts`, `api/src/booking/check-in/{check-in.service,check-in-lookup.service,arrivals.service,document-reason.source}.ts`, `api/src/booking/completion/booking-completion.service.ts`, `api/src/booking/kiosk/{kiosks.service,self-check-in.service}.ts`, `api/src/booking/desk/{booking-hover.mapper,booking-hover.service,reception-booking.mapper,reception-bookings.service}.ts`, `api/src/booking/rules/booking-rules.mapper.ts`, `api/src/benefit-cards/providers/benefit-providers.service.ts`, `api/src/customer/me.mapper.ts`, `api/src/customer-desk/memberships/*`, `api/src/pricing/customer-groups/*`, `api/src/catalogue/activities/activities.service.ts`
- Create: `api/src/booking/bookings/effective-payment-methods.ts`
- Test: `api/test/centre/module-effects.e2e-spec.ts`

**Interfaces:**
- Consumes: T1, T2.
- Produces: `effectivePaymentMethods(methods, set)`; the effective `HoldingAllowanceDto.bookable`; `PassDeskService.draw` waives `PASS_USE_NEEDS_BOOKING` with Rezervace off.

- [ ] **Step 1: Write the failing spec.** With raw flag writes and `invalidateCentre`, on seeded `jih`:
  - **Passes off:** `POST /products` kind pass 404 `MODULE_OFF`; kind gift voucher 201; `GET /products` lists no pass. `POST /reception/product-sales` of a pass 404; `GET /me/products` holds no pass. **Vouchers off:** the reverse.
  - **Online off:** `GET /me/products` is `[]`; `GET /me/products/at-desk` is unchanged; `GET /booking/activities` has no `gateway` in `paymentMethods`, and the column is unchanged in the DB; back on: `gateway` returns.
  - **Credit off:** `POST /reception/payments` tender `credit` 404 `MODULE_OFF`; tender `cash` passes; `PUT /booking/rules` with `refundTarget: credit` 409 `REFUND_TARGET_UNAVAILABLE`; a refund with target credit 404.
  - **Check-in off:** `checkIn.mode` of `GET /booking/rules` reads the stored mode; the calendar's and reception's mode reads `off`; `booking-complete`'s batch closes an ended booking with reasons; `centre_settings.check_in_mode` is unchanged; back on: the stored mode applies. `PUT /booking/rules` with `checkIn` keeps the stored mode.
  - **Student off:** `documentStatuses` empty; an expired document gives no reason on a booking; `POST /customers/:id/group-memberships` to a document group 404 `MODULE_OFF`, to a plain group passes; `POST /pricing/customer-groups` with `validityKind: document` 404. The rows are untouched; back on: they show.
  - **Rezervace off:** `POST /reception/passes/:id/draw` on a bookable allowance passes, posts, and leaves `activity.bookable` true; `allowance.bookable` reads false; `POST /catalogue/activities` with no `bookable` stores false; with `bookable: true` 404. On: `PASS_USE_NEEDS_BOOKING` as before.
  - `effectivePaymentMethods` for each of the five methods by its module.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=module-effects`. Expected: FAIL.
- [ ] **Step 3: Implement** §7.3 row by row. Cron readers take the flags from `tx.centre` in the same select they already use for the timezone.
- [ ] **Step 4: Check the readers.** `rg -n "checkInMode" api/src`; every read is through `effectiveCheckInMode` or is `booking-rules`' stored setting. Paste the output in the running notes.
- [ ] **Step 5: Verify.** Spec passes; `ts:check`, `lint:check`, `knip`, `depcruise`; `booking`, `check-in`, `payments`, `products`, `credit`, `customer-desk`, `benefit-cards` suites unchanged.
- [ ] **Step 6: Commit.** `feat(api): read what a switched-off module changes without rewriting it`

**Real-runtime evidence:** on stack 122: `curl` as `test-reception` `POST /reception/payments` tender credit with Kredit off: 404; `psql` `SELECT check_in_mode, payment_methods` before and after off and on, unchanged; `curl` a draw on a bookable allowance with Rezervace off, then the row.

### Task 4: Console routes and what counts as live

**Owner:** api-dev. **Risk:** high. **Test stack:** 123.

**Files:**
- Create: `api/src/platform/centres/module-live.port.ts`, `api/src/platform/centres/module-live.module.ts`, `api/src/platform/centres/centre-modules.service.ts`, `api/src/platform/centres/centre-modules.dto.ts`, `api/src/booking/modules/booking-module-live.ts`, `api/src/products/modules/products-module-live.ts`, `api/src/sales/credit/credit-module-live.ts`, `api/src/payments/modules/payments-module-live.ts`, `api/src/benefit-cards/modules/benefit-module-live.ts`
- Modify: `api/src/platform/centres/platform-centres.controller.ts`, `platform-centres.service.ts`, `platform-centre.dto.ts`, `platform-centre.mapper.ts`, `platform-centre.enum.ts`, `api/src/platform/centres/config.ts`, `api/src/common/dto/error.dto.ts`, `api/.dependency-cruiser.cjs`, `api/openapi.json`
- Test: `api/test/platform/centre-modules.e2e-spec.ts`

**Interfaces:**
- Consumes: T1, T2.
- Produces: `GET`, `PUT /platform/centres/:centreId/modules[/:module]`; `PlatformCentreModulesDto`; `PlatformCentreDto.modulesOff`; `MODULE_LIVE_SOURCES` with `ModuleLiveSource { module; live(tx, now, today): Promise<ModuleLiveItem[]> }`; exported `moduleLiveOf(centreId, module)`; codes `MODULE_LIVE`, `MODULE_NEEDS`, `MODULE_CORE_REQUIRED`.

- [ ] **Step 1: Write the failing spec.** Per item of §5, a seeded row for each boundary, each with its count in `details`:
  - **`upcoming_bookings`:** one confirmed ending in the future: refused, `upcoming_bookings:1`. A stale held one past its expiry still counts while `endsAt` is ahead. Cancelled, expired, `imported_history`: not counted.
  - **`open_bookings`:** ended, still `confirmed_unpaid`: counted. Completed: not. **`unpaid_items`:** a fee part outstanding: counted; settled: not.
  - **`live_passes`:** remaining above 0 and valid: counted. Not yet started: counted. Remaining 0, voided, ended yesterday: not. Boundary: `validUntil` = today: counted, in the centre's zone at 23:30 UTC. **`live_memberships`:** `endsOn` today counted; yesterday not.
  - **`live_vouchers`:** balance above 0: counted; 0, voided, ended: not. **`credit_balances`:** an account above 0 counted; 0 after a top-up and a spend: not. **`refund_to_credit`:** policy target credit: refused, no count.
  - **`live_payments`:** a live gateway payment counted; cash, paid, older than the reconcile window: not. **`live_refunds`:** pending, sending, needs_check counted; accepted: not.
  - **`unconfirmed_cards`:** a use with null `cardsUsed` on an open booking counted.
  - Several at once: one 409 listing every item of that module.
  - Student status and Check-in off with rows present: 200.
  - **Rules:** Rezervace off with Permanentky off: 409 `MODULE_CORE_REQUIRED`. Benefit cards on with Rezervace off: 409 `MODULE_NEEDS`, `details: ['reservations']`. Rezervace off with Benefit cards on: 409 `MODULE_NEEDS`, `details: ['benefitCards']`. No cascade: nothing else moved.
  - **Restores:** off then on with seeded rows untouched: exact counts of bookings, passes, settings, gateway, providers before and after.
  - **Same value:** 200, no audit entry. **Change:** one `Centre` audit entry with old and new sets and `centreId` null; `GET /audit-log` at the centre doesn't show it.
  - **Read:** `GET` has eight rows in order; an off module with a row written after: `live` non-empty; `blockedBy`, `blockReason` right for all three.
  - **Cache:** after `PUT`, the same replica's next `GET /centre-context` follows at once.
  - `GET /platform/centres` `modulesOff` holds the off ones.
  - §16: no name in any answer (canary); `test-centre-admin` and `test-reception` on the platform host 404; no 2FA 403; centre host 404; `:module` unknown 400; `enabled: 'yes'` 400; an unknown field 400.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=platform/centre-modules`. Expected: FAIL.
- [ ] **Step 3: Implement.** Sources over tenant `tx`; the service as steps: `TenantDb.run` for the readers, then `PlatformDb.run` for a conditional write with audit, then `resolver.invalidateCentre`. `violatesRules` before the readers. Depcruise `module-live-sources-only`.
- [ ] **Step 4: Dump the spec.** Only the new routes, fields and codes.
- [ ] **Step 5: Verify.** Spec passes; `ts:check`, `lint:check`, `knip`, `depcruise`; `platform` suite.
- [ ] **Step 6: Commit.** `feat(api): let the platform switch a centre's modules, refusing while something is live`

**Real-runtime evidence:** on stack 123 as `test-platform-admin` with its app code, `curl` `PUT …/jih/modules/reservations {"enabled":false}`: 409 with counts, pasted. A clean scratch centre: 200 off, 200 on. Row counts in `psql` before and after.

### Task 5: Jobs, mail and the data copy

**Owner:** api-dev. **Risk:** high. **Test stack:** 124.

**Files:**
- Create: `api/src/notifications/mail-stops.ts`
- Modify: `api/src/booking/cron/booking-reminders.task.ts`, `api/src/customer/cron/student-status-expiry.task.ts`, `api/src/products/cron/products-work.task.ts`, `api/src/notifications/cron/notifications-send.task.ts`, `api/src/booking/personal-data/booking-personal-data.export.ts`
- Test: `api/test/centre/module-background.e2e-spec.ts`

**Interfaces:**
- Consumes: T1, T3.
- Produces: `MAIL_STOPS_WHEN_OFF`.

- [ ] **Step 1: Write the failing spec.** Flags written raw on a centre with due work:
  - `booking-reminders` writes no row with Rezervace off, and writes one on. `student-status-expiry` none with Student off. `products-work`: no membership reminder with Permanentky off; a `pending` voucher still prepared; attempts still pruned.
  - `notifications-send`: a queued `booking_reminder`, `watch_slot_free`, `student_status_expiry`, `membership_expiry` with its module off settle `skipped` / `stale`; on: sent. `payment_receipt`, `refund_issued`, `booking_cancelled`, `booking_moved`, `credit_expiry_warning` with every module off (except the core one): sent.
  - **Must keep running, with every flag it can be off:** `payments-work` reconciles a live payment and sends a pending refund with Online platby off; `credit-expiry` lapses a warned balance with Kredit off; `customer-anonymise` anonymises a due profile with Rezervace and Permanentky off (one on, by rule 1); the Comgate push settles a payment with Online platby off.
  - **Data copy:** with Rezervace, Kredit, Poukazy off (raw, Permanentky on), `POST /me/data-export`'s file holds old bookings, credit entries and vouchers; with Permanentky off, passes. `entryToken` isn't in the file. Erasure blockers answer as with all on.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=module-background`. Expected: FAIL.
- [ ] **Step 3: Implement.** The three skips (`where`-level or per-centre), the map, the worker's settle. §8's table is the whole list; add no other job's check.
- [ ] **Step 4: Verify.** Spec passes; `notifications`, `customer-data`, `payments`, `products`, `credit` suites; `export-canary`, `personal-data-map` specs.
- [ ] **Step 5: Commit.** `feat(api): stop a switched-off module's reminders and keep money and erasure running`

**Real-runtime evidence:** on stack 124, run `dist/cron/booking-reminders.js`, `student-status-expiry.js`, `payments-work.js` with a centre's flags off; the logs' counts; Mailpit showing a receipt and no reminder; the downloaded data copy's section sizes.

### Task 6: Entry with no booking

**Owner:** api-dev. **Risk:** high. **Test stack:** 125.

**Files:**
- Modify: `api/prisma/schema.prisma`, `docs/erd.md`, `docs/spec.md` (CHK-5, PAS-2), `api/src/products/holdings/pass-desk.service.ts`, `api/src/products/products.module.ts`, `api/src/customer-data/steps/customer-personal-data.ts`, `api/src/booking/personal-data/booking-personal-data.export.ts`, `api/src/common/dto/error.dto.ts`, `api/src/audit/**` where `DataAccessKind` is labelled, `api/.dependency-cruiser.cjs`, `api/openapi.json`
- Create: `api/prisma/migrations/<ts>_entry_without_booking/migration.sql`, `api/src/products/entries/entries.controller.ts`, `entries.service.ts`, `entries.dto.ts`, `entries.enum.ts`, `entries.mapper.ts`, `entry-options.ts`
- Test: `api/test/products/entries.e2e-spec.ts`; add to `api/test/customer-data/export-canary.e2e-spec.ts`

**Interfaces:**
- Consumes: T1, T2, `PassUsesService`, `documentFindings`.
- Produces: §10's `POST /reception/entries/arrive`, `POST /reception/entries`, `POST /reception/entries/:entryId/undo`, `GET /reception/entries`; `EntryViewDto`, `EntryRowDto`, `TodayEntriesDto`, `EntryOptionDto`; `entryOptionsOf(holdings, today, set)` (pure); `PassDeskService.drawCore`; `CustomerProfile.entryToken`; attendance columns; `DataAccessKind.entry_view`; `ENTRY_NOT_UNDOABLE`.

- [ ] **Step 1: Write the failing spec.** At a test centre with Rezervace off and Check-in, Permanentky on, as `test-reception`:
  - **`entryOptionsOf`:** membership first; a pass ending sooner before later; null end last; fewer left before more; a tie by id. Voided, ended, not yet valid, 0 left, a reserved last use: out. Bookable activity: in with Rezervace off, out with it on.
  - **One pass, scan:** 7 of 10 → `outcome: entered`, `remaining: 6`; one `PassUse` `desk_visit`; one `pass_settlement` posting equal to `valuePerUseMinor`; one `Attendance` with `bookingId` null, `method desk_scan`, `staffId`, `activityId`, `passUseId`, `day` local at 23:30 UTC; one `Pass` audit entry; one `entry_view` access row.
  - **Second scan today:** `already_today`, `lastEntryAt`; no new row. `POST /reception/entries` from it: `entered`, 5 left.
  - **Replay:** the same `clientRequestId` answers the same entry; one row. **Concurrent:** two `arrive` calls together (`Promise.all`): one `entered`, one `already_today`.
  - **Several:** two passes: `choose`, ordered, nothing written; taking the second draws it. **Membership only:** `entered`, no `PassUse`, no posting, `membershipId` set. **Membership and pass:** `choose`, membership first.
  - **Picked by name:** one option: `choose`, nothing written; `POST /reception/entries` with `via: manual`: `method desk_manual`.
  - **Nothing:** `nothing`, with the last ended pass's name and date.
  - **Blocked:** `choose`, `blocked: true`, even from a scan.
  - **Merged:** a merged-away profile's token gives the survivor's view. **Anonymised:** token null, 404. **Unknown, foreign code:** 404, same body.
  - **Last use:** the pass's value down to 0 by `drawValue`; undo returns it; the ledger sums to the same as before the draw.
  - **Undo:** 6 → 7, `adjustment`, `recording_error`, attendance soft-deleted, row out of today's list, `outcome: undone`. Second undo: 409 `ENTRY_NOT_UNDOABLE`, `undone`. Next local day: `day_over`.
  - **Gone:** a pass voided between `arrive` and take: 409 `HOLDING_VOID`. Used up: 409 `PASS_NOT_APPLICABLE`.
  - **Today:** newest first, 100 at most, `total` right, an undone one out, membership row with null remaining; centre-local day edge.
  - **Notes:** a valid student status → `document_valid`; expired → `document_expired`, still `entered`.
  - **Jih, all on:** Sauna's pass takes; a bookable squash allowance isn't an option.
  - **Refusal:** §7's tag with Check-in off, and with Permanentky off.
  - **Constraints:** `checkin_attendance_entry` refuses a raw row with a booking and a pass use; with both a pass use and a membership; with no booking, no source and method `desk_scan`. `imported` with none passes.
  - **Security:** §16: 401, customer unknown-route 404, whitelist 400s; the QR in no log (canary).
  - **Erasure:** token null after; not in the copy (`export-canary`); `attendance` section holds `activityName`, `passName`, `membershipName`.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=products/entries`. Expected: FAIL.
- [ ] **Step 3: Schema and migration.** §4.2 verbatim; generate; append the CHECK. Note `entry_view` as `ALTER TYPE ADD VALUE`, its own migration file if the generator needs it.
- [ ] **Step 4: Refactor the draw.** `drawCore` public with no behaviour change; the existing `passes` specs pass first, as a separate commit `refactor(api): let a pass's desk draw be called by another service`.
- [ ] **Step 5: Implement** §6. Depcruise `entries-through-check-in-pure`. ERD §4.3's remaining part, `Last updated`. Spec CHK-5, PAS-2.
- [ ] **Step 6: Verify.** Spec passes; also `npm run test:e2e:pg -- --testPathPatterns=products/entries`, for the advisory lock and the zone edge; `ts:check`, `lint:check`, `knip`, `depcruise`; `products`, `customer-data`, `check-in` suites.
- [ ] **Step 7: Commit.** `feat(api): let a scan take an entry with no booking`

**Real-runtime evidence:** on stack 125 as `test-reception` at a test centre: `curl arrive` with a real token: 7 → 6; again: `already_today`; `undo`: 7; `psql` of `product_pass_use`, `checkin_attendance` and the account's sum before and after.

### Task 7: Public products and the customer's code

**Owner:** api-dev. **Risk:** medium. **Test stack:** 126.

**Files:**
- Modify: `api/src/site/public/public-site.controller.ts`, `public-site.service.ts`, `public-site.dto.ts`, `public-site.mapper.ts`, `api/src/customer/me.controller.ts`, `api/openapi.json`
- Test: `api/test/site/public-products.e2e-spec.ts`; add to `api/test/products/entries.e2e-spec.ts`

**Interfaces:**
- Consumes: T1, T2, T6.
- Produces: `GET /site/public/products`, `PublicProductDto`; `POST /me/entry-code`, `EntryCodeDto`.

- [ ] **Step 1: Write the failing spec.**
  - Public, no token: on-sale products only, passes before memberships before vouchers; archived, `soldOnline` and `soldAtDesk` both false, past `validUntilDate`: out. `onlinePurchase` false for a desk-only product, and for all with Online platby off.
  - Permanentky off: no pass; both off: 404 `MODULE_OFF`. `prelive` guest 503. Suspended 503. `Vary` and `Cache-Control` as `GET /site/public`. A product named `<script>` comes back raw. No customer data key (canary).
  - `POST /me/entry-code`: creates; second call same token; shape `^[A-Za-z0-9_-]{43}$`; another profile a different token; no profile here 404; `no-store`; no token 401; Check-in off `MODULE_OFF`.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns="public-products|products/entries"`. Expected: FAIL.
- [ ] **Step 3: Implement.** The token with a conditional `updateMany` where null, then a re-read, so two tabs agree.
- [ ] **Step 4: Verify.** Spec passes; `ts:check`, `lint:check`, `knip`, `depcruise`; `site` suite.
- [ ] **Step 5: Commit.** `feat(api): show what's on sale to a guest and give a customer an entry code`

**Real-runtime evidence:** on stack 126, `curl` public products at a test centre with Rezervace off; `curl` as `test-customer` `POST /me/entry-code` twice, same token.

### Task 8: Seed

**Owner:** api-dev. **Risk:** medium. **Test stack:** 127.

**Files:**
- Create: `api/prisma/seed/stena.seed.ts`
- Modify: `api/prisma/seed/centres.seed.ts`, `index.ts`, `identities.seed.ts`, `booking.seed.ts`, `keycloak/realm-export.json`, `docs/testing-guide.md`, and the specs that pin the centres: `api/test/platform/centres.e2e-spec.ts`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts`, `api/test/tenancy/suspended-centre.e2e-spec.ts`, `api/test/centre/centre-context.e2e-spec.ts`, `api/test/centre/centre-offers.e2e-spec.ts`, `api/test/pricing/pricing-constraints.e2e-spec.ts`
- Test: `api/test/centre/stena-seed.e2e-spec.ts`

**Interfaces:**
- Consumes: T1, T6.
- Produces: `CENTRE_IDS.stena`; `STENA_IDS` (activities, products, passes, profiles).

- [ ] **Step 1: Write the failing spec.** §13 exactly:
  - The flags; `offers` an exact object; `racketSport` false.
  - Two activities `bookable` false, preset `climbing`; no resources; three products.
  - `test-customer` holds "10 vstupů" with `remaining` 7; ledger's account balance 7 × value.
  - `Hana Nová` has `choose` on `arrive`, membership first; the third profile has `nothing`.
  - `test-reception` is staff here; `GET /reception/entries` holds two rows.
  - **Pinned counts:** every count the seed's own summary prints for `jih`, `sever`, `skript`, `zapad`, `vychod` is unchanged (compare with `centre` filter against a literal table taken from main before the task).
  - Re-seeding changes nothing, today's entries included.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=stena-seed`. Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse `products.seed.ts`' and `payments.seed.ts`' helpers; `clearProductHoldings` covers `stena`, so it isn't left behind. Realm export hosts. Move the pinned five to six, each still exact.
- [ ] **Step 4: Testing guide.** `docs/testing-guide.md` §1's list and a new "Centrum bez rezervací" section: where to look on `stena`, with what to expect and each account.
- [ ] **Step 5: Verify.** Spec passes; `tenancy`, `platform`, `centre`, `pricing` suites; `npm run seed` twice on stack 127; `npm run ts:check`.
- [ ] **Step 6: Commit.** `feat(api): seed a centre with no reservations`

**Real-runtime evidence:** on stack 127, `npm run seed` twice; `curl stena.localhost…/centre-context.js`; the seed's printed counts per centre against the main branch's.

### Task 9: Import

**Owner:** api-dev. **Risk:** high. **Test stack:** 128.

**Files:**
- Modify: `api/src/import/check/codes.ts`, `api/src/import/check/check.service.ts`, `api/src/import/check/row-pass.ts` (`FILE_RULES`), `api/src/import/report/messages.ts`, `api/src/import/report/sheets.ts`, `api/src/import/stage/batch-counts.ts`, `api/src/import/commit/preconditions.ts`, `api/src/import/commit/commit.service.ts`
- Create: `api/src/import/check/module-rules.ts`
- Test: `api/test/import/module-rules.e2e-spec.ts`; add to `api/test/import/commit-refuses.e2e-spec.ts`

**Interfaces:**
- Consumes: T1, T4's `moduleLiveOf` shape.
- Produces: `MODULE_OFF_LIVE`, `MODULE_OFF_HISTORY`, `MODULE_OFF_CONFIG`; `CheckCounts.modulesOff`; refusal `MODULES_CHANGED`.

- [ ] **Step 1: Write the failing spec.** A fixture folder at a `prelive` centre, with flags written raw:
  - `it.each` over §12's table: each file's blocker case with its module off: blocker with the module's name in the row's message; its history or config case: warning; module on: neither. A file's other rows are unaffected.
  - An open-money row is never a skip: `credit_balances` positive with Kredit off blocks, and `commit` refuses `BLOCKERS`.
  - `customers.csv`, `visits.csv`: no code with everything allowed off.
  - The XLSX: "Co opravit" holds `MODULE_OFF_LIVE` with file, row, source id, no personal value (canary); sheet 6 lists each off module with rows.
  - Blocker gone by switching on and running `check` again: commits; imported rows then count in §5 (T4's refusal names them), and `imported_history` doesn't.
  - **Stamp:** `check` with Kredit on; flag off; `commit`: refuses `MODULES_CHANGED`, nothing written. A resumed `committing` batch: the same comparison.
  - A batch that passed before this task (no `modulesOff` in its counts): treated as a changed set: refuses `MODULES_CHANGED`, says run `check` again.
- [ ] **Step 2: Run it.** `npm run test:e2e -- --testPathPatterns=import/module-rules`. Expected: FAIL.
- [ ] **Step 3: Implement** §12: rules as data in `module-rules.ts`, run with the file rules, reading the centre's flags once per `check`. Exact copy.
- [ ] **Step 4: Note `golive`.** If `golive` is still `not_built`, add §12's line to the running notes and to data migration's T8 line; don't build it here.
- [ ] **Step 5: Verify.** Spec passes; whole `import` suite, `import-steps`, coverage; `ts:check`, `lint:check`, `knip`, `depcruise`.
- [ ] **Step 6: Commit.** `feat(api): make an import say what a centre's modules mean for it`

**Real-runtime evidence:** on stack 128, `npm run import -- stage`, `check`, `commit` with a fixture at a `prelive` centre: blocker rows in the XLSX; flag on, `check`, flag off, `commit` refused; console output pasted.

### Task 10: Gap frames (first web task)

**Owner:** web-dev. **Risk:** low. **Test stack:** none, a static file.

**Files:**
- Modify: `docs/html/files/mockups.html` only: the end of the stages of `screen-platform-centres`, `screen-public-home`, `screen-customer-nav`, `screen-account-passes`, `screen-reception-check-in`, `screen-admin-customers`, `screen-admin-resources`

**Interfaces:**
- Produces: frames G-CM1–G-CM14.

- [ ] **Step 1: Draw** the frames of §14 in the file's classes with §11's copy; `data-gap-block="centre-modules"`, `G-CM` labels; phone and desktop where the screen has both; a note in each that it adds to what's above rather than replacing it.
- [ ] **Step 2: Verify the edit is scoped.** `git diff --stat` shows one file; `git diff` holds additions only. Open the file at each anchor, light and dark; no other frame moved.
- [ ] **Step 3: Commit.** `docs(mockups): draw centre modules and entry with no booking`

**Real-runtime evidence:** the file opened in a browser at each anchor, phone and desktop frames seen in both themes. Tell the owner where to look. Their later tweaks are deviation lines in the running notes.

### Task 11: The hook, route gates and navigation

**Owner:** web-dev. **Risk:** medium. **Test stack:** 129.

**Files:**
- Create: `web/src/app/RequireModule.tsx`, `web/src/app/RequireModule.test.tsx`, `web/src/app/StaffHomeRedirect.tsx`, `web/src/app/StaffHomeRedirect.test.tsx`
- Modify: `web/src/centre/useCentre.ts`, `web/src/app/router.tsx`, `web/src/app/useCustomerNavItems.tsx`, `web/src/app/CustomerLayout.test.tsx`, `web/src/app/StaffNav.tsx`, `web/src/app/StaffLayout.test.tsx`, `web/src/app/providers.tsx`, `web/src/components/wallet-tabs/usePassesTab.ts`, `web/src/components/wallet-tabs/WalletHeader.tsx`, `web/src/features/check-in/CheckInShell.tsx`, `web/src/test/render.tsx`, the centre-context mock, locales, generated `web/src/api/**`

**Interfaces:**
- Consumes: T1, T2, T7's generated client.
- Produces: `useCentreModules()`, `RequireModule({ needs, anyOf, children })`, `StaffHomeRedirect`.

- [ ] **Step 1: Write the failing tests.**
  - `RequireModule`: on: children; off: `NotFoundView`; `anyOf` both off: `NotFoundView`.
  - Router, by `it.each` over §9.1's table with a set off: `BOOK_ROUTE`, `MY_BOOKINGS_ROUTE`, `CHECKOUT_ROUTE`, `RECEPTION_CALENDAR_ROUTE`, `ADMIN_PRICE_LISTS_ROUTE`, `ADMIN_CREDIT_ROUTE`, `ADMIN_BENEFIT_CARDS_ROUTE`, `CHECK_IN_ROUTE`: not-found view. All on: the view as today.
  - `useCustomerNavItems`: all on: today's four, exact. Rezervace off: no book, no bookings. Kredit off, Permanentky on: Permanentky to `PASSES_ROUTE`. Kredit off with a debt: Kredit stays. No flash: the first render has the final list (no refetch needed).
  - `StaffNav`: Rezervace off: no Kalendář, no Ceníky, no Pravidla; Check-in's label is Vstupy; `useBookingRulesGet` isn't called (MSW asserts no request). Each module's admin link by its flag. All on: exactly today's.
  - `StaffHomeRedirect`: on → calendar; Rezervace off → check-in; both off → customers. **Not a role redirect:** a role too low still gets `ForbiddenView`.
  - `usePassesTab`: `passes` and `vouchers` off: `shown` false, no holdings request. `WalletHeader`: one side missing: no switch.
  - `providers`: a query answering `MODULE_OFF` reloads once; a second within 60 s doesn't; storage throwing: no crash, no reload.
- [ ] **Step 2: Run them.** `npm run test -- RequireModule StaffHomeRedirect CustomerLayout StaffLayout`. Expected: FAIL.
- [ ] **Step 3: Implement** §9.1, §9.3, §9.4, §9.7. `npm run generate-api`. Fixture default all on. Existing tests pass untouched, which proves the all-on path.
- [ ] **Step 4: Verify.** Tests pass; `ts:check`, `lint:check`, `knip`, `depcruise`, whole `npm run test`.
- [ ] **Step 5: Commit.** `feat(web): follow a centre's modules in routes and navigation`

**Real-runtime evidence:** on stack 129, Playwright with real login as `test-customer` and `test-reception` on `stena`, phone and desktop, both themes: nav as §9.3, §9.4; `/book` by direct link: not-found; `/calendar`: not-found. On `jih`: as today.

### Task 12: Console switches

**Owner:** web-dev. **Risk:** medium. **Test stack:** 130.

**Files:**
- Create: `web/src/features/platform-centres/CentreModulesDialog.tsx`, `CentreModulesDialog.styles.ts`, `CentreModulesDialog.test.tsx`, `moduleLive.format.ts`, `moduleLive.format.test.ts`
- Modify: `CentreRowMenu.tsx`, `CentresTable.tsx`, `CentresView.tsx`, `centre.format.ts`, `CentresView.test.tsx`, `web/src/i18n/locales/{cs,en}/translation.json`, generated `web/src/api/**`

**Interfaces:**
- Consumes: T4's routes.
- Produces: `CentreModulesDialog({ centre, onClose })`.

- [ ] **Step 1: Write the failing tests.**
  - Menu: Moduly on every status. Dialog: eight rows in §3's order; loading skeleton; failed read with retry.
  - A toggle: loader, then check; the switch holds; `refresh` of the centres' list. A network failure: X with its tooltip, the switch back.
  - **Refusal:** 409 `MODULE_LIVE` with `details: ['upcoming_bookings:3', 'refund_to_credit']` → under the row "Nejde vypnout: 3 nadcházející rezervace, storna vrací peníze na kredit." exact, not a toast; stays until the next action there.
  - `moduleLive.format`: every `ModuleLiveKindEnum` has a cs and en plural; an unknown kind is dropped, not crashed on.
  - Disabled switch: `blockReason` `needs`, `needed_by`, `core` each give their caption, `aria-describedby` set; keyboard focus reaches it.
  - **Off with something live:** "Vypnuto, ale: 1 nadcházející rezervace."
  - Table: caption with "Vypnuto: Rezervace, Kredit"; none when nothing's off. Text only: a centre named `<script>` in the title.
- [ ] **Step 2: Run them.** `npm run test -- CentreModulesDialog moduleLive CentresView`. Expected: FAIL.
- [ ] **Step 3: Implement** §9.8 with `useFieldAutosave`, `ToggleSwitch`, `ListSurface`, `AppDialog`. Against G-CM1–G-CM4.
- [ ] **Step 4: Verify.** Tests pass; `ts:check`, `lint:check`, `knip`, `depcruise`; fidelity checklist under `guided`.
- [ ] **Step 5: Commit.** `feat(web): add a centre's module switches to the console`

**Real-runtime evidence:** on stack 130 as `test-platform-admin` with the app code: Playwright opens Moduly on `jih`, tries Rezervace off, reads the refusal; on `stena` toggles Kredit on and off; a loaded page at the centre follows after 60 s. Desktop in both themes.

### Task 13: Customer screens

**Owner:** web-dev. **Risk:** medium. **Test stack:** 131.

**Files:**
- Create: `web/src/features/public-site/ProductCards.tsx`, `ProductCards.test.tsx`, `productTile.format.ts`, `web/src/features/passes/EntryCodeCard.tsx`, `EntryCodeCard.test.tsx`
- Modify: `web/src/features/public-site/PublicHomeView.tsx`, `PublicHomeView.test.tsx`, `ActivityCards.tsx`, `web/src/features/passes/PassesView.tsx`, `PassesSkeleton.tsx`, `web/src/features/wallet/WalletView.tsx`, `DebtBlock.tsx`, `TopUpBlock.tsx`, `web/src/features/account/ProfileView.tsx`, `DeleteAccountBlockers.tsx`, `MyPaymentsView.tsx`, `web/src/components/order-confirmation/OrderConfirmation.tsx`, `web/src/features/payment-return/{OpenOutcome,PaidOutcome,PaymentReturnView}.tsx`, locales, generated `web/src/api/**`

**Interfaces:**
- Consumes: T7, T11.
- Produces: `ProductCards`, `EntryCodeCard`.

- [ ] **Step 1: Write the failing tests.**
  - `PublicHomeView`: Rezervace on: `ActivityCards`, no public products request, exact as today. Off: "Koupit", tiles in the API's order; no `booking/activities` request; no "Rezervovat" text.
  - Tile: online product links to `PRODUCT_CHECKOUT_ROUTE`; a guest following it signs in and lands there (`returnTo`); desk-only: no link, "Koupíte na recepci". Caption by kind and validity, Czech plurals 1, 2, 5. Loading skeleton; nothing on sale: no section; error: no section, as `ActivityCards`. A name with `<script>` as text.
  - `publicHome.student` when `offers.documentGroup`, not otherwise.
  - `WalletView`: Kredit off with debt: notice and pay buttons, no balance, no credit button; no `wallet/entries` request. Kredit on, Online off: `wallet.topUp.online` false gives `TopUpBlock`'s existing "Dobít" at the desk.
  - `ProfileView`: Rezervace off: no reminder row. Student off: no status row. Student on with none: the caption.
  - `EntryCodeCard`: shows only for `checkIn && passes && !reservations`; QR renders the token; enlarge dialog; loading; failed with retry; no request otherwise.
  - Links to bookings: gone in `MyPaymentsView`, `OrderConfirmation`, `PaidOutcome`, `OpenOutcome`, `DeleteAccountBlockers` with Rezervace off.
- [ ] **Step 2: Run them.** `npm run test -- ProductCards EntryCodeCard PublicHomeView WalletView ProfileView`. Expected: FAIL.
- [ ] **Step 3: Implement** §9.2, §9.3, §9.5's customer rows. Against G-CM5–G-CM7. Tile grid is `activityTileLayout`'s, nothing new.
- [ ] **Step 4: Verify.** Tests pass; `ts:check`, `lint:check`, `knip`, `depcruise`; fidelity checklist.
- [ ] **Step 5: Commit.** `feat(web): lead a centre with no reservations with what it sells`

**Real-runtime evidence:** on stack 131, Playwright on `stena` as a guest and `test-customer`: home, buying "10 vstupů" through the fake gateway to its return page, the entry code; phone and desktop, both themes. Network log with no refused request.

### Task 14: Entry desk

**Owner:** web-dev. **Risk:** high. **Test stack:** 132.

**Files:**
- Create: `web/src/features/check-in/entries/EntryDeskView.tsx`, `EntryPanel.tsx`, `EntryPanel.test.tsx`, `EntryChoice.tsx`, `TodayEntries.tsx`, `TodayEntries.test.tsx`, `useEntryDesk.ts`, `useEntryDesk.test.tsx`, `entries.format.ts`
- Modify: `web/src/app/router.tsx`, `web/src/features/check-in/CheckInShell.tsx`, `web/src/components/product-sale/SellProductDialog.tsx` (an `onSold` callback, if it has none), locales, generated `web/src/api/**`

**Interfaces:**
- Consumes: T6, T11.
- Produces: `EntryDeskView`, `useEntryDesk()`.

- [ ] **Step 1: Write the failing tests.**
  - Route: Rezervace on: `CheckInView`, no entries request. Off: `EntryDeskView`, no `check-ins/arrivals` request.
  - A code from the camera calls `arrive` with `qr`, never in a URL; from `useDeskScanner` the same.
  - `entered` pass: text exact, remaining figure, "Vrátit vstup" returns it, "Vstup vrácen." shown, list refetched. `entered` membership. `undone`.
  - `choose`: dropdown of options with preselected first; picking and confirming calls `POST /reception/entries` with its ids; membership's button "Zapsat vstup". Blocked notice.
  - `already_today`: time in the centre's zone; "Odečíst další vstup"; "Zavřít" clears; no write without a press.
  - `nothing`: "Prodat vstup" opens the sale dialog for this profile; on success: `arrive` by profile, then a single option is taken.
  - A picked name: `arrive` with `customerProfileId`, `via: manual`; never an entry without a press.
  - Each action has its own `clientRequestId`, kept across a retry of that action.
  - `ENTRY_NOT_UNDOABLE`: caption. `PASS_NOT_APPLICABLE`: `errors.*` and a new lookup. Unknown code: `unknown`.
  - Scanner pause as `scannerPaused`.
  - `TodayEntries`: rows; undo per row; empty; loading; error with retry; "a dalších {{n}}"; 30 s refetch; count in the heading only.
  - Phone: the sheet holds the panel. `CheckInShell`: customers link, no kiosk switch.
- [ ] **Step 2: Run them.** `npm run test -- EntryPanel TodayEntries useEntryDesk`. Expected: FAIL.
- [ ] **Step 3: Implement** §9.6 with `Columns`, `QrScanner`, `CustomerSearchField`, the existing form select for the dropdown. Against G-CM8–G-CM13. Touch targets on all actions.
- [ ] **Step 4: Verify.** Tests pass; `ts:check`, `lint:check`, `knip`, `depcruise`; `CheckInView` tests untouched; fidelity checklist.
- [ ] **Step 5: Commit.** `feat(web): add the desk for entries with no booking`

**Real-runtime evidence:** on stack 132 as `test-reception` on `stena`, Playwright with real login: landing on Vstupy; a code fed through the desk-scanner path: 7 → 6; again: already today; undo: 7; `Hana Nová`'s dropdown; a person with nothing: sale of "1 vstup" and the entry taken. Phone and desktop, both themes. Run on a phone-sized viewport for the sheet.

### Task 15: Sections inside shared screens

**Owner:** web-dev. **Risk:** medium. **Test stack:** 133.

**Files:**
- Modify: `web/src/features/customers/card/{CustomerCardView,CardActionRow,CardMenu,CreditRow,CardSale,AnonymiseCustomerDialog,HoldingsSection,UpcomingBookings,BookingHistoryDialog,LimitCard,TrustedPayLater,CheckInAction,GroupsList}.tsx`, `web/src/features/catalogue/ResourcesView.tsx`, `web/src/features/opening-hours/OpeningHoursView.tsx`, `web/src/features/products/ProductsView.tsx`, `web/src/components/product-tabs/*`, `web/src/features/customer-groups/CustomerGroupsView.tsx`, `web/src/features/company/CompanyView.tsx`, `web/src/components/payment/CreateRefundDialog.tsx`, `web/src/components/product-sale/SellProductDialog.tsx`, `useProductSale.ts`, the desk payment dialogs under `web/src/components/payment/`, tests beside each
- Modify: `docs/testing-guide.md` (each new behaviour, as it lands)

**Interfaces:**
- Consumes: T11, T3's effective DTOs.

- [ ] **Step 1: Write the failing tests.** By `it.each` over §9.5's rows, with the flag off:
  - Customer card: each named section absent and **its query not sent** (MSW `onUnhandledRequest` with a failing handler for that route). Flag on: as today, exact.
  - `ResourcesView`: Rezervace off: sports only, no courts request, no "Rezervuje se". `nav.activities` in the title.
  - `OpeningHoursView`: no closures tab. `ProductsView`: tabs by flag, a direct tab link to an off kind goes to the first on tab. `CustomerGroupsView`: no document option.
  - `CompanyView`: no payment section, no `payment-gateway` request.
  - Refund and payment dialogs: no credit or voucher tender with its flag off; target credit gone.
  - `SellProductDialog`: only on kinds; no credit tender with Kredit off.
- [ ] **Step 2: Run them.** `npm run test -- CustomerCardView ResourcesView ProductsView CompanyView CreateRefundDialog`. Expected: FAIL.
- [ ] **Step 3: Implement** §9.5. Against G-CM14; screens with no frame follow the implemented screen, a deviation line per case.
- [ ] **Step 4: Testing guide.** Check the §1 entry and the `stena` section against what's now true.
- [ ] **Step 5: Verify.** Tests pass; `ts:check`, `lint:check`, `knip`, `depcruise`; `npm run verify` at batch end.
- [ ] **Step 6: Commit.** `feat(web): hide what a switched-off module owns inside shared screens`

**Real-runtime evidence:** on stack 133, Playwright as `test-centre-admin` and `test-reception` on `stena`: every staff section visited, phone and desktop, both themes, zero `MODULE_OFF` responses. Then `jih` with Kredit written off: card and dialogs.

### Task 16: Quality engineer

**Owner:** quality-engineer. **Risk:** high (card end). **Test stack:** 134.

**Files:**
- Create: `e2e/web/specs/centre-modules.spec.ts`, `e2e/web/specs/entry-desk.spec.ts`
- Modify: `e2e/spec-map.json`

**Interfaces:**
- Consumes: everything above; seed `stena`, `jih`.

- [ ] **Step 1: Verify each acceptance line and §17** on the real stack (`test-platform-admin`, `test-centre-admin`, `test-reception`, `test-customer`), with the fidelity checklist under `guided` against G-CM1–G-CM14. Blocking: tokens, typography, states, `t()`, touch targets.
- [ ] **Step 2: Author the regression specs.**
  - **`centre-modules.spec.ts`:** the operator is refused on `jih` with the live items named; a clean centre off then on with data intact; `stena` as a guest and a customer: home, buying a 10× pass through the fake gateway, no route, link or mail offering a booking (Mailpit grep for "Rezervovat" and `/book`); direct `/book` not-found; staff landing; **zero `MODULE_OFF` responses in a full walk** (`page.on('response')`).
  - **`entry-desk.spec.ts`:** scan 7 → 6, second scan asks, undo; several passes' dropdown; membership; sale of a single entry; today's list; phone sheet.
  - **All on:** one line in the run: the existing suite passes untouched, with no edit to any existing spec beyond T8's pinned centres.
- [ ] **Step 3: Check the background by hand once.** Reminders skip `stena`; `payments-work` and `customer-anonymise` run; a data copy with old rows after raw flags off. Cite the output.
- [ ] **Step 4: Run the full gates.** `node scripts/verify.mjs`, `npm run test:e2e:pg` once, the full browser suite once. Report exact counts.
- [ ] **Step 5: Import.** Check T9's evidence end to end with a fixture, and that `golive` carries or has the note.
- [ ] **Step 6: Commit** the specs: `test(e2e): cover centre modules and entry with no booking`.

**Real-runtime evidence:** the Playwright run on stack 134 with real login, exact pass counts, phone and desktop, both themes. Then the wiki points of §19 go to the orchestrator for `/wiki-sync`.

## Implementation notes (running)

### Design decisions

- Design: `stena` has Online platby on, beyond the card's list, as "a customer can buy a 10× pass" needs a way to pay online. Kredit, Poukazy and Benefit cards are off, proving each hides.
- Design: the entry routes stay open at an all-on centre, used by no screen, because restricting them to Rezervace off adds a condition with nothing to protect. Eligibility already excludes bookable allowances there.
- T1: `getResolved` hands the boot data the resolved set, not the row it just read. The screens and `CentreModuleGuard` then answer from one cached value, so a tab can't show a section whose routes the guard still answers, or the reverse, for those 60 s.
- T1: `effectiveCheckInMode` is typed on the generated `CheckInMode`, as `CheckInModeValue` lives in `booking/`, which the pure file can't import. Both are the same three values.
- T1: `MODULE_COLUMNS_SELECT` joins `centre-modules.ts`: the resolver's `select` beside the row type it fills, and the place T4 reads the same columns from.
- T1: test helpers `ALL_MODULES_ON` and `setCentreModules` in `test/utils/centre.utils.ts`. A flag written outside them needs its own `invalidateCentre`, as the resolver caches for 60 s. T2's sweep can use them.
- T2: `Needs.all` and `Needs.any` carry the Swagger 404 themselves, so the tag is the one place that documents a refusable route and nobody can tag a route and forget it. `openapi.json`'s diff is additions only.
- T2: three controllers §7.2 doesn't name took `core`, the family of their neighbours: `DuePartsController` (a write-off, beside `DeskPayments`), `CustomerPaymentsController` (a person's payments on the card, as `/me/payments`) and `RefundsQueueController` (§7.2's "every refund route").
- T2: `requireModule` and the guard share one `moduleOff()`, so a service gate and a tag can't drift apart in their message.
- T2: the inventory pins every non-core route by tag, and the must-stay-core names, not the 118 core routes. A new core route shows only in its own diff; T6 and T7 add to the pinned lists.
- T5: the worker reads the flags once per run from `centre`, in the select that lists the centres, not through the resolver's 60 s cache. A switch is seen by the next run, within a minute.
- T5: a stopped mail settles in the worker's turn, before `prepare`: no address read, no source loaded. So `stale` wins over `too_late` and `no_address` for those four kinds; all three are `skipped`.
- T5: membership reminders skip without stamping `reminderSentAt`, so a membership still inside the catch-up window gets its reminder when Permanentky comes back on.
- T4: `openItems`' signature stays; the reader calls it with `{ take: 1, skip: 0 }`, as the page's `total` counts them all.
- T4: `ModuleLiveReader` has `moduleLiveOf(centreId, module)` and `everyModuleLiveOf(centreId)`, the latter one snapshot of all eight. It sits in `ModuleLiveModule` apart from the console's service, so `golive` needs that module alone.
- T4: the write step takes the centre row `FOR UPDATE` and runs the rules again, so two switches at one centre answer 409 with a code, never the CHECK's 500, and the audit's old set is the one this call changed.
- T4: the audit stores one key, `modulesOff`, before and after, because `AuditService` keeps only the keys that changed. Eight boolean keys would have left only the moved one, and §5 asks for both sets.
- T4: `live` is answered on every row, on or off. §9.8 shows it on an off row only, and T12 filters. `moduleBlock` joins the pure file; on a row where both apply, `core` outranks `needed_by`, as `PUT` refuses in that order.
- T3: `CentreContextStore.modules()` is how a service gate reads the set. It throws with no centre, so a gate can't quietly pass on a path with no request; jobs read the flags from a row instead. Traced every gated path: none runs at `PAID`, in a cron or on a push, so a payment finishing after a module went off meets no gate.
- T3: the mode has one home, `booking/check-in/check-in-mode.ts` (`CHECK_IN_MODE_SELECT`, `modeOf`, `currentCheckInMode`), reading the flag from the settings row's `centre`. Requests and the completion sweep read it alike. `benefit-providers` selects the flag itself, as `benefit-cards-not-to-domain` keeps it out of booking. `DocumentReasonSource` reads `moduleStudentStatus` from the row too, as the sweep calls it with no request.
- T3: `effectivePaymentMethods` is what `BookingCheckoutService` and `BookingDepositService` read for gateway, credit and voucher. Pass and benefit cards gate where their offers are made, `CheckoutTendersService.offersOf` and `BenefitCardUsesService`, because `products-not-to-domain` and `benefit-cards-not-to-domain` stop those modules importing a file from `booking/`. A pass or a card named at a checkout answers its existing refusal, `PASS_NOT_APPLICABLE` and `BENEFIT_NOT_COVERED`.
- T3: the column `payments.service` reads in `startForOwnOrder` stays bare: `POST /me/orders/:id/payments` is `all(onlinePayments)`, so that read is unreachable with the method off.
- T3: a discount code in a price check or a confirmation is 404 `MODULE_OFF` with Poukazy off, in `CodeGate.discountFor`. §7.3 doesn't list it, but no tag sees a code in a body.
- T3: a product of an off kind also refuses archive, restore, replacing its items and `dates`, not only create and patch, so no write or read path reaches a kind the list hides.
- T3: `creditAllowed` on the reception panel and the move preview reads false with Kredit off, and `DeskDueDto.creditAvailableMinor` null, beyond §7.3, so the dialogs don't offer what the server refuses. `cancellation.refundTargets` is `[]` for the same reason; `RefundTargetCard` handles a target not in the list.
- T3: a refund's gate is on a person's choice only: `requireRefundTarget` in `refundChoiceOf` (no-show, cancel, move), `ManualRefundsService` create and preview, `VoidHoldingService`. A customer's own cancellation under a policy targeting credit isn't gated, since it's no one's choice and only the 60 s window can reach it.
- T3: `refundChoiceOf` runs after `assertMayRefund`, so the order of answers holds: 403 before `MODULE_OFF`.
- T3: `CreateActivityDto` gains an optional `bookable`, as the plan's "`bookable: true` 404" can't otherwise answer anything but 400 under `forbidNonWhitelisted`. Absent means `reservations`; with every module on it stores true as before. Additive in `openapi.json`.
- T3: `sellable` takes the set as a parameter, as `prisma/seed/products.seed.ts` constructs `ProductSalesService` by hand.
- T3 readers (Step 4, `rg -n "checkInMode" api/src`), every read through `effectiveCheckInMode` or the stored setting:
  - `benefit-providers.service.ts:228` `effectiveCheckInMode(settings.checkInMode, settings.centre)`
  - `check-in-mode.ts:10` `effectiveCheckInMode(row.checkInMode, row.centre)`, the one home
  - `check-in-lookup.service.ts:24`, `booking-hover.service.ts:120`, `reception-bookings.service.ts:119` `currentCheckInMode(tx)`
  - `self-check-in.service.ts` `modeOf(settings)` over `CHECK_IN_MODE_SELECT`
  - `booking-completion.service.ts:103` selects the column and the flag, `modeOf(row)`
  - `booking-hover.mapper.ts:81,150`, `reception-booking.mapper.ts:186,299` the value handed to them above
  - `booking-rules.mapper.ts:27,159,224`, `booking-rules.service.ts:32` the stored setting
- T10: the all-on dialog (G-CM2) draws Rezervace and Check-in disabled with "Nejdřív vypněte Benefitní karty.", because that is what `moduleBlock` answers with Benefit cards on. So G-CM3's refusal under Rezervace is drawn with Benefit cards already off.
- T10: a waiting button in G-CM5 to G-CM14 shows the neutral dots, not the rally: Rezervace off makes `racketSport` false (T1).
- T10: the entry code is dark on white in both themes (G-CM7), through `data-theme="light"` on the code only. The desk reads it from a phone, and `qr-scanner` reads dark-on-light unless `setInversionMode` says otherwise, which the web never calls. T13 needs a light frame for `QrCode` here. The booking QR on Winter night has the same question, outside this card.
- T6: `undoDrawCore` returns what the draw took, read back from its posting by `Attendance.checkedInAt` (the posting's `occurredAt`), not `adjustmentValue`'s use value. A price that doesn't divide leaves the last use a haléř heavier, and "the ledger sums to the same as before the draw" holds only this way. `adjustmentLedger` still decides whether any value comes back, so a draw an admin already corrected gives none twice. `adjust` is unchanged.
- T6: undo refuses a voided pass (`HOLDING_VOID`) and one an admin already corrected back to its grant (`PASS_NOT_APPLICABLE`): the void has paid out unplayed uses, and the use is already back.
- T6: `already_today` is checked before `nothing`: a person who used the last entry and scans again reads "already today" with an empty dropdown, not "no valid pass". T14 hides the take button with no options.
- T6: a read that wrote nothing leaves its `clientRequestId` free, so the same id can write later. Replay answers `undone` for an entry undone since.
- T6: a pass a membership issued (its free hours) is no option and can't be named at `POST /reception/entries`, beyond §6.1's list. The stack's real `Členství roční` showed why: without this, every member with free hours lands on `choose`, and decision 13's "a membership counts as an entry" never takes on a scan. Those uses are court time with no value behind them.
- T6: `entry_view` is logged on `arrive` and on `take` (coalesced), not on undo or a replay: those show what the desk already opened.
- T6: `arrive` carries `@NoBodyLog()`, as `LOG_BODY_ENABLED` would otherwise write the code to the log; the booking lookup's body has no such guard (not touched here).
- T7: a product only the web sells leaves `GET /site/public/products` with Online platby off, beyond the plan's "both false: out". The desk can't sell it, and the tile would read "Koupíte na recepci" of something nobody can buy. So `onlinePurchase: false` always means the desk sells it, and T13 can rely on that.
- T7: the list's order is `kind` ascending, the native enum's declared order (`pass`, `membership`, `gift_voucher`), then the catalogue order. A new kind declares its place there.
- T7: `entryCode`'s write also carries `LIVE_PROFILE`, and a null on the re-read answers `PROFILE_NOT_FOUND`: a profile merged or erased after the first read gets no code. `updatedBy` is the account id, as every write in `MeService`. No audit row: the code isn't data anyone edits, and `entry_view` already logs its use.
- T8: today's two entries belong to two extra profiles, Ondřej Malý (from a pass) and Karolína Veselá (on a membership). §13 names three profiles, but an entry today would turn `test-customer`'s, Hana's or Filip's scan into `already_today`.
- T8: the three seeded profiles and the two extras hold fixed entry tokens, `STENA_ENTRY_CODES`, of the shape `POST /me/entry-code` makes. A desk check needs no phone, and `/me/entry-code` answers the stored one. A re-seed writes them back.
- T8: `stena` is on the simulator's second merchant, as two centres on one merchant isn't a state the product has. Company and series `STE-…`, `SFA…`, `SOD…`. Beyond §13: a tagline, an address, a phone and 8–22 hours every day, since §9.2's home keeps the info card.
- T8: `seedCentres` writes all eight flags on every run, so a switch a tester flipped goes back as any seeded row does.
- T8: `SEED_COUNTERS` (`prisma/seed/seed-counts.ts`) is what `npm run seed` prints, one counter per table, so the spec pins the same counters per centre. The table was taken from main's code at a frozen 2026-11-02T10:00Z: jih's counts follow the clock (attendance and events by the hour), so the spec freezes that instant.
- T11: `RequireModule` sits inside `RequireStaff`, as the api answers access before `MODULE_OFF`: a role too low reads "no access", not "not found". It sits outside `RequireProfile`, so a route that isn't there doesn't first ask for onboarding.
- T11: `WALLET_ROUTE`'s "credit, or a debt" is its own `RequireWallet`, inside `RequireProfile` as the wallet read needs a profile. A failed read goes on to `WalletView`, whose error says more than "not found". `GET /me/wallet` is core, so that read is never refused.
- T11: with Rezervace on and Kredit off, the Kredit tab joins after the wallet read; every other combination is final on the first render. Only that combination asks.
- T11: the reload lives in `src/centre/reloadOnModuleOff.ts`, and the client moved to `src/app/queryClient.ts`, so a spec can drive the real caches without a provider tree.
- T11: `renderWithProviders` takes `routes`, and the router exports `appRoutes`, so the route table's spec runs the app's real routes with only the views mocked. `stenaCentre` joins the fixtures for T12 to T15.
- T9: the rules run after the plan pass, not in the row pass. A warning says "will move" and a blocker says "live", so each needs to know whether the row moves, and a staged group's kind is in another file, which the row pass can't read. A row that stays out (`skip`, `tombstoned`) says nothing about a module. A warning goes only on a row that writes (`create`, `update`), as the preset notes do. A blocker goes on any row that doesn't stay out, and takes the plan as every blocked row does.
- T9: a live row's "not ended" is against the centre's local day at the cutover, as `_future` reads the cutover, not today: the load happens for that day. `valid_until` empty counts as not ended.
- T9: a heading per code and module, with the module's name in it, so two off modules under one code read as two jobs. The names are §3's, in `MODULE_NAMES` in `report/messages.ts`, because the api has no i18n to read them from.
- T9: `MODULES_CHANGED` compares as sets, and also refuses a module switched on since the check: the report said otherwise. The flags are read once, at the top of `check`, so a switch during a check also fails the comparison.
- T9: sheet 6's line reads "Modul X je vypnutý: řádků, kterých se to týká" with the count in the sheet's second column. §12 asks for the line and gives no text. Distinct rows, of all three codes.
- T9: `golive` is built, so §12's amendment is built with it: `MODULE_OFF_LIVE` in the gate, through `everyModuleLiveOf`. It runs before the platform step, since `TenantDb` refuses to nest, and reads all eight, so a module switched off between the read and the row lock is still seen. The flags are read under that lock.
- T9: the gate's `ACTIVITY_WITHOUT_PRICES` counts nothing with Rezervace off. Beyond §12, by decision 16: nothing is bookable then, and an imported activity lands with `bookable` true, so a centre with no reservations could never open.
- T12: `AppDialog` gains `titleCaption`, the one line G-CM2 draws under the title (`titleNote` sits at the header's end and doesn't wrap, so a long centre name would overflow a phone), and draws no footer when `noSubmit`, `noCancel` and no extra action leave it empty. Every other dialog renders as before.
- T12: a locked switch is `aria-disabled`, not `disabled`, so it stays in the tab order; a click is ignored and focus lifts the fade to keep the ring at full contrast. `StatusSwitchRow`'s `lockedReason` keeps its own disabled-with-tooltip behaviour, so the row is its own component, `CentreModuleRow`.
- T12: a `MODULE_LIVE` refusal is the sentence and hides the X, as G-CM3 draws an empty status slot. `MODULE_NEEDS` and `MODULE_CORE_REQUIRED` only reach a dialog gone stale: they are the X with their `errors.*` copy, and the re-read brings the row's caption up to date.
- T12: each save ends in a re-read of the set, after writing its answer to the cache, as two switches can save at once and their answers can cross. The dialog's body owns the query with `gcTime: 0` and unmounts with it, so reopening starts from the skeleton and recomputes. `same` is `neverSame`: a value that sprang back has to save again.
- T12: an off row that is also locked, say Benefitní karty off with an unconfirmed card and Rezervace off, shows both lines, as both are true; `aria-describedby` names both.
- T13: `useEntryCode` reads `POST /me/entry-code` through `useQuery` with a local key and `staleTime: Infinity`, not the generated mutation. The first read makes the code and every later one answers the same, so it behaves as a read, and no effect is needed to fire it on mount.
- T13: `QrCode` gains `size` and `scanLight`. `scanLight` takes `tokens.color.light` for the frame and the modules rather than `data-theme="light"` as the mockup does: the theme's selector is the class on the root, so a light scope can't be nested. The frame shrinks with `maxWidth: 100%` and `aspectRatio`, so 300 px fits a phone narrower than 332 px.
- T13: T7's dead end is answered at `ProductCheckoutView`: a product not on `GET /me/products` reads `GET /me/products/at-desk`, and one the desk sells says "Koupíte na recepci" with the way back; anything else stays `OffSale`. Seen on the stack with `stena`'s gateway account archived.
- T13: T11's question: `RequireWallet`'s not-found with Kredit off and no debt carries a "Moje rezervace" button, so a debt paid at the desk doesn't end on a page with no way on. It stays not-found, as §9.1 has for a direct link. Seen on the stack.
- T13: with Rezervace off, `PaidOutcome` and `ReturnOrderSummary` ask for no order and `OpenOutcome` for no held order, as those routes would answer `MODULE_OFF`. `OpenOutcome` then says "Peníze se nepohnuly." and leads to "Moje platby", since both of its other messages lead to a booking.
- T14: a code still in front of the camera after "Vrátit vstup" only asks: `arrive` by `customerProfileId`, which never writes. Scanned again, the repeat guard's 3 s over, it would answer `entered` and take the entry straight back with nobody pressing anything. The panel then offers the dropdown, still marked "Kód načten".
- T14: the desk uses `mutateAsync`, not `mutate` with callbacks: React Query calls a `mutate`'s own callbacks for the latest call only, so a slow `entered` overtaken by a newer scan would never refresh today's list. The ticket still keeps it off the panel.
- T14: after a sale the entry is taken only on `choose` with one option and not `blocked`. `already_today`, several options, a blocked person and a pass not yet valid all stay on the panel with their button. It runs when the sale succeeds, not when the dialog closes, so the panel is right behind the dialog's receipt, and closing without reading it changes nothing.
- T14: the scanner is held while the sale dialog is open, beyond `scannerPaused`: a code read behind the dialog would move the panel off the person being sold to.
- T14: an undo from a row that isn't on the panel answers with a toast "Vstup vrácen.", not the panel: on a phone it would open the sheet over the list being worked through. On the panel's own entry the panel moves.
- T14: `ENTRY_NOT_UNDOABLE` with `undone` (another desk got there) reads "Vstup vrácen." with no figure, as what is left isn't in that answer. `day_over` on the panel is the caption; on a row it is the toast of `errors.ENTRY_NOT_UNDOABLE`.
- T14: `PASS_NOT_APPLICABLE`, `HOLDING_VOID` and `CONFLICT` on a take toast and ask again by id, without the skeleton, so the panel never offers what has gone. A failure that may have reached the api keeps the action's `clientRequestId`: a scan by its code, a take by person and option.
- T14: a membership's end date in "… platí do" comes from the answer's `options`, as `EntryRowDto` has none. Absent, the caption is the name alone.
- T14: the credit read for the sale's tile is off with Kredit off, as `GET /customers/:id/credit` would answer `MODULE_OFF` and reload the page. `CardSale` still reads it unconditionally: T15's to look at.
- T14: `e2e/web/specs/entry-desk.spec.ts` sells to a new customer created from the search on each walk, so the four walks (two widths, two themes) read one seed, and `Filip` stays a read-only `nothing` with an ended pass. It also fails on any `MODULE_OFF` answer during the walk, which is Review Focus 7 for this screen.
- T14: the panel takes the focus when its state changes and the focus has fallen to the page: the button just pressed goes with its state ("Vrátit vstup"), and on a phone width a sheet with no focus inside doesn't close on Esc.
- T15: nothing a switched-off module owns stays in a shared screen, wider than §9.5's rows, as nothing off may be visible to staff. The customers list drops its Kredit and Rezervací columns and the phone's credit figure, each by its own flag.
- T15: `ResourcesView` picks between two whole pages rather than disabling queries: `SportsCatalogue` never mounts a courts read. `OpeningHoursView` does the same. `useXxx` with `enabled: false` reads as pending, and a page of `reservations && isPending` is what would go wrong next.
- T15: a block stays with Rezervace off, as `online-standing` also stops an online sale and an existing block needs a way off. It names the sale (`useBlockCopy`), in the menu, dialog, banner, toasts and badge. Pay later and the BKG-7 limit go, as their routes are `all(reservations)`.
- T15: `MergeOutcome` hides a row of an off module only at zero: a merge moving old bookings has to say so.
- T15: a membership reads no perks with Rezervace off: member prices, how far ahead and free hours all describe bookings. Its editor keeps those values stored and hides the fields, as off writes nothing.
- T15: `ValidityFields` keeps "Do konce platnosti dokladu" on a group that already has it with Studentský status off, or the select has no value to show. A group by membership can't be created with Permanentky off, as nothing would feed it.
- T15: `useDeskPassTiles` asks for no pass options without both `reservations` and `passes`, as an old debt can name a booking after Rezervace went off.
- T15: `deskTenderOn` filters the tiles by flag as well as by the server's null, so the two can't disagree for the 60 s of a switch.

- Review after close: a module is not switched off while money or value can still come back into it. §5's readers widen, its table stays as the first cut. A booking "can still be cancelled" when it is confirmed or a live hold, not started, not imported history (`stillCancellableWhere`). A hold is in because it is about to be confirmed. `refund_to_credit` also answers for such a booking on a policy version refunding to credit, or holding money only credit can take: credit, imported, a voucher's that can no longer spend it, or a voucher's that ends before its court starts. `live_vouchers` and `live_passes` also count what stands on such a booking and could go back onto a voucher or pass still alive. The money is read by the refund walk's own `remainingOf`, so what has gone back holds nothing.
- Review after close: Permanentky, Poukazy and Kredit answer `live_payments` too, for a gateway payment `protectingPaymentWhere` still protects whose order sells that kind (pass or membership; gift voucher; top-up). T5's delivery at `PAID` is kept. No new kind and no new copy: "rozpracovaná online platba" reads right under all four modules.
- Review after close: §5's 60 s window now covers only what it says, a booking landing after the read. A customer on the gateway page is no longer something the window has to excuse.
- Review after close, decision 14: `POST /reception/entries` no longer writes a second entry by accident. `EntryTakeDto.allowSecond` states the desk knows of today's entry; without it, an entry today answers 409 `CONFLICT` with `details` [lastEntryAt], which the desk already answers by reading the panel again. `clientRequestId` replays first, so a retry still gets its entry. The 409 rolls back, so that call logs no `entry_view`; it shows no personal data, and the read that follows logs its own.
- After close, a written-off fee: `fee.outstandingMinor` and the new `fee.waivedMinor` read the booking's `fee` due parts on the ledger, so a payment and a write-off each take their own share. Its row reads "Prominuto", a card's "storno" names only what stands, and an order written off with nothing paid claims no "Zaplaceno". The wallet's debt row names what is left, not the whole fee. Staff screens don't read this DTO and stay as they were.
- Breakers after close, S1 (2026-11-03): an activity or court with a booking still to come is not archived: 409 `CATALOGUE_ITEM_HAS_BOOKINGS` with `details` [count], counted as the module switch-off counts them (confirmed, checked in or a live hold, not ended, not imported history), and the admin's toast names the count. The reception calendar reads an archived activity or court as it is: `GET /reception/calendar/activities` lists an archived activity that has bookings after the live ones (`archived: true`, the dropdown says "(archivováno)", no "Nová rezervace"), and a day adds an archived court that holds a booking that day. Writes refuse them as before.
- Breakers after close, S2: the spec (§2.2, XC-11) and the payments design (§2.7; §10 "Without the Refund permission: the existing refusal text and no submit"; §11.1 "reception without it → 403 … through cancel") say a cancellation that sends money back needs the Refund permission, so plain reception still can't cancel a paid booking whose refund is above 0; the file's fallback (cancel now, refund later) did not apply. What changed: the panel no longer offers credit to a viewer who may not refund (`refundCreditAllowed` false), so the actions block and the dialog's locked state agree.
- Breakers after close, S3: `POST /reception/payments/preview` refuses an item above its due part's outstanding with 409 `NOTHING_DUE`, as the recording does. A sale previews with its product id standing in for a due part that does not exist yet; such an item counts by its sum only.
- Breakers after close, S4: the two staff rows were two people with the same short name ("Test R."). The daily view (rows, "Podle personálu", the staff filter) reads the full name of anyone whose short name another activated member of the centre shares; a unique one stays short.
- Breakers after close, C1–C4: the customer's cancel confirm holds a ref, so a double tap sends one cancel; `/payment/return/<not an id>` (400) reads as not found and stops asking; a discount or voucher code longer than the api's 64 reads "Tento kód neznáme." without a request, at checkout and at the desk; `/book/<id>` that names no activity offered here is not found, `/book` alone still opens the last or the first.

### Deviations

- T1: `requireModule` is in `src/tenancy/require-module.ts`, not `centre-modules.ts`. It throws `AppException`, and `centre-modules-pure` (§15) forbids that import.
- T1: `ErrorCodeEnum.MODULE_OFF` landed here rather than in T2, because `requireModule` throws it. T2 keeps the guard and the web's `errors.MODULE_OFF`. Nothing answers it until T2, so the missing copy shows nowhere.
- T1: ERD `Design choices` gains only "Module flags are columns" (Choice 127). The other two lines of §4.3 describe the entry columns and land with their schema change in T6.
- T1: `web/src/test/fixtures/centre-context.ts` gains `modules` and `documentGroup`, ahead of T11. The regenerated type requires both, so without them the web's `ts:check` is red from this commit until Batch D.
- T1: the spec's other pinned boot-data readers also gained the new fields: `test/tenancy/suspended-centre.e2e-spec.ts`, and `modules` on the hand-built `ResolvedCentre` of `customer-bookings-reader`, `personal-data-access` and `files`. Not in the plan's file list.
- T2: the sweep is one `it` per case walking the inventory and reporting every wrong answer at once, not `describe.each`: Jest declares tests before an app can boot, and the inventory needs a booted app. It stays built from the inventory, so a new route needs no change there.
- T2: `prelive` guest on a public tagged route uses `GET /booking/activities` (optional sign-in), as no `@Public()` route carries a tag until T7's `GET /site/public/products`. `CentreGuard` answers both kinds the same way for a guest.
- T2: the probe controllers of 16 other specs gained `@Needs.core()`, as the guard refuses a route with no tag. Not in the plan's file list.
- T5: `booking-personal-data.export.ts` is unchanged. `activityName`, `passName` and `membershipName` read the attendance columns T6 adds, and `entryToken` doesn't exist yet; T6 already has the file and the assertions in its list. T5's spec pins only that the key is absent.
- T5: `workerHarness` takes the kinds its stub source answers (default as before), so one spec can queue every kind.
- T5: beyond the plan's list, the spec proves a pass bought online delivered by the Comgate push with Permanentky and Online platby off, and a real receipt and refund mail through the real sources with only Permanentky on.
- T4: `module-live.reader.ts` and `centre-modules.mapper.ts` join the plan's files, the mapper by the house rule. `platform-centre.enum.ts` is unchanged: `ModuleLiveKindEnum` is in the port, the only platform file a domain may import, and `ModuleBlockReasonEnum` is in `centre-modules.ts`.
- T4: §15's `module-live-sources-only` also exempts `platform-centres.service.ts`, which already imports the defaults a new centre is born with. `platform-module-leaf` exempts the port, and a new `module-live-source-binding` keeps each domain's reader to the one array.
- T4: `unconfirmed_cards` repeats `OPEN_WHERE`'s values rather than importing it: `benefit-cards-not-to-domain` lets that module read booking tables through Prisma only.
- T4: `test/platform/centres.e2e-spec.ts` and `web/src/test/mocks/platform.mock.ts` gain `modulesOff`, as T1 did for `modules`. Not in the plan's file list.
- T3: `GET /booking/rules` reads the stored mode, as the plan's spec and Review Focus 2 say, not through `effectiveCheckInMode` as §7.3's list has `booking-rules.mapper`. A form that read `off` would look like a setting someone chose.
- T3: `GET /booking/activities` answers no `paymentMethods`, so the plan's assertion has nothing to read. What a customer is offered is `checkout` of `POST /booking/price`; the spec reads `remainderMethods`, `voucherAccepted`, `credit`, `passOffers`, `benefitOffers` there. `GET /catalogue/activities` keeps the stored column, for the admin's form.
- T3: `GET /me/products/at-desk` answers the desk's products with Online platby off even where a gateway account stands, rather than "unchanged". Unchanged it answers `[]` at such a centre, and §7.3's "`BuyList` lists desk products with 'Koupíte na recepci'" wouldn't hold. With no account it is unchanged, and the spec pins both.
- T3: `kiosks.service` is unchanged, though §7.3 lists it: it reads `selfCheckInEnabled`, not the mode, and its routes are `all(reservations, checkIn)`.
- T3: `bookings.service.ts`, `refunds.dto.ts`, `credit.mapper.ts` and `customer-desk/memberships/*` are unchanged, as their gates landed a layer down (`checkout.service`, `requireRefundTarget`, `wallet.service`, `group-memberships.service`). Beyond the plan's list: `checkout-tenders.service`, `booking-deposit.service`, `benefit-card-uses.service`, `code-gate.service`, `sold-product`, `product-sales.service`, `booking-fees.service`, `booking-move.service`, `refund-choice`, `void-holding.service`, `wallet.service`, `me.service`, `group-memberships.service`, `centre-context.store`, `require-module`, and the new `check-in-mode.ts`.
- T10: G-CM1 doesn't draw "Vypnuto: Rezervace, Kredit" from §14, a set rule 2 forbids while Benefit cards are on. It draws `stena`'s real set, "Vypnuto: Rezervace, Poukazy a slevové kódy, Kredit, Benefitní karty", and "Vypnuto: Kredit".
- T10: copy §11 lacks, drawn and to be added by the task named: `entries.panel.idle` "Naskenujte kód nebo vyberte zákazníka" (T14; `checkIn.panel.idle` says rezervaci); `entries.panel.unknown` "Kód nepatří k zákazníkovi tohoto centra" (T14; `checkIn.unknown.title` says rezervaci, its body stays); `entries.panel.loading` "Načítám…" (T14; `checkIn.panel.loading` says rezervaci); `entries.code.enlarge` "Zvětšit vstupní kód" (T13, the aria-label); `platform.centres.modules.loading` "Načítám…" (T12). The dropdown's option text, `{{name}} · {{activity}}` over `zbývá {{n}} z {{granted}} · do {{date}}`, also comes from T14.
- T10: the console row and its menu have desktop frames only, as the console has no phone frames above; the dialog also has its phone sheet. The sports list drops "Bez rezervací" on each row, where every row would say it (G-CM14). The customer card keeps "Přijmout platbu", which §9.5 doesn't hide.
- T10: this notes section joins the commit beside `mockups.html`, which holds additions only.
- T6: `Attendance.passUseId` is a uuid referencing a new `PassUse.uid`, not the design §4.2 bigint on `PassUse.id`. A restore re-keys sequence keys, so a foreign key on `id` breaks snapshot invariant 2 and `tenancy-invariants`' spec. It follows `OrderLine.uid`. ERD Choice 130. The column name and the CHECK are as designed.
- T6: indexes on `[centreId, passUseId]` and `[centreId, membershipId]` beyond §4.2: the snapshot spec requires one on a foreign key from a parent that grows with customers.
- T6: two fixtures with a no-booking attendance no longer fit `checkin_attendance_entry`, so they use `method: 'imported'`: `test/customer-data/inactivity.e2e-spec.ts`, `erasure-fixtures.ts`.
- T6: `prisma/seed/products.seed.ts` `clearHoldings` deletes entries first, or a re-seed of a stack where someone scanned fails on the new foreign keys. T8's `stena` relies on it.
- T6: `booking-public-surface` no longer covers `src/products/entries/`, which `entries-through-check-in-pure` holds to the stricter `reason-rules` only. `products-not-to-domain` gains that one file.
- T6: `ErrorCodeEnum.ENTRY_NOT_UNDOABLE`'s `errors.*` copy and the audit log's `View.entry_view` label and icon are in the web now, as the audit action's type and `errors` map move with the spec. Not in the plan's file list. `docs/spec.md` CHK-5, PAS-2 had landed in T1.
- T6: `test/products/entries` joins `jest-e2e-pg.json`'s list, or the plan's `test:e2e:pg` run finds nothing.
- T7: beyond the plan's list: `src/products/holdings/holdings.service.ts` (`getOnSaleToGuests`, as `kindsOn` and `isOnSale` are outside the products surface), `src/customer/me.service.ts`, `me.dto.ts`, `config.ts`, `src/site/config.ts`, `site.module.ts` (imports `ProductsModule`), `test/auth/route-access-inventory.e2e-spec.ts`, and T2's promised `@Public()` case in `test/centre/module-refusal.e2e-spec.ts`. `PublicSiteMapper` has its own `KINDS`, as `holdings.mapper` is outside the surface.
- T8: `identities.seed.ts` keeps its profiles and staff; `stena`'s are written by `stena.seed.ts`, or every spec that runs `seedIdentities` would see `test-reception` at a second centre. It gains `staffMemberHere`, as `loadActors` and `customers.seed`'s `staffOf` read `test-reception` by login only, and an owner who is a superuser (PGlite) then picks up `stena`'s row and fails a re-seed on a foreign key. `student-status.seed` gains its `centreId` for the same reason.
- T8: `booking.seed.ts` changes only for `staffMemberHere`: `stena`'s ids aren't in `CATALOGUE_IDS`, so `seedJihRules`' list doesn't see them.
- T8: `STENA_IDS` has no `passes`: a pass comes out of a real sale, with a generated id. Read it by holder and product. It adds `groups`, `gatewayAccount`, `schedule` and `entryRequests`.
- T8: beyond the plan's list: `seed-counts.ts`, `site.seed.ts`, `catalogue.seed.ts` (exports, an optional `bookable`), `payments.seed.ts` (`seedTestGateway`, exports), `student-status.seed.ts`, `customers.seed.ts`, `test/payments/seed-all.ts`, and a comment in `e2e/web/specs/platform-centres.spec.ts`. `suspended-centre`, `centre-context`, `centre-offers` pin no list of centres and needed no change. `centre-modules`' `SEEDED_SLUGS` stays the five with everything on; `stena-seed` pins the sixth.
- T8: the testing guide's "Centrum bez rezervací" says the screens land with the web tasks. T15 or T16 removes that sentence.
- T11: beyond the plan's list: `AccountLink` (G-CM6: no figure with Kredit off, no wallet read), `kioskOutcome` (§9.1: `MODULE_OFF` is the off state; its 404 otherwise reads as an unknown code), `RequireWallet`, `queryClient`, and `entries.desk.title`, which the shell needs ahead of T14.
- T11: "Produkty" also shows with passes and vouchers off and Kredit on, leading to `ADMIN_CREDIT_ROUTE`. §9.4 has Produkty need passes or vouchers, but credit settings have no other way in, and §9.4 keeps them on `credit`. The route table is as §9.1.
- T11: `CheckInShell`'s title, customers link and missing kiosk switch land here (G-CM8), so T14 only swaps the view under it. Until T14, `stena`'s `/check-in` still shows `CheckInView`, whose `arrivals` and `unresolved-cards` answer `MODULE_OFF` and reload the page once.
- T9: `row-pass.ts` is unchanged, against the plan's file list and §12's "to `FILE_RULES`". See the first T9 decision. `golive.service.ts`, `import-cli.module.ts`, `.dependency-cruiser.cjs` (`import-platform-surface`), `test/import/golive.e2e-spec.ts` and `test/pg/import-golive.e2e-spec.ts` join the list, as `golive` is built.
- T9: a batch left `committing` by a dead run is told "Set them back and run commit again, or revert.", not §12's "Run check again.": `check` refuses that status (`BATCH_NOT_CHECKABLE`), so §12's sentence would be no way out. Same code.
- T9: `MODULES_CHANGED` is English only, as every `ImportRefusal` is: the console has no language. §12's Czech sentence isn't in the code.
- T12: copy §11 lacks, added: `platform.centres.modules.retry` "Zkusit znovu", `errors.MODULE_LIVE` (a refusal whose kinds this build can't name), `errors.MODULE_NEEDS`, `errors.MODULE_CORE_REQUIRED` (the core caption's text), `errors.TEST_MONEY_VOID_FAILED` (the restore fix).
- T12: the failed read uses the app's `EmptyBlock` with `StateIcon warn` and `OnCardButton`, as the audit log's failed read does, where G-CM2 draws a danger icon. Guided: consistent with the implemented screens.
- T13: the profile's student caption also needs Rezervace off and `offers.documentGroup`, narrower than §9.3's "`studentStatus` on and no status". As §9.3 reads, every customer with no status at an all-on centre gains a line, and "with every module on, nothing changes" no longer holds; without a document group it promises what the centre doesn't do.
- T13: a tile's membership icon is `PRODUCT_KIND_ICON`'s people, not G-CM5's shield, as that map is the one icon per kind everywhere else. `TopUpBlock.tsx` and `ActivityCards.tsx` needed no change; the plan listed them.
- T13: beyond the plan's list: `PassesView` stays on the page with Kredit off and nothing on offer, where it redirected to a wallet that is not there; `DebtNote` drops its wallet link with Kredit and Rezervace both off. New: `useEntryCode.ts`, `EntryCodeSkeleton.tsx`, `EntryCodeCard.styles.ts`, `ActivityCards.styles`' `StaticTile` and `TileEnd`, and four keys §11 lacks: `publicHome.products.loading`, `publicHome.products.buy`, `entries.code.loading`, and `paymentReturn.noMoneyMoved`.
- T14: `entries.panel.membership` is "{{name}} platí do {{date}}.", not §11's "Členství {{name}} …", and a list row's caption is the membership's name alone: "Členství Měsíční členství" doubles up. A product named without the word reads "Zlatý plán platí do …", which still says what it is.
- T14: on `already_today` with a membership selected the secondary button reads "Zapsat vstup", not "Odečíst další vstup": a membership draws nothing, and copy promises only what the system does.
- T14: the blocked notice also shows on `already_today` and `nothing`, where the answer carries `blocked` too. §9.6 has it on `choose`; reception decides there as well.
- T14: copy §11 lacks: `entries.option.*` (T10's drawn dropdown text, plus "bez omezení" for a pass with no end, as G-CM10 draws), `entries.today.heading` "Dnes" (G-CM13's loading and failed frames), `entries.today.retry`, `entries.today.rowCaption`, `entries.today.undoFor` "Vrátit vstup: {{name}}" (each row's accessible name, or every row reads "Vrátit"). Notes reuse `checkIn.confirmation.*`, so a valid status reads "Studenti: platné do …" as at check-in, not G-CM9's "platný".
- T14: beyond the plan's file list: `features/check-in/CheckInPage.tsx` (the route's choice), `components/check-in/ResultSkeleton.tsx` (out of `CheckInPanel`, with its label as a prop), `TimeColumn` in `CheckInView.styles.ts` (out of `ArrivalsList`, second occurrence), `useProductSale.ts`, `src/test/mocks/entries.mock.ts`, `e2e/spec-map.json`. `CheckInShell.tsx` is unchanged: T11 landed it.
- T15: most tests are in `features/modulesOff.test.tsx` and `CustomerCardModules.test.tsx`, not beside each screen as the plan has it: the existing suites' helpers take no centre, and one `it.each` per screen reads better than threading it through each.
- T15: copy §11 lacks, added: `catalogue.sportsOnly.*`, `products.captionDesk`, `products.{pass,membership}.onlineCaptionNoCredit`, `openingHours.captionNoBooking`, `openingHours.week.footnoteNoBooking`, `customerGroups.captionNoPrices`, `customerGroups.dialog.*NoPrices`, `company.captionNoGateway`, `customers.anonymise.bodyNoBookings`, `customers.badge.blockedSales`, `customerCard.*Sales`, `customerCard.groups.revokeBodyNoBooking`, `staff.roleShort.receptionNoBooking`. Also `errors.HOLD_LIMIT_REACHED` (no count) and `errors.BOOKING_BLOCKED`, which `ErrorCode` has and no locale did.
- T15: G-CM14's caption promises "Vstup se odečítá z permanentky na recepci" only with Permanentky and Check-in on; otherwise it reads "Bez kurtů a rezervací."
- T15: `AllowanceLine` wraps instead of breaking a word: with "Odečíst vstup" on every service, a phone split "Bouldering" mid-word. It also applies at an all-on centre, where the same row showed the same break on a non-bookable service.
- After close: `MY_ORDER_ROUTE` needs `reservations`, as `MY_BOOKING_ROUTE` does: §9.1's table doesn't name it, and with Rezervace off an old order link showed a code and a cancel that answer `MODULE_OFF`.
- After close: on a multi-court order card a no-show court adds no payment badge, only "Dluh" from its fee, as its own card does: measured on the real stack, `payment.outstandingMinor` holds the fee (order 220 Kč due, fee 220 Kč due), so the card read "Na recepci · 220 Kč" and "Dluh 220 Kč" for one debt. Web only.
- After close: with a kind's module off, a live holding the race of §5 left keeps its row, as it says what is left, and loses its actions: print, PDF and void with Poukazy off; "Odečíst vstup", void and adjust with Permanentky off. Ended rows never had actions.
- After close: `BookingPicker`'s sport dropdown is `uncapped` up to `SEARCH_THRESHOLD`, as `ActivitySelect` since `e28c4424`.
- After close: a no-show's debt reads once on the detail and order pages too: "Poplatek za nedostavení" alone says what it owes, its "Platba" keeps only what was paid, and the order's "Platba" reads what the rest owes or goes.
- After close: the desk sends `allowSecond` only from `already_today`. A take that loses to another desk (409 `CONFLICT` with `details`) reads the panel and today's list again with no toast, as the panel is the answer; a `CONFLICT` with no `details`, or one after the desk moved on, keeps it.

- Review after close, where a credit-bound refund goes when Kredit is already off: to the customer's credit account, as with Kredit on. Credit, imported and dead-voucher money has nowhere else (`BACK_TO_CREDIT`), and a refusal would strand a cancellation over a switch the customer never saw. What can still reach it: a booking landing after the read, a voucher voided after the switch, and staff refunds no reader counts because the booking is past cancelling: a free cancellation of a running booking under a closure or outside hours, a no-show of a started one, a manual refund of credit money on a played booking or a holding. A person asking for credit by choice gets 404 `MODULE_OFF`; "the way it came" lands there all the same. The money is not lost and not reachable: `GET /me/wallet/entries` and the desk's credit routes answer 404, `credit-expiry` keeps running and lapses it by rule with its warning. The console shows "Vypnuto, ale: 1 zákazník s kreditem", and switching on gives it back. Behaviour left as it was.
- Review after close: Kredit and Poukazy now read every booking still to come and its money on each console read. A console screen, read rarely; imported bookings cost two queries each.
- After close, owner icon pass (2026-11-03): icons that stood in for something else got their own drawing, one meaning each. Staff nav: Pravidla rezervací list → `RulesIcon` (clipboard with a clock); Vrácení history → `RefundIcon` (banknote with a back arrow); Skupiny zákazníků mortarboard → `GroupIcon` (two people in a frame, as three people is the group-class sport). Customer nav: Moje rezervace ticket → `BookingsIcon` (calendar with a check), as the ticket names a pass. Customer groups elsewhere, two people → `GroupIcon`: group filter, booking-rules group options, pay-later group rows, the court-limit card and dialog, archived groups, a card's manual group row. Membership shield or two people → `MembershipIcon` (rosette): `PRODUCT_KIND_ICON.membership`, the Členství product tab, a card's membership holding and ended row, a group joined by membership (card row and the groups table badge), the merge preview's memberships (was the payment card). Merge two people → `MergeIcon`: the card menu's merge, the duplicate notice, the duplicates banner. Benefit cards at check-in ticket → `BenefitCardIcon` (block head, provider select, the confirmed line, "Karty k dořešení"). A payment card drawn as `BenefitCardIcon` → `CardIcon`: the gateway card, the gateway checkout tile, "Zaplaceno online" on the return summaries. Platform row menu Moduly gear → `ModulesIcon` (two switches). "Platbu vracíme" history → `RefundIcon`. Daily payments staff select two people → `UserIcon`, as staff read. Merge preview: notes pencil → `NoteIcon`, vouchers ticket → `GiftIcon`. Audit log: cancellation policy list → `RulesIcon`, customer note list → `NoteIcon`, groups mortarboard → `GroupIcon`, pass, product and product sale tag → `TicketIcon`. Redrawn in place, as they read as something else: `SettingsIcon` (a sun with rays → a cog), `WalletIcon` (the payment card → a wallet with a clasp), `BenefitCardIcon` (identical to `CardIcon` → a card with a heart). The mockup still draws the old marks; `docs/design-language.md` §6 lists the new ones.
- After close, owner (2026-11-03): on a phone a toast rises above an open dialog's or sheet's actions (`AppDialog` registers them as a toast floor, as `ResponsiveSurface`'s footer already was), so it never covers the confirm button; outside its own box taps pass through, as before.
- After close, owner (2026-11-03): every QR code is dark modules on a light quiet zone in both themes, the booking's too (only the entry code was); the desk's camera scanner reads light-on-dark codes as well (`setInversionMode('both')`).
- After close, owner (2026-11-03): the chosen icon in a closed field dropdown (Sport, Povrch) is muted like every field's icon (mockup `.input-wrap .ti`), not accent; the page-level `.select-btn` keeps its accent icon. "Kurty pro …" keeps the sport's own case ("Kurty pro Beach volejbal"), where the mockup lowercases it.
- After close, owner (2026-11-03): on a desk pass row, "Odečíst vstup" and its count stay together on one line at every width; a name too long beside them takes its own line, still without breaking a word (T15).
- After close, owner (2026-11-03): Jih's seeded public description names the seeded sports ("Squash, badminton, padel, tenis, beach volejbal a nohejbal."); the mockup's sample copy still names stolní tenis and pickleball.
- After close, owner demo pass (2026-11-04): the centre name beside the logo wraps instead of ending in an ellipsis on one line; past 20 characters it takes the label size (15 px), and on a phone the caption size (13 px, 600) over up to three lines, so "Tenisová a badmintonová hala Sprint" reads whole in the 48 px bar at 375 px. The mockup's names are short and draw one line.
- After close, owner demo pass (2026-11-04): a logo at least three times as wide as tall counts as a wordmark and stands alone in the bar and the sidebar, the centre's name as its alternative text; the look editor has no wordmark switch, and the mockup draws only a square mark with the name.
- After close, owner demo pass (2026-11-04): "Koupit" groups the products by kind once there are two kinds (Vstupy a permanentky, Členství, Dárkové poukazy, each under a small heading), shows each kind's first four tiles and the rest behind "Zobrazit všechny (N)", which folds back with "Zobrazit méně". The mockup draws one short flat list.
- After close, owner demo pass (2026-11-04): a sport's tile counts the courts in season today ("Tenis · 6 kurtů" in November where three outdoor courts are closed); a sport wholly out of season keeps its full count beside "Dnes zavřeno".
- After close, owner demo pass (2026-11-04): the sidebar's paper and hairline are painted down the whole shell column, so a page longer than the window (or a full-page capture) never shows the page background under the one-window sticky sidebar.
- Breakers after close, S5 ("Přijato" left the booking unpaid): not reproduced. A walk-in booked from a slot and paid with "Přijmout 300 Kč" read `confirmed_paid`, settled 300 Kč, on the old and the new build, desktop and phone. Nothing changed.

### Tradeoffs

- Design: the switch's read and write are two steps, and other replicas follow within 60 s, so a booking can land just after Rezervace goes off. Rather than a lock across a request, the console shows live items on an off module.
- Design: `core` is declared on about half of all routes, which is noise. It's what makes a forgotten tag fail, so it stays.
- T5: a row settled `stale` stays settled when the module comes back on, and its dedupe key keeps the sweep from writing it again. A reminder due in that gap is lost; re-queueing would mail people about a switch they never saw.
- T9: a document group is found in this export's `customer_groups` only. A `group_memberships` row whose group came with an earlier load gets no `MODULE_OFF_HISTORY`. It is a warning and nothing is lost; reading the live group through a ref for it wasn't worth another path.
- T9: `ImportCliModule` now boots the domain modules `ModuleLiveModule` reaches through `SettlementModule` (booking, products, customer data, Keycloak admin and others), every command, `golive` or not. It adds no boot hook: `OnApplicationBootstrap` is on the snapshot sweep only, whose module isn't in the graph, and no schedule module is loaded.
- T9: the gate's read and its row lock are two transactions, as §5's switch is. A staff write landing between them is what §5's 60 s window already accepts, and an off module refuses it anyway.
- T13: `G-CM7` draws "1 vstup · Koupíte na recepci" in the passes page's Koupit, but `GET /me/products/at-desk` answers `[]` where a gateway is, so at `stena` the desk's product shows on the home page and not on the passes page. The API's rule is T3's; left as it is.
- T15: what staff can still see of an off module, left on purpose: the look editor's preview draws a booking; the audit log's "Rezervace" filter, as old records exist; the customer export's columns from the api; `customerMerge`'s "Blokace online rezervací se přenese"; the gateway's go-live dialog counting bookings and credit; `customers.anonymise.upcoming` and the debt wording on old bookings, which only old data reaches; the nav's "Firma a platby" with Online platby off. None asks a refused route.

- Breakers after close, S1: a past day of an archived activity has no resolver row, so its courts draw closed and a booking not yet closed by the completion sweep carries the "V zavřeném čase" mark. Once swept (completed) it carries none. Left as it is: `attentionOf` reading a missing row as outside hours also makes such a staff cancellation free, which is a fee rule, not a display one.

### Open questions

- T4: a new centre's policy refunds to credit (`defaultBookingRows`), so `refund_to_credit` refuses Kredit off until someone changes it, and `PUT /booking/rules` is `all(reservations)`. A centre with Rezervace already off can't change it without Rezervace coming back on. Built as §5 reads, as the order Kredit first, then Rezervace, works. T8 must seed `stena`'s policy as `original_method`, or the console shows "Vypnuto, ale" on its Kredit.
- T7: `onlinePurchase` is §10's `soldOnline && onlinePayments`, built as written. It doesn't ask for a gateway account or a complete company, both of which `GET /me/products` does, as a guest's answer can't know what credit would pay and products can't read the gateway's rule. So a centre with Online platby on and neither gets a tile linking to a checkout that doesn't list the product. T13 must answer that case at `PRODUCT_CHECKOUT_ROUTE`, not leave a dead end.
- T14: `npm run seed` fails with "No regular Monday after …" once `stena`'s schedule row is the first one read: `reception.seed.ts`'s `moveMonday` and two other reads call `openRange(tx, date)` with no centre, all four centres' schedules tie on `valid_from` 2026-01-01, and `stena` opens at 8, not 7. Physical row order decides, and a failed seed leaves the stack that way. T8's addition; an api fix (pass the centre), not done here as T14 is web only. It hit 8 specs of T14's affected run.
- T14: after the sale dialog closes on a phone-width sheet, Esc doesn't close the sheet, as the dialog hands the focus back to a "Prodat vstup" that has gone. A tap beside it and the drag work. Only a keyboard at that width meets it.
- Review after close: an admin who moved the policy away from credit still reads "storna vrací peníze na kredit" until the courts on the old version have started. True, and §5 asks for it, but the dialog names no way out but waiting. A sharper line would be a new kind and copy; not added, as the task asked to reuse what the dialog has.
- After close, owner (2026-11-03): a lane sport still counts in "kurty" ("Bowling · 4 kurty"). Sport presets carry no unit word, and the mockups draw "kurt" for every sport (Florbal, Beach volejbal, Nohejbal too), so there is no neutral word to switch to. Not changed: a per-preset unit word (bowling "dráha") is new copy the mockups would draw first.
