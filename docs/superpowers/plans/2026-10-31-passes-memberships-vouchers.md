# Passes, Memberships and Vouchers Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A centre defines passes, memberships, gift vouchers and discount codes. A customer buys one online or at the desk and uses it at checkout. What is left shows in the account and on the customer card, and every use and every crown of value is an entry, never an overwritten number.

**Architecture:** see the design. In short:
- `src/products/` owns products, holdings, discount codes and the code gate. Booking calls it and keeps every booking write. It reaches sales through the public surface, and never imports booking or payments.
- Sale routes that join a holding and money live in `src/payments/products/`, because domain modules may not import payments.
- `pass` and `gift_voucher` are owner ledger accounts, never past zero. A pass-covered booking settles in full and earns the use's value.
- One tender order, agreed with credit: discount, cover, voucher, credit, remainder. A voucher redemption is a `Payment` with `Tender.voucher`, like credit. Nothing is posted until the money arrives; a live gateway payment reserves voucher value and uses by columns, like credit.
- A voucher's code is born with its PDF and persists only as a hash.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26, React 19, MUI 9 (cssVariables), TanStack Query, Orval, pdfkit (from Payments T7), Playwright.

**Spec:** `docs/superpowers/specs/2026-10-31-passes-memberships-vouchers-design.md`. It is binding and cited as §N. This plan orders it and resolves the mismatches below.
- Spec IDs: PAS-1–3, MEM-1, MEM-2, VOU-1–3, BKG-3, XC-10, XC-25, XC-26, XC-27, PRC-3, CUS-2, CUS-3.
- Mockups: `screen-account-passes`, `screen-admin-products`, `screen-booking-checkout`, `screen-reception-customer-card`, `screen-reception-payment`, plus G-V1–G-V14 (§13.4), **none drawn yet**.
- Out of scope: as §1.

**Risk level: high** for every api task that touches money, permissions, personal data or migrations (V0, V1, V3–V12, V14); medium for V2 and the web tasks. An independent review runs before the card closes.

## Global Constraints

- **Git and parallel agents:** as `ui-batch-common-brief.md` and the Payments plan. Own worktree of origin/main, `node_modules` junctions removed before `git worktree remove`, commits on top of origin/main, `git update-ref refs/heads/main NEW OLD`, push. Never `--no-verify`, never `git stash`, never a `test-*` user reset. CI is disabled. **At most 3 tasks of this card at once.**
- **Fidelity and copy:**
  - Effective fidelity: strict. Each deviation D1–D7 gets one line in the running notes from the task that ships it. D1–D7 are the design's deviations; DV1–DV4 below are drawing tasks.
  - A screen or a state not in `mockups.html` is drawn first (DV tasks), by patching that file directly; the `mock/` fragments have diverged.
  - All copy through `t()`, cs + en, gender-neutral. §13.3 is binding. Copy promises only what the system does: no claim on refundability or on what happens at expiry.
  - Number fields per `web/src/utils/numberInput.ts`. Open-ended lists are `AppSelect` dropdowns, chips only for short fixed sets. Settings autosave per field. No KPI or explainer cards. Tokens only. Floating panels on the raised surface. Touch targets at least 44 px. Several courts per booking are the normal case in every flow and test.
- **Data and audit:**
  - Never edit an applied migration. Timestamps are hand-set after the latest on main at landing, and the drift check reruns after the last rebase. Credit lands migrations too: rebase, re-time, re-check.
  - `docs/erd.md` changes in the same commit as the schema. **Line 3 is never touched** and nobody re-asks for approval. Choices land with the next free numbers (97 is last today; credit may take some).
  - Every new staff write route gets its `AUDITED_WRITES` line in the task that adds it (table below). A new audited entity extends `AuditedEntity`, `AUDIT_CATEGORIES`, `AuditActionEnum` and `auditLog.action.*` in cs and en.
  - Money is integer minor units; the client computes nothing that counts (XC-8). **No voucher code, code hash, name or free text in a log, audit value, snapshot or append-only row.**
  - PGlite swallows a failed COMMIT (Payments T0's note). Deferred guards are tested with `SET CONSTRAINTS ALL IMMEDIATE` or the pg suite; `expectRefusedAtCommit` in `test/sales/ledger-guards.e2e-spec.ts` is the pattern.
  - The test owner bypasses RLS: `inCentre` helpers filter by `centreId`.
- **Contract:** a task that changes a route or DTO re-dumps `api/openapi.json` in its commit. A required DTO field updates the typed web fixtures in the same commit (table below); find them with `npm run generate-api && npm run ts:check` in `web/`.
- **Gates (owner):**
  - Per task: focused only. `ts:check`, `lint:check`, `knip`, `depcruise` in the touched workspace, plus only the touched suites (`npm run test:e2e -- --testPathPatterns=<yours>`, `npm run test:e2e:pg -- --testPathPatterns=<yours>`, `npx vitest run <paths>`).
  - The full `node scripts/verify.mjs`, `npm run test:e2e:pg` and the Playwright suite run **once, at card end** (QE). Reviews never block the next task.
  - Every task needs the real-runtime evidence named below, as the named `test-*` users with TOTP, against the agent's own api and Vite on free ports, never 4173 or 8113–8115. Web evidence is Playwright with Chrome (`E2E_BROWSER_CHANNEL=chrome`, own `127.0.0.x:5173`). Screenshots are read by the agent, not sent to the owner.
- **Throwaway databases:** anything that runs `products-work`, `payments-work` or `notifications-send`, or that takes money through the fake, uses a throwaway database, migrated, seeded, then dropped. Set `COMGATE_API_URL` and `COMGATE_NOTIFY_IPS` per the payments brief: **unset, the api uses the real Comgate URL.**
- **Docs:** each web task keeps `docs/testing-guide.md` current for what it ships.
- **Running notes:** every task appends decisions, deviations, tradeoffs and open questions below as it works.

## Owner questions

None. The architect's calls are §17; the accountant's and the lawyer's list is §19 and blocks only going live.

## Mismatches found on main, and how they are resolved

Checked against origin/main at `10559780`, which holds the credit and data-migration plans.

| # | Design or card says | Main says | Resolution |
|---|---|---|---|
| M1 | pricing §6.5: discount is a line in the total | `TOTAL_LINE_KINDS` and `PRICE_LINE_KINDS` (`sales/orders/order-lines.ts`) don't include `discount`; `linesFromQuote` has no case; `pricing.engine.ts` throws on a discount | V3 |
| M2 | `horizonDays` limits how far ahead a customer books | `horizonDays` is read only as `lastDate` in `booking-availability.service.ts`; `hold` doesn't check it | V4 adds the check to `assertBookable`. A test that held beyond the horizon changes with a reason in the notes |
| M3 | ERD: `CodeAttempt.kind`, `.succeeded`; `Product.validityDays`; `ProductStatus.draft`; `PassUse.actorAccountId`; `GiftVoucher.codeHash` always set | §6.3 replaces them | V0 |
| M4 | Card: `JARO20`; mock placeholder `JARO10` | VOU-3: long, random | §2.5, D3. Seed `JARO20-…` |
| M5 | Card's API list (`/me/entitlements`, `/vouchers/redeem`, `/admin/*`) | §7 replaces it | Card update |
| M6 | `BookingPaymentService.confirmPaid`, `PaymentConfirmer`, `RefundsService`, `syncPaid`, `allocation.ts`, `documentLines`, `TakePaymentDialog`, `PaymentMethods` gateway tiles | Not on main yet (Payments T2, T3, T5a, T7, W1, W2) | Wait list below. Read them when they land; a shape that differs is a running note, not a redesign |
| M7 | `Payment.checkoutSnapshot` "Cards as allocated" | The comment is narrow | V9 widens the comment and the type; ids and amounts only |
| M14 | Credit §2.4: draw = "remainder after cards" | Steps 2–3 of §4.1 come first | §16. Whichever of V5 and C5 lands second makes the input "after steps 2–3" |
| M15 | Credit D-K3, CP7: "Passes add the tabs", `features/wallet` has no segment control | No shells exist | W1, W2 add `components/product-tabs/`, `components/wallet-tabs/` |
| M8 | Card: "Eva holds one" | `Eva Svobodová` has no sign-in | §12: `test-customer` |
| M9 | §3: `DocumentService` stores a PDF | It has `storeImage`; T7 adds the binary path | V6 waits for T7 |
| M10 | `pdfkit-only-in-billing-pdf` | Rule lands with T7 | V6 extends it |
| M11 | `AutosaveCell` in `components/form/` | Today in `features/booking-rules/`; P2-T3 moves it | If P2-T3 isn't on main, W1 does the same move |
| M12 | Migration's step framework | `src/import/` isn't on main; its plan is | V12 waits for that plan's I9 and I10; V4 writes the importers as functions |
| M13 | §2.2 `minMinutes` per use | `Activity.minMinutes` exists, `bookable` doesn't | V0 adds `bookable` |

## Plan decisions (beyond the design)

- **PV1 — V0 owns the schema.** One task lands all tables, enums, guards and the whole ERD delta, so later tasks don't collide on `schema.prisma`. Unused models don't trip knip.
- **PV2 — Run what doesn't need money first.** Payments T2, T3, T5a, T7 are in progress. Catalogue, code gate, discounts, holdings and fulfilment, reminder and data steps don't need them, so phases A–D run now, tested through `postFixtureLedger` and `fulfil` directly. Tender and sale tasks wait.
- **PV3 — Seams with credit are read at the time.** Before V5, V7, V8, V9 and V14, `git fetch` and read what credit has landed: `Tender.credit`, `CreditSpendService`, `tenderPosting`, `refund-split`, `creditAvailable`, `RemainderMethodEnum.CREDIT`. `voucher` is one more case in each, never a second path. Credit's plan is not edited by this card: V5's first note there says what §16 asks, and a disagreement is raised in both running notes, never settled by a silent reorder.
- **PV4 — Fulfilment runs inside the money's transaction,** on both paths. `fulfil` before `record` at the desk, `fulfil` before allocation in `applyState`.
- **PV5 — V9 and T5a order.** If T5a isn't on main when V9 is next, V9 waits; `applyState` is T5a's. V9 adds one call and one branch.
- **PV6 — `/codes/check` and the gate land before tenders,** so V5 only calls `CodeGate.resolve`.
- **PV7 — Web tasks follow the seed.** W2, W3, W4 read seeded holdings; W1 needs only V2's routes and its own data.
- **PV8 — The live copy** is refreshed by the orchestrator at card end with its own fake; no task touches it before.

### `AUDITED_WRITES` lines

| Route | Decision | Task |
|---|---|---|
| `POST /products`, `PATCH /products/:id`, `PUT /products/:id/items`, `POST /products/:id/archive`, `POST /products/:id/restore` | `audit` | V2 |
| `POST /discount-codes`, `PATCH /discount-codes/:id`, `POST /discount-codes/:id/archive` | `audit` | V2 |
| `POST /reception/codes/check` | `read` | V3 |
| `POST /reception/product-sales` | `audit` | V7 |
| `POST /reception/bookings/:id/pass`, `DELETE /reception/bookings/:id/pass` | `audit` | V7 |
| `POST /reception/passes/:id/draw`, `POST /reception/passes/:id/adjust` | `audit` | V7 |
| `POST /reception/passes/:id/void`, `POST /reception/vouchers/:id/void`, `POST /reception/memberships/:id/void` | `audit` | V10 |

`/me/*`, `/codes/check`, `/booking/price` and the checkout's routes aren't staff routes. Add `Product.created|changed`, `DiscountCode.created|changed`, `ProductSale.created`, `Pass.changed`, `GiftVoucher.changed`, `Membership.changed`; categories per §10.

### Required DTO fields and the fixtures they break

| Field | Task | Fixtures to update |
|---|---|---|
| `ActivityDto.bookable`, `CustomerGroupDto.joinRule` value | V2 | catalogue and group mocks |
| `BookingPriceDto.discount`, `.pass`, `.voucher`, `.remainderMinor`; `checkout.passOffers`, `.voucherAccepted` | V3 (`discount`, `remainderMinor`), V5 (rest) | `checkout.mock.ts`, `booking.mock.ts`, `checkoutCards.mock.ts` |
| `*PreviewDto.passUsesReturned`, `.passUsesKept`; `refundSplit.voucherMinor`; `MovePreviewDto.passAfterMove` | V8 | reception-calendar fixtures, `BookingPanel.test.tsx`, my-bookings fixtures |
| `ReceptionBookingDto.passUse`, `BookingHoverDto.passUse`, `MyBookingDto.passUse`, `.voucherMinor`, `MyBookingSummaryDto.passUse`, `CheckInViewDto.passUse` | V5 | calendar, my-bookings and check-in fixtures |
| `MyPaymentDto.productName` | V9 | payment mocks |

## Phases

"[x]" = depends on. At most 3 of this card at once; a free slot takes the next ready task. **T2, T3, T5a, T5c, T7, T9, W1, W2 are Payments tasks. C3, C5 are Credit tasks. "Mig" is the data-migration plan.**

**Can start now**
- **A:** V0 ∥ DV1 ∥ DV2.
- **B:** V1 [V0] ∥ V2 [V0] ∥ DV3.
- **C:** V3 [V2] ∥ V4 [V1, V2] ∥ DV4.
- **D:** W1 [V2, DV2] ∥ V11 [V4].

**Wait for Payments (any time their dependency lands, in this order)**
- **E:** V5 [V3, V4, **T3**] ∥ V7 [V4, **T3**] ∥ V6 [V4, DV1, **T7**].
- **F:** V8 [V5, **T2**] ∥ V10 [V7, **T2**].
- **G:** V9 [V5, **T5a**, **T5c**] ∥ V14 [V7, V9, **C3**, **C5**].
- **H:** V13 [V8, V9, V10, V11, **T9**].
- **I:** W2 [V6, V9, V14, V13, DV3, **W1**] ∥ W3 [V5, V8, V9, V13, DV3, **W1**] ∥ W4 [V7, V8, V10, V13, DV4, **W2**].

**Waits for data migration**
- **J:** V12 [V4, V6, **Mig I9, I10**]. Takes a free slot any time. If Mig lands after this card's QE, V12 still blocks migration's T12 rehearsal (migration §7.7).

**End**
- **K:** QE [all but V12 if Mig isn't there], the independent review, `/wiki-sync`, the live-copy refresh.

**Seams with credit:** V5, V7, V8, V9, V14, W3, W4 and the two tab shells (W1, W2), per §16. **Asks of Payments:** none beyond what credit §8.1 already asks (a part with `bookingId` null, `tenderPosting`, an exhaustive `refund-split`, named points in `confirmPaid` and `applyState`, `startForOrder` with a label). T2, T3, T5a and T5c should be told those lines apply to this card as well. **If V14 can't run yet,** a sale simply offers no credit.

Tokens as calendar §12 (`tok`, `$ADMIN`, `$REC`, `$SREC`, `J`, `S`), plus `$REF` for `test-reception-refund`, `$CUST` for `test-customer`.

## Tasks

### DV1 (orchestrator or web-dev): G-V13, G-V14
- **Files:** `docs/html/files/mockups.html` only, patched directly, with `data-gap` ids.
- **Content:** G-V13 voucher PDF (§13.3 copy, centre's look, test watermark, no name); G-V14 `membership_expiry` mail.
- **Accept:** every state has a labelled frame; light and dark where mail drawings have them; screenshots read by the drawer.

### DV2 (orchestrator or web-dev): G-V1–G-V4, G-V12
- **Content:** `screen-admin-products` per tab: pass editor without "Uložit", autosave states, validity with a date, archived tail, creation dialog; membership editor; voucher editor; discount-code list, creation dialog, generated code with copy, used count. Activity switches, "Rezervuje se" off for Sauna; group join rule "Členstvím". Desktop and 375 px. No tiles.
- **Accept:** as DV1.

### DV3 (orchestrator or web-dev): G-V5–G-V8
- **Content:** Account vouchers, expired pass, empty, no-renewal; product checkout for three kinds, phone and desktop, blocked, nothing to buy, with credit's tile; return page for a product and a product paid by credit alone; checkout: pass tile covering all, one of two courts, add-on left; code field's applied rows and refusals; nothing left to pay; `sever` with only a code field.
- **Accept:** as DV1.

### DV4 (orchestrator or web-dev): G-V9–G-V11
- **Content:** `SellProductDialog` for each kind with saved state; card rows with "Odečíst vstup"; void and adjust dialogs; `TakePaymentDialog` with pass tile and voucher field; cancel, no-show, move lines for uses kept, uses returned, voucher split; the panel's pass row.
- **Accept:** as DV1.

### V0 (api-dev): schema, guards, ERD
- **Files:** `api/prisma/schema.prisma`; `*_products` migration (generated, plus §6.2's hand-SQL, hand-timed); `docs/erd.md`; `api/src/customer-data/personal-data-map.ts`; `IMPORT_COVERAGE` if Mig I0 is on main (this migration forces the card's rows there: replace their `until: 'passes-memberships-vouchers'`, and classify the new columns); `src/sales/ledger/posting.ts` only if a type needs the new enum.
- **Content:** §6.1, §6.2, incl. `Tender.voucher` and `Payment`'s five columns. `Activity.paymentMethods` backfill and new default. `ledger_account_owner` widened; `ledger_credit_not_negative_guard` replaced; `product_pass_allowance_not_overdrawn`; `product_gift_voucher_code_once`, both respecting `app.platform_restore`.
- **ERD:** the whole §6.3 delta in this commit; line 3 untouched; `Last updated`.
- **Tests:** `tenancy-invariants` (RLS on all 11). `test/products/product-guards.e2e-spec.ts` as `bts_app`: a `pass` account without `pass_id` refused; a `gift_voucher` account with `order_id` refused; past zero refused at commit on both kinds; UPDATE and DELETE on `product_pass_use` refused; overdraw refused at commit; `code_hash` set once, change refused; each kind CHECK by one violating row; a voucher tender without `gift_voucher_id`, a reservation on a cash payment refused. `personal-data-map`, `snapshots` green.
- **Evidence:** migrate a throwaway DB from empty; `prisma migrate diff` no drift; `npm run seed`; api boots; psql `\d ledger_account` shows the owner check and `select relforcerowsecurity` is true on all 11.

### V1 (api-dev; after V0): ledger postings
- **Files:** `src/sales/ledger/{posting.ts, balances.ts, product-postings.ts, ledger.service.ts}`; `api/.dependency-cruiser.cjs` (`ledger-private`, `sales-public-surface`); `api/test/utils/ledger.utils.ts`.
- **Interfaces:** `AccountRef` + `{ kind: 'pass', passId }`, `{ kind: 'gift_voucher', voucherId }`, into `accountColumns`, `keyOf`, the read's select, `VERSIONED`. Pure builders: `saleEntries`, `passSettlementEntries({ orderId, duePart, passId, coveredMinor, valueMinor })`, `voucherRedeemEntries`, `deskDrawEntries`, `voidEntries`. `balances.ts`: `passBalances(tx, ids)`, `voucherBalances(tx, ids)`, `tenderEntriesOf(tx, bookingId): { passTransactionIds, passMinor, voucherMinor, entries }`. `LedgerService` gains the three reads.
- **Tests:** `test/products/product-postings.e2e-spec.ts`: **E1–E4, E6, E10–E12, E15, E16, E18** entry by entry; `Σ ledger_entry = 0`; a stale `version` gives 409; two parallel draws on `revenue` pass, on one `pass` account one loses (pg); a first posting creates one account under the partial unique, two racing both resolve (pg).
- **Evidence:** a throwaway script posting E1, E2 through `LedgerService` on a throwaway DB; psql: balances as in the table.

### V2 (api-dev; after V0): catalogue and discount-code admin
- **Files:** `src/products/products.module.ts`, `config.ts`; `src/products/catalogue/*`; `src/products/discounts/*` (admin only, generator); `src/catalogue/activities/*` (`bookable`, `paymentMethods`); public activity reads and pickers filter `bookable`; `src/pricing/customer-groups/*` (`joinRule membership`, the `document` and `automatic` rules untouched); `src/app.module.ts`; `src/audit/*`; `src/common/dto/error.dto.ts`; `api/.dependency-cruiser.cjs` (`products-public-surface`, `products-not-to-domain`, `payments-not-from-domain`); `AUDITED_WRITES`; fixtures.
- **Tests:** `test/products/products.e2e-spec.ts`: each kind created, wrong combination 400 `PRODUCT_INVALID`; autosave per field, audit old and new; items replaced; `minutesPerUse` from `minMinutes`; `grantsGroupId` of a non-membership group 400; archive and restore; VAT from the curated list only (400 `INVALID_VAT_RATE`). `test/products/discount-code-admin.e2e-spec.ts`: the generated code matches prefix + 12, is never settable, unique, shown back; `expectStaffProtected` and reception 403 everywhere; a non-bookable activity is absent from public lists and availability. `citext` present on PGlite (§15 case 15).
- **Evidence** (`$J`, `$ADMIN`): `POST /products` Mix 8 → 201; `PATCH` price → 200; psql: one audit row with old and new; `POST /discount-codes {"prefix":"JARO20","kind":"percent","value":2000}` → a 19-character code.

### V3 (api-dev; after V2): discount stage and code gate
- **Files:** `src/pricing/engine/{pricing.engine.ts, pricing.types.ts}`; `src/pricing/quotes/*`; `src/sales/orders/{order-lines.ts, orders.service.ts}` (M1); `src/products/codes/{code-gate.service.ts, code-attempts.service.ts, code-attempts.ts}`; `src/products/discounts/{discount-inputs.ts, discount-limits.ts}`; `src/products/vouchers/voucher-code.ts`; `src/booking/availability/*` (price route, `discountCode`); `src/booking/bookings/{bookings.service.ts, bookings.dto.ts}` (`discountCode` on `confirm`, redemption row, `version`); `src/booking/desk/booking-move.service.ts` (keep the rule); `@NoBodyLog()` on the routes (from Payments if landed, else the same decorator here); `/codes/check`, `/reception/codes/check`; `AUDITED_WRITES`; fixtures.
- **Interfaces:** `CodeGate.resolve(tx, code, actor): { kind: 'discount', code } | { kind: 'voucher', voucher } | refusal`; `CodeAttemptsService.fail(centreId, actor)`, **own `TenantDb.run`**; pure `voucherCodeHash(code)`, `discountInputsFor(rule, courts)`.
- **Tests:** `test/products/discount-codes.e2e-spec.ts` per §14, multi-court amount across two courts, fingerprint changes, the total holds, fee on net, `reversalOf` on a move, rule expired then moved keeps it. `test/products/code-attempts.e2e-spec.ts`: **10 failures block with each of `/codes/check`, `/booking/price`, `confirm`; the rows survive the refusal's rollback**; 30 by address; lifted after 15 min with a frozen clock; a right code during a block refused. `test/products/code-secrecy.e2e-spec.ts`: canary with `LOG_BODY_ENABLED=true`. `linesFromQuote` exhaustive.
- **Evidence** (`$J`, `$CUST`): seed a code by the admin route; `POST /booking/price` with it → `discount.amountMinor` and a lower total; hold and confirm → psql one `discount` line, one redemption, `order_charge` equal to the net; ten wrong codes → 429.

### V4 (api-dev; after V1, V2): holdings and fulfilment
- **Files:** `src/products/sales/product-sales.service.ts`; `src/products/passes/{pass-coverage.ts, pass-issue.ts}`; `src/products/memberships/{membership-issue.ts, membership-dates.ts}`; `src/products/vouchers/voucher-issue.ts` (row only); `src/products/holdings/*` (service, mapper, DTOs; `/me/products`, `/me/holdings`, `/reception/products`, `/reception/customers/:customerId/holdings`); `src/pricing/customer-groups/group-memberships.service.ts` (grant by sale); `src/booking/availability/booking-horizon.ts`, `booking-availability.service.ts`, `src/booking/bookings/bookings.service.ts` (M2), `src/booking/watches/watches.service.ts`; `src/sales/orders/orders.service.ts` (a product order); readers that assume bookings (§15 case 8).
- **Interfaces:** §8.2. `ProductSalesService.createOrder`, `.fulfil`.
- **Tests:** `test/products/fulfilment.e2e-spec.ts`: each kind; `fulfil` twice → one holding, one charge; a product edited or archived after the order; order unpaid and unfulfilled → no debt, not on the card, not in `/me` bookings. `test/products/memberships.e2e-spec.ts` per §14. `test/products/pass-coverage.e2e-spec.ts` (pure). `test/booking/horizon.e2e-spec.ts`: beyond the activity's horizon refused on hold for everyone; with a membership allowed to `min(today + H, endsOn)`; desk still free. XC-3 on every route.
- **Evidence** (`$J`, `$CUST`, a small script calling `fulfil` until V7 and V9 give routes): `GET /me/holdings` → Mix 8 with 5, 1, 2; a membership sold → member price in `POST /booking/price` and a later `lastDate`.

### V5 (api-dev; after V3, V4, Payments T3): checkout tenders on `confirm`
- **Files:** `src/booking/bookings/{checkout-tenders.service.ts, tender-allocation.ts, checkout.service.ts, bookings.service.ts, bookings.dto.ts, booking-payment.service.ts if landed}`; `src/booking/availability/{booking-availability.dto.ts, .enum.ts, .mapper.ts, .service.ts}`; `src/products/tenders/products-tenders.service.ts`, `src/products/vouchers/voucher-spend.ts`; T3's `tenderPosting` (`voucher`); the live-payment predicate; DTO mappers for `passUse`; `src/payments/mail/*` (`receiptMailWanted`); fixtures. PV3 first.
- **Interfaces:** §4.1; `ProductsTenders.offers`, `.coverage`, `.apply(tx, plan, actor, now)`, `.heldByBooking`; `voucherAvailable`, `allowanceAvailable`, both less live reservations.
- **Tests:** `test/booking/checkout-tenders.e2e-spec.ts` per §14, **E2, E4, E5, E6, E11** through the route (E12 with V9), a voucher `Payment` with a receipt and no mail, on "Moje platby"; `test/pg/pass-concurrency.e2e-spec.ts`; `syncPaid` → `confirmed_paid`, check-in shows no `unpaid` reason, `when_needed` skips; a remainder for the desk shows `unpaid` with the right amount; two courts with 1 use; merged holder; expired on the date of play, valid today → not offered; the reverse → offered.
- **Evidence** (`$J`, `$CUST`): a Squash 90 min hold; `POST /booking/price` with `passId` → `usesNeeded 2`, remainder 0; `confirm` with `remainder: none` → 200; `GET /me/holdings` two fewer; psql one `pass_settlement`, order balance 0, `confirmed_paid`. A voucher at 600 left on a 370 booking → 230 left.

### V6 (api-dev; after V4, DV1, Payments T7): voucher PDF, issuer, worker
- **Files:** `src/products/vouchers/{voucher-issuer.service.ts, voucher-pdf.ts}`; `src/products/cron/{products-work.task.ts, products-cron.module.ts}`, `src/cron/products-work.ts`; `/me/vouchers/:id/pdf`, `/reception/vouchers/:id/pdf`; `api/.dependency-cruiser.cjs` (`pdfkit`, `product-rules-pure`); `knip.json` if the cron entry needs it; `package.json` script.
- **Tests:** `test/products/voucher-issue.e2e-spec.ts`: not redeemable before `prepare`; PDF extractable with diacritics; the code in the PDF resolves in the gate; a crash between store and commit, then a retry, gives a new code and only that one is valid; hash never changes after; the worker prepares at most 50; another customer's PDF 404; a staff download logged; failing centre skipped, non-zero exit. Secrecy canary over DB columns, logs and audit.
- **Evidence** (own DB): `npm run products-work`; `GET /me/vouchers/<id>/pdf`; `pdftotext` shows the value and a code; `POST /codes/check` with it → `voucher`; psql: only the hash.

### V7 (api-dev; after V4, Payments T3): desk sale and desk use
- **Files:** `src/payments/products/{product-sales.controller.ts, product-sales.service.ts, product-sales.dto.ts}`; `src/payments/desk/*` (tender `voucher` on `RecordPaymentsDto` and `preview`); `src/payments/daily/*` (method `voucher`, outside the drawer, if T8 is on main; else T8's seam); `src/products/tenders/*`; `src/booking/desk/*` (pass routes, `pass-options`); `src/products/holdings/*` (`draw`, `adjust`); `AUDITED_WRITES`; fixtures.
- **Tests:** `test/payments/product-sale.e2e-spec.ts`: E1 with a receipt and a product line in `documentLines`; replay same ids; split tenders; cash rounding; company gate; sever's own; item label on the daily row; a voucher sale then `prepare` after commit. `test/payments/desk-tenders.e2e-spec.ts`: voucher capped at what is available; `Σ` mismatch; a debt paid by voucher; its `Payment`, receipt and daily row outside the drawer; anonymised booking with a voucher works, pass refused; pass applied then returned; with a benefit use refused; `draw` on a non-bookable; on a bookable 409; `adjust` admin only, reason required, 403 for reception.
- **Evidence** (`$J`, `$REC`, `$ADMIN`): `POST /reception/product-sales` cash → 201, panel refreshes, psql E1; repeat → same; a voucher code in `POST /reception/payments` → remaining falls; sauna `draw` → 0 of 1.

### V8 (api-dev; after V5, Payments T2): cancel, no-show, move
- **Files:** `src/booking/cancellation/{ended-tenders.ts, cancellation.service.ts}`; `src/booking/desk/{staff-fee-preview.ts, booking-fees.service.ts, booking-fees.dto.ts, booking-move.service.ts, booking-move.dto.ts}`; `src/products/tenders/*` (`returnOnEnd`, `reapply`); `src/sales/refunds/refund-split.ts` (the `voucher` row, expired to credit); `src/booking/notifications/*`, `src/payments/mail/*` (true line for a voucher or uses); DTOs; fixtures.
- **Tests:** `test/booking/tender-cancellation.e2e-spec.ts` and `tender-move.e2e-spec.ts` per §14: **E7, E8, E9, E13, E14 with balances**; one court of two; a booking paid by voucher and card: the card first, the fee stays on the voucher; expired voucher goes to credit; voucher money never as cash, whatever the target; `refund` receives only `walkRefund`; preview equals what happens; revenue `v` after a kept use; move re-draws and can reopen.
- **Evidence** (`$J`, `$CUST`, `$REF`): a pass-covered booking cancelled free → uses back, psql E7; one at a fee → uses stay, panel line, order 0; a paid-by-voucher one → voucher back; a move to a date past validity → `passAfterMove null`, `confirmed_unpaid`.

### V9 (api-dev; after V5, Payments T5a): online sale and tenders on `/pay`
- **Files:** `src/payments/products/*` (`POST /me/product-orders`, through T5c's `startForOrder`); `src/payments/payment-confirmer.ts` (`fulfilOrders` at the named point); `src/booking/bookings/booking-payment.service.ts` (the reservation columns and snapshot in `prepare`, the plan in `confirmPaid`); `src/payments/payments.dto.ts`, `payment.mapper.ts` (`productName`); fixtures.
- **Tests:** `test/payments/product-order.e2e-spec.ts`, `online-tenders.e2e-spec.ts` per §14: **the same notification twice → one holding, one charge, one receipt; parallel on pg**; `onlineBlocked`; terms; `soldOnline` off; no gateway → not offered; `sever`; nothing posted before `PAID`; expired hold posts nothing; a live reservation lowers availability for another order and stops at cancel, failure and after 8 days; a planted shortfall → `too_late`, whole refund; snapshot has no code; **E12**; discount at `PAID` with `maxUses` reached still confirms.
- **Evidence** (own DB, `npm run fake:comgate`, `$J`, `$CUST`): `POST /me/product-orders` Mix 8 → 201 fake URL; pay; `refresh` → paid; `GET /me/holdings` shows it; psql charge + payment, zero-sum; deliver the notification twice → still one. A booking with voucher + gateway → both settle on `PAID`.

### V10 (api-dev; after V7, Payments T2): void
- **Files:** `src/payments/products/void-holding.{controller,service,dto}.ts`; `src/payments/refunds/*` (the manual route's refusal); `src/products/holdings/*`; `AUDITED_WRITES`.
- **Tests:** `test/payments/void-holding.e2e-spec.ts` per §14: E17; membership with an amount, group row revoked, member price gone; free pass with it; a free pass alone refused; imported refused; used-up voucher refused; replay; a void voucher reads `HOLDING_VOID` in the gate; manual refund refused on such a payment; permission 403.
- **Evidence** (`$J`, `$REF`, `$REC`): void a pass with one use drawn → `RefundDto` of the rest; psql E17; as `$REC` → 403.

### V11 (api-dev; after V4): reminder, merge, erasure, copy, restore
- **Files:** `src/products/cron/*` (`membership_expiry`; creates the task if V6 hasn't); `src/products/mail/membership-mail.source.ts`, `src/notifications/cron/notifications-cron.module.ts`; `src/products/merge/products-profile-merge.ts`, `src/customer-desk/merge/profile-merge.module.ts`; `src/products/data/products-personal-data.ts`, `src/customer-data/*` (blocker `PASS`, `acceptPass`, map, export); `api/.dependency-cruiser.cjs`; restore's flag list.
- **Tests:** reminder once, 7 days, catch-up, none after renewal, preference off, re-check at send; `test/customer-data/products-data.e2e-spec.ts`: §9.1 row by row; blocker self-service and admin; job proceeds; voucher valid after its buyer erased; export without code, `export-canary`, `erasure-canary`, `personal-data-map`. `products-merge`: preview equals merge; pass usable by the survivor. `snapshots`: round trip.
- **Evidence** (own DB, `$J`): a membership ending in 7 days; `npm run products-work`, then `notifications-send`; Mailpit holds the mail. `GET /me/data-export` holds `passes`, no code. Erase a customer with a voucher purchase; `POST /codes/check` with its code still reads `voucher`.

### V14 (api-dev; after V7, V9, Credit C3, C5): credit pays a pass or a membership
- **Files:** `src/payments/products/*`; `RecordProductSaleDto.tenders`; `POST /me/product-orders`' `credit`; `ProductOrderStartDto`; fixtures.
- **Interfaces:** `CreditSpendService.spend` over the product order's due part (credit §8.6); `creditReservedMinor` on a partly credit purchase; in full by credit, `fulfil` and the spend in one transaction, no gateway.
- **Tests:** `test/payments/product-credit.e2e-spec.ts`: desk and online; whole and partial; `CREDIT_CHANGED`; deposit rule; refused for a voucher product; a void returns credit money to credit (E17 with credit); a wallet row reads "Permanentka …".
- **Evidence** (own DB, `$J`, `$CUST`, `$REC`): buy Squash 10× by credit alone → `redirectUrl` null, holding shown, wallet down; psql zero-sum; desk sale, half credit, half cash.

### V12 (api-dev; after V4, V6, Mig I9, I10): import steps (the data-migration plan's I16)
- **Files:** `src/import/steps/*` (`products`, `discount_codes`, `passes`, `memberships`, `gift_vouchers`); `src/import/format/*` off `pending`; `src/import/verify` (§9.5's assertion); `IMPORT_COVERAGE`; fixture rows.
- **Tests:** beside `money.e2e-spec`: pass with value and without; `Σ migration_equity` to the crown; re-run writes nothing; delta only while nothing else posts; legacy lower-case voucher code matches; short discount code warned; a void and a return on an imported one behave per §8.4; a used imported pass with value posts as a sold one.
- **Evidence:** per Mig I10's commit flow on a throwaway DB, with a fixture holding each.

### V13 (api-dev; after V8, V9, V10, V11, Payments T9): seed
- **Files:** `api/prisma/seed/{products.seed.ts, index.ts, people.ids.ts}`; `.wiki` lines via the report; `test/tenancy/tenancy-invariants.e2e-spec.ts` as needed.
- **Accept:** §12. Seed twice → identical counts; every transaction zero-sum; a rerun after QE restores uses and value.
- **Evidence:** psql per §12; `GET /me/holdings` as `$CUST`.

### W1 (web-dev; after V2, DV2): admin products, activity and group forms
- **Files:** `features/products/*` (`ProductsView`, tabs by route, editors, `NewProductDialog`, `DiscountCodesPanel`); `components/product-tabs/*`, with credit's tab once CW4 is on main; routes, `StaffLayout.tsx` nav; `features/catalogue/*`; `features/customer-groups/*`; `components/form/AutosaveCell` (M11); i18n; `docs/testing-guide.md`; tests.
- **Tests:** Vitest + RTL + MSW: autosave per field with check and X tooltip; uses and price per `numberInput`; dropdowns; code shown once created and copyable; archived tail; `soldCount`; no save button.
- **Evidence** (Playwright with Chrome, test-centre-admin + TOTP; phone and desktop in both themes): create Mix 8 through the dialog; edit its price; create a code; `--mui-*` on the tab and the badge; ≥ 44 px; Sauna "Rezervuje se" off; absent from the customer's picker.

### W2 (web-dev; after V6, V9, V13, DV3, Payments W1): account and product checkout
- **Files:** `features/passes/*` (`PassesView`, `ProductCheckoutView`, holdings rows); `components/wallet-tabs/*`, joined to credit's `features/wallet` once CW1 is on main; `features/payment-return/*`; i18n; testing guide; tests.
- **Evidence** (test-customer): the seeded pass and voucher; buy Mix 8 through the fake; return page; PDF opens after the worker; renew a membership as test-customer-trusted; phone and desktop, both themes.

### W3 (web-dev; after V5, V8, V9, V13, DV3, Payments W1): booking checkout and cancel lines
- **Files:** `features/checkout/*` (pass tile, code field, summary lines), `features/my-bookings/*` (`passUse`, `voucherMinor`, the cancel dialog's lines); i18n; tests. Nothing depends on the customer picker's "Časy" markup.
- **Tests:** every refusal `reason`; `TENDERS_CHANGED` refresh; pass and MultiSport exclude each other; "Potvrdit rezervaci" with nothing left; two-court coverage text from the DTO; the voucher code never in a URL or storage.
- **Evidence** (test-customer, `http://jih.localhost`-style host on own ports): a 90 min Squash by pass, uses fall by 2; a code and a card; a wrong code ten times → blocked copy; a cancel shows "Vstupy … se vrátí"; 375 px.

### W4 (web-dev; after V7, V8, V10, V13, DV4, Payments W2): desk
- **Files:** `components/product-sale/SellProductDialog.tsx`; `components/payment/*` (pass tile, voucher field); `features/customers/card/*` (`cardActions.ts`, section, draw, adjust, void); `features/reception-calendar/detail/*` (row, "Vrátit vstupy", dialogs' lines, hover); `features/audit-log` keys; i18n; testing guide; tests.
- **Evidence** (test-reception + TOTP; test-reception-refund): sell Mix 8 for cash with change, block neutral; print a voucher PDF; apply a pass in the dialog; sauna "Odečíst vstup"; void as refund staff, refused as reception.

### QE (phase end, quality-engineer)
`npm run test:e2e`, `npm run test:e2e:pg`, `node scripts/verify.mjs`, then the real stack per the doctrine with `fake:comgate`. Authors and commits `e2e/web/specs/passes-memberships-vouchers.spec.ts`; reruns the seed in `afterAll`. Flows: PAS-1 (define Mix 8, sold pass keeps terms after an edit); PAS-2 (online and desk sale, 90 min draws 2, two courts with too few uses); PAS-3 (card and account figures, expired not offered); MEM-1 (member price, horizon on hold, free hours); MEM-2 (reminder in Mailpit, manual renewal contiguous); VOU-1 (online and desk, PDF, partial redemption, remaining shown, returned on cancel, receipt on redemption); VOU-2 (each limit, last use); VOU-3 (block by account and address, code absent from logs); CRD-2 (a pass by credit); cancel with each fee; move; void; XC-3; combinations with MultiSport, credit and gateway; the 8-item checklist at 375, 768, 1024, 1440 px. **Handoff:** no real gateway, as Payments.

### Independent review (high risk, before the card closes)
Fresh `code-quality-engineer` or `/code-review` over the whole card, given the Review Focus below and not this plan's conclusions.

## Owner handoffs (nothing here blocks the build)

- **Accountant:** §19.1, A1–A9. **Lawyer:** §19.2, L1–L7. Each names a safe default and the file the answer changes.
- **Hosting:** the `products-work` deployment entry; a decision on encrypting voucher PDFs at rest (§19).
- **XC-23's review** gains: voucher codes, the gate and the void routes.

## Review Focus

§15 applies in full. These failure modes get a test in the named task:

1. **Attempts rolled back with the refusal (V3).** A gate that writes in the request's transaction passes every response assertion and never blocks. The test re-reads the rows after a refused `confirm`.
2. **An oracle that skips the gate (V3, V5, V7).** A route taking a code without `resolve`. The inventory test lists every DTO field named `*Code` and asserts each route goes through it.
3. **A posted tender on an expired hold, and a reservation that sticks (V9).** The test holds, prepares with a pass and a voucher, expires the hold, and asserts no `pass_settlement`, `voucher_redeem` or `PassUse`, and availability back once the payment stops being live. A read that forgets the reservation (`passOffers`, the desk's cap, `/codes/check`) gets its own assertion.
4. **The total passed to `refund`, not `walkRefund` (V8).** A pass's value would go out as money. Asserted by E9 with balances and `Refund` row count.
5. **A kept use read as a refund (V8).** `settled − fee` left somewhere in a preview (`staff-fee-preview.ts` is a second copy). Preview equals outcome on both paths.
6. **Discount dropped on a move (V3).** A `reversalOf` or `currentPriceLines` missing the kind makes the customer pay more silently. Assert the post-move total.
7. **`discount` in `TOTAL_LINE_KINDS` moving the fee base (V3).** Fee on net. A test with a discount and a percent tier.
8. **A second fulfilment (V4, V9).** Refresh and notification racing on pg; the unique line must turn the loser into `already`, not an error that rolls back the money.
9. **`NOTHING_DUE` from the wrong order at the desk (V7).** `record` before `fulfil`.
10. **A merged customer's pass (V5, V11).** Holder match through `mergedProfileIds`.
11. **Voucher money past its date, and as cash (V8).** To credit, not a dead voucher; never to a tender, whatever the target.
12. **Reversal of a residual draw (V1, V8).** E18 cancelled and redrawn, with the pass reaching zero exactly.
13. **`withCards` semantics (V5).** Cards with nothing left stay `pay_later`, `benefit_card`; the benefit attention stays on the calendar.
14. **An erased buyer's voucher (V11).** Still spendable, PDF still there, no name anywhere.
15. **A code in `Payment.checkoutSnapshot` or `/booking/price`'s body log (V3, V9).** Canary with `LOG_BODY_ENABLED=true`.
16. **A horizon check that breaks `watches` or a desk path (V4).** Only customer holds refuse.

## Implementation notes (running)

### Design decisions

- W2 follow-up, decided by the coordinator: a debtor can't buy online. `POST /me/product-orders` answers 409 `BOOKING_BLOCKED_DEBT [owedMinor]` on all three paths, after a replay (the answer to a purchase already made stands) and before anything is written. The rule is `SETTLEMENT.owedPastDue`, as eligibility's; `debtRefusal` is the one refusal, reached through `BookingDepositService.assertNoDebt`, since `eligibility.service` is outside booking's public surface. `WalletDto.debtMinor` is the same figure, so the page reads what the route refuses on. Only the debt step applies: the late-cancel limit still doesn't stop a purchase.
- W2 follow-up: a debtor on the passes page reads the note and "Zaplatit dluh {amount}" at the top; "Koupit" stays to read, opening nothing; no "Prodloužit". A checkout reached by a link has the note and the button off before any tap.

- DV1 (G-V13): the voucher is one A4 page in G-P8's frame (`pd-head`, `pd-foot`): value, then the code on the accent tint, then the date and the how-to line. The centre's phone and e-mail in the footer, as on every document. The test watermark reads "TESTOVACÍ POUKAZ", after G-P8's "TESTOVACÍ DOKLAD". New section `screen-voucher-pdf`.
- DV1 (G-V14): the mail follows the notice layout, with a "Moje permanentky" button to the account. Frames match the mail siblings: 390 px, 600 px, and sever in English at 600 px, light only. New section `screen-email-membership`.
- DV2 (G-V1–G-V4): the phone frames are the siblings' 390 px, not the plan's 375 px, because `.phone` and every sibling are 390. W1's evidence still runs at the plan's widths.
- DV2: on the phone the five product tabs are one row that scrolls sideways, without icons and bleeding to the screen edge, since five labels do not fit in 390 px. The active tab scrolls into view.
- DV2: on the phone the list and the editor are two views, with a back button to the tab. The desktop keeps `ad-split`.
- DV2: `CreateProductDto` asks for `soldOnline` and `soldAtDesk`, so the creation dialogs have both switches, on by default. Horizon and free hours stay out of "Nové členství": they are optional and are set in the editor.
- DV2: an editor ends with one caption, "Změny platí jen pro další prodeje." (XC-26), and "Archivovat". Archiving asks once, with a dialog. Restoring does not. A product with both sale switches off reads "Neprodává se · 41 prodaných".
- DV2 (G-V3): a code is read-only apart from what `PATCH /discount-codes/:id` allows, `validTo` and `maxUses`, so its editor shows the rest as plain rows. Empty limits mean no limit. The code has its copy button in the editor and in the dialog that shows it once created.
- DV2 (G-V12): with "Rezervuje se" off, the activity editor shows only that switch; courts, lengths, payment switches and add-ons go. In the group dialog "Členstvím" is a third choice card and validity fields go, because the membership sets it.
- V0: two migrations, `*_products` and `*_products_checks`, because PostgreSQL refuses a new enum value in the transaction that adds it and the payment CHECKs name `voucher`.
- V0: beyond §6.2, CHECKs on `vat_rate_bp >= 0`, a membership's free activity and minutes set together, `uses_granted >= 0`, the allowance's `minutes_per_use > 0` and `value_per_use_minor >= 0`, `reason` only on an adjustment (loose, so V10's void may leave it null), every date window, and two partial indexes for the live reservations, as credit has.
- V0: `citext` is a new extension: the migration creates it (trusted), and `test/pglite-db.ts` loads it. A code looked up in any case is found through Prisma on PGlite and on real PostgreSQL; `product-guards` asserts both and joins the pg suite.
- DV3 (G-V5): held items keep the first frames' cards; "Moje poukazy" is a plain list, and whatever has ended goes into one "Skončené" tail, so an expired pass reads "Platnost skončila … · zbývalo 2 z 5" and says nothing about what expiry means. Voucher names follow D1: "Poukaz 1 000 Kč". A free-hours pass of a membership reads like any other pass.
- DV3 (G-V6): a new section, `screen-product-checkout`. The base account frames linked "Koupit" to the booking checkout; G-V5 and W2 link here. With one line only the summary shows just "Celkem", since the product card above already names the item. The consent appears only when terms changed, as G16 (`acceptTermsVersion`, §8.3 "terms accepted"). A blocked purchase reuses BOOKING_BLOCKED's sense: "Máte nezaplacený dluh. Online nakoupit můžete až po jeho zaplacení." Nothing to buy means no "Koupit" block, as G-KC1's top-ups off.
- DV3 (G-V7): beyond the plan's two frames, also waiting, part credit and part card, and cancelled, because W2 needs the way back from each. No QR and no calendar: nothing here is a booking. A voucher's return page says the PDF comes when ready and offers no link.
- DV3 (G-V8): a fully covered order loses the method tiles and the code field: nothing is left for a voucher and a discount is refused with a pass. Applied rows have no icon, so the binding text fits one line at 390 px. A second code of a kind already applied is refused in the field ("Jeden slevový kód už je použitý. Nejdřív ho odeberte."), never silently replaced, and the field goes once both kinds are applied. All refusals share one frame, phone only, in the order of the label. §13.3's "Část je právě rezervovaná…" is drawn on the applied voucher row.
- DV3 (G-V8, sever): with no gateway and no pay later the page has no "Platba" block; a note says a voucher is the only way online, and the button sleeps until nothing is left. New copy, for W3: "Online tu zaplatíte jen poukazem. Jinak rezervujte přímo na recepci.", "Zbytek {amount} tu online zaplatit nejde. Rezervujte přímo na recepci.", TENDERS_CHANGED "Částky se změnily. Zkontrolujte je a potvrďte znovu."
- DV4 (G-V9): the customer card keeps the drawn section and adds "Koupené poukazy" below it, since a voucher belongs to no holder. Per-service rows appear only on a pass with several services; a single-service pass keeps the drawn one-line figure. "Odečíst vstup" sits on the row of the non-bookable service, asks once for a count (default 1), and refuses more than is left before sending. "Skončené" as on the account.
- DV4 (G-V9): `SellProductDialog` shows no tender until a product is chosen. The amount is the price, so nothing is typed for one tender but "Přijato hotově"; two tenders get two amount fields, as G-KC5. The voucher product has no credit tile. Saved states follow G-P3: the receipt link, "Prodáno", and for a voucher "Vytisknout poukaz", or "Poukaz se připravuje." while the PDF isn't ready, in which case it prints from the card later.
- DV4 (G-V9): void dialogs: the binding sentence carries the amount, so a pass and a voucher have no second "Vrátit" figure, only the split, "Kam vrátit" and "Důvod". A membership has the amount field, capped, per §8.4. A free-time pass has no "Vrátit a zrušit" of its own. "Upravit vstupy": service, a stepper, what remains, a reason from `PassAdjustReason` as "Chyba při zápisu", "Vstřícnost", "Jiný důvod".
- DV4 (G-V10): one pass tile per booking, above the methods, because `pass-options` is per booking. A tap applies at once, so the covered booking moves to a "Permanentkou" list with "Vrátit vstupy", and "Není co přijímat." when nothing remains. "Poukaz" is the fourth method tile; choosing it opens "Kód poukazu" with "Ověřit" (`/reception/codes/check`), then a row with last four, balance and date, and "Z poukazu" capped. A discount code at the desk reads "Slevový kód na recepci použít nejde." (D6).
- DV4 (G-V11): the pass sentences are §13.3's, as their own line under the fee, and with no money to return there is no refund card and no "Důvod". Paid by voucher alone or going to credit after expiry, "Kam vrátit" goes: there is nothing to choose. "Vrátit vstupy" asks once and shows what becomes payable. Customer's cancel uses the existing card with the same sentences. Added a booking-detail frame in "Moje rezervace" for `passUse` and `voucherMinor`, which W3 needs.
- V1: `saleEntries` returns `{ kind, entries }`, because the kind depends on the holding (`voucher_issue` or `order_charge`); post it with `ledger.post(tx, { ...saleEntries(sale), actor, occurredAt })`. A membership is `holding: { kind: 'membership' }`, on revenue. The other builders return entries.
- V1 adds a sixth builder, `reversalEntries(entries)`, so V8 undoes what `tenderEntriesOf(...).entries` reads with one call and no recomputation. Those entries are netted per account, part and booking, so after draw, reversal and redraw they are the redraw alone.
- V1: `tenderEntriesOf.passMinor` is §5's `P`, the amount settled on the order (`c`), not the uses' value. E9 needs that: `kept = P = 370`. `.voucherMinor` is net of refunds whose `Payment.tender` is `voucher`, recognised through the payment and not the account, so a refund that went to credit after expiry still counts as gone. T2 and V8 must link `Refund.paymentId` for this to hold.
- V1: `passBalances` and `voucherBalances` read positive, what the holding still has, as `creditBalance` does. §8.4's "−balance of its account" is this figure. Neither subtracts live reservations: V5's `voucherAvailable` does.
- V1: the builders take `valueMinor` from the caller. The last use's residual (§2.2) is V5's and V7's: when a draw leaves the whole pass at 0 uses, pass `passBalances` as the value. E18 does exactly that.
- V1: a void's order entry names the charge part, so the refund after it nets to 0 on that part. `clearCentreLedger` also clears what sits on pass and voucher accounts, with or without an order; `beforeAccountWrite` plants a posting's race in a test.
- V2: turning "Rezervuje se" off with live courts is 409 `ACTIVITY_HAS_RESOURCES`, as decided; web copy "Nejdřív odeberte kurty." The rule holds the other way too: a resource created for, linked to, or restored onto a non-bookable activity is 409 `ACTIVITY_NOT_BOOKABLE`, so "no resources" (§2.1) cannot be got round. An archived court does not block the switch, because the admin cannot see it; its restore is what refuses.
- V2: a non-bookable activity answers 404 on `/booking/days`, `/day`, `/slots` and the reception calendar reads, and is filtered from `/booking/activities`, `/reception/calendar/activities` and the benefit providers' list. `GET /catalogue/activities` keeps it, because the admin edits it and the pass editor names it.
- V2: a group with `joinRule membership` is created with `validity.kind = permanent`, and any other rule is 400 `INVALID_GROUP_VALIDITY`: the product sets the dates. `validity` stays required in the DTO, so the group dialog sends the permanent rule when "Členstvím" is chosen.
- V2: `PATCH /products/:id` takes any subset. A new validity replaces the other form; `null` means none. The free time's two fields are saved together, since a half is 400 `PRODUCT_INVALID` (the CHECK needs both).
- V2: an archived product is 409 `CATALOGUE_ITEM_ARCHIVED` on `PATCH` and `PUT items` ("Restore it first"); a restore is refused when a group or activity it names has been archived. `validUntilDate` must be today or later when it is set; an existing one that has passed does not block other edits.
- V2: a code's rule is its own, one to one. `PATCH` moves `validTo` on both; archive sets `archivedAt` on both; both bump the code's `version`, so a confirmation that read an old limit loses. A `maxUses` below the uses so far is 400 `VALIDATION_FAILED` (the refused state of G-V3). So are a percent above 100 % and an end before the start, since §7 names no code for them.
- V2: the random part is Crockford base32 (no I, L, O, U), as the voucher code in §2.4, drawn with `randomBytes` under the configuration lock and re-drawn on a clash.
- V2: `soldCount` leaves out a membership's free-time passes (`membershipId` set), which are not sales.
- V4: `fulfil` takes the order's row lock first, so a second caller waits, reads the first one's holding and answers `already`. It never reaches the unique line, whose violation would abort the money's transaction. `lineId` in §8.2 is the line's `uid`.
- V4: `fulfil` copies a holding's terms from the product as it stands then, and the value from the order's line: a price or name edited between the order and the money changes neither the charge nor the value per use, and the name as sold shows from the line's `label`. Items and period have no copy on the line, so an edit in that window (minutes, at a gateway) reaches the holding. No column added for it.
- V4: `endsOn` reads §2.3's formula as "less a day, then clamped": 31 January + 1 month ends on February's last day, not the day before it, since a clamp that left 27 February would not be a month's end. The next period starts on 1 March, so nothing overlaps or gaps. A pass's and a voucher's `validityMonths` use the same function.
- V4: `startsOn` follows the last `validUntil` of the customer's live rows in the group, whatever their source, so a renewal after an imported row starts the day after it. A live row with no end could only overlap, so `createOrder` refuses with `GROUP_MEMBERSHIP_OVERLAP` before any money rather than `fulfil` failing inside it.
- V4: `grantBySale` takes the shared configuration lock on the caller's transaction and centre (`ConfigScope.lockSharedOn`), since a notification has no request to resolve them from. It writes no audit entry: online sales aren't audited (§10), and V7's `ProductSale.created` covers the desk.
- V4: `isOnSale` (`products/sales/sold-product.ts`) is the one predicate: active, not past `validUntilDate`, naming no archived group or activity. `createOrder` refuses with 409 `PRODUCT_NOT_ON_SALE`, which this task adds to `ErrorCodeEnum`. The channel (`soldOnline`, `soldAtDesk`) is the caller's check, V7 and V9.
- V4: `GET /reception/products` names no customer, so a membership's `startsOnIfBought` reads as today and `renewsMembershipId` is null. The desk's sale dialog learns the true dates from the sale's answer.
- V4: `membershipHorizons` counts a later period too (not voided, not over), since renewals are contiguous. A voided middle period leaves a gap in which a date can be held at the horizon but at the non-member price; the price is the engine's, so nothing is wrong in money.
- V4: `/me/*` reads the caller's profile and those merged into it; `HoldingPassDto.remaining` is posted uses only, and V5 subtracts live reservations where a choice depends on it. `BookingActivityDto.horizonDays` is now the caller's, because the picker computes its last day from it; no contract shape changes.

- V3: a failure is counted after the rollback, not beside the open transaction. `TenantDb.run` refuses to nest, and a second connection under the first would deadlock on PGlite's one session and hold two connections under load. So `@CodeRoute()` is `ManualTenantTransaction`, `NoBodyLog` and an interceptor that runs the same one tenant transaction and, once a `WrongCodeException` has rolled it back, calls `CodeAttemptsService.fail` in its own `TenantDb.run`. `/codes/check` answers a wrong code with 200, so it counts it itself after its read. **V5, V7, V9: a route that takes a code uses `@CodeRoute()` or does the same; `CodeGate.resolve` only reads and never counts.** `fail` never throws: a failed count is logged and must not change the answer.
- V3: only `not_valid` from an unknown code counts as a failure. A right code that can't be used (expired, used up, another sport, empty, not started) and a voucher's code in the discount field count nothing, since whoever has it isn't guessing.
- V3: all code refusals are 409, the block 429. An archived code reads `CODE_EXPIRED`, a voided voucher `VOUCHER_EMPTY`. A code not started yet reads `CODE_NOT_VALID`, uncounted: "expired" would be untrue, and §7 has no reason for it.
- V3: the discount's label is locale-free, on the line and in `BookingPriceDto.discount`: "20 %" for a percent, null for an amount. **W3 and the documents add the word through `t()`** ("Sleva 20 %"), as drawn; a label is stored on an order line and the trace, so it can never be the code. `discount.amountMinor` is positive; the `discount` lines carry it negative.
- V3: with a code each court is quoted twice (`quoteDiscounted`), since what an amount leaves for a court depends on the court time before it. Without a code nothing changes.
- V3: a limited code is guarded by `version` at redemption, and a loser answers 409 `CONFLICT`, not `CODE_USED_UP`, because the race may not have been for the last use. An unlimited code takes no guard, so its parallel confirmations don't refuse each other.
- V3: a move reads the rule through the current `discount` line: a percent is applied again, an amount keeps what the booking's line says (its share of the order, not the rule's value). A court the amount never reached has no line and stays undiscounted.
- V3: benefit coverage reads the play net of the discount (`PLAY_LINE_KINDS`, `benefit-reason.source.ts`), and the benefit report's `TOTAL_LINES` gains `discount`: step 1 comes before step 2, and those two lists are local copies depcruise keeps apart from `TOTAL_LINE_KINDS`.
- V3: `remainderMinor` is the total, or the cards' remainder with `benefitCards`. V5 takes it over.
- V6: the voucher's language is its buyer's, else the centre's default; a test watermark prints when any payment of the voucher's order has `testMode` (through `heldOrderId` or a part). The file name is `poukaz-<last 4>.pdf`. A voided voucher's PDF stays downloadable, since its code no longer spends; the worker and `prepare` skip a voided voucher.
- V6: "at most 50 per run" is per centre, as the billing render's batch, so one centre's backlog can't starve the others. A suspended centre prepares nothing and is still pruned. A voucher that fails marks its centre failed, the others go on, and the run exits non-zero. `CodeAttempt` is pruned once older than an hour; its test is in `voucher-issue.e2e-spec`.
- V6: the fonts moved to `src/documents/fonts` with `src/documents/pdf-fonts.ts`, and the logo read to `src/documents/centre-logo.ts`, because products may not import payments. The log code is now `DOCUMENT_LOGO_UNREADABLE`. `nest-cli.json` and `scripts/pdf-fonts.py` follow.
- V6: `products-work` joins `notifications:loop` every 5 minutes, or an online voucher would read "Připravuje se" forever in dev and on the live copy.
- V7: voucher money is `VoucherSpendService.spend(tx, voucherId, taken)` in `src/products/vouchers/voucher-spend.ts`, the voucher's row locked and re-read there, as `CreditSpendService`. `tenderPosting` now names `voucher_redeem`, `PaymentPostingService` takes `giftVoucherId`. V5 uses the same path and must not add a second.
- V7: `voucherAvailable` and `reservedUsesOf` are in `sales/ledger/balances.ts`, on `LedgerService`, with credit's window. `CodeGate.resolve` now answers `remainingMinor` less reservations, so `/reception/codes/check` and the desk's cap agree (Review Focus 3).
- V7: a pass's moves go through `PassUsesService` (`src/products/passes/`): the pass's row lock `FOR NO KEY UPDATE`, so a second writer waits and reads what the first left, then the allowance's `version`, then the posting. `ProductsTenders` has `offers`, `apply`, `heldByBooking`, `returnUses`. `apply` takes courts and posts per court, so V5 can call it for several; V8's `returnOnEnd` is `returnUses`. `plan.courts[].key` is the booking id.
- V7: more than available on a voucher is 400 `PAYMENT_AMOUNT_MISMATCH`, `details` holding what is available: §7 reuses that code and names none of its own. `VOUCHER_EMPTY` stays for nothing left at all. A discount code in the voucher field is 409 `CODE_NOT_VALID`, not counted as a guess (D6).
- V7: the preview's tender DTO has no `code` (`DeskPreviewTenderReqDto`); only `RecordPaymentTenderDto` does. The preview needs no code to answer its figures and would otherwise be a route holding a code that skips the gate. `POST /reception/payments` is a `@CodeRoute()`; the inventory test now walks nested DTOs and lists it.
- V7: `POST /reception/product-sales` is `@ManualTenantTransaction()`: the sale in one transaction, then `VoucherIssuer.prepare` after the commit, then the answer re-read. A prepare that fails is logged and the sale stands as `preparing`, for the worker.
- V7: `RecordProductSaleDto` takes `cash` and `card_terminal` only, 1 or 2. Credit is V14's (its Files name this DTO); the plan's "If V14 can't run yet, a sale simply offers no credit".
- V7: `voucher` is a fourth `byMethod` row and a real daily row (decided, T8's note). It also counts in `byStaff`, because that list folds the same rows; it stays out of `drawer` and `online`. Design §15 case 6's "not rows at all" is superseded by that decision.
- V7: `receiptMailWanted` takes the tender: a voucher's draw has a receipt and no mail (V5's test names it, and the desk reaches it first). PDF copy: "poukazem", "by voucher".
- V7: a pass's options are per booking, as DV4 draws. They read as an empty list for an anonymised profile, a benefit use or a pass already on the booking; the write refuses (409 `CUSTOMER_ANONYMISED`, `PASS_NOT_APPLICABLE`). A pass applies to a booking that takes place or has been played; uses come back only before its end, and not once completed. The activity's `paymentMethods` must include `pass` at the desk too (§2.2's usable-when).
- V7: `adjust` up gives `delta × valuePerUse` back; down draws like a draw, including the residual at 0. Down can't go below what live payments reserve. A voided pass refuses both; an expired one refuses `draw`, not `adjust`, because a correction of a past mistake is still a correction.

- V5: one plan for the price check and the confirmation (`CheckoutTendersService.plan`), so what was shown is what is compared. Both read steps 2 and 3 through the pure `tender-allocation.ts`. A confirmation recomputes under the order lock and refuses with 409 `TENDERS_CHANGED [remainderMinor]` on another remainder or another `expectedUses`.
- V5: `withTenders(options, remainderMinor, { cards, tender, discount })` replaces `withCards`. Nothing left with cards is still `pay_later`, `benefit_card`, also when a voucher took what the cards left: cards settle at check-in and the benefit attention must stay (Review Focus 13). A pass or a voucher leaving nothing is `[none]`. A code taking the whole price adds `none` to the ordinary methods, so a prepay customer can finish and V3's pay-later path stands.
- V5: `Booking.payLater` is false only for `remainder: none`. `syncPaid` runs when a tender applied or the method is `none`; a plain pay later is untouched, so its calendar touch and version do not change.
- V5: `voucherAccepted` is the activity's switch and a complete company: a redemption issues a receipt, and the number series gate stands behind the company, as the gateway's does. A voucher where it is false is 409 `PAYMENT_METHOD_UNAVAILABLE`, after the gate.
- V5 rebased onto V7 and uses its `ProductsTenders.offers`, `.apply` and `VoucherSpendService`, so the desk and the checkout draw one way. A loser of a race answers 409: `apply`'s lock re-reads the pass (`TENDERS_CHANGED` or `PASS_NOT_APPLICABLE`), and the voucher's 400 `PAYMENT_AMOUNT_MISMATCH`, the desk's answer, becomes `TENDERS_CHANGED [remainderMinor]` at checkout. Both proved on real PostgreSQL in `test/pg/pass-concurrency`. `apply`'s own `TENDERS_CHANGED` carries `[usesNeeded]` (V7), reachable only in that race; the plan's comparison before it carries `[remainderMinor]`.
- V5 adds `ProductsTenders.passUsesOf`, a read of names and uses for many bookings, for the panels' `passUse`. `heldByBooking` stays V7's, one booking's pass id for the return.
- V11: `ProductsPersonalData` moved to `src/products/data/` as the plan names; the blocker is the literal `pass`, as the booking step spells its own, so `products-not-to-domain` admits only the port. `PersonalDataInput` gains `timezone`, for a pass's last local day. Usable means not voided and not past `validUntil`; `count` is the value in minor units, as credit, and `passMinor` joins both previews as a required field (web fixtures updated).
- V11: merge count names are `passes`, `productMemberships`, `vouchers`, `codeRedemptions`; `memberships` stays the core's group rows. `membership_expiry` is a private step of `ProductsWorkTask`, so `ProductsCronModule` needs no new provider. "Same group" is `product.grantsGroupId`, shared by sweep and source in `memberships/later-membership.ts`.
- V11: the guards already pass a restore (V0), so "restore's flag list" needed no code: `snapshots` gains the round trip. The restore caption gains "permanentky a poukazy" in cs and en.
- V8: `endedTenders` (`src/booking/cancellation/ended-tenders.ts`) is the one function; `moneyOf` in `staff-fee-preview.ts`, `CancellationService.preview` and the staff cancel's waiver read it, and `refundMinor` everywhere is its `walkRefundMinor`. `usesComeBack(feeMinor)` is the fee-0 rule; `CancellationService.settleUsesOnEnd` applies it right after the guarded end, on both `cancelCore` and the no-show. §5's `returnOnEnd` is V7's `returnUses`, as V7 proposed, so there is no second name.
- V8: voucher money that can't be spent any more is its own money kind, `DEAD_VOUCHER_MONEY` in `refund-split.ts`, read in `RefundsService.remainingOf` from the voucher's date by the centre's calendar. It takes credit's row, so the anonymised refusal, `bucket: null` and `tender: null` all follow. **Voided counts as dead too**: the principle is §5's "never back to something that can't spend it", and §5 names only the date.
- V8: `onlyBack` on a `TenderRefund` is what makes "whatever the target says" true. `mayServe` still answers yes for both targets, and `RefundWriter` writes `target: original_method`, tender `voucher`, whatever was asked, and reads the account from the payment's `giftVoucherId`. A voucher's `initiators` are staff and customer, not the system: no system refund walks voucher money.
- V8: the walk takes voucher money after everything else, not merely newest first (`RefundsService.split`). §5 reasons "a voucher posts first, so a card gets its money back first", but at `PAID` the voucher's `Payment` is created after the gateway's, with the same instant, and at the desk it can simply be later, while G-V11 draws the card first unconditionally. Pinned on both paths.
- V8: a split that is 0 everywhere with `refundMinor` above 0 means credit. **W3, W4: `refundMinor − (gateway + cash + terminal + voucher)` is what goes to credit, and "Kam vrátit" goes when `gateway + cash + terminal` is 0.** Target stays required in the body; send the policy's.
- V8: a move's refund is `max(0, settledByOthers − newTotal)` with `settledByOthers = S − P`, since whatever the pass doesn't cover it no longer settles. It can't depend on the re-draw's fit: coverage is capped at what's due, so `c' ≤ T' − others`. That is why a lost race on the pass's uses between plan and `reapply` changes the status, never the money.
- V8: `reapply` runs after `SETTLEMENT.bookingMoved`, as §5 says, so that call moved above the event and the outbox row, which name what the re-draw did. It reverses what stands and draws under the pass's lock; `usesAfterMove` is the preview's read of the same `fitOf`, with the booking's own uses counted as back.
- V8: a move that loses the pass sets the charge part's `dueAt` to the new last end, through a second `replanCharge`. Otherwise a customer moved by the desk would keep a part due at the old time and could read as a debtor. `Booking.payLater` stays false, so check-in's `unpaid` echoes false; it was not asked of this task.
- V8: staff returning uses through a cancel, no-show or move writes `Pass.changed` (§10: "applied, returned"), `action: returned` or `moved`. A customer's cancel writes none, no staff actor. Values are ids and counts.
- V8: the booking mails read the uses from the outbox row's payload (`passUsesReturned`, `passUsesKept`, absent with no pass), so a booking with no pass has exactly the payload it had. The cancelled mail's refund lines group by target and tender: "Vrácení {amount}: na poukaz". The moved mail names returned uses only when they came back.

- V9: `confirmPaid` reads what it reserved under the locks before it writes anything: credit, then the pass (`ProductsTenders.applies`), then the voucher (`VoucherSpendService.available`), the same order `confirm` takes them. A shortfall answers `too_late` with no write, logged as `TENDER_SHORT_AT_PAID`, so nothing has to undo a half-confirmed order, and the money's transaction never dies on a 409 to be retried forever.
- V9: the draw at `PAID` is the stored plan, court by court. `apply` walks only the courts the plan covers (for `confirm` too), because uses given back while the payment was in flight would otherwise cover a court the customer already paid the gateway for, and the money would go back as surplus.
- V9: `/pay` is `@GatewayCodeRoute()`, not `@CodeRoute()` as V3's note asked: `@CodeRoute()` wraps the handler in a tenant transaction, and the gateway must be called outside any (§8.6). The new decorator only counts a wrong code, after the service's own transaction has rolled back.
- V9: a discount at `PAID` is `CodeGate.redeemPaid`: the row alone, no `version` guard and no limit (§4.1), with the centre as an argument, since a notification has no resolved one.
- V9: `fulfilOrders` runs for every payment with no `heldOrderId`, beside `chargeTopUp`, before the surplus read. A debt's orders have no `product` line, so for them it is one more read and nothing else.
- V9: terms moved to `ConsentService.termsToAccept` and `.acceptTerms`, so a product and a booking refuse alike (409 `TERMS_CONSENT_REQUIRED`, the version in `details`). `assertPayerReachable` moved to `PaymentsService`, shared with the top-up.
- V9: the gateway's label is the product's name cut to 16 characters and trimmed. "Moje platby" reads the line's `label` as sold (`MyPaymentDto.productName`).
- V9: `GET /me/products` answers [] with no active gateway account or an incomplete company, what the route would refuse on anyway (§8.3, "no gateway → not offered"). **V14 widens this:** credit covering the price also offers it.
- V14: the route tells the two cases apart by the figure the customer saw. `expectedMinor` equal to the price is the whole purchase, in its own tenant transaction with no gateway; any other figure goes through `startForOrder` with `creditReservedMinor`. Either way the draw is recomputed under credit's lock as `min(spendableOnline, price)`, and a different figure is 409 `CREDIT_CHANGED [drawMinor]`, also when it has grown to the whole price.
- V14: on `PAID` with no hold, credit's shortfall is read first, under its lock and before anything is written (`reservedCreditShort`), as `confirmPaid` does for a held order. Short: nothing is delivered and the whole gateway amount goes back as `payment_too_late`. Otherwise the holding, then the credit `Payment` on the same due part, then the gateway's posting, so the surplus read finds exactly the gateway's share owed. The late-money rule (§8.3) holds as long as the credit does; after a local cancel the reservation has lapsed, so the credit may be gone, and then the money goes back.
- V14: credit's lock comes before `fulfil` on all three paths (whole, `PAID`, desk), since `PAID` must read the shortfall before it delivers. A membership's `fulfil` writes group rows, so a mixed order could cross.
- V14: `lockPayer` is now `FOR NO KEY UPDATE`. A start that draws holds it and waits for the credit account, while every spend holds the account and inserts a `Payment`, whose foreign key takes `FOR KEY SHARE` on the profile: with `FOR UPDATE` that is a deadlock (40P01, reproduced by the new pg test). Starts still serialise on each other, and no key is ever updated on this row.
- V14: with credit in the body the live-payment check runs before the draw is read, so a second start names the live payment (`PAYMENT_IN_PROGRESS`) instead of calling its reservation a changed figure. The whole purchase has no such check: it creates no live payment and can't double-pay a new order.
- V14: a payment stays on a merged duplicate (merge doesn't move it), so `PAID` resolves the survivor before locking and spending, as `chargeTopUp` does.
- V14: refusal for credit on a voucher is 409 `PAYMENT_METHOD_UNAVAILABLE` online and at the desk (§7 names none). A wallet row for a purchase is `kind: product` with `product: { kind, name }`, the line's name as sold; the client words it ("Permanentka Squash 10×").
- V14 follow-up: `POST /me/product-orders` takes a required `clientRequestId`. The request's advisory lock is held to the commit of one transaction that holds the replay read, the whole-by-credit path and the gateway payment's write, so a parallel repeat waits and answers the same payment on all three. A replay answers the gateway page only while the payment is `pending`, and `fulfilled` from whether the holding exists. A parallel repeat that finds the payment before the first request is back from the gateway waits up to 15 s, outside any transaction, for the stored page, so whichever answer the page reads first goes straight to the gateway. As at the desk, the same id with another product answers the first payment. Another customer's id finds nothing and trips the unique index: 409 `CONFLICT`.
- V14 follow-up (owner's call through the orchestrator): `receiptMailWanted` is true for a credit `Payment` that is the only paid payment on an order with a `product` line, at the desk too. It keeps the receipt's existing copy, "Platbu … jsme přijali". Beside other money the other payment's receipt is the one mail. A credit draw on a booking stays silent (credit §2.4).
- V14 follow-up, read and no change: erasure can't deadlock against a start that draws. It takes the advisory locks, then the profile row `FOR UPDATE`, and reads the ledger with no lock: nothing under `src/customer-data` or the erasure steps locks or writes a credit account. So it never waits for the account while holding the profile, which is the half a cycle would need. Merge takes the profile (`updateMany`) before its ledger step, the start's own order.

- V10: the holding's half is `HoldingVoids` (`src/products/holdings/holding-voids.service.ts`), the refund's half `VoidHoldingService` (`src/payments/products/`), one transaction, order lock, then replay, then the holding's own lock. The money goes through `RefundsService.request` with `bookingId` null and an optional `clientRequestId` (the first row holds it, later rows `:1`, as the manual route), so V14's credit money needs nothing new here. `bookingId` null walks that order's parts only, never every order with no booking.
- V10 (coordinator's decision, closing a gap V8 left): a void of a pass is 409 `PASS_HAS_UPCOMING_USES`, `details` the booking ids, while it has net uses on a booking in `confirmed_unpaid`, `confirmed_paid` or `checked_in`. Otherwise a free cancel or a move would post its reversal and `return` row onto a voided pass, with value nobody could spend or void again. Status, not the clock: a no-show at fee 0 returns uses after the booking's end, and `booking-completion` clears these rows. E17's use is a played one, in the test too.
- V10: that refusal does not ask a membership's free-time pass. §8.4 says "A use already drawn keeps its booking", and the pass holds no value (`v = 0`), so a later return strands nothing: pinned, balance 0, state `void`.
- V10: a void voucher reads 409 `HOLDING_VOID` wherever the code would spend (`voucherFor`, `discountFor`), as this task's test list asks, ahead of its expiry. `/codes/check` still answers `reason: empty`, because `CodeCheckDto` has no such reason and V3 pinned it. V3's note "voided voucher `VOUCHER_EMPTY`" is superseded there. Under the voucher's lock in a race it still reads `PAYMENT_AMOUNT_MISMATCH` or `VOUCHER_EMPTY` through `VoucherSpendService`.
- V10: a live gateway payment's reservation does not hold a void back. The void gives back the whole balance; at `PAID`, `applies` and `VoucherSpendService.available` read the void as a shortfall and the money goes back as `too_late`.
- V10: more than a membership's refundable is 409 `REFUND_TOO_LARGE [refundableMinor]`, reused. Money that can't serve the request (no payment behind the sale, credit for an anonymised customer, no company) is 409 `REFUND_UNAVAILABLE`, and the transaction takes the void back.
- V13: `clearProductHoldings` runs right after `seedCentres`, before every other seed, and takes every holding of a centre with its sale's order and the money on it, a person's too. Later seeds then write as if no holding existed, so `writeBookings` meets no `PassUse` foreign key, credit's `clearBalances` no product line, and a member's price leaks into no seeded booking. A person's booking standing on a pass or voucher is cancelled, as credit's clear does; a person's own product keeps its row and loses its sales.
- V13: sales go through `ProductSalesService`, `PaymentPostingService`, `PassUsesService` and `VoucherSpendService` at desk tenders in the past; a holding's id is therefore not fixed. Read it by its holder. `PRODUCT_IDS` fixes products, codes, rules and bookings.
- V13: `Členové` becomes `joinRule membership` in `products.seed.ts`, after the pricing seed writes it manual, so a suite on the pricing seed alone keeps its group. Consequence: the seeded manual rows of test-customer and Eva stand on a membership group, reception may end them (`assertMayManage` guards only `manual`), and those two cannot buy a membership (`GROUP_MEMBERSHIP_OVERLAP`). `customer-card` and `admin-customer-groups` specs moved to VŠ liga, or to a manual Členové for the one recompute test.
- V13: the voucher's 400 Kč is paid today, online, with no staff, on a future Badminton: "Platby dne" gains the voucher row (1, 400 Kč) and T9's and C8's cash, terminal and staff figures stay. The other sales are in the past. A free cancel of that booking returns the money to the voucher.
- V13: receipts number after credit's from the same plan, filling free numbers per year: this seed's are `JIH-2026-000136`–`139`, `143`, `144` and `JIH-2025-000140`, next `145`; invoice 34, credit note 3 unchanged. A rerun after a person's documents keeps `nextNumber` where it stands, T9's rule, so the series is left out of the rerun-after-QE test.
- W1: a tab's selected row is `?item=` in the address, so a phone's back returns from the editor to the list. "Produkty" in the nav goes to `/admin/products`, which redirects to the first tab; one nav entry. Credit's `/admin/products/credit` adds its link in `components/product-tabs/ProductTabs.tsx` and `productTab.ts`.
- W1: promoted to shared, on their second use: `SplitList.styles.ts` (`Split`, `ListColumn`, `SelectRow`, `RowText`, `Price`) from catalogue, `ReadRow` and `LabelLine` from company, `CompanyField` as `form/AutosaveField`. New: `form/AutosaveFrame`, `AutosaveSelect`, `AutosaveSwitchRow`; `PaymentCard` is built on the last.
- W1: a pass's services save as one `PUT /products/:id/items` once every row is finished. The status stands in the row last edited, at the heading after a removal. The last service has no X, as the api needs one.
- W1: "Do data" saves nothing until a day is picked, and "Hodiny zdarma" saves nothing until it has hours, since a half is 400. Leaving then keeps the saved value.
- W1: "Hodiny zdarma" and a code's "Platí pro" offer only bookable activities, since uses come from the shortest booking and a discount is on court time. A pass's services offer all live ones (Sauna). A dialog's validity starts on "Bez omezení".
- W1: a sold count of 1 to 4 reads "prodáno 3": "3 prodané" would need a gender per kind. From 5 up and at 0, as drawn.
- W1: a limit below the uses so far is refused in the field before the api: "Limit nemůže být nižší, než kolikrát už byl kód použitý." `GET /catalogue/activities` is filtered by `bookable` in the court dialog, the price lists and the pay-later dialogs.
- W1: `customerGroups.joinCaption.membership`, `.joinOptionCaption.membership` and `.validity.membership` ("Podle členství") added. The list reads the validity from the rule, since the api keeps such a group `permanent`.

- W3: the pass tiles sit above credit's tile with the benefit method right under them only when a pass is on offer (G-V8); with none the methods keep the G-B3 order. The tile is a checkbox like credit's, because it can be tapped off; passes exclude each other in state, and a tap on another moves the choice.
- W3: `/codes/check` runs first, then a quote asks with the code. So what a code is, a second of a kind, a discount beside a pass and a voucher where the sport takes none are refused before any price moves, and only the check's own attempts count. A code the quote or the confirmation stops taking comes off and goes back to the field with its reason. The api names the code, not which one, so with both applied a `CODE_*` takes both off.
- W3: a tap on a pass with a discount applied refuses with the field's copy rather than taking the discount off (G-V8's "never silently replaced").
- W3: the confirm button now waits for the quote of the last choice in every state, not only for a gateway payment or a draw (`cards.waiting` is gone). It also closes the QE note from Payments W2, where a label could be read before the quote refreshed.
- W3: the voucher's code is sent only when the quote says it spends something: with a pass covering everything the row and the code stay out of the confirmation, so an expired voucher can't refuse an order it pays nothing of.
- W3: the customer's cancel states the refund's tenders only when a voucher paid part (`booking.voucherMinor > 0`), as G-V11 draws; a booking paid by card alone keeps the sheet it had. Where the centre refunds to credit, everything but voucher money reads "na váš kredit".
- W3: "Platba" on the detail stays only for credit, gateway or money due beside a pass or voucher. With a pass there is no figure for what it settled, so other money there (a desk add-on) shows no line.
- W3: who must prepay, with cards on offer and no pass, still starts on the cards (G-B4), with the voucher field beside them; a pass on offer leaves the choice to the customer. `mustPrepay` and the checkout's dead end now mean no card, no pass and a sport that takes no voucher, so at a centre with no gateway a sport taking vouchers opens its checkout (G-V8, Sever): `benefit-cards` "the toggle off" takes the voucher off the sport for that reason.
- W3, the owner's bug: `MyBookingDto.orderPayableMinor` is `payableRows` summed, the sum `POST /me/orders/:id/payments` charges (and `me-credit-spend` draws from), through `Settlement.payableOf`. "Zaplatit online" and "Zaplatit z kreditu" on the detail both read it, so `usePayOrderFromCredit` no longer reads the order.

### Deviations

- W2 follow-up (G-V6 blocked): the drawn note gains "Zaplatit dluh {amount}" to the wallet, patched into the frames. G-V5 gains a debtor's frame.

- W2 (G-V5, G-V6): "klubové ceny" reads "ceny skupiny {group}" from `groupName`: the drawing's words came from a group called Klub, and a group's name is all the server says of its prices.
- W2 (G-V6): items read in the server's order ("5× squash, 2× tenis, 1× sauna"); the drawing's "1× sauna, 2× tenis" was only an example.
- W2 (G-V7): cancelled and failed say "Peníze se nepohnuly a produkt jste nezískali." (`paymentReturn.productPayment`, by the orchestrator) instead of the drawn "Nic jsme neprodali. Můžete to zkusit znovu."
- W2 (G-V6 blocked): the note comes after the tap, because no read says the customer is blocked before `start` answers. `BOOKING_BLOCKED` is the staff block, so it reads `payOnline.blocked`; the drawn debt sentence is for a debt, which the page reads beforehand (the W2 follow-up in Design decisions).
- W2 (G-V6 consent): the consent shows after the first tap: `ShopProductDto` has no terms field, the version comes from 409 `TERMS_CONSENT_REQUIRED`.
- W3, strict, the owner's request: on the booking detail a caption under the pay buttons, "Zaplatíte celou objednávku, tedy i {courts}.", shown when the order's sum differs from the court's. Not drawn on G-P6.
- W3, not drawn: "Jeden poukaz už je použitý. Nejdřív ho odeberte." beside the drawn line for a discount code, "Poukazem tento sport zaplatit nejde." for a sport that takes no voucher, and "{amount} na váš kredit" on the customer's cancel (the staff frame's is "na kredit zákazníka").
- W3: D3 shipped, the field has no example placeholder.
- W3: cs copy "Tento kód je už vyčerpaný." and "Tento kód na tento sport neplatí." as G-V8 draws them, over W4's wording of the same `errors.*` keys.
- W3: G-V8 draws the refusal under the field, so a discount refused from a tap on a pass tile shows there, below the methods; on a phone it may need a scroll.

- M2 was wrong, and so is §15 case 1: **the hold already enforces the activity's horizon for every customer.** `assertWindowsBookable` resolves with `audience: customer`, whose `customerLastDate` empties `bookable` past the horizon, and `bookings.e2e-spec` has pinned it ("past, beyond the horizon, closed hours"); that test passes on `4b65bcb6`, before this task. So V4 adds no second check to `assertBookable`, and no existing test changes. What really stood in MEM-1's way is the opposite: that same cut would have refused a member's wider date. `AvailabilityQuery` gains `lastDate`, passed by the hold, the confirmation and the picker reads; `test/booking/horizon.e2e-spec.ts` pins both. `watches.service.ts` needed no change, since it goes through `getSlots`.

- DV1 (G-V14) departs from §13.3: subject "{name} končí {date}" and body "{name} platí do {date}. Prodloužit ho můžete v účtu nebo na recepci.", without the leading "Členství". The seed names the product "Členství roční", so the binding text would read "Členství Členství roční končí". V11 follows the drawing, or the owner reverses this and the seed names change.
- D2 drawn (G-V4): "Uložit permanentku" is gone; per-field autosave and "Nová permanentka" as a dialog.
- D1 drawn (G-V2): one "Hodnota" field per voucher product, no range. D3 drawn (G-V3): no example placeholder for a code, and the prefix field is the only typed part. D5 drawn (G-V4): validity without "vlastní".
- DV2 adds "DPH" (`vatRateBp`, §2.1) to the pass editor, which the first mock frame lacks; nothing preselected in the dialog (ADR-0046).
- DV2 adds a new icon, `i-copy`, to the sprite for the copy button: the set has none.
- V0 departs from §6.1 and §6.3: `Pass`, `Membership` and `GiftVoucher.orderLineId` are uuids referencing a new `OrderLine.uid`, and `PassAllowance.id` is a uuid, so `PassUse.allowanceId` and `Payment.reservedAllowanceId` are too. A restore re-keys every sequence-backed primary key and `tenancy-invariants` refuses a foreign key to one, so the integer keys of the design cannot hold. `OrderLine.id` stays, because lines are read in its order and Payments tasks use it. The unique line is still what makes a fulfilment exactly-once (§8.2). ERD Choice 111.
- V0 departs from §6.2: the default and the backfill are `{gateway,credit,pass,voucher}`, because credit landed its value first.
- V0 departs from §6.2: `bts_app` keeps `UPDATE (customer_profile_id, updated_at)` on `product_discount_code_redemption`, because §9.3 moves a redemption on a merge. Nothing else on the row can change.
- V0: ERD Choices landed as 103–111, after credit's 98–102.
- D1 and D3 drawn for the customer (G-V5, G-V8): fixed voucher rows, no example in the code field. DV3 leaves out the base frame's "Kredit" tile order: pass tiles first, then credit, then the gateway, per the fixed tender order.
- D4 and D6 drawn (G-V9, G-V10). The design says "Prodat poukaz" is in the card's ⋯ menu "as drawn", but no frame had it; DV4 draws it there. The section's name stays "Permanentky a členství" as drawn.
- V2 adds two `ErrorCode` values §7 does not list: `ACTIVITY_HAS_RESOURCES` (decided, G-V12) and `ACTIVITY_NOT_BOOKABLE`. `PaymentMethodEnum` mirrors all five database values, `benefit_card` included, so credit's C5 reuses it instead of adding its own.
- V2 keeps a product's `name` in its audit values, against the plain reading of "never a code, a hash or a name" (§10, Global Constraints). §10's own Product row asks for the fields changed, old and new, and a product name is a catalogue label like an activity's or a group's, both of which are audited by name. A person's name is never there. The owner or the independent review can reverse this.

- V3 adds a migration not in §6.2: `sales_order_line_amounts` allowed a `reversal` only at or below zero, and the reversal of a discount is positive, so a move of a discounted booking would have been refused by the CHECK. A reversal now takes either sign.
- V3 departs from pricing §6.5's "one negative line per applied rule" in one case: court time at two VAT rates (lists that change at midnight) gets one line per rate, in proportion. One line at one rate could take that rate's gross below zero, which `vatBreakdown` refuses.
- V3 adds `codes/code-route` to `products-public-surface`, for the decorator on booking's and later payments' controllers. No other file.
- V3: the quote routes' `QuoteLineKindEnum` gains no `discount` and its mapper throws on one: those routes take no code. `BookingLineKindEnum` gains `DISCOUNT`.
- V3 omits `discountCode` from `PayOrderDto`, which T5a derives from `ConfirmOrderDto`, and `/pay` is not a `@CodeRoute()` yet. Until V9 writes the plan into the snapshot and redeems on `PAID`, a code there would take money off and spend no use, so the whitelist refuses it. **V9: drop the omit, make the route `@CodeRoute()`, pass the code to `checkedOrder` (its last argument) and add the route to the inventory test.**
- V3 leaves `expectedRemainderMinor` to V5: it guards tenders, and until they exist the fingerprint covers everything a code changes.
- V6 departs from §2.4 step 2's "deterministic key": each attempt stores under its own `Document` id. With one key, a desk `prepare` and the worker running together let the loser overwrite the winner's file after the winner committed, so the customer would hold a PDF whose code doesn't work and the row's `sha256` would be stale. Now the loser's update matches nothing, its `Document` row rolls back and its file is removed. A crash leaves a file with a never-valid code and no row, which nothing serves or sweeps.
- V7 adds `PassUse.clientRequestId` (migration `20261031210000_pass_use_replay`, ERD Choice 112): §7 gives `draw` and `adjust` a `clientRequestId` but §6 has nowhere to keep it, and a free-time pass posts nothing. PV1 said V0 owns the schema; this column is the one thing it missed. Its CSV and restore paths are unaffected: the table is `inCopy` by whole rows.
- V7 widens `products-public-surface` to `holdings/holdings.dto`, `holdings/holdings.enum` and `vouchers/voucher-spend`: `ProductSaleDto` is §7's and embeds the holding DTOs.
- V7 adds `TENDERS_CHANGED` to `ErrorCodeEnum` for a stale `expectedUses`; V5 uses the same code. The web gains copy for `PRODUCT_NOT_ON_SALE`, `PASS_NOT_APPLICABLE`, `PASS_USE_NEEDS_BOOKING`, `HOLDING_VOID`, `TENDERS_CHANGED`, and `auditLog.action.ProductSale.*`, `.Pass.*`. The screens are W4's.

- V5: the checkout's `CheckoutPassDto` serves as §7's `PassCoverageDto` too. Its `courts` name `resourceId`, because a price check has no booking; V7's desk `PassOfferDto` names `bookingId`. Two schemas, for §7's "`bookingId | resourceId`".
- V5 adds two fields §7 does not list: `CheckoutPassDto.reservedUses` and `BookingPriceDto.voucher.reservedMinor`. §13.3's "Část je právě rezervovaná v rozpracované platbě." (drawn on G-V8) has nothing to read otherwise. W3 shows it when above 0.
- V5: `expectedRemainderMinor` is required with a discount code too, as §7 says, so V3's fixture sends it. `PayOrderDto` also omits `voucherCode`, `pass` and `expectedRemainderMinor` until V9, for V3's reason: until the reservation columns are written, a tender there would take money off and spend nothing.
- V11 (G-V14): subject and body follow the drawing, as decided. The second sentence goes when the product isn't on sale (`isOnSale`) and names only "v účtu" or "na recepci" when it is sold in one place, as the G-V14 note proposed. The drawn button links to `/passes`: W2 must use that route or change `PASSES_PATH` in `membership-mail.source.ts`.
- V11: the customer's blocker line (`account.data.blocker.pass`) has no frame of its own; it uses the blocker notice as drawn in G-D1, with the same sentence shape as credit. Added in web in this commit because `BlockerText` otherwise fell through to the debt sentence with 0 Kč.
- V8 adds to `CancellationPreviewDto` a `refundSplit` that §7 lists only as "`refundSplit.voucherMinor`" on previews that have one: G-V11's "The customer's cancel, voucher and card" draws the split for the customer, and nothing else could say it.
- V8 adds `StaffCancelPreviewDto.refundIfWaivedMinor`, not in §7. `CancelDialog` computes `waived ? settled : refundMinor`, which on a pass-covered booking would show the pass's value as money going back. **W4: use this field; with a waiver the uses shown are `passUsesReturned + passUsesKept`.**
- V8 adds `ProductsTenders.standingOn` and `usesAfterMove`, `PassUsesService.read`, and two exported types, beyond §8.1's list. `src/booking/cancellation/ended-tenders.ts` joins `reception-calendar-pure`'s allowed targets, and the rule's comment says so.

- V9 departs from V3's note in name only: `@GatewayCodeRoute()` is `ManualTenantTransaction`, `NoBodyLog` and the counting interceptor. The inventory test now lists `POST /bookings/orders/{orderId}/pay`; `codes/code-route` stays the one file `products-public-surface` admits for it.
- V9 widens `Payment.checkoutSnapshot` as M7 asks: `pass` (`passId`, `allowanceId`, `usesNeeded`, per-court uses and cover), `voucher` (`voucherId`, `amountMinor`), `discountCodeId`. §4.1's shape had no `allowanceId` or `usesNeeded`; the reservation and the comparison at `PAID` need them. `snapshotOf` reads a snapshot written before this task as having none of the three. No code and no last four.
- V9 adds `allowanceId` to `PassOffer` (internal, in no DTO), for `Payment.reservedAllowanceId`.
- V9: `POST /me/product-orders` takes no `credit` yet, `redirectUrl` is always set and `fulfilled` always false: V14's Files name them. `ProductOrderStartDto` already has §7's nullable shape, so V14 changes no contract there.
- V14: `GET /me/products` moved from `MyHoldingsController` to `src/payments/products/`, because what credit may draw is the deposit's question and products may not reach booking. Same path, tag `Payments`, response `MyShopProductDto` (`ShopProductDto` plus `creditDrawMinor`, `gatewayOffered`), which §7 doesn't have: the client needs them to send the figure and to know whether a gateway tile exists. `GET /reception/products` keeps `ShopProductDto`. `HoldingsService.getShop` now takes the profile and keeps only the company gate.
- V14: the plan's test "a void returns credit money to credit (E17 with credit)" needs V10; see the task report for whether it is in.
- V10: that test is in, `test/payments/product-credit.e2e-spec.ts` "a void": whole by credit, part credit and part gateway, after a use, and asked to credit. `RefundsService` needed no change for it: `tenderRefund`'s credit row answers.

- V10 adds three routes §7 does not list: `GET /reception/{passes,vouchers,memberships}/:id/void/preview` (`?amountMinor=` on a membership), answering `{ refundableMinor, refundSplit }`, same permission and same refusals as the void. G-V9 draws "Vrátí se 1 575 Kč", "1 575 Kč hotově" and "Nejvýš 1 990 Kč" with every figure from the server, and no DTO carried them. Read-only, so no `AUDITED_WRITES` line.
- V10 adds `HoldingPassDto.refundable` (decided after DV4), which also reaches `/me/holdings`, the DTO being shared; no customer copy reads it. It says nothing of uses on unplayed bookings, so "Vrátit a zrušit" stays visible and the dialog shows `PASS_HAS_UPCOMING_USES` with the bookings. A voucher and a membership have no flag: imported ones refuse in the dialog, as G-V9's first version drew.
- V10 departs from the plain reading of §8.4's manual-refund line: `POST /payments/:id/refunds` stays open on a voided holding's payment up to what the order reads overpaid, because that route is the only re-issue of a failed gateway refund ("Vrátit znovu"). Above that it is 409 `HOLDING_NOT_REFUNDABLE`, so a void's kept uses or a membership's kept amount can't follow.
- V10 widens `products-public-surface` by `holdings/holding-voids.service`. New `ErrorCode`s beyond §7: `PASS_HAS_UPCOMING_USES`. Copy for it says "zrušte je nebo z nich vraťte vstupy", not "přesuňte": a move re-draws the same pass, so the booking would still stand on it. `void-holding` joins the pg suite for its parallel double tap.
- V13 departs from §12 in small ways. The archived product with a sale and test-customer's expired pass are one row, "Squash 5×", with three played courts, so the expired pass really covers Squash and "not offered" is a real test. The free-hours pass is 4 half hours with 2 left: `issueMembership` divides 120 free minutes by Squash's `minMinutes` 30, and §12's "2 uses" reads as what remains. Added beyond §12: Eva's Squash 10× with a future court, for the refusal V10 asked for; a desk profile Monika Vrbová for JARO20's uses.
- W1, strict: the fifth tab, "Kredit", is drawn and waits for CW4. Four tabs until then.
- W1, strict: the phone frames draw no page title and put "Produkty" in the bar. The bar keeps the centre's name and the list keeps the h1 below it, as every staff screen does; on the editor view the h1 and the tabs go, as drawn.
- W1, strict: at phone width a code's "Platí do" and "Limit použití" stack: at 375 px beside each other, "Bez omezení" with the calendar icon truncates. D1, D2, D3, D5 ship here as designed. D1 has no field for a range; D2 "Nová permanentka" is the dialog; D3 no placeholder example; D5 no "vlastní".
- W1, strict: "Rezervace" stands first in the sport's editor, as G-V12 draws no order against the courts; a sport with its switch off shows it alone.
- W4, strict (decided): G-V9 draws no frame for `PASS_HAS_UPCOMING_USES`. The void dialog shows it as a refusal with no submit, listing those bookings as links to their panel. The message says to cancel them or give the uses back, not to move them, because a move draws from the same pass.
- W4, strict (decided): G-V9 draws no row menu without the Refund permission. "Vrátit a zrušit" stays in the menu for reception and its dialog refuses with no submit and no preview read, the refund pattern of G-P3, so the permission reads the same everywhere. It is hidden on `refundable: false` and `fromMembership`.
- W4, strict: "Vrátit vstupy" leaves out "Zbude zaplatit" (G-V11), and the cancel frame's "Zaplaceno kartou 50 Kč" goes too: `BookingPassUseDto` has no value and `settledMinor` holds the pass's, so no figure for it can come from the server. The panel reads the new "Zbývá zaplatit" right after. With a pass on the booking the panel and the dialogs show no "Zaplaceno" row.
- W4, strict: the panel's history has no "Potvrzeno · permanentka, 2 vstupy" (G-V11): `BookingHistoryDetailsDto` names no pass. "Skončené" reads "Vráceno" without G-V9's date: the holdings carry no void date.
- W4, strict: G-V10's "zbývá 800 Kč" beside "K dispozici 150 Kč. Část je…" needs two figures, and `CodeCheckDto` has one, already less what a live payment holds. The row and the cap show that one; the sentence appears when the recording answers 400 `PAYMENT_AMOUNT_MISMATCH` with a lower figure.
- W4, strict: a tile per pass and booking, where G-V10 draws one per booking: a booking with two applicable passes offers both, since `pass-options` answers a list.
- W4, strict: a membership that would follow a running one reads "Naváže na členství do {date} · 12 měsíců" where G-V9 draws its dates: `GET /reception/products` names no customer and reads as bought today (V4), and the client works out no dates. The saved state has the true dates.
- W4, strict: "Upravit vstupy" stops the step at what was granted, so "Zbude" never reads 3 z 2. The api has no such cap.
- W4, strict: the move to a cheaper time paid by voucher keeps G-R20's rows and the refund card under them; only a booking on a pass takes G-V11's shorter list.

### Tradeoffs

- W2: api additions beyond the two the brief named, because strict frames need figures only the server has: `MyPaymentDto.productKind`, `.membership`, `.creditDrawMinor` (G-V7's voucher line, a membership's dates, part by credit) and `GET /me/products/at-desk` (G-V6 desk-only rows; `/me/products` stays what can be bought online). Membership mail's `PASSES_PATH` is now `/credit/passes`, the design's route.
- W2: `useCheckoutMethod`, `useMethodOptions`, `CheckoutTitle`, `TermsConsent`, `Checkout.styles` moved to `components/payment/`: features may not import each other. `ProductCreditTile` stays separate from `CreditTile`: this one always shows "Použije" and reads no quote.
- W2: a new checkout page mints a new `clientRequestId`, including a reload; the id is kept within the page. A reload and a second tap are a second purchase, which is what a customer who reloads means.

- V4: §15 case 8's readers needed no change. `MyOrdersService.toDto` answers 404 for an order with no booking, `/me/bookings` and `CustomerBookingsReader` read bookings, and debt reads entries, of which an unfulfilled order has none. `fulfilment.e2e-spec` pins them. `exportBookingData` lists a product order's lines, which is correct: it is the person's data.
- V4: `/booking/*` reads one more query per call for a signed-in customer (`membershipHorizons`, plus `mergedProfileIds`). A guest pays nothing.

- V0 widens the `GroupJoinRule` enum in the four DTO enums that share its schema name, because their exhaustive maps do not compile otherwise, and re-dumps `openapi.json` (`membership`, `voucher` on `Tender`). `web` compiles unchanged. `CREATABLE_JOIN_RULES` is untouched, so no route can create such a group yet. The label `customerGroups.joinRule.membership` is V2's and W1's.
- V0: `tenderPosting` throws on `voucher`, as it does on `credit`, until V5 gives it its posting.
- V1: `product-postings` joins the pg suite, so its races and past-zero checks run for real; on PGlite those three race tests skip, through `onPg`, as `number-series` does.
- V2: `GET /products` and `GET /discount-codes` have no cap or paging, as §7 specifies. A centre's catalogue is small and each row is made by hand.

- V3: `/codes/check` answers from the voucher's balance, not `voucherAvailable`, which V5 adds with the reservations. V5 swaps it inside `CodeGate.resolve`, with the assertion Review Focus 3 asks for.
- V3: `VOUCHER_NOT_READY` and the reason `not_ready` exist, as §7 asks, but the gate can't reach them: a voucher before `prepare` has no hash, so no code can find it, and it reads as wrong (§14). G-V8's and G-V10's frames for it won't occur at the field. Nobody needs to act unless V6 finds a state that does reach them.
- V3: pruning `CodeAttempt` is `ProductsWorkTask`'s (§8.5), so V6 owns it and its test. Rows stay until then; the read looks back only 20 minutes.
- V6: the PDF layout was checked by text extraction and by positions read from the content stream (pill and code centred on the page, one page, watermark), not by eye: this host has no PDF rasteriser and headless Chrome wouldn't render one. W2 or QE should look at one printed voucher.
- V7: `ReceptionBookingDto.passUse` is V5's field and isn't here, so the panel's answer after `POST` and `DELETE /pass` shows the money and the status, not the pass row, until V5 lands.
- V7: the pass routes take no `expectedVersion`: §7 has none, the order's lock serialises them, and `syncPaid` guards the booking's version.

- V5: a prepay customer can now hold whenever the activity takes vouchers, and leaves that hold if they have no code. It costs a hold's minutes, and §4.1 asks for it because a voucher cannot be known at hold time.
- V11: `product_code_attempt` doesn't move on a merge. Attempts are pruned within the hour and block per address as well, so a duplicate's few minutes of history aren't worth a step; an erasure still reaches them through the merged ids.
- V8: every panel and `/me/bookings/:id` read two more queries for the pass (`standingOn`). Lists are untouched, since previews belong to one booking.
- V8: `reapply` always reverses and redraws, so a move writes two `PassUse` rows and two postings even with nothing changed, as §5 says ("any cause counts"). An audit trail reader sees `return` then `booking`.

- V9: an activity's `pass` switch turned off while a payment is in flight reads as a shortfall at `PAID`: the booking is not confirmed and the whole gateway amount goes back, since `applies` is `apply`'s own check. Safe and rare. A voucher has no such recheck: its switch is read only at the start.
- V9: a membership whose group gained an open-ended row between the start and `PAID` fails `fulfil` on the overlap constraint, so the money's transaction rolls back and reconcile retries it, loudly, until staff end that row. `createOrder` refuses it at the start; only staff can open that window, of minutes.
- V9: an online voucher waits for `products-work` (every 5 minutes), as §8.5 has it; only the desk calls `prepare` straight after the commit. Holdings read `preparing` until then.
- V9: while a payment is live, `GET /bookings/orders/:id`'s `price` is the stored draft with its total, and `pendingPayment` names only `creditDrawMinor`. No figures were added for the pass or the voucher, because the resume screen shows no amount today. If W3 wants one, `GET /me/payments/:id` has what the gateway takes.
- V14: the whole purchase had no idempotency key at first; the follow-up in Design decisions adds it. A merge racing a start that draws can't deadlock (same order); no test plants it.
- V14: the first version sent no mail for a purchase whole by credit; the follow-up in Design decisions reverses that.
- V14: the whole purchase has no idempotency key (§7's body has none, and this card doesn't add one): a double tap with credit for two buys two passes, where the gateway path stops at `PAYMENT_IN_PROGRESS`. W2 disables the button while the request runs. A merge or erasure racing a start that draws can still deadlock and answer 500 once; rare, and the gateway path had the same exposure.
- V14: a purchase whole by credit sends no mail at all: `receiptMailWanted` is false for credit, and unlike a booking no confirmation goes out either. The return page and "Moje platby" hold the receipt; the customer has just tapped it. A partly credit purchase mails the receipt of the gateway payment only.
- V13: JARO20's 49 redemptions stand on 49 orders with no line, no booking and no money (`ab6e…`, Monika Vrbová), since a redemption needs an order and 49 March bookings would fill a calendar. They read nowhere but the code's count.
- V13: the seeded voucher's code is fixed, so it has no PDF: the download answers 404, as for an imported one. A real one comes from buying.
- W4: a sale's change comes from `POST /reception/payments/preview`, which reads only the sums, with the product's id standing in for the due part that does not exist yet. No sale preview route exists. If that route ever reads its due parts, the sale needs its own.
- W4: the voucher tile drops an untouched "Hotově" when picked, so the code field stands alone as G-V10 draws it; a voucher holding less than the sum picks "Hotově" back. Anything typed in cash keeps it.

### Open questions

- W3, for the owner: a customer who must prepay, with a pass on offer and nothing chosen, sees the tile and a sleeping button with no line saying why. G-V8 draws the note only for "voucher only". A tap on the tile wakes it.
- W3, for QE: Sever's frames are covered by component tests only: the seed sells no voucher there and the shop is desk only.

- V4, for V7, V9 and W2: `PRODUCT_NOT_ON_SALE` has no cs or en copy in `web/` yet (`errors.*`), because no route answers it until V7 and V9. Whichever web task first shows a sale adds it.

- G-V14, for V11: "Prodloužit ho můžete v účtu nebo na recepci" is untrue when the product has been archived, or is no longer sold in that place (§2.3: an archived product's membership runs out). The copy is binding, so it is drawn as written. Proposed: the second sentence is left out when the product is off sale, and names only the place it is sold in otherwise.
- G-V12, for V2 and W1: §2.1 says a non-bookable activity has no resources, but no error is named for turning "Rezervuje se" off while the activity has courts. Not drawn, to avoid inventing behaviour. Proposed: 409 with the field's X tooltip, "Nejdřív odeberte kurty."
- G-V8, for V3 and W3: `CodeCheckDto` tells the kind, so W3 can refuse a second code of the same kind client-side. If V3's `/booking/price` sees two of a kind it never arrives, since the body has one field per kind. Nothing needed unless V3 reads it otherwise.
- G-V11, for V8 and W4: G-P3 refuses a cancel without the Refund permission when money is due back. With a pass and fee 0, `walkRefund` is 0 and no money moves. Drawn as not refusing; V8 should confirm the permission check reads `walkRefund`, not the settled sum.
- G-V9, for V10: the card's void needs to know whether a holding is refundable before showing "Vrátit a zrušit" only if we want to hide it. `HoldingPassDto` has no such flag, so it is drawn as a refusal in the dialog (HOLDING_NOT_REFUNDABLE) for an imported or empty one. The free-time pass is hidden using `fromMembership`.
- Not in DV1–DV4: "Platby dne" and the payment drawer's new `voucher` method (`DailyPaymentsDto.byMethod`, §2.4). It reads as another row of G-P5 with the name "Poukaz", outside the drawer and "online". No plan task names the web change; W4 or the orchestrator should pick it up.
- V2, for V4: nothing stops archiving a customer group or an activity that a live product names (a restore checks, an archive does not). Proposed: the sale refuses with `PRODUCT_NOT_ON_SALE`, rather than blocking the archive.
- V6, for the owner or the lawyer: a desk download of a voucher whose buyer was erased writes no `document_download`, because that log's rows must name a customer and the link is gone (§9.1). The same goes for any voucher with no purchaser. Everything else is logged. Proposed: accept it, or add `GiftVoucher.changed`-style audit if a printed code must always leave a trace.
- V7, for V8: a voucher-paid booking's cancel still meets `tenderRefund`'s refusing row, until V8 gives it. The panel reads fine (asserted); a refund on it refuses.
- V5, for W3: `web/src/utils/mustPrepay.ts` and `useCheckoutCards` read `remainderMethods.length === 0` as "cannot finish"; they must also read `checkout.passOffers` and `voucherAccepted`, or the page refuses what the api now allows. `none` is a new `RemainderMethod`. `errors.DISCOUNT_NOT_WITH_PASS` has no web copy yet.
- V5, for V9: `VoucherSpendService.spend` and `coverage` read availability less live reservations, and the paying payment is itself live until it is marked paid. At `PAID`, exclude its own reservation or mark it first, or a voucher reserved in full reads as empty and the money goes back as `too_late`. `CheckoutTendersService.apply` takes the plan as fields, so a snapshot can feed it.
- V5, for V8: a pass-covered or voucher-paid booking can be cancelled now, and until V8 lands its refund walk refuses (`tenderRefund`'s `voucher` row) or reads the pass's money as settled. V8 closes it; nobody can reach it in the UI before W3.
- V11, for the owner: the design says the reminder honours "Konec studentského statusu a členství", but that switch was never built (notifications plan D2 left it out; only `CustomerProfile.reminderEmails` exists, labelled for booking reminders, and the student status mail reads no setting). V11 reads `reminderEmails`, so someone who turned off booking reminders also gets no membership reminder. Building the drawn second switch needs a column, a DTO field and a web row; it was not done here.
- V11, for web: `AnonymiseCustomerDialog` sends only `acceptDebt`, so a customer with a pass of value (as with credit, already) answers 409 and the error copy names only bookings and fees. The api takes `acceptPass` and `acceptCredit`, and the preview has `passMinor` and `creditMinor`; no task owns the dialog's half.

- V9, follow-up, not caused here: `test/pg/online-credit-concurrency` "two parallel checkouts on one balance" fails on a plain 409 from a parallel `hold()`, reproducibly, also on `5f611138` without this task's commit. For QE's pg run.
- V9, for V13: seed products with `soldOnline`; the shop reads empty at sever (no gateway), and at jih only once its company and series are seeded, which T9 does.
- V8, for V10 and the independent review: a free cancel or a move of a booking standing on a **voided** pass posts the reversal and a `return` row onto a voided pass, so the use's value sits on an account nobody can spend or void again (§8.4 refunds the balance at void time and sets the uses to 0). It is recorded, not lost, and the ledger balances. A void could refuse while a future booking stands on the pass, or refund what comes back later; §8.4 says neither, so V8 didn't choose.
- V8, for the owner: a late cancel of a pass-covered booking is a strike like any other (BKG-7, §5: "Fee and strike stay as they are"). On the evidence run the second one blocked test-customer's next online booking with `BOOKING_BLOCKED_LIMIT`. Correct per the design; worth knowing, since the customer loses a use too.

- W4, for the owner or V8's follow-up: "Zbude zaplatit" after "Vrátit vstupy" needs a figure from the server, say `passUse.valueMinor` or a return preview. Same for "Zaplaceno kartou" on a cancel with a pass. Proposed: add `coveredMinor` to `BookingPassUseDto`.
- W4: `StaffCancelPreviewDto` has no split for a waived fee. With "Na kredit" and a waiver the line reads the whole sum to credit, though voucher money would go back on its voucher. Seen only with a waiver on a part-voucher booking. Proposed: `refundSplitIfWaived`.
- V10, for W4: `refundSplit` has no credit row: what its three figures leave of the amount goes to credit, V8's rule. `PASS_HAS_UPCOMING_USES.details` are booking ids; the frame for that refusal isn't drawn (G-V9 has no such state), so it needs a line or a redraw.

- V13, for W1: `customerGroups.joinCaption.membership` has no copy in cs or en; the seeded Členové row now shows the raw key under "Členstvím" on "Skupiny zákazníků". The spec asserts only /^Členstvím/ until it has one.
- V13, for W2: `HoldingVoucherDto` has no flag for "has a PDF", so a usable voucher with none (seeded or imported) offers a download that answers 404.
- V13, for W2 and QE: test-customer-trusted is blocked by T9's 400 Kč debt, so "renew a membership" needs that paid first (409 `BOOKING_BLOCKED`); test-customer answers `GROUP_MEMBERSHIP_OVERLAP`.
- V13, for QE: test-customer has 1 strike of 2, so one late cancel blocks online booking until a reseed.
