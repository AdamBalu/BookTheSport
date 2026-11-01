# Decisions (ADRs)

Architecture decision records for BookTheSport. **Append-only**: an existing ADR is never edited — it is superseded by a new ADR that references the old one by ID. Entries land only via `/wiki-sync`.

ADR-0032–ADR-0036 (Keycloak writes for centre hosts, suspended centre, single-centre snapshots, the `staff` realm role, catalogue changes) moved to the archive on 2026-10-31. ADR-0024–ADR-0031 (centre palette, documents, font pairs, Keycloak look, audit log, maps, platform console, platform database client) moved to the archive on 2026-10-31. ADR-0001–ADR-0023 (stack lock, base design, staff authorisation, tenant isolation, money ledger, XC-26 mechanics, import readiness, profile claims, centre from the request address, tenant transactions and roles, design values before first paint, rate limits; `HOST`, error envelope, the `e2e/` workspace, declarative access, staff 2FA and invitations, identity rows through a SECURITY DEFINER function, two-step sign-up, the sign-in dev stack, manual tenant transactions, per-resource page names, invitations across centres) are in force and live verbatim in [decisions-archive.md](decisions-archive.md).

ADR-0037–ADR-0071 (centre-local configuration through the sever reception test user) moved verbatim to [decisions-archive-2.md](decisions-archive-2.md) on 2026-10-31. ADR-0072–ADR-0090 (check-in, notifications, centre administration, benefit cards, customer data: the five cards this sync closed) landed in [decisions-archive-3.md](decisions-archive-3.md) to keep this file under 300 lines. All are in force unless a later ADR supersedes them by id.

## ADR-0091 — The ledger binding

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `LedgerSettlement` replaces `InterimSettlement` (ADR-0053). Order-account entries carry due part and booking, allocated once at posting. System accounts are one row per centre, unversioned; owner accounts keep ADR-0005's check. Debt = positive rows per (part, booking) past due, except an unconfirmed benefit use; `OrderDuePart.amountMinor` is the plan; `OrderStatus.settled` is unused. A cancel or no-show writes down `T − settled-after-refund`. `bts_app` append-only; restore replaces orders and ledger together. Refines ADR-0005; closes the ADR-0053 interim.
- **Why:** payments §18.5 and every recorded contract hold under moves and sibling cancels, with no hot row.

## ADR-0092 — One gateway port; Comgate first

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** PAY-1's record. `PaymentGateway` is neutral; everything Comgate-specific and everything unverified is in `src/apis/comgate/`; hosted page with `ALL` and the wallet redirect methods; no card data anywhere. A fake gateway in the test tree stands in until a merchant account exists; `COMGATE_API_URL` is fixed in production. Implements PAY-1, PAY-6, XC-13; extends ADR-0001.
- **Why:** centres keep their contract, and nothing about Comgate leaks past one directory.

## ADR-0093 — Notifications are hints

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Order: IP allow-list by env, centre from the address, merchant and secret compared in constant time, event recorded, status API, then one transaction guarded by the `Payment` status. The status response decides, including amount and test flag. A failed step answers 503; a minutely reconcile makes lost or refused pushes harmless. Implements XC-9.

## ADR-0094 — Holds and money in flight

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Starting a payment extends the hold past the gateway's own expiry; a live payment freezes the draft; holds still expire by the clock; a stored `held` is honoured even when late; otherwise the money goes back whole. Extends ADR-0052.
- **Why:** the gateway's minimum is longer than the default hold, and late money must never produce a booking nobody re-checked.

## ADR-0095 — Refund lifecycle

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** One refund per payment; never sent in a business transaction; claim, then call; `accepted` means accepted; an ambiguous result is `needs_check` and never retried; failures reverse the ledger. Reason codes; a note only on the mutable row. Implements XC-11, PAY-3; clarifies ADR-0063.
- **Why:** Comgate offers no refund idempotency or status API.

## ADR-0096 — Billing documents

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Number in the cause's transaction; a snapshot in an immutable row; a stored PDF rendered once, mail after it; a receipt holds no name; an invoice keeps its buyer through anonymisation until `retainUntil` from a per-country table; test documents outside the series. Resolves GDPR §2.7 point 3; `Document` per ADR-0025.

## ADR-0097 — Gateway secrets and the live gate

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** AES-256-GCM with AAD and a keyring from the secret store, one decrypting service, write-only API; `PAYMENTS_LIVE_ALLOWED` off until XC-23's review. Implements XC-18, XC-23.

## ADR-0098 — Dev stack: a fake Comgate

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `npm run fake:comgate`, port 8091; `COMGATE_NOTIFY_IPS` holds loopback in dev only. Extends ADR-0020.

## ADR-0099 — Credit spending is a tender

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A credit draw is a `Payment` with `Tender.credit`, posted as `credit_spend`; the receipt, parts, replay and refund walk are the existing ones. Credit money always returns to credit. Amends the ERD's `Payment` as "one sum by one tender". Refines ADR-0005 and the payments §2.4 model.
- **Why:** a second path for the same facts would drift.

## ADR-0100 — Top-ups and payouts are orders

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A top-up is an order with a `credit_top_up` line, charged only when the money arrives, charge before allocation. A payout is a `credit_payout` order with a `Refund`, reason `credit_payout`. Implements ERD Choice 4.
- **Why:** documents, daily summary and audit need nothing new.

## ADR-0101 — Reservation by a live payment

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `Payment.creditReservedMinor` counts against `creditAvailable` while the payment is live; nothing is posted until `PAID`; a shortfall returns the whole payment. Extends the hold rule (ADR-0094).
- **Why:** no exit path can forget a release.

## ADR-0102 — Credit expiry

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Off by default; one date per customer from a composite anchor (played or future booking, check-in, credit movement); the warning must be sent at least 30 days earlier for the current date; posted to `credit_breakage`; restorable once, whole, by a centre admin. Implements CRD-5; extends ADR-0057.
- **Why:** the promise on the wallet is the rule, whatever the settings do.

## ADR-0103 — Erasure does not move credit

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A positive balance blocks self-service; an admin's acceptance leaves it as an anonymous figure; the nightly job skips such a profile; expiry skips an anonymised one. Refines GDPR §2.3.1, §7.1 and payments §7.4.
- **Why:** nobody should lose money because of a data job, and money must not move silently.

## ADR-0104 — Test credit ends at the live switch

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A test-mode top-up posts real entries; going live reverses what is unspent, in the switch's transaction. Extends payments P9 and ADR-0097.
- **Why:** a test payment must never pay for a live booking.

## ADR-0105 — Products and holdings

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** One `Product` table with kinds; what a customer holds copies its terms at sale; products archive, never delete; a sale's holding is unique per order line, so fulfilment is exactly-once and never posts without its cause. Refines ERD Choices 8, 9; implements XC-26.
- **Why:** one catalogue and one sale flow, with no way to deliver twice.

## ADR-0106 — Pass and voucher value in the ledger

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Owner accounts with `version`, never past zero by the widened trigger. A pass-covered booking settles its order in full and earns the use's value; the difference goes to revenue. A voucher redeems value one to one. Reversals read the booking's entries. Extends ADR-0005, ADR-0091.
- **Why:** XC-10, with every reader of `settled` unchanged.

## ADR-0107 — Checkout tender order

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Discount, then a covering method, voucher, credit, remainder; a `none` remainder; a redemption is a `Payment`; nothing posted until the money arrives, and a live gateway payment reserves by columns that stop counting when it stops being live. Extends ADR-0094 and credit's reservation (ADR-0101).
- **Why:** one mechanism for all tenders, and an expired hold still posts nothing.

## ADR-0108 — Ending a booking paid with uses or a voucher

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Any fee keeps uses; no fee returns them. Voucher money is in the refund walk, returning to the voucher, or to credit if expired, never as cash. `RefundsService` never sees pass money. Refines payments §2.7.
- **Why:** whole uses, no debt for a prepaid customer, and a one-sentence rule on the preview.

## ADR-0109 — Voucher codes and guessing

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** The code is born with its PDF; only a hash and last 4 persist; one gate for every route taking a code; failures commit in their own transaction; limits per profile and address. Implements VOU-3; keeps ERD Choice 12.
- **Why:** a leaked database leaks no spendable money, and the limit survives rollbacks.

## ADR-0110 — Membership grants through a group

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `joinRule membership`; one group row per period, contiguous on early renewal; horizon is the later of the activity's and the membership's, capped by its end; free time is a value-0 pass; manual renewal with a 7-day reminder. Implements MEM-1, MEM-2; refines Choices 9, 37.
- **Why:** prices, pay-later and limits already read memberships.

## ADR-0111 — Discount rules are a price, not a tender

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A `discount` line in the engine's reserved stage, in the fingerprint and the total; one code per order; a move keeps the rule whatever its validity now. Implements VOU-2, pricing §6.5.
- **Why:** PRC-7 and fees need no special case.

## ADR-0112 — The import is a platform-operator CLI over staging

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** One canonical CSV format with a declarative mapping profile per source file; a generic `import_staging.row` outside the ERD and snapshots; `stage`, `check`, `commit`, `verify`, `revert`, `golive`; steps in a fixed array; `IMPORT_COVERAGE` classifies every tenant table. Commit runs in resumable chunks of set-based SQL. No route accepts an import. Implements XC-27; extends ADR-0007.
- **Why:** the smallest thing that handles 500 000 rows, with no upload surface.

## ADR-0113 — `bts_import`: no BYPASSRLS

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A NOLOGIN role, a member of `bts_app`, plus staging rights, provisioned outside migrations; forced RLS applies to every commit, so one batch can only ever write one centre. It never sets `app.platform_restore`. Extends ADR-0010, ADR-0031, ADR-0059.
- **Why:** tenancy is enforced by the database, not by a `WHERE` in thousands of rows of hand SQL.

## ADR-0114 — A migration needs a live support grant

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Each command except `adapt` and `golive` requires the centre admin's existing grant, recorded on the batch and in the centre's audit log. The report and logs hold no personal values. Implements XC-20 for imports.
- **Why:** the operator handles the raw file; the centre should decide and see it.

## ADR-0115 — Open positions in the ledger, the past beside it

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Credit, debts, voucher value and money paid on future bookings post at cutover against `migration_equity`; nothing earlier posts. Past payments are `ImportedPayment`, never `Payment`. Money paid in the old system refunds to credit only. A re-run posts a delta only while an account holds nothing but opening entries. Imported history carries no strikes. Refines ADR-0005, ADR-0007; amends payments §7.8 and ERD Choice 15.
- **Why:** balances reconcile to the crown, and history cannot reach live money flows.

## ADR-0116 — `CentreStatus.prelive`

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Staff of the centre only; every job skips it because they all filter on `active`. Extends ADR-0033.
- **Why:** staff must see migrated data before customers or mail do.

## ADR-0117 — Undo ends at go-live

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** A `pre_import` snapshot precedes every commit; `revert` restores it only while the centre has not been active since; afterwards fixes go forward. Snapshots stream; restore stays one transaction. Extends ADR-0034.
- **Why:** a restore after opening would delete real bookings and money.

## ADR-0118 — Erased people stay erased through re-imports

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Erasure deletes `ExternalRef` and writes keyed hashes of source id and e-mail in `ImportTombstone`, removed when the source is archived. `check` drops matches. Amends GDPR §7.4 (customer-data-gdpr design).
- **Why:** deleting the ref alone would let the re-run bring the person back.

## ADR-0119 — Consent carries over only with evidence

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Dated marketing yes and no, and dated terms as evidence; never accepted as our terms; absent or undated means none. Extends ADR-0007.
- **Why:** never fabricate consent.

## ADR-0120 — Dev stack: `bts_import`

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `bts_import` in `docker/postgres/init/01-roles.sql`, `IMPORT_STORE_DIR` and `IMPORT_TOMBSTONE_KEY` in `.example.env`; `.wiki/dev-environment.md` lists them. Extends ADR-0020.

## ADR-0121 — Checks scale with a task's risk; full runs once per batch

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Owner, 2026-10-31. A plan states each task's risk level; high means money, permissions, personal data or a migration. A task runs checks scaled to that risk: `ts:check`, `lint:check`, `knip` and `depcruise` in the touched workspace, only the touched suites, and the specs `node scripts/e2e-affected.mjs` selects. The full `node scripts/verify.mjs`, `npm run test:e2e:pg` and the whole Playwright run (`node scripts/e2e-parallel.mjs`) run once per batch. Independent review runs for high risk only, and a review never blocks the next task. A task's real-runtime evidence stays per task, as every LOCKED plan's gates say.
- **Why:** the owner's call: full gates and reviews on every task cost more than they catch once the batch run holds the same line. A selection is a task's check, not a replacement for the full run.

## ADR-0122 — A server grace period replaces the hold release worker

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** `pagehide` sends `POST /bookings/orders/:orderId/hold/deferred-release`: `holdExpiresAt` becomes at most 30 s from now (`DEFERRED_RELEASE_MS`) and `originalHoldExpiresAt` keeps the original, so the stale-hold logic frees the time with no new reader logic. `GET /bookings/orders/:orderId` restores the original; a page restored from the back/forward cache reads it again on `pageshow`. A stale marked hold ends as a release (`hold_released`, actor system, no e-mail, no watchers, hidden from history, 409 `BOOKING_NOT_HELD`). The mark bumps no version, so a confirmation in flight still wins. An in-app leave and `DELETE .../hold` stay immediate. Extends ADR-0052; ERD Choice 88; ADR-0094's guard applies: a hold with a payment in flight is not deferred.
- **Why:** the service worker that did this held a bearer in memory, was missing on plain http hosts and right after the first load, and lost the hold on a reload over 5 s.

## ADR-0123 — Hover summaries prefetch; `hover_view` only when shown

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Supersedes the sentence of ADR-0070 and reception calendar design §2.8 that the web asks after 400 ms and "never prefetches" a summary. The hover card opens after 150 ms, and an open card moves to the next block at once. The blocks on screen are cached while the page is idle through `POST /reception/bookings/summaries` (at most `SUMMARIES_MAX`, 20 ids). That batch writes no `hover_view`; the card a person sees still reads the logged `GET …/summary` in the background, so an audit row keeps meaning "shown". The panel is still never prefetched. The rest of ADR-0070 stands.
- **Why:** the owner found the card laggy. Whether delivering phones and notes to the browser unseen counts as a view under XC-16 is on the lawyer's list.

## ADR-0124 — The owner delegates decisions with a recommendation

- **Date:** 2026-10-31
- **Status:** Accepted
- **Decision:** Owner, 2026-10-31. A design or plan decision comes with one recommendation, and the orchestrator takes it, recording it as "Owner delegated, <date>" where it applies (a design, a plan's running notes). Only irreversible and legal decisions go back to the owner. A legal or tax point never stops the build: it proceeds on the design's safe default and goes to the accountant's or lawyer's list, which blocks going live.
- **Why:** waiting on a yes for each reversible call costs more than the rare reversal, and the record keeps every such call overrulable.

## ADR-0125 — A staff block does not stop paying a debt

- **Date:** 2026-11-01
- **Status:** Accepted
- **Decision:** Supersedes one clause of ADR-0064, "every later online sale path must call it": `POST /me/debts/payments` (`startForDebts`) and a debt paid from credit run with no block check. Own orders, top-ups and products still refuse with `BOOKING_BLOCKED`, and an order's credit spend too. The rest of ADR-0064 stands. Implements CUS-7.
- **Why:** clearing what is owed is no sale, and CUS-7 stops booking and buying. A blocked customer could clear a debt from credit but not by card, while the wallet offered both.

## ADR-0126 — Going live is one-way; the switch takes test money back

- **Date:** 2026-11-01
- **Status:** Accepted
- **Decision:** Owner, on the second review of test money. `PaymentGatewayAccount.wentLiveAt` is stamped once and copied onto later accounts; a switch back answers 409 `GATEWAY_WENT_LIVE`, and a new account on such a centre lands live whichever merchant, even with `PAYMENTS_LIVE_ALLOWED` since off. Inside the switch: test gateway money leaves courts to come and debts, holdings bought with test money alone are voided with no refund (`TestHoldingVoids`; real money beside it keeps the holding and the order owes the test share), and credit per profile loses `max(0, test money in − test-mode draws that stay spent)`, capped by the balance, correcting credit design §2.9. A test payment landing later ends `failed`, unposted (`gatewayWentLive`). The preview is the switch rolled back. No customer mail. Refines ADR-0097, ADR-0104.
- **Why:** test money must pay for nothing real, and going back to test left cases no rule could close.

## ADR-0127 — Credit expiry: one lapse date, and a moved date needs a new warning

- **Date:** 2026-11-01
- **Status:** Accepted
- **Decision:** `lapsesOn` = `max(last day + 1, (sent day or today) + 30)` is the one date: the job acts on it, the mail states it, and every `expiresOn` a person reads is it. A warning from before the date last moved counts as never written (`warningStatesOf`; bookings' and attendances' `updated_at`, `CentreSettings.creditExpiryChangedAt`). A profile with no e-mail shows no date (`shownExpiryDateOf`). Corrects credit design §2.8; extends ADR-0102.
- **Why:** a date that moved and fell back found its old `sent` row and lapsed money with no new notice; a rule switched on late stated a date long past.

## ADR-0128 — A document renders when someone asks for it

- **Date:** 2026-11-01
- **Status:** Accepted
- **Decision:** Owner. A download of a document not yet rendered renders it there and then through the worker's own `renderOne`; a failed render answers 503 `DOCUMENT_RENDER_FAILED`. The worker stays for mail and as a backstop. Supersedes payments design §2.13's "not ready" state. Refines ADR-0096.
- **Why:** a customer or receptionist should never wait on a background job for a receipt.

## ADR-0129 — A desk booking falls due at its end

- **Date:** 2026-11-01
- **Status:** Accepted
- **Decision:** Owner. `at_desk` writes `dueAt` = the slot's end, whichever way the desk will be paid, and a move re-plans the charge to the order's last end for every booking. Supersedes payments design §13.10's "a debtor at once". Rows already written are not migrated; the seed and import design §8.1 agree.
- **Why:** a future desk booking read as a debt on the customer card and the panel.

## ADR-0130 — A pass or membership may start on a chosen day; a draw goes by the date of play

- **Date:** 2026-11-01
- **Status:** Accepted
- **Decision:** Owner. Per product `Product.startChoice` and `startChoiceDays`; `validFrom` on both sale routes; state `upcoming`. A draw on a court asks whether the court's date lies in the pass's window, not whether the pass has started today; a draw with no booking asks today. The horizon asks per date (`withinHorizon`), and member prices stay by date of play. A membership period is 1 to 36 months, not 1 or 12. Vouchers are untouched. Refines ADR-0105, ADR-0110; passes design §2.1 stands as written.
- **Why:** the owner's call, replacing the first "by today" rule; the end date already worked by date of play.

## ADR-0131 — Payments, Credit and Passes closed by owner decision without a final clean run

- **Date:** 2026-11-01
- **Status:** Accepted
- **Decision:** Owner, 2026-11-01: stopped the closing test run and said to mark the three cards Done. Their status records that decision, not a clean run on the last commit; never cite it as a passed closing gate. What was run (logs stayed outside git) and what wasn't:
  - **Gate:** `node scripts/verify.mjs` on `d28784f1` exit 1, only the api job, 1 of 4900 (`erasure-rules`, 23P01 from a fixture's random hour, fixed in `950bd1de`; that suite alone then 30/30). A later full gate exit 0, every job OK, api 4892 passed and 8 skipped; its log names no commit, and by its times it ran on `950bd1de`. None ran on the last commit `39d3c721`, whose diff is e2e only. Real PostgreSQL 1103/1103 on `d28784f1`, not rerun.
  - **Playwright, first full run (`d28784f1`):** 624 passed, 13 failed, 5 skipped. All 13 later passed alone; 3 of them only after spec fixes.
  - **Second full run (`950bd1de`):** 629 passed, 9 failed, 11 skipped, plus `notifications-keycloak.spec.ts:102` marked x, an expected failure (`test.fail`, the T6 reset language). Seven of the 9 passed alone afterwards, five after the clock fix and one after the touch-target fix of `39d3c721`. `credit-desk.spec.ts:43` failed, 8 tests after it did not run; the whole file passed 9/9 in the third run. `reception-calendar.spec.ts:958` (first paint) timed out waiting for sign-in, starting a second before its shard's web was restarted, and has no rerun: cause not proven.
  - **Third full run (`39d3c721`):** stopped by the owner about 10 minutes in, so no result. 172 passed, 1 skipped, 2 failed so far: `admin-resources.spec.ts:109` and `centre-administration.spec.ts:290`, both passing in the second run, neither judged. One of four shards (stack 83) never started.
  - **Fixes in the run:** product code changed only by `01d269ac` (a merge toast shown twice, dev server only); `950bd1de` and `39d3c721` are spec fixes and the new `void-gateway.spec.ts`.
  - **QE:** no serious product bug was reported, but the agent was stopped before it reported: no verdict table exists.
  - **Not done:** the requirement-by-requirement walk of Credit and Passes (no evidence of one); the independent review of the start date, on-demand documents, audit keys (`df0cedc5`) and the import work.
  - **Unknown:** whether silent test-stack deaths occur on a quiet machine. No run was quiet: `witcher3` in the load log from 17:25 to 19:00 UTC, `TslGame` at the end of the third; web restarted 4 and 3 times in the first two runs.
- **Why:** the owner's call; the open items are dated in [open-questions.md](open-questions.md) so that nothing reads as verified that was not.
