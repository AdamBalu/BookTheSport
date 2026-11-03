# Decisions archive (4)

ADR-0112–ADR-0131, moved verbatim from [decisions.md](decisions.md) on 2026-11-03 to keep it under 300 lines: the import, the process rules of 2026-10-31, the hold grace period, hover summaries and the money corrections of 2026-11-01. All are in force unless a later ADR supersedes them by id. **Append-only**, as decisions.md: an ADR here is never edited.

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
