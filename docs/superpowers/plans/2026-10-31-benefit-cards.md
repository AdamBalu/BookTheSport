# Benefit Cards Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A centre says which schemes it accepts and how much play one card covers per sport; a customer picks the scheme at checkout and sees what is covered and what is left; reception verifies the cards in the check-in action; the centre gets a monthly report per provider and activity.

**Architecture:** see the design. In short:
- A new module `src/benefit-cards/` owns providers, coverage, uses and the report. Booking calls it and keeps every booking write.
- Coverage is a settlement recorded at check-in, never a line or a discount, so fees stay on the full price at the customer's group rate (BKG-13). Money reaches readers only through `SETTLEMENT`.
- All figures come from the pure `coverage/card-coverage.ts`: one card count per order, allocated once in court display order, then each court owns its share. The use snapshots `minutesPerCard`.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26, React 19, MUI 9 (cssVariables), TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-31-benefit-cards-design.md`. It is binding and cited as §N.
- Its §11 is the task list (files, interfaces, tests and evidence per task) and §11.1 the security test plan. This plan does not repeat them; it adds only the decisions below.
- Spec IDs: BEN-1–BEN-5, BKG-3, BKG-5, BKG-7, BKG-9, BKG-13, CAL-7, CHK-0, XC-3, XC-8, XC-26. BEN-6 is P9, out of scope.
- Mockups: `screen-admin-benefit-cards`, `screen-booking-checkout`, `screen-reception-check-in`, `screen-reception-payment`, plus the gap drawings G-B1–G-B13 (§10.2).

## Global Constraints

- **Dependencies:** customer booking, customers and the reception calendar are on main, and so are check-in T1–T4. Check-in T5, T6, T8 and T9 are not, and P1 says what waits for them.
- **Fidelity and copy:**
  - Effective fidelity: strict. Each deviation D1–D7 (§10.1) is recorded by the web task that ships it.
  - All copy goes through `t()`, cs + en, and is gender-neutral.
  - Copy promises only what v1 does: no online payment, no taking a payment at the desk, no credit, no partner app claim. "K doplacení", not "Doplaceno" (D3).
  - Open-ended lists use dropdowns; chips only for short fixed sets. No explainer cards and no KPI or stat tiles. Settings autosave per field.
- **Data and audit:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema (T1; never its line 3).
  - XC-8: no route accepts a covered or remainder figure other than `expectedRemainderMinor`, which only ever refuses.
  - No customer data in the report or its CSV. No card count tied to a person in logs.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, `depcruise` in the touched workspace, plus only the touched or added suites. Use `npm run test:e2e -- --testPathPatterns=<yours>`; pg-only specs use `npm run test:e2e:pg -- --testPathPatterns=<yours>`.
  - The full `node scripts/verify.mjs` and the full `npm run test:e2e:pg` run **once, at card end** (QE), not per phase. This overrides §11's "at each phase end".
  - Every task still needs the real-runtime evidence named in §11, as the named `test-*` users with TOTP, against the agent's own api and Vite on free ports, never 4173 or 8113–8115. If agent-browser hangs, use the Playwright fallback in `.wiki/dev-environment.md`.
  - Reviews never block the next task.
- **Parallel agents:**
  - **At most 3 tasks at once.**
  - Each agent works in its own worktree of origin/main, with `node_modules` junctioned. It removes the junctions before `git worktree remove`.
  - Commit from a private `GIT_INDEX_FILE`, then advance main with `git update-ref refs/heads/main NEW OLD` after checking `HEAD^ == OLD`, then push. A commit made with `commit-tree` skips the hooks, so run ts:check and lint first. Never use `--no-verify`, not even on temporary commits.
  - Never touch `git stash`. Never delete rows from the shared dev database; restore with `npm run seed`, which is idempotent.
  - Stop every api and Vite process before reporting.

## Owner questions (§14)

None. The owner has been told of §14.1 call 5 (surcharges count as covered play) and call 10 (no-shows stay staff-marked); the plan proceeds with both.

## Plan decisions (beyond the design)

- **P1 — What waits for check-in.**
  - T4 needs check-in T2, T5 and T6 (as §11 says).
  - T9 needs check-in T8, because it edits `web/src/components/check-in/*`, which T8 creates.
  - **T7's rules-card change needs check-in T9's `features/booking-rules/CheckInCard.tsx`**, which §11's "after" line does not state. T7 starts after check-in T9, or ships the admin screen first and adds the disabled "Vypnuto" in its own follow-up commit once that file exists. T7's report says which.
- **P2 — Several cards change the schema at once.** Notifications may run its T1 together with this card's. Each generates its migration on a tree rebased onto the latest main, and reruns the drift check after its last rebase.
- **P3 — ERD Choices renumber at landing.** §3.3's 70–75 continue from the last number in `docs/erd.md` at T1's landing; student status and notifications may take some first. Later references in the design and in code comments use the landed numbers.
- **P4 — The drawings.** G-B1–G-B13 are being drawn by a dispatched agent, which patches `docs/html/files/mockups.html` directly rather than running §10.2's `/generate-mockups`. T7–T9 start after that commit is on main.
- **P5 — T4's and T5's evidence comes before the seed.** T6 follows T4 and T5, but §11 has T4 use `<c3>` and T5 cite "after T6". So T4 creates its own Padel booking with two declared cards through the api, for `test-customer` as the booker, and shows the same results on it. T5 lands with its e2e and an empty-month curl. T6 carries the §11 T5 numbers (49 visits, 37, 12, 2 no-shows, 5, 54 CSV rows) in its evidence.
- **P6 — Night runs.** The seed's "today" scenarios need a run between 8:00 and 20:00, as check-in's do. Outside those hours use a throwaway database with a shifted process clock, dropped afterwards. Never write future-dated rows into the shared database.

## Phases

- **A:** T1.
- **B:** T2 ∥ T3 ∥ T5. All need T1.
- **C:** T4. It needs T3 and check-in T2, T5 and T6.
- **D:** T6. It needs T4 and T5.
- **Drawings:** G-B1–G-B13 (P4).
- **E:** T7 ∥ T8 ∥ T9. T7 needs T2, T5 and check-in T9 (P1); T8 needs T3; T9 needs T4 and check-in T8.
- **F:** QE, then `/wiki-sync`.

Dependency summary: T1 → {T2, T3, T5}; T3 + check-in T5, T6 → T4; T4 + T5 → T6; T2 + T5 + check-in T9 → T7; T3 → T8; T4 + check-in T8 → T9; all → QE.

## Review Focus

§12 and §13 list what reviewers check against the design. These are the failure modes the design implies but no task's tests exercise; each test below is added to the owning task.

1. **The provider is turned off, or its coverage cleared, while a use is pending.** The booking was declared under the old terms and must still be resolvable at the desk.
   - T4 test: a pending use, then the provider disabled and its coverage row cleared: the lookup still offers the use's options from the snapshot, and check-in with `cardsUsed` succeeds. A new card added at the desk under that provider is refused.
2. **One court of a two-court order is cancelled.** Nothing re-allocates, and the cancelled court leaves every count.
   - T3 test: cancel one court: the other keeps its share and expected remainder. T4 test: the cancelled court's use is in neither the unresolved list nor the visits.
3. **Customers are merged while a use is pending.** The use must follow the booking to the survivor.
   - T4 test: merge with a pending use on the duplicate's booking: the survivor's my bookings show the use, and check-in confirms it. No use row is left pointing at the merged profile.
4. **The completion sweep after an undo.** An undone benefit booking is pending again and must not be completed behind reception's back.
   - T4 test: check in, undo, run the sweep past the booking's end: the booking stays `confirmed_unpaid`, with a pending use, on the unresolved list.
5. **Quick taps on the stepper.** The figures shown and sent must belong to the last count, not an older answer.
   - T8 RTL test, with held-back price answers: tap 2 → 1 → 2 and release the answers out of order: the shown remainder and `expectedRemainderMinor` are for 2 cards, and the confirm button is disabled while the answer is pending. A prepay customer's button stays disabled until the matching answer says the remainder is 0.

## Implementation notes (running)

### Design decisions

- T1: ERD Choices landed as 75–80, because student status and notifications took 70–74 first (P3). Design → landed: 70 → 75 (coverage snapshot), 71 → 76 (no archive), 72 → 77 (one provider per booking), 73 → 78 (no court limit on a provider), 74 → 79 (settlement, not a discount), 75 → 80 (CSV without names). Later tasks and ADR-A cite the landed numbers.
- T1: none of the three benefit models is in `SOFT_DELETE_MODELS`. A provider is turned off, never deleted (Choice 76); coverage is deleted on a null value, with old and new in the audit log (§5.1); a use declared 0 is hard-deleted on undo, and the booking event keeps what happened (§2.5). Later tasks use `.delete`, not `softDelete`.
- T1: `CoverageCourt.bookingId` and `CourtCoverage.bookingId` are `string | null`: `POST /booking/price` has no booking yet (§4.2), while §5.2 names `bookingId`. Null only while priced; T3's `buildCoverageCourts` decides.
- T1: migration `20261031110000_benefit_cards` has a hand-set timestamp. This machine's clock read about 02:00, before the hand-set `20261031090000_check_in` and `20261031100000_notifications`, and a generated name would have sorted before them.
- T2: `BenefitProviderDto.coverage` lists live activities only, in their sort order, matching `activities`. An archived activity's row stays and comes back with its restore. A coverage PUT on an archived activity is 409 on null too, as §4.2 reads: the screen has no row to clear it from.
- T2: the limit of 20 counts every provider, enabled or not: a provider is never deleted (Choice 76), so a centre at the limit cannot free a place. §4.2 says "per centre" and no more.
- T2: the rules save checks whenever the body's `checkIn.mode` is `off`, not only on a change. A save without `checkIn` skips the check, since it cannot turn check-in off.
- T2: `checkIn.offBlockedByBenefit` is on the GET for reception too (the read is reception's), at most two more reads per `GET /booking/rules`.
- T5: a provider or activity row appears only for a visit, a no-show or an unresolved use. A use with 0 cards, a pending use not yet over and a cancelled court give no row, so "every provider with a row in the month" (§4.2) never lists an all-zero line with nothing behind it. A provider with only an unresolved use is listed with zeros, since it explains the count under the table.
- T5: a visit also needs the booking to be `checked_in` or `completed`, beyond §2.7's `cardsUsed > 0`, so a court cancelled later can never be counted (Review Focus 2).
- T5: the CSV's `minutes` is `coveredMinutes`, and `remainder` is in major units with a decimal comma (`150,00`), for the same Excel in Czech that the `;` serves. The report's JSON stays in minor units.
- T5: the CSV also neutralises a formula behind leading white space or a control character, and a cell starting with tab or CR (§5.7 names `=`, `+`, `-`, `@`).
- T5: query budget measured on real PostgreSQL 17 with 1 000 visits in a month, over 40 calls to 127.0.0.1: report p50 90 ms, p95 98 ms; CSV p50 92 ms, p95 110 ms; an empty month p95 14 ms (budget p95 ≤ 300 ms, §4.3). The statement log shows the 2 queries of §4.3 for the report (uses joined to bookings, `orderLine.groupBy`); the CSV has one more, the centre's language. The spec does not assert a count or a time: no existing helper counts queries through the PGlite adapter.
- T3: a court whose share of the order's cards is 0 gets no use row and no event `benefit`. No card was declared for it, so it is an ordinary pay-later booking with "Přidat kartu" at the desk, not a `verify_benefit` with nothing to verify (G-B10's "a sibling with no cards"). §2.3's "one use row per booking" therefore means each booking the cards reach. `MyOrderDto.benefit.remainderMinor` is the order's total less what the cards cover, so it matches the price's `benefit.remainderMinor` with such a court in the order.
- T3: `MyOrderDto.benefit` sums the bookings that still take place, as the order's totals do, so a cancelled court leaves it (Review Focus 2). Its `cardsUsed` stays null until every counted use is confirmed.
- T3: `buildCoverageCourts` takes each court's `bookingId`: null from `POST /booking/price`, the booking at confirmation. `settledByOthersMinor` is 0 there, since nothing is settled before a booking exists.
- T3: `BenefitUseMapper` and `coverageCourtOf(row, settledByOthersMinor)` live in `src/booking/bookings/` (`benefit-use.mapper.ts`, `coverage-courts.ts`), because `benefit-cards-public-surface` admits no mapper and the DTO is booking's. T4's reception and hover answers reuse both. For a confirmed use, a reader passes the settlement less the use's own `coveredMinor`, because `settledByBooking` already includes it.
- T7 (P1): started after check-in T9, so the rules card's disabled "Vypnuto" ships in the same commit as the admin screen. D3 ("K doplacení"), D5 (per-field autosave, no subtitle) and D7 (activity sub-rows, the unresolved count) ship here.
- T7: the report opens on the last finished month, as G-B2 draws it. A month with neither a visit nor a no-show is the empty line; the CSV is enabled only with a visit, since it has one row per visit and a no-show has none.
- T7: under G-B13's refused save (`BENEFIT_NEEDS_CHECK_IN`), the toast is as drawn, the card returns to the saved mode and self check-in, and the rules are refetched, so "Vypnuto" turns disabled. The title's X stays as well, because every failed autosave keeps one.
- T7: a coverage, name or mark value the client refuses goes through the field's save as a rejected value, so it gets G-B1's X with its reason and no request, instead of the rules page's inline message.
- T4: the sources run `benefit, payment, document`, so `verify_benefit` comes first in `reasons`, as G-B9 draws the block above a debt.
- T4: a foreign `providerId` is 404 on every entry (XC-3), a `cardsUsed` of 0 with no use too, before the rules of §5.4. An entry naming a booking outside the action is 400 before the version checks.
- T4: `benefitMark` is null on imported history and on anything but `confirmed_*`. A block stays unfaded on `benefitMark !== null`, not on `attention`, because a closure or shortened hours win over `verify_benefit` while the cards still wait.
- T4: a no-show's "2× MultiSport neověřeno" (G-B13) comes from the panel's `benefit`, with the status `no_show`: the fee path has no benefit branch (§12), so its event has no `benefit`.
- T8: whether the desk takes a remainder comes from the hold's answer (`order.price.checkout`), never from a quote with cards: a quote with nothing left says `[pay_later]` for a customer who must prepay too (§2.4), and the "Na recepci" option must not appear for them. Offers, maxima and figures come from the current quote.
- T8: `useCheckoutCards` keeps the chosen cards in component state, not in the form: a refusal on the quote itself (`BENEFIT_NOT_COVERED`, `BENEFIT_CARDS_TOO_MANY`) moves the choice during render, which needs no effect and no form subscription.
- T8: `BENEFIT_CARDS_TOO_MANY` lowers the count to the api's maximum and shows G-B5's note. A card that now covers more play gets "Karta teď pokryje víc hry", because G-B5's drawn "méně" would be false for it.
- T8: a customer who must prepay and loses a provider with another offered moves to that offer, with "Vyberte jinou kartu" in place of G-B5's "platbou na recepci", which would be false for them. With none left they get the existing refusal.
- T8: the prepay check moved to `src/utils/mustPrepay.ts`, so the entry and the picker (design §13.5, two call sites) cannot disagree.
- T8: after a visit the amount left is `payment.outstandingMinor`, what the settlement really left; before it, `benefit.remainderMinor` (§13.2).
- T9: what the desk has picked is kept per booking version: a newer `view.version`, an undo among them, starts over at the declared cards with no effect (G-B9's third row).
- T9: the no-show action shows when the booking has ended, its cards are unconfirmed and check-in is allowed, which is exactly what makes it an item of the unresolved list. So it needs no state and also appears when the same booking is opened from the calendar's dialog or a scan.
- T9: `NoShowDialog`, `FeeDialogParts`, `useFeeWrite`, `usePanelCopy`, `usePanelRefresh` and `useDeskBookingRefresh` moved to `components/booking-fees/`, because the check-in screen is the second feature to need the no-show and depcruise `features-not-to-each-other` keeps it out of the calendar's folder (second occurrence promotes).
- T9: `hoverRows` is now a function of the summary, since the label is the provider's name, and renders above the money as G-B13 draws. It was empty before.
- QE fixes: a page cannot tell a reload from a closed tab during `pagehide`, so a small service worker (`web/public/hold-release-worker.js`, a scope with no pages, so it sees no traffic) sends the release 5 s later unless a window is back on that checkout's path. It holds the bearer in memory for those 5 s. No worker yet or none supported: the keepalive release goes at once as before, and a reload there still gives the hold up. A reload whose document takes over 5 s to arrive also loses the hold, and then shows the expired message.
- QE fixes: the service worker above is gone (it held a bearer in memory, is missing on plain http hosts and right after the first load, and lost the hold on a reload over 5 s). `pagehide` now sends `POST /bookings/orders/:orderId/hold/deferred-release`: `holdExpiresAt` becomes at most 30 s from now (`DEFERRED_RELEASE_MS`) and `originalHoldExpiresAt` keeps the original, so the stale-hold logic frees the time with no new reader logic. `GET /bookings/orders/:orderId` restores the original; a page restored from the back/forward cache reads it again on `pageshow`. A stale marked hold ends as a release (`hold_released`, actor system, no e-mail, no watchers, hidden from history, 409 `BOOKING_NOT_HELD`). The mark bumps no version, so a confirmation in flight still wins. An in-app leave and `DELETE .../hold` stay immediate.
- QE fixes: on a phone the check-in sheet stays after "Odbavit" only when cards left something to pay (G-B9). A plain booking, also an unpaid one with no cards, still closes: `check-in-fidelity.spec.ts` requires it for Filip Novotný's unpaid K3, and a desk where most bookings are paid on arrival would otherwise gain a tap per customer. The held sheet lets the desk scanner and the camera through, so the next code replaces it.

### Deviations

- T9, each a strict-mode line: G-B11's dropdown frame keeps the unpaid row until a card is picked, so "the stepper replaces the unpaid row" holds from the pick, not from the tap on "Přidat kartu"; the dropdown has no way back beyond picking and stepping to 0, as drawn. The arrivals list reads "Kurt 1 · 2× MultiSport" instead of a payment word for a booking with cards waiting (G-B12 draws this only on the unresolved list; "nezaplaceno" would be false there). A confirmed count above the declared one, or a card added at the desk, reads "Použito karet: 2 · k doplacení …" (G-B9 draws only "1 z 2"), and in the panel and history likewise. The hover card shows "Zaplaceno" instead of "Stav" on a checked-in booking with a use (G-B13); one without a use keeps "Stav" (G-K14). The panel's "Zaplaceno" row is shown beside a use only when something was really paid, since G-B13 draws none. The block's mark has no `title` with the provider's name: `benefitMark` is all the DTO carries, and the hover card names the provider. A move that changed the cards reads as drawn ("Přesunuto na 60 min · karet 2 místo 3"), so that row does not name the places.
- T9: the "Karty k dořešení" row has no skeleton: it is hidden at 0, and a loading row would flash for every centre with none.
- T9: the evidence ran on `bookthesport_bc_t9`, migrated and seeded with the clock at 14:00, dropped afterwards, with coverage and the declared bookings made through the api and two api processes on a shifted clock (29 Oct for the booking that ends up unresolved). Squash at 15 minutes per card, since T6's Padel prices were not yet on main when it started. Six seeded fillers at 14:30–16:30 were cancelled by SQL in that database to free the courts, and one no-show set back by SQL to see the phone's list. Playwright replaced agent-browser, which hung for T7.

- T8 ships D1 (the reception is the only way to settle a remainder; no Google Pay, credit or voucher) and D2 (every figure is the server's).
- T8: G-B8's confirmed frames draw "1 karta, ukážete je na recepci"; it reads "ukážete ji", as the same frame set's detail does.
- T8: G-B8's no-show frame labels the fee "Poplatek"; the row keeps G25's existing "Poplatek za nedostavení".
- T8: G-K21 drops the payment badge once a checked-in booking has ended, but G-B8 draws "Nezaplaceno · 150 Kč" on a past benefit booking. A booking with a use follows G-B8, and a `completed` one keeps the badge too.
- T8: a booking with a use has "Stav" in the list instead of the status badge beside the title (G-B8), and "Doplňky" only when it has any (G-B8 draws none).

- T1: `src/benefit-cards/config.ts` (§11 T1) is not created. Nothing uses its constants yet, so knip and depcruise `no-orphans` would refuse it; T2 and T5 add it with their controllers, with the §4 values.
- T1: beyond §11's file list, `platform-centres.service.ts` and `prisma/seed/booking.seed.ts` write the new `defaultBookingRows.benefitProvider`, and `test/platform/centres.e2e-spec.ts` asserts it. Without them a new centre, or a seeded fresh database, has no MultiSport row (§3.2).
- T1: `PayLaterReasonEnum.BENEFIT_CARD` (§3.1) is left to T3, which owns `pay-later.ts` and is its first user.
- T1: the root `.gitignore`'s `coverage/` hid `src/benefit-cards/coverage/`, so the foundations commit left `card-coverage.ts` out and main did not compile until the fix right after it. `.gitignore` now un-ignores that one folder. jscpd's frozen `**/coverage/**` ignore still skips it; that is not changed, since a frozen option needs an ADR, and the file is small and pure. Staging by directory hides this: check the staged list against the files you wrote.
- T2: `src/benefit-cards/config.ts` holds only the providers' constants of §4. knip refuses unused exports, so T5 adds `BENEFIT_REPORT_*` and `VISITS_CSV_PATH` with its controller.
- T2: `BenefitProvidersMapper` has `toListDto` beside §4.2's `toDto`, plus the create and patch methods of the house vocabulary.
- T5: `month` is `^[1-9]\d{3}-(0[1-9]|1[0-2])$`, not §4.2's `^\d{4}-…`: a year with a leading zero answered 500, because the local-time conversions read the years 0–99 as 19xx. It is now a 400.
- T5: `toVisitsCsv(rows, language)` takes the centre's `defaultLanguage` for the header row (cs or en), beyond §11's `toVisitsCsv(rows)`. §2.7 names the columns and no language, and sever is an English centre. `BenefitReportMapper` has `toVisitRows` beside §4.2's `toDto`, and `toDto`'s `extra` also carries `month` and `now`. The service has `get` and `getVisitsCsv` around §11's `report` and `visits`.
- T5: `TOTAL_LINES` in `benefit-report.service.ts` repeats `TOTAL_LINE_KINDS`, because depcruise `benefit-cards-not-to-domain` keeps `sales/orders` out of reach and §4.3 has the report sum the lines itself. The spec pins fees out and reversals in.
- T5 (P5): the runtime evidence ran on a throwaway database with its own fixtures, dropped afterwards, so the shared database's last month stays clean for T6's §11 numbers.
- T3: §5.2's `declare` does not take `lockShared` itself. `coverageToDeclare` takes it and then reads the coverage, right before `freeze`: a read before the lock could pass on a provider that turned off, with check-in off, in between (§2.6), and waiting for the lock while holding booking rows could deadlock against a `lock()` holder. `coverageOfOrder` gains `activityId`, because a provider's coverage is per activity; `declare` drops `providerId`, which `OrderCoverage` carries.
- T3: the confirmation without cards keeps its early PAYMENT_METHOD_UNAVAILABLE. With cards the check comes after the fingerprint and `BENEFIT_COVERAGE_CHANGED`, because it depends on the recomputed remainder.
- T3: §11's evidence ran against a throwaway database (`bookthesport_bc_t3`, migrated and seeded, dropped afterwards) with the real Keycloak, because T2's routes were not on main, so the coverage could be neither created nor restored through the api. It ran on 2026-11-11 instead of next Monday: the seed's bookings take Squash on next Monday at 10:00 on Kurt 1 and Kurt 5, so a hold there answers SLOT_TAKEN. T6's C1 and C2 rely on the seed's cancel-overlapping-first rule for those slots.
- T7: the month dropdown always offers 24 months. §10's "down to the centre's first" has no source: no web-readable DTO carries the centre's start. An older month reads as the empty line.
- T7: with 24 options `AppSelect` shows its search box (above 10 options), which G-B2's crop of 7 does not draw. The shared behaviour is kept.
- T7: `ChoiceOption` gains an optional `note`, because G-B13 draws the reason between two option cards.
- T7: every provider card has the card icon. The mockup draws a graduation cap on "Studentská potvrzení", but a provider is an open-ended row with no stored icon.
- T7: the add dialog's mark has no `maxlength` attribute, because `FormTextField`'s `maxLength` draws a counter G-B1 does not have. Too long a mark gets the validation message.
- T7: the evidence ran on a throwaway database (`bookthesport_bc_t7`, migrated and seeded, dropped afterwards) with hand-inserted uses on October's bookings, because T6's seed is not on main and the shared database has no visits. The shared database was not touched. §9's figures are therefore not checked here; the table was compared with the api's answer. Playwright replaced agent-browser, which hung.
- T4: §5.2's `confirm` is split: `planConfirmation` holds §5.4's rules and computes, for every booking before any write, and `confirm` writes a plan (null when the pending use was confirmed first). `checkInCore` takes the plans as an optional last parameter; the kiosk passes none. `bookingMoved` also answers `providerId`, for the event. `BenefitUse` gains `id` and `providerMark`.
- T4, beyond §4.2, each from the G-B drawings: `CheckInBenefitCardsDto.outstandingMinor` (G-B10's "Nezaplaceno 480 Kč · Kurt 2": `reasons` belong to the scanned booking alone) and `offers[].minutesPerCard` (G-B11's dropdown "MultiSport 30 min"); `HoverPaymentDto.paidMinor` (G-B13's "Zaplaceno" without coverage); `ArrivalDto.benefit { providerName, cards }`, pending only (G-B12's "2× MultiSport"); `BookingHistoryBenefitDto` also carries `fromCards`, `toCards` and `minutes` for a move (G-B13's "Přesunuto na 60 min · karet 2 místo 3").
- T4: `BenefitReasonSource` repeats the line kinds and the current-revision rule, because depcruise keeps `sales/orders` out of reach, as T5's `TOTAL_LINES`. It passes `settledByOthersMinor` 0: it injects nothing (§7.3), and nothing else is settled on a pending booking before Payments.
- T4 (P5, P6): the evidence used Squash at 15 minutes per card, because the seed has no Padel price list (`POST /bookings` answers 409 `PRICE_UNAVAILABLE [no_price_list]`). It ran on `bookthesport_bc_t4`, dropped afterwards, with two api processes whose clock was shifted back by a preload script. See the open question.
- T6 (T4's open question, orchestrator's decision): Padel and Badminton get real price lists, at the 300 and 320 Kč per hour their seeded bookings already carried, so no seeded figure moves. They come from `seedCoveredSportsPricing` in `pricing.seed.ts`, called by `npm run seed` only, not from `seedPricing`: the Jest suites running `seedPricing` write their own lists on these sports and assert them unpriced. Another published list of either sport is archived on a run, or it would refuse the seeded one with 23P01.
- T6: **C1 and C2 are on the first regular Monday at least 3 days ahead, not always the very next Monday, and do not rely on cancelling.** On a Saturday the next Monday is D+2, the booking seed's sold-out day, and cancelling its fillers would open holes in that fixture (T3's note). They sit on Kurt 1 and Kurt 2, 10:00 and 11:00. Today, a Saturday, that is 2026-11-09.
- T6: beyond §9, a second desk profile, Alena Dušková (no groups, the same Všichni rate), carries C5 and last month's no-shows. Their fees are past due, so on Radek Beneš they would show as `debt` on C3's and C4's panel.
- T6: beyond §11's files, `writeBookings` also deletes the owned bookings' uses. Without it a card added at the desk on another seed's booking survives a rerun, and removing an owned booking fails on the foreign key.
- T6: last month's bookings sit on regular weekdays between the 1st and the 20th, in the morning, clear of other seeds' history. When today is the 1st, C5 is itself in last month and counts as one of the 2 no-shows, so §9's figures hold on any date. §9's 3 with a remainder are 2 on Squash (1 card of 2, 150 Kč) and 1 on Padel (3 of 4, 75 Kč).
- Owner's direct tweak, strict: "Kolik karet přinesete?" starts at 1 card for every offer, not at `maxCards` (design §10 and §14 item 16). No redraw: the G-B frames show states, not a preset. A customer who must prepay now opens on the G-B4 refusal whenever one card does not cover the booking, and adds cards from there.
- Owner delegated, 2026-10-31: a customer who must prepay starts at the cards that cover the booking (the offer's `maxCards`, which is what the court time needs); everyone else stays at 1. No redraw: G-B4 is still reached with "Méně karet".
- Owner's tweak: a block with cards to verify had the accent outline of the selected block, so neither could be told apart. It now has a dashed frame in `warning` (solid `warning` is the flagged block's ring, and the dashes stay apart from a yellow accent); selected, the accent ring goes outside that frame. Drawn in `.bk.benefit`, `.bk.benefit.open` and the legends of `mockups.html`.

### Tradeoffs

- T1: `InterimSettlement.settled` and `settledByBooking` read `benefit_card_use` first, one more query per call on the calendar's and the desk's paths. An order's uses are at most its courts.
- T3: `BookingCheckoutService.options` always reads the offers, one more query on the price check, the hold, the order reload and the confirmation, with or without cards: one rule with one answer (§2.4). The confirmation does not use the offers it reads. My bookings pays +1 per page (`usesOf`, §4.3) and +1 per booking of an order's answer.
- T4: the lookup pays 3 queries, not §4.3's 2: uses, offers, and `settledByBooking` for the options' cap. The reason source adds 1 to every evaluation, the sweep's batches included. The panel, the hover and the calendar day pay +1 each, a check-in with no cards +1 (`usesOf`).
- T8: while the quote for a new count is on its way, the last answer stays on screen, as with add-ons (the total glides from it), and the confirm button is disabled. A count answered just before the debounce settles on the next one can show for a moment; what is sent is always the awaited quote of the current count.

### Open questions

- T4 → T6: §9's C3, C4 and last month's Padel visits need a Padel price, and `pricing.seed.ts` says "Badminton, Padel and Beach volejbal stay without a list", which also leaves Studentská potvrzení's Badminton without one. A seed that writes the lines directly works for the desk, but a move or a checkout of those bookings answers `PRICE_UNAVAILABLE`. T6 decides: add the price lists, or accept that.
- T4 → T9: for a no-show the panel's `benefit` still reads `coveredMinor` and `remainderMinor` at the declared cards (§4.2: "else the amount at the declared cards"), although nothing was covered and the fee is on the full price. Show only the provider and the count there.
- QE fixes → owner: should "Nezaplaceno …" on an unpaid booking with no cards also keep the phone sheet open after "Odbavit"? Today it closes as the check-in spec requires.
- T6 → QE: `e2e/web/specs/admin-price-lists.spec.ts`, `e2e/web/specs/pricing-api.spec.ts` and `sweepQeLists` in `e2e/web/support/pricing.ts` write their lists on Badminton because it had no seeded list. On a database seeded by `npm run seed` they now collide with the seeded one, and they need moving to Beach volejbal, which stays unpriced. `.wiki/dev-environment.md` says the same of Badminton and needs the same change.
