# Notifications Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** The rows the booking cards already write start reaching people: within about a minute, once per event, in the customer's language, in their centre's look, and never saying something that is no longer true. A mail-server failure loses nothing and blocks no booking.

**Architecture:** see the design. In short:
- `src/notifications/` owns the core: the moved `outbox.ts`, the `NOTIFICATION_SOURCES` port, the `MAIL_SENDER` port with `SmtpMailSender`, claims, the layout. It imports no domain module.
- `notifications-send` is a cron task (ADR-0057), run per centre under `TenantDb.run`: claim with `FOR UPDATE SKIP LOCKED`, SMTP outside any transaction, re-read and re-check at send time.
- `src/booking/notifications/` supplies the seven kinds' content and truth rules, and the `booking-reminders` sweep. Keycloak keeps sending sign-up and reset, with a small e-mail theme of ours.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, nodemailer, `qrcode`, Keycloak 26, React 19, MUI 9, Mailpit, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-31-notifications-design.md`. It is binding and cited as §N.
- Its §11 is the task list (files, interfaces, tests and evidence per task) and §11.1 the security test plan. This plan does not repeat them; it adds only the decisions below.
- Spec IDs: NOT-1, NOT-3, NFR-7, RES-7, BKG-16, CHK-1, TEN-5 (own e-mails only). NOT-2 kinds belong to their owner cards, NOT-4 is out of scope.
- Mockups: `screen-admin-booking-rules`, `screen-account-profile`, `screen-reception-customer-search`, plus the gap drawings G-N1–G-N5 (§10.3), not drawn yet.

## Global Constraints

- **Dependencies are on main.** §1's list holds: the outbox rows, `src/booking/me/ics.ts`, `src/site/look/palette.ts`, the merge step, the rules and profile routes. Nothing here waits for check-in.
- **Fidelity and copy:**
  - Effective fidelity: strict. Deviations D1–D3 (§10.2) are recorded by T7.
  - All copy goes through `t()` on the web and `Record<Language, …>` in mail, cs + en, and is gender-neutral. No customer names in e-mails.
  - Copy promises e-mail only where §10.1 lists it. No online payment, credit, membership or refund promises.
  - No explainer cards or KPI tiles. Settings autosave per field.
- **Data and privacy:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema (T1; never its line 3).
  - No address, subject, token or name in logs or `outcome`. `SMTP_PASSWORD` is never logged.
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

None. The owner is told of §14.1 call 5 (a watch gets at most one e-mail per 15 minutes); the plan proceeds with it, and overruling it removes one condition.

## Plan decisions (beyond the design)

- **P1 — `student_status_expiry` has a source from the start.** §1 leaves this kind to its owner card, but the student-status backend (running now) writes these rows, and a row with no source ends `failed` / `no_source`. If that writer is on main when T3 starts, T3 registers a small source for it: subject "Studentský status končí {{date}}" / "Your student status ends on {{date}}", one line "Prodloužíte ho na recepci." / "You can renew it at reception.", one extra G-N5 frame, and a truth rule that the membership is still live and its date unchanged. If it lands after T3, that task registers the source. §10.1's "stays out" for student-status copy on the web stands until the source is on main; credit and membership stay out regardless.
- **P2 — The outbox move rebases others.** T1 moves `src/booking/outbox/outbox.ts` to `src/notifications/outbox.ts` on its final rebased tree (grep every importer there). Tasks of other cards that land after it fix their import when they rebase.
- **P3 — Several cards change the schema at once.** Benefit cards and this card may run T1 together. Each generates its migration on a tree rebased onto the latest main, and reruns the drift check after its last rebase. ERD Choice numbers continue from the last one in `docs/erd.md` at landing.
- **P4 — Gap drawings are patched directly.** §10.3's `/generate-mockups` is replaced by a dispatched agent patching `docs/html/files/mockups.html` with a script, because the fragments in the scratchpad have diverged from the repo. G-N3–G-N5 before T3; G-N1 and G-N2 before T7.
- **P5 — The worker on the shared dev database.**
  - `SMTP_*` in every worktree points at Mailpit (1025). Nothing ever points at a real server.
  - A run settles every centre's queued rows, including those of other agents' runs. That is expected. Assertions search Mailpit by recipient and subject, never by total count, and nobody clears Mailpit.
  - T5's "exactly the §9 table" runs on a throwaway database, dropped afterwards.
- **P6 — T6 can start first.** §11 calls it independent. It may run beside T1, ahead of phase D.
- **P7 — Keycloak's theme evidence uses a throwaway container.** The shared Keycloak bind-mounts the theme from the main checkout, which lags while agents push. T6 runs its own container from the worktree on a free port, with SMTP at Mailpit, and never recreates the shared one. The orchestrator applies `emailTheme` to the shared realm after resyncing the main checkout.
- **P8 — The live copy.** Agents never start `notifications:loop` against the owner's live copy. The orchestrator does that after T5, and migrates the live database first.

## Phases

- **A:** T1, with T6 alongside it (P6).
- **B:** T2 ∥ T4. Both need T1.
- **Drawings:** G-N3–G-N5 (P4).
- **C:** T3. It needs T2 and the drawings.
- **D:** T5. It needs T3 and T4.
- **Drawings:** G-N1, G-N2 (P4).
- **E:** T7. It needs T4 and the drawings.
- **F:** QE, then `/wiki-sync`.

Dependency summary: T1 → {T2, T4}; T2 + G-N3–G-N5 → T3; T3 + T4 → T5; T4 + G-N1, G-N2 → T7; all → QE.

## Review Focus

§12 lists the cases reviewers check against the design. These are the failure modes the design implies but no task's tests exercise; each test below is added to the owning task.

1. **The customer corrects their e-mail after the row was written, or removes it.** The mail goes to the address on the profile at send time, or nowhere.
   - T2 test: a pending row, then the profile's e-mail changed → sent to the new address; removed → `skipped` / `no_address`.
2. **One broken row.** A source that throws on one row must not hold back the rest of the queue or another centre.
   - T2 test: a stub source throwing for one row: that row follows the retry path, the later rows of the same centre are sent, and the next centre runs.
3. **Czech in the headers.** A centre name and subject with diacritics must arrive readable, in one header line each.
   - T3 test: centre "Šťastná hala – Žižkov" and a subject with "ř": `From` and `Subject` decode to exactly those strings in the rendered message; the same in the Mailpit evidence.
4. **Images turned off.** Many mail clients block inline images, and the QR is one.
   - T3 test: the text part and the HTML's visible text name the day, time and court of every court, the QR images have a useful `alt`, and the mail links to the booking.
5. **The centre changes the reminder lead between sweeps.** A customer must not get a second reminder for the same start.
   - T4 test: a row written at lead 24, then the lead set to 48 and the sweep rerun → no second row for that booking and start; a lead lowered to 12 after a reminder went out → none either.

## Implementation notes (running)

### Design decisions

- T1: the watch key's version is a string in `dedupeIds` (`String(booking.version)`), as `booking_moved` does with its revision; `outboxRow` stays unchanged. A freed booking's `startsAt` and `endsAt` in the payload are ISO strings of the freed window. After an online confirm a booking's version is 1, so its first key ends in `:1`; a desk booking's ends in `:0`.
- T1: `test/config/.env.test` points `SMTP_HOST` at `smtp.bookthesport.test`, which does not resolve, so a suite that forgets the fake sender fails instead of filling Mailpit. `SMTP_USER` and `SMTP_PASSWORD` treat an empty value as none, so `.example.env` can list them.
- T6: the plain-text bodies keep the bare link on its own line, because `e2e/web/support/mailpit.ts` `actionLink` reads it from there. The theme also states `locales=cs,en`, as the login theme does. Invitations and every other Keycloak e-mail stay on the bundled copy through `parent=base` (checked: an `execute-actions-email` still renders).
- T4: `alreadyTold` compares against the current lead, and each booking of an order is judged alone: one court made late does not cost the order's other court its reminder, and the row stays one per order and start. Only a booking's latest `moved` event counts. `reminderLeadHours` on `MyProfileDto` costs `/me` one extra read of `centre_settings` (in `MeService.readAt`), in the same tenant transaction.
- T2: `MailMessage` (`mail-sender.port.ts`) holds plain values only: `from { name, address }`, `replyTo`, `to`, `subject`, `messageId`, `headers`, `html`, `text`, `inlineImages { cid, filename, contentType, content }`, `attachments`. `html` is nullable for now.
- T2, **for T3:** `renderPlainMail` in `mail/compose-mail.ts` is a stand-in that gives a text part only, and ignores `codes`. T3 replaces it at its one call in `notifications-send.task.ts` with `renderMail`, adds the QR images, and makes `html` non-null. §7.1's `MailCentre` has no colours or font, so T3 also has to get `accentColor`, `secondaryColor` and `fontPairKey` to the layout from `mail-centre.reader.ts`.
- T2: the claim passes its instant as ISO text cast to `timestamptz`. A bare `Date` parameter arrives without a zone and is read in the session's time zone (found by the pg test under `SET LOCAL TIME ZONE`), and `updated_at` has no zone, so it is written `AT TIME ZONE 'UTC'`.
- T2: `@types/nodemailer` is on 8 while `nodemailer` is on 10 (no newer types published, and 10 ships none). The calls used compile, and the evidence ran them against Mailpit.
- T3: date, money and phone formats are in `src/notifications/mail/mail-format.ts`, because the customer's student source needs the date and may not reach `src/booking/`. Money and phone follow `web/src/utils/money.ts` and `phone.ts`, times follow the web's `formatMinute` (no leading zero, "8:00"). Weekdays and months are `Record<Language, …>` rather than `Intl`, so a new language fails the compile and an ICU update changes nothing.
- T3: the QR PNG is 360 px shown at 180 (`.qr`'s box), with a 2-module quiet zone inside the image, level M, in the text colour. The options are exported as `QR_PNG_OPTIONS`, so a spec or QE can regenerate the same bytes.
- T3: the code's `alt` is a field of its own, because the moved caption "Kód zůstává stejný." says nothing with images off: "QR kód rezervace · Kurt 2" / "Booking QR code · Court 2".
- T3: the student source also ends `stale` when a later membership of the same status exists, not only when this row's date changed. The sweep treats only a status's latest end as its end, so the send-time check matches it.
- T3: "taken" for a watch's window uses `blocksTime` (`booking_no_overlap`'s predicate minus stale holds), as the code comment on that function says every insert path does: a stale hold no longer blocks the time, so it should not stop the e-mail.
- T7: the out-of-range reminder is G-N1's X with the tooltip, not the line under the row the other rule cells use. `AutosaveCell` takes that form when it is given no `errorId`, so the hold, tier and late-cancel cells are unchanged. The cell reads "48", "48 h" and "48 h před začátkem" in either language, through the `hoursBefore` unit.
- T7: the profile toggle saves through `PATCH /me/profile` in a mutation scope of its own, with `useImmediateSetting`, like language and marketing.
- T5: the stories play on Padel Kurt 1 and 2 at jih (no seeded list, no other seeded booking; 300 Kč an hour through `unlistedHourlyMinor`) and Court 1 at sever (its published list). The walk-in has 19:00 on Kurt 1, so all stories start tomorrow and no court is one of the sold-out days'. `scripts/notifications-loop.mjs` refuses `ENV` stage or production and any `SMTP_HOST` other than a local one, and a failed task never stops the next round. It runs ts-node in transpile-only mode (a round takes about 5 s), and `-- --built` runs `dist/cron/*.js`.

### Deviations

- T1: `src/notifications/notification-source.port.ts` and `src/notifications/mail/mail-sender.port.ts` are **not shipped; T2 creates them verbatim from §7.1 and §7.2** with their first consumer. knip (unused file, unused exports) and depcruise `no-orphans` refuse a file nothing imports, and a spec written only to import them would game the gate (same call as customers T1's `config.ts`). `MailMessage` is undefined in §7.2, so T2 defines it.
- T1: `nodemailer` and its types land with T2, `qrcode` and its types with T3, because knip fails on an unused dependency. **Each of those tasks changes `api/package.json` and `package-lock.json` and needs its own install**: a junctioned `node_modules` writes into the main checkout, which other agents share.
- T1: the §7.3 lifecycle test (moved out, back, cancelled) is in `booking-move.e2e-spec.ts`, which has the move helpers, not `watches.e2e-spec.ts`. It asserts three rows, not §11's two, because each of the three steps frees a window in the watched evening: both moves here stay inside it. `watches.e2e-spec.ts` has the key and payload of both forms; `hold-expiry.e2e-spec.ts` already pins the order form.
- T1: the mail config test is its own suite, `test/notifications/mail-config.e2e-spec.ts`. It validates `ConfigSchema` as boot does and reads `AppConfigService.mail`. The evidence ran on a throwaway database in the dev container, not the shared one, so other agents' trees keep working until the orchestrator migrates it.
- T6: §2.7's "Pokud jste o to nežádali, e-mail ignorujte." is gendered, so the reset e-mail says "Pokud žádost nepochází od vás, e-mail ignorujte." (gender-neutral copy wins over the design's text, orchestrator decision 3). The en line matches it.
- T6: no e2e spec changed. §11 expects the sign-up and reset specs to assert the subjects, but none does: they only read the action link. The evidence ran that same regex on the new e-mails and opened each link (verify returned to the app with `emailVerified` true, reset opened the new-password form).
- T4: `BookingReminders.writeDue(tx, centre: { id; lead }, now)`, without §11's `timezone`: the sweep compares instants only, so nothing would read it.
- T4: §11's evidence stops at the rows. `notifications-send` is T2 and T3 and was not on main, so the Czech and English e-mails in Mailpit are for T5 and QE. It ran on a throwaway database, because the seed has no Eva or John yet (T5): the Czech row is `test-customer` at jih (one booking moved into the window by SQL, there only), the English one `test-customer` at sever.
- T2: `claimBatch` returns `ClaimedRow`, §7.1's `OutboxRowView` plus `attempts`, because the backoff needs the attempt. The port's view stays verbatim, so a source never sees it (the object it receives does carry the extra field).
- T2: §11's evidence "with `SMTP_PORT` at a closed port and a row of a real kind" cannot run on the bare worker: the source set is empty, so the row ends `no_source` before SMTP. The closed-port and Mailpit runs used a throwaway script binding one stub source through `@nestjs/testing`, with the real `NotificationsCronModule`, `SmtpMailSender` and database. Deleted afterwards.
- T2: on top of §5.2's 535, the auth replies 530, 534 and 538 are `unavailable` too: all four are about our login, not the recipient. A retry log line (`pending`) also uses `NOTIFICATION_FAILED`, with `outcome` null, and a bug's line adds `reason` (`err.name`, §5.2) to §6's fields.
- T3, against §7.1's port: `MailBlock`'s `facts` is replaced by `court` (`label`, `title`, `when`, `past`), because the frames draw a court as a title over a time, with a caption and a muted form on the moved e-mail, which label-and-value rows cannot say. `codes` gains `alt`, and `MailCentre` gains `look`. `TenantTx` is exported from the port for the sources.
- T3, against §11: `renderMail` takes a fourth argument, `language`, for `<html lang>`. `raw()` (§2.5) is not shipped: `html` returns its own class, and only that class passes through unescaped.
- T3, against §8: `mail-layout-pure` as written forbids the layout importing `mail-html.ts`, which §2.5 requires. The rule now excepts that one file, which imports nothing; its comment says so.
- T3, against §2.7: with nothing to pay on an unpaid order (total 0), the confirmation has no price line. "Cena 0 Kč · zaplatíte na recepci" would promise a payment that does not exist.
- T3: the evidence ran on a throwaway database (`bts_nt_t3`, dropped), with Mailpit as the only SMTP target. On it, by SQL only: a court moved inside the fee window for the fee e-mails, `created_at` aged and the lead set to 168 for the sweep, a hold's expiry passed, `trusted_pay_later` for sever's customer (sever's rule needs a payment that does not exist yet), the fee debts removed so the same customers could book again, and a skript profile, group and membership (the seed has no skript customer). English at jih uses `test-customer-trusted` and `test-customer` with the profile language set by SQL.
- T7, strict, D1: `screen-account-profile` draws a fixed "Připomenutí 24 h před rezervací"; the row shows the centre's lead.
- T7, strict, D2: the drawn row "Konec studentského statusu a členství" stays out until those e-mails exist.
- T7, strict, D3: the confirmed page says "posíláme", not the drawn "poslali", because the worker sends within a minute.
- T7, strict, orchestrator decision 3: the G-N1 caption is only "Připomínky si každý může vypnout v profilu." The drawing's "0 = bez připomínky." and its "Zákazník" are gone.
- T7: the evidence used the Playwright fallback, not `agent-browser` (dev-environment caveat), on an own api and Vite. The watch notes and the closure caption were checked by component tests only: no sold-out day or closure was made on the shared database.
- T5, beyond §9, so that a first run cannot flood Mailpit. (1) The seed ends as `skipped` / `too_late` every other `pending` or `sending` row in every centre that is older than 5 minutes, because §2.3's 48 h cut-off passes QE rows younger than that; the 5 minutes spare a row someone is checking right now. (2) It writes a `skipped` / `too_late` `booking_reminder` row for every other confirmed booking starting within 168 h (134 on a fresh seed), because the seed dates its bookings a day back, so the first sweep would remind them all. Only Eva and John stay due, which is §9's table, and each run rewrites these rows.
- T5, against §9 and the brief: the loop runs `booking-reminders` and `notifications-send` only, both every 30 s as §11 says. Neither the design nor the plan gives it `booking-holds-expire`, `booking-complete` or `student-status-expiry`, so those stay unscheduled on the live copy, and §9's expired e-mail needed one manual `booking-holds-expire` in the evidence.
- T5: `PEOPLE_IDS.johnSmith` is written by `customers.seed.ts`, so `tenancy-invariants.e2e-spec.ts` excludes him from its list of the identity seed's profiles, as it does Eva. The e-mails of Eva and Martin are set in `notifications.seed.ts`, not `customers.seed.ts` (§11), because neither profile is written there.
- QE fixes, against §14.1 call 5 (orchestrator's decision): **a watch e-mail inside the 15 minutes is deferred, not dropped.** The row goes back to `pending` with `sendAfter` at the end of the limit, uses no attempt, and its truth is read again at that send, because a dropped row left the watcher unheard when the first time was retaken meanwhile. Still at most one e-mail per 15 minutes per watch; a time retaken meanwhile ends `stale` as before. The port gains `MailDeferred` (`{ deferUntil }`) as a third answer of `load`, and the run's log line gains `deferred`.
- QE fixes: `SEQUENCE` in the `.ics` is the booking's highest order line revision (`icsSequenceOf`), the number a move already increments and writes to its event, not `booking.version`, which also moves on check-in and is already 1 after an online confirm.
- QE fixes: `pastHour` (`e2e/web/support/reception.ts`) now starts three days back, outside the completion sweep's 48 h, which fixes every spec using it, not only the paid no-show.
- Owner's copy tweak (strict, no redraw): the G-N1 row reads "Připomenout před začátkem" with "24 h" in a cell sized as "15 min", because "24 h před začátkem" was too long for one input; the mockup still draws "Poslat připomínku" and the long value.

### Tradeoffs

- T1: a move that shrinks a booking inside its old window frees two parts with one `<version>`, so a watch overlapping both gets one row, for the first part only (`skipDuplicates`). T3's truth rule then judges only that part: if it was rebooked and the other is free, the row ends `stale`. Rare (a desk move to a shorter time in the middle of the old one), and adding the window to the key would depart from §7.3.
- T4: lowering the lead can start reminders for bookings the higher lead had skipped: a booking made 30 h before its start is "just booked" at lead 48 and due at lead 24 (seen in the evidence: 48 new rows on 48 → 24, 75 rows and 75 distinct keys). Correct by §2.6, and a start that already has a row never gets a second. A row older than 48 h or past the start is still the worker's to drop (§2.3).
- T2: the centre is read once per batch, the address once per attempt. A logo or name changed during a batch applies from the next one; an address always applies at send.
- T2: **until T3 registers its sources, a worker run ends every young row of a real kind as `failed` / `no_source`, for good.** Nothing schedules it yet (P8), and nobody should run `notifications-send` on the shared or live database before T3 lands.
- T3: every kind on the row's list now has a source, so that warning no longer applies to them. `payment_receipt`, `refund_issued`, `credit_expiry_warning` and `membership_expiry` still end `no_source`, as §5.4 intends; none has a writer yet.
- T3: the fonts are the centre's first family plus `system-ui`, with no web font loaded (§2.5), so most mail apps show the system font, not the Manrope of the drawings. The layout, spacing and colours match the frames at 390 and 600 px.
- T5: after a seed, the seeded bookings other than Eva's and John's never get a reminder, `test-customer`'s included, so a reminder check on those needs a booking of its own. A booking starting more than 168 h after the seed can still get one when its window arrives, if nobody reseeds. Starting the loop without a seed first skips this protection, so the order is seed, then loop.
- QE fixes: deferring undoes part of what call 5 was for. A burst of n times freed on one day, all still free, now reaches the watcher as n e-mails 15 minutes apart, each naming the same day (pinned by "three rows due together" in `booking-mail.e2e-spec.ts`), where the old rule sent one. Ending a row as told when an e-mail went out after it was written and its time was free then would collapse them; that is not what was decided, so it is left as it is.

### Open questions

- T6, against NOT-3: **a password reset ignores the page language once the account has a stored locale.** Sign-up stores `locale` from `ui_locales` on the Keycloak user, and that value beats `ui_locales` afterwards: an account signed up in cs, resetting from an en page, gets the cs e-mail, and the reverse. Signing in with `ui_locales=en` did not change a stored `cs`. An account with no stored locale follows the page. So the e-mail follows the language at sign-up, not the customer's current one. No api change here (`identity-reads-keycloak-users-only`).
- T3: **the status e-mail always says "Studentský status".** The sweep follows the group's rules (any desk-verified document group), not a "student" flag, so a centre's other document group (a pensioner's card, say) would get student wording. Plan P1 fixed this copy. Naming the group would need the centre-written name in the subject.
- T7: **nothing on the rules page now says that 0 turns reminders off**, because the decided G-N1 caption dropped "0 = bez připomínky." The only hint is the X's "Zadejte 0 až 168 hodin." If admins should see it at rest, the caption needs the sentence back; the mockup's G-N1 frames still carry the old caption.
- QE fixes: **`notifications-send` "stops taking turns" was not reproduced and not changed.** QE saw one failure in 6 pg runs. Here: 12 whole-suite pg runs and 40 repetitions of the test under CPU load all passed, and QE's failure output was not available. Reading the code, `Date.now` is only read for the budget and Prisma's logs and timers use real time, so the only way to fewer than 20 e-mails is a row's transaction failing (2 s `maxWait`), which logs `NOTIFICATION_FAILED` with its `reason`. That is unproven: the next failure's log should settle it.
