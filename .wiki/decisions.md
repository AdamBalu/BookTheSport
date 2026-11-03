# Decisions (ADRs)

Architecture decision records for BookTheSport. **Append-only**: an existing ADR is never edited — it is superseded by a new ADR that references the old one by ID. Entries land only via `/wiki-sync`.

ADR-0032–ADR-0036 (Keycloak writes for centre hosts, suspended centre, single-centre snapshots, the `staff` realm role, catalogue changes) moved to the archive on 2026-10-31. ADR-0024–ADR-0031 (centre palette, documents, font pairs, Keycloak look, audit log, maps, platform console, platform database client) moved to the archive on 2026-10-31. ADR-0001–ADR-0023 (stack lock, base design, staff authorisation, tenant isolation, money ledger, XC-26 mechanics, import readiness, profile claims, centre from the request address, tenant transactions and roles, design values before first paint, rate limits; `HOST`, error envelope, the `e2e/` workspace, declarative access, staff 2FA and invitations, identity rows through a SECURITY DEFINER function, two-step sign-up, the sign-in dev stack, manual tenant transactions, per-resource page names, invitations across centres) are in force and live verbatim in [decisions-archive.md](decisions-archive.md).

ADR-0037–ADR-0071 (centre-local configuration through the sever reception test user) moved verbatim to [decisions-archive-2.md](decisions-archive-2.md) on 2026-10-31. ADR-0072–ADR-0090 (check-in, notifications, centre administration, benefit cards, customer data: the five cards this sync closed) landed in [decisions-archive-3.md](decisions-archive-3.md) to keep this file under 300 lines. ADR-0091–ADR-0111 (ledger, gateway, credit, passes: cards now Done) moved verbatim to the same file on 2026-11-02. ADR-0112–ADR-0131 (the import's founding decisions, checks by risk, the hold grace period, hover summaries, the money corrections of 2026-11-01) moved verbatim to [decisions-archive-4.md](decisions-archive-4.md) on 2026-11-03. All are in force unless a later ADR supersedes them by id.

## ADR-0132 — A preset names the sport, never the activity

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** `Activity.sportPreset` is a nullable native enum, null meaning custom; `Activity.name` stays the one display name and is free to rename. A preset's racket flag lives in `SPORT_PRESETS` in `api/src/catalogue/presets/sport-presets.ts`, which is pure, public to the rest of the api through `catalogue-public-surface`, and bound by `catalogue-presets-pure`. `Activity.customRacket` is for a custom sport only, CHECK-bound to it. Icons are our own drawings in the repo's outline set. Implements RES-9.
- **Why:** everything reads `name`, and one flag per preset. *Rejected:* a preset table; a racket column per row; a derived display name; third-party icon sets.

## ADR-0133 — A named surface sits beside `other`

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** `Resource.surfaceName` is a label, CHECK-bound to `surface = other`. Pricing, filters and availability keep reading the enum, and group labels stay "Jiný". Implements RES-10.
- **Why:** `surfaceFilter` and `appliesSurface` need no change. *Rejected:* per-centre surfaces. *Accepted limit:* a price list cannot tell two named surfaces apart.

## ADR-0134 — Old names match once, exactly, and are never rewritten

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** One data migration matches a normalised name to an alias, over a frozen alias list. The TypeScript matcher `matchSportPreset` adds `doubtful`, for the import report only. Doubtful and custom both store null, and no one is asked to confirm.
- **Why:** a wrong guess is worse than a generic icon. *Rejected:* lazy matching; fuzzy matching in the migration; an admin confirmation step.

## ADR-0135 — The rally follows `offers.racketSport`

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** Computed in the one offers statement and delivered by the boot script (ADR-0011): a bookable, live racket-sport activity with a live court. `useLoaderVariant` is the one reader; no centre known means dots. Centre modules narrows that one condition.
- **Why:** no request before first paint. *Rejected:* a client query of activities.

## ADR-0136 — Import adopts by name only, and writes derived values under internal keys

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** A preset never merges rows; `SPORT_ALSO_LIVE` warns instead. `_sport_preset` and `_surface` stay out of the checksum. An unknown surface moves as a named `other` instead of blocking. Extends ADR-0112.
- **Why:** merging by guess is the expensive mistake, and a richer alias table must not make an old row read as changed.

## ADR-0137 — A price read answers "no price"; a write refuses

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** Owner. `POST /booking/price`, `/pricing/quotes` and `/pricing/desk-quotes` answer a time without a price with 200 `{ priced: false, reason, date, minute }`. Every write (hold, confirm, desk create, move) keeps 409 `PRICE_UNAVAILABLE`. `PricingQuoteService.orUnpriced` is the only bridge, and a write must not call it. Supersedes what pricing design §4, §5 and the customer-booking design say about a 409 on a preview; those texts are not edited. The move preview still answers 409 (open-questions.md).
- **Why:** asking what a time costs has a valid answer of none, yet the browser showed a red 409 and the api logged a warning for each click.

## ADR-0138 — A button without an accent fill carries `control-edge`

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** Owner. `.btn.secondary` and `.btn.danger` take a 1 px inset `control-edge` (`#7E8C99` light, `#7C8B99` dark, at least 3:1 on every surface) in place of a canvas fill on a card. A disabled filled button takes the edge on `control-disabled` with `text-muted` words; a refused danger button and a stepper at its limit share that look. The accent fill and text buttons are unchanged. Values live in `docs/design-language.md` and `web/src/app/tokens.ts`.
- **Why:** canvas against surface is 1.06:1, so these buttons barely showed in either theme. One token replaces the screen-by-screen fixes. Select triggers, chips, inputs and segmented controls were not audited (open-questions.md).

## ADR-0139 — The import tool's admissions across boundaries are named

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** The new depcruise rule `customer-data-surface-from-import` lets the tool read `customer-data/config` for `ANONYMISED_NAME` and the anonymised number's shape, and nothing more. `sales-public-surface` also admits `billing/number-pattern`, beyond the plan's P14. `pricing-public-surface` and `booking-public-surface` admit `price-list.rules` and `booking-rules.validate`, as P14 says. Extends ADR-0112.
- **Why:** the import must refuse what the app would refuse, by the app's own rules, and a boundary without its rule is not decided.

## ADR-0140 — Tombstones survive a restore, and an e-mail alone proves nobody erased

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** A restore carries `import_tombstone` rows written after the snapshot (`carryTombstones`), amending data migration design §10.3. A hash is taken only of a `customer_profile` ref. `import_staging.row.subject_id` lets one erasure take the person's rows in every batch, and `bts_app` also gets `SELECT (id, source_id)` on `import_batch`, amending P4. A tombstone by e-mail alone isn't proof: a row with a live ref loads without the e-mail (`ERASED_EMAIL_DROPPED`), and a new id with open money blocks (`ERASED_EMAIL_OPEN_MONEY`). Refines ADR-0118 and ADR-0113.
- **Why:** an erased person must not return through a restore, and a relative sharing a mailbox must not disappear in silence.

## ADR-0141 — Under RLS, an enum comparison is never an index condition

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** A tenant table's index key holds no enum column when a query filters by it. `import_external_ref (centre_id, entity_type, entity_id)` is replaced by `(centre_id, entity_id)`. Staging gains indexes for the erasure's reads.
- **Why:** the policy runs first and `enum_eq` isn't leakproof. On real PostgreSQL as `bts_app` with 500 000 refs it was a 67 ms seq scan per read, and 0.14 ms with the new key. PGlite's superuser cannot show this.

## ADR-0142 — Going live survives a restore

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** A restore into an existing centre that went live keeps its `payment_gateway_account` rows as they are now, and walks test money again (`TestMoneyWalk`, the single walk) when the restored rows are all from before the switch. A failed walk fails the job and blocks reactivation. Real money since the snapshot is warned of, kept in `pre_restore`, and counted in `leftBehind`. An import `revert` keeps refusing behind the switch, `GATEWAY_WENT_LIVE`. Refines ADR-0126 and ADR-0034.
- **Why:** one-way, without stranding a real recovery. The switch never runs twice, so a restore must do what it would have done.

## ADR-0143 — A restore does not change who may get in

- **Date:** 2026-11-02
- **Status:** Accepted
- **Decision:** Support grants stay as they are now; a live grant only the archive holds returns revoked. Staff in both the centre and the snapshot keep their role, permissions and deactivation. A revoked tablet stays revoked. Staff or tablets added since go with the snapshot. What was carried is audited. Extends ADR-0034, XC-20.
- **Why:** access is not data to rewind. Someone whose access was withdrawn could otherwise undo that through a restore.

## ADR-0144 — A centre's modules are eight flags on its row

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Eight `boolean NOT NULL DEFAULT true` columns on `centre`, written only from the platform console (`GET /platform/centres/:centreId/modules`, `PUT …/:module`), read by `CentreResolver`, cached with the centre for 60 s, and delivered in the boot script (ADR-0011). Centre modules design §18 ADR-A; implements MOD-1, MOD-2.
- **Why:** no extra query, no RLS exception, no backfill, and a pricing tier can write them later. *Rejected:* a 1:1 table, a row per module, an enum array.

## ADR-0145 — One guard, one tag on every route

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** `CentreModuleGuard` is the fifth global guard, after `AccessGuard`; every route carries `Needs.core`, `Needs.all(…)` or `Needs.any(…)`. A refused route answers 404 `MODULE_OFF`, public routes included, and nothing bypasses it. A data-driven sweep over the route inventory checks every tag, and an untagged route fails a spec. Design §18 ADR-B; implements MOD-3; extends ADR-0016.
- **Why:** deny by default in its own shape, and a new route can't forget. *Rejected:* checks in services alone; 403, 409 or 503.

## ADR-0146 — Off hides and refuses; it never writes

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Switching off refuses with `MODULE_LIVE`, naming each live item and its count as each domain's own reader sees it; nothing cascades. Off reads through effective values (`effectiveCheckInMode`, `effectivePaymentMethods`, the effective `bookable`) and leaves every stored setting, so switching on restores everything. Design §18 ADR-C; implements MOD-4.
- **Why:** restore by construction. *Rejected:* a cascade; hiding with money still live.

## ADR-0147 — Money, retention and erasure never ask the module set

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** `payments-work`, `credit-expiry`, the anonymise and erasure jobs, the data copy and the Comgate push run whatever is off; only reminders stop. Design §18 ADR-D; implements MOD-5.
- **Why:** those duties don't end when a screen does.

## ADR-0148 — Entry with no booking is a scan of a per-customer code, at the desk

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** `CustomerProfile.entryToken`, shown by `POST /me/entry-code`. One thing to take is taken at once, with a same-day undo; anything else asks, with a dropdown. A membership records attendance and draws nothing. An entry is an `Attendance` with `bookingId` null. Not at a tablet. A single entry is a 1× pass, no new entity. A second entry the same day needs `EntryTakeDto.allowSecond`, else 409 `CONFLICT` with the last entry's time. Design §18 ADR-E; implements CHK-5 and the PAS-2 amendment.
- **Why:** the owner's flow, and a screenshot of a code must not move money unattended. *Rejected:* a code per pass, an anonymous ticket, a kiosk.

## ADR-0149 — An import says what a module set does to it

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** `check` blocks `MODULE_OFF_LIVE` and warns `MODULE_OFF_HISTORY`, `MODULE_OFF_CONFIG`; the set is stamped on the check, and a change since refuses `commit` with `MODULES_CHANGED`, compared as sets. `golive`'s gate adds `MODULE_OFF_LIVE` through `everyModuleLiveOf`, and counts `ACTIVITY_WITHOUT_PRICES` as none with Rezervace off. Design §18 ADR-F; amends data migration design §8.6; extends ADR-0112.
- **Why:** the CLI runs under no guard, and a silent load would hide money.

## ADR-0150 — Off waits for money that can still come back

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Refines ADR-0146 after the review. A module is not switched off while money or value can still come back into it: a booking that can still be cancelled (`stillCancellableWhere`: confirmed or a live hold, not started, not imported history) counts as `refund_to_credit` when its policy or its money (credit, imported, a voucher that can't take it back) refunds to credit, and as `live_vouchers` / `live_passes` for what it would put back on one still alive. A gateway payment still protected counts as `live_payments` for the module whose kind its order sells. A credit-bound refund that still arrives once Kredit is off lands on the customer's credit account (`BACK_TO_CREDIT`); the console shows "Vypnuto, ale", and switching on gives it back. A block stays with Rezervace off and then names the online sale (`useBlockCopy`).
- **Why:** a refusal would strand a cancellation over a switch the customer never saw, and money must never land nowhere.

## ADR-0151 — One order is one card

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Owner, 2026-11-02. "Moje rezervace" shows one card per order, not one per court; a multi-court card opens `/bookings/order/:orderId` (`MY_ORDER_ROUTE`), where each court keeps its own code, cancel and state, and there is no cancel of a whole order. `GET /me/orders` pages by order so no order splits across pages; `GET /me/bookings` stays per booking for the wallet's debts, and `/bookings/:id` still works. An order has one booker, and the siblings rely on it. Supersedes the per-court cards of customer-booking design §18.6 and §18.8 (G42, G43 redrawn, G44 new); the design text is not edited.
- **Why:** the customer ordered one thing.

## ADR-0152 — A restore keeps what was decided about a customer

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** A customer in both the centre and the snapshot keeps their current block, `reminder_emails`, `trustedPayLater` and `bookingLimitLiftedAt`, either way (`carryCustomerDecisions`). Only rows with `updatedBy` set count, so an import's block goes with the import. Erased customers are left to the re-apply. A block author the snapshot doesn't hold returns deactivated, an exception to ADR-0143. A watch removed since the snapshot stays removed; one added since goes with the snapshot. `language` and `preferredPickMode` still rewind, as preferences. What was carried is audited. Extends ADR-0034, ADR-0143, CUS-7, NOT-1, BKG-5, BKG-7, BKG-16.
- **Why:** a decision about a person is not data to rewind, as access isn't (ADR-0143).

## ADR-0153 — An imported change posts its delta, read from the ledger

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** A repeat load of credit, a debt, a voucher, a pass or a membership posts the difference against the figure the opening wrote (Σ `opening_balance` entries, and for a pass also its uses), never what a row says it was, so a repeat or a resume posts nothing. Credit compares per `ledger_account`. It blocks (`MONEY_CHANGED_AFTER_LOAD`) when anything else stands on the holding or the account. An imported debt's due part starts at `seq` 1000 (`DEBT_SEQ_FROM`), so readers of the charge part (lowest `seq`) never take it, and a refund share on such a part reopens it. `DEBT_BOOKING_INVALID` blocks a debt on a future or another customer's booking. `RefundSplitDto.importedMinor` is a part of `creditMinor`, never beside it. A credit opening has `occurredAt = as_of` at noon UTC, as credit design §2.8 wants. Refines ADR-0115.
- **Why:** balances must reconcile after every load, and a figure in a file is no proof of what the ledger already holds.

## ADR-0154 — An imported holding ends with a void, not a refund

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Owner, 2026-11-03. `POST /reception/{passes,vouchers,memberships}/:id/void/imported`, a reason code and no note, on the void's permission. What it still holds leaves as `order_adjustment`, Dr the holding, Cr `migration_equity`: not revenue, nothing paid out. Never `opening_balance`, or the delta rule (ADR-0153) would read it as a change and post the money back. The refund route keeps answering `HOLDING_NOT_REFUNDABLE`. A voucher names no purchaser, so its void starts from "Poukazy z předchozího systému" under the customers list, `GET /reception/vouchers/imported`, filtered by the last four only (G-V15).
- **Why:** the old system took that money; this one can only stop the holding.

## ADR-0155 — Voucher code hashes are keyed; a printed code is honoured

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Every voucher code hash written from now on is HMAC-SHA-256 keyed with `VOUCHER_CODE_PEPPER`, one per deployment, set once and never changed (it would void every code hashed with it); required in stage and production. Lookup tries the keyed hash, then the old plain one; no backfill. An imported code under 6 characters blocks (`VOUCHER_CODE_SHORT`) and keeps nothing; 6 to 15 warns (`VOUCHER_CODE_WEAK`) and loads; under 8 it keeps no last four. `stage` scrubs the plain code before anything else stores it. Refines ADR-0105's voucher rules.
- **Why:** a database dump alone must not give a short code back, and reissuing printed vouchers is worse than a weak one.

## ADR-0156 — "Dluh" means past due, and every screen reads one figure

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** `MyBookingDto` and `MyBookingSummaryDto` carry `owedMinor` (`SETTLEMENT.owedByBooking`), so the bookings sum to `wallet.debtMinor`; card, detail, order and wallet all read it. A part with a later `due_at` reads "Nezaplaceno" until its date. A native played booking unpaid past due now reads "Dluh". A fee's `outstandingMinor` and `waivedMinor` come from its due parts on the ledger, so a write-off reads "Prominuto". Extends ADR-0053, ADR-0129.
- **Why:** a debt is what blocks and what the wallet totals; one number on every screen.

## ADR-0157 — A new document never takes a number already held

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** `NumberSeriesService.next` looks each number up on the unique `(centre_id, number)` index under the series' row lock and takes again on a hit. An imported stray (`F-1000` on `F-{NNN}`) warns (`DOCUMENT_NUMBER_STRAY`) and moves nothing; a `number_series.csv` year past the cutover blocks (`SERIES_YEAR_PAST_CUTOVER`). Imported documents are rendered from their first moment and never change. Extends ADR-0096.
- **Why:** the wrong way round can't be undone, and a printed number must stay unique.

## ADR-0158 — `bts_import` analyzes staging only through a definer function

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Migration `20261103100000_import_staging_analyze_function` revokes `bts_import`'s MAINTAIN on the shared staging table and adds `app_import_analyze_staging()`, SECURITY DEFINER, EXECUTE for `bts_import` only; `check` calls it. Refines ADR-0113. Performance gate G1 closed with every design §11 budget met at 500 000 bookings (measured table in design §11).
- **Why:** MAINTAIN let the import role VACUUM FULL, CLUSTER and REINDEX a table every centre's batches share.

## ADR-0159 — Tests own their data and their slots

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Owner, 2026-11-03. A test creates its own data and never relies on seed rows staying as they are, on fixed courts or times, on run order, on today's date (pick a day by its properties, not an offset), or on counts of things it didn't create. A booking fixture takes its slot from `freeSlot` (`api/test/utils/booking.utils.ts`): the asked time when free, else the next free one; an intended overlap says `exactSlot: true`. Browser specs wait on what the user sees. One full run per closing pass; only affected specs rerun. A test touched that breaks this is fixed there. Extends ADR-0121.
- **Why:** fixed and random times collided with `booking_no_overlap` and the seeded holiday, and the failures were the tests', not the product's.

## ADR-0160 — Archiving a service stops sales, never the use of what was sold

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Owner, 2026-11-03. A usable pass (uses left, in date, not voided) is drawn at the desk even when its activity or product is archived, native and imported alike. One predicate, `usedThroughBooking` in `api/src/products/passes/pass-uses.service.ts` (bookable, not archived, Rezervace on), decides for the draw, the entry take, the entry options and the holdings mapper, so `HoldingAllowanceDto.bookable` is false for an archived service and the card offers "Odečíst vstup". `screen-account-passes` gains the caption "Uplatníte na recepci." under a service not booked online (owner-sanctioned deviation).
- **Why:** the desk answered 409 `PASS_USE_NEEDS_BOOKING` for an archived bookable service, so an imported pass, whose activity lands archived, could be neither booked nor drawn.

## ADR-0161 — An erasure never loses a staged document number

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Before an import erasure deletes a person's staged rows, `app_import_keep_erased_numbers` (SECURITY DEFINER, EXECUTE for `bts_app`, migration `20261103140000_import_erasure_keeps_numbers`) keeps each of their `billing_documents` rows with only `number` and `issued_at` and the mark `_erased`; the row pass keeps it out, `scrubErased` keeps the mark, and `raiseSeries` counts it, so a series always ends above every source number. `REPORT_STALE` stays for the report only. Closes the residual accepted beside ADR-0157.
- **Why:** an erasure between `stage` and `commit` could drop the highest printed number, and the series could then print it again.

## ADR-0162 — Old-system documents are listed beside native ones

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Owner, 2026-11-03. `GET /me/billing-documents/imported` and `GET /customers/:customerId/billing-documents/imported` page the documents with neither payment nor refund (which every native one has), newest first, with the payments list's access. The web lists them after the last payment page on "Moje platby" and the card's "Platby", in the native `.py-pay` row with "z předchozího systému" (no frame exists; recorded deviation). The PDF goes through the existing download routes; no buyer is ever read.
- **Why:** an imported document was reachable only by id and in the data copy.

## ADR-0163 — One icon, one meaning

- **Date:** 2026-11-03
- **Status:** Accepted
- **Decision:** Owner, 2026-11-03. An icon names one thing across the app; a new meaning gets its own drawing in `web/src/components/icons/icons.tsx` and on the dev showcase sheet (`web/src/features/dev-showcase/ShowcaseIconSheet.tsx`), never a generic stand-in. The meaning map is `docs/design-language.md` §6. The mockup keeps the old marks until its next refresh.
- **Why:** stand-ins (a ticket for bookings, a mortarboard for groups, a payment card for benefit cards) read as something else.
