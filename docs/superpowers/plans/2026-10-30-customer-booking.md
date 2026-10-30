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

### Deviations

- T1: `OrdersService.createDraft(tx, { centreId, payerProfileId, currency, createdByStaffId, part, updatedBy })` takes **no lines**: order → booking (`orderId`) → line (`bookingId`) is a foreign-key cycle, so a booking's lines can only be written after the booking. T3 writes `createDraft` → the booking → `replaceDraft(tx, orderId, { lines: linesFromQuote(quote, booking.id), part, updatedBy })`. `replaceDraft` refuses (409 `BOOKING_NOT_HELD`) unless the order has bookings and all are `held`.
- T1: `BookingWatch.date` is the Prisma field name (design §3 table, `SaveWatchDto.date`); the ERD fragment's `date day` is written `date date` so the diagram names the field.
- T1: `src/booking/config.ts` is not created: T1 has no route, and knip fails on unused exported constants. T2 creates it with the first controller.
- T1: the four realm users (ADR draft G) reached the running dev Keycloak through the admin API's `partialImport` (users only, `ifResourceExists: SKIP`), not `docker compose up -d --force-recreate keycloak`: the container bind-mounts the realm file and the login theme from the main checkout, which a task worktree must not write, and recreating it from a worktree would bind paths that vanish with the worktree. Same end state, no Keycloak downtime, no runtime-added hosts dropped; `keycloak/realm-export.json` carries the users, so the next re-import from main yields the same realm. All eight customer and staff test users signed in afterwards, and `web-hosts-ensure` ran (22 centres).

### Tradeoffs

- T1: the specs write the jih / sever default booking rows themselves (`defaultBookingRows`): the migration's backfill runs before the test centres exist. T6's seed must write them the same way for the seeded centres (as `pricing.seed.ts` does for the default group). PGlite's test owner is a superuser, which bypasses even FORCE RLS, so owner reads in specs filter `centreId` explicitly.

### Open questions

- T1 (for T6): on a brand-new dev database the migration's backfill runs before `npm run seed` creates the centres, so jih / sever / skript have no `centre_settings` or policy until `booking.seed.ts` writes them through `defaultBookingRows` when missing (the existing dev DB has them: 22 centres, 22 settings, 22 current policies).
- T1 (for `/wiki-sync`): `.wiki/dev-environment.md`'s test-user table should list `test-customer-trusted`, `-limited`, `-debt`, `-watch` (jih profiles 103–106, no realm role) and the desk profile Martin Krátký (ADR draft G); its "realm re-import" line could name the admin-API `partialImport` as the no-downtime path for added users.
- T1: no route uses `Access.optionalSignIn()` yet; the real-runtime 401 evidence ran on a probe route mounted on the real `AppModule` (scratch script, not committed). T2's first public read gives it a real route.
