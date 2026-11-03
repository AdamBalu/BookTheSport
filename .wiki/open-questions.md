# Open questions

Unresolved questions for BookTheSport. A question is a top-level bullet under a `##` / `###` section; its answer is recorded in place as a `- Resolved …` sub-bullet. Landed only via `/wiki-sync`.

Sections older than "Customer booking follow-ups (2026-10-30)" are in [open-questions-archive.md](open-questions-archive.md); their open items still stand. Questions resolved, decided or moved elsewhere went there on 2026-11-02, by section, to keep this file under 300 lines: what stays here is open or narrowed. Platform administration through Web and design follow-ups (2026-10-30) moved there verbatim on 2026-11-03.

## Customer booking follow-ups (2026-10-30)

- **Deployment entry for `booking-holds-expire`** (every minute), with the other cron jobs. Owner: hosting.
- **Per-activity cancellation policies** (not drawn; `Activity.cancellationPolicyId` pending). Owner: design, when a centre asks.
- **A played, unpaid pay-later booking becomes debt** once the ledger binding lands (ERD Choice 5); the interim `settledByBooking` counts a booking's lines once `confirmed_paid`, and the per-booking allocation is the ledger binding's job (ADR-0053). Owner: payments / ledger card.
- **A released hold writes no `watch_slot_free` rows** (only expiries and cancellations do), so watchers aren't told about an abandoned checkout. Owner: design.
- **v1 copy that reads oddly without credit or online payment:** "Pak rezervuje jen se zálohou", "Ve výchozím stavu se platí předem", "Kredit nikdy nejde do minusu", "Na kredit · Výchozí". Waits for the owner's decision on moving Credit earlier. Owner: owner.
- **`DayMeDto.blocked` has no period**, so the limit notice can't say "za 90 dní"; proposed additive `blocked.periodDays`. Owner: api.
- **G4 draws nearest free times on a closed day** but §2.11 gives alternatives only for sold-out days. Owner: design.
- **QE pg flake watch:** "ten parallel holds of one slot by ten customers" failed once before the assertion fixes, not reproduced since. Owner: QE at phase-end `test:e2e:pg`.
- **Floating summary on short viewports:** it now reserves space and folds on calendar taps below 820 px high; confirm the behaviour feels right. Owner: owner.

## Customers web follow-ups (2026-10-30)

- **`HitGroupDto` has no group kind**, so search rows can't show the student icon; the card infers the student group as desk-verified with `document` validity. Proposed additive group kind. Owner: customers api.
- **`ProfileSideDto` / `MergePreviewDto` lack side badges and the names of the revoked membership and carried block** that G-M1 draws. Owner: customers api.
- **Staff booking rows on the card aren't clickable** (no staff booking detail yet). Owner: reception-calendar.
- **Search logs `q` when `LOG_BODY_ENABLED=true`** (dev/test): PII in logs; prod must keep it off, and a logging-PII case for `/customers/search` is missing. Owner: customers api.
- **Search p95 ~195 ms** against a 300 ms budget, flaky under CPU load. Owner: customers QE.
- **Dev DB leftovers:** about 259 "possible duplicates" come from agent-created test profiles; cleanup needs the owner's OK. Owner: owner.

## Customers follow-ups (2026-10-31)

- Resolved for customer entities: **Audit values and personal data** (ADR-0063). Other entities stay open.

- **Online sale paths must call `OnlineStandingService.onlineBlocked`** (credit top-up, passes, vouchers, payments). Owner: credit, passes-memberships-vouchers, payments.
- **Merge steps for later data** (credit `profile_merge` ledger transaction, passes, membership products, benefit-card uses, attendance, `ExternalRef`). Owner: each card.
- **Production provisioning** of `bts_customer_search` (BYPASSRLS) and `pg_trgm`, `unaccent`, `btree_gin` before the customers migration deploys. Owner: hosting.
- **`SETTLEMENT.owedPastDueOf`** must be implemented by the ledger binding (ADR-0005). Owner: credit/payments.
- **Support requests notify nobody;** the centre admin learns of one only on the screen or by phone. Owner: notifications.
  - Unchanged 2026-10-31: it needs a staff recipient, which NOT-1 does not ask for. Owner moves to platform-administration.
- **`SupportGrantDto` lacks `approvedAt`, `endedAt`, `endedByName`,** so G-S1's captions aren't complete. Owner: customers api.
- **Support has no group filter:** `GET /customer-groups` isn't a support read; adding it to the support routes (it holds no personal data) would bring G-S3's filter back. Owner: customers api. Related low finding: a support viewer's Studenti badge has no student icon, because `grantableGroups` is empty for support.
- **`PlatformSupportRequestDto` has no centre time zone,** so console times show on the operator's clock. Owner: customers api.
- **Student card type, card number and expiry e-mail** on "Ověřit studenta". Owner: student-status.
- **Czech collation in the list order** ("ch" after "h") isn't applied to the folded names. Owner: design, if a centre notices.
- **`StaffQueryDto` and `CentreSnapshotQueryDto` override `pageSize` with `@IsNumber()`,** so those two lists still accept 1.5. Owner: staff, platform-administration.
- **The request `reason` of a support request is logged with `LOG_BODY_ENABLED=true`** (test env only; support may paste a name into it). Owner: logging.
- **QE not run:** the `seed:volume` typing run for NFR-1 on the real stack (the performance spec ran on its own volume), and the merge dialog's revoked-membership and carried-block rows. Real QR scanner hardware is untested; a burst of keys is. Owner: QE.
- **Low QE findings:** the sidebar role truncates ("Podpora Boo…") where G-S3 and G-M1 show it in full; the "?" button covers a note's ⋯ menu at the viewport edge until scrolled; jih's "Otevřít centrum" goes to its custom domain, which doesn't resolve in dev. Owner: web.

## Reception calendar follow-ups (2026-10-31)

- **Staff booking rows on the customer card** still aren't clickable, though the card's "Nová rezervace" now opens the calendar with the customer picked. Owner: web.
- **Full gate honesty.** A full Playwright run across all specs has not been done since many cards landed; the e2e workspace's `verify` only lists specs. Owner: orchestrator, before a release.
  - Partly resolved 2026-10-31: a Playwright pass ran; a full parallel run is still owed. See "Test coverage gaps from the Playwright pass (2026-10-31)".
- **Device handoff:** the 250 ms long press to drag a booking is unverified on a real tablet; only touch emulation ran. Owner: owner.
- **Charge part after a sibling cancel** stays at the full order amount until a move re-plans it; debt counts fee parts only, so nothing is wrong today. Owner: the ledger binding.
- **Words dropped from the panel** (G-R19, G-R21): `holdExpiresAt`, the current tier's percent, the price group per line, the strike window. Owner: api, if the owner wants them back.
- **Q1:** no recording of desk payments until Payments; a paid booking stays "Nezaplaceno". **Q2:** rows are 28 px with a mouse, 44 px on touch. Both proceed on the design's recommendation and await the owner.
- **The customer calendar's lost-tap window:** the time slots hold quick taps in a ref because the router commits a tap in about 95 ms; the calendar has the same window and was left alone. Owner: web.
- **A wide centre's grid:** one element per row and column, 1 200 cells at 40 courts, not measured in the browser. Owner: web, when a centre has that many.
- **Refused in v1, by design:** staff bookings outside opening hours; moving a booking to another activity on a shared court. **Not built:** printing the day; a remembered default activity per staff member. Owner: design, when a centre asks.
- **Customer booking design §18.7 and G7, G32, G33, G36** are superseded by the per-court time lists in Časy; the plan's running notes record it, the design was not edited. Owner: design.

## Check-in, notifications and benefit card notes (2026-10-31)

These cards are in progress; their status is unchanged.

- **Production realm:** `emailTheme: bookthesport`, and deploy `keycloak/themes/bookthesport` including `email/`. Owner: hosting.
- **Which language should a reset e-mail use?** It follows the locale stored at sign-up, not the customer's current one, because a stored locale beats `ui_locales`; the api may not write Keycloak users. Owner: NOT-3 / identity.
- **Raw queries passing a bare `Date`** rely on the session being UTC; the send worker's pg test found it and passes ISO text. Owner: api.
- **`openRange` callers with no `centreId`** read across centres under the dev superuser. Owner: seed.
  - Resolved 2026-11-03: every seed reader passes its centre (`api/prisma/seed/booking.seed.ts`, `reception.seed.ts`), which also ended the re-seed failure "No regular Monday after …" once `stena` was seeded.
- **Benefit provider limit of 20** counts disabled providers, and providers are never deleted, so a centre at 20 can't free a place. Owner: benefit-cards.
- **Benefit card drawing calls to confirm:** "Použito karet: 2" above the declared count; "Odeberte doplněk, nebo rezervujte přímo na recepci" for a must-prepay customer at the maximum; "Zaplaceno" on the hover card excludes coverage; past waiting blocks stay unfaded. Owner: owner.

## Closing notes for the P1 cards (2026-10-31)

Check-in, notifications, centre administration, benefit cards and customer data are Done. These stay open from their plans' running notes. Each is low unless it says otherwise.

- **A released-after-delay hold tells no watchers** (ADR-0122; one line in LEFT in `api/src/booking/bookings/hold-expiry.service.ts`). A closed tab blocks the slot up to 30 s, also for the same customer; a second idle tab loses the hold after 30 s. Owner: design.
- **Check-in siblings and hover card have no checked-in time** (G-K9, G-K14 draw one; `CheckInSiblingDto` and `BookingHoverDto` carry none). Cosmetic. Owner: owner.
- **Wrong-layout scanner:** a token with no digit, `-` or `_` but with y or z (about 1 in 7,600) reads as unknown on a US-set scanner. If real hardware shows it: on `NOT_FOUND`, retry with the other candidate. Owner: first desk with a scanner.
- **Re-pricing after a desk re-verification:** the owner keeps the confirmed price; a later wish to re-price goes to payments. **Per-kiosk rate limit** goes to XC-23's review. **Attendance statistics** on "Všichni": design, when a centre asks. **`customer_claimed`** has no producer, so `document_unverified` waits for one (student-status or STU-3).
- **The status e-mail always says "Studentský status",** though the sweep covers any desk-verified document group. Naming the group puts centre-written text in a subject. Owner: owner.
- **Nothing on the rules page says that 0 turns reminders off,** because G-N1's caption dropped it (the mockup's frames still carry it). Owner: owner.
- **`notifications-send` "stops taking turns":** QE saw 1 failure in 6 pg runs, not reproduced in 12 runs and 40 repetitions. The next failure's `NOTIFICATION_FAILED` reason should settle it. Owner: QE.
- **Watch deferral:** n times freed on one day reach the watcher as n e-mails 15 minutes apart, where the first rule sent one. Owner: owner, if it annoys anyone.
- **A stolen-phone reset ends Keycloak's sessions, but an issued access token keeps working until it expires** (`accessTokenLifespan` is 1800 s in the dev realm). Production realm should use a shorter lifespan, or check not-before. Owner: hosting, with XC-23's review.
- **Audit log details:** a row shows its first change and "a další N"; the rest is only in the CSV. The file says nothing itself when cut at 50 000 rows (the screen warns). Field labels fall back to English until labelled. Owner: design.
- **One cancel style:** the owner keeps the paper "Zrušit" in every dialog; the mockups still draw 24 dialogs with `btn text`. Owner: design, on the next mockup pass.
- **Benefit report's month list** always offers 24 months (no DTO carries a centre's start). **A refused "Vypnuto"** shows its message twice (toast and X). Owner: web.
- **For a no-show the panel's `benefit` reads `coveredMinor` and `remainderMinor` at the declared cards,** though nothing was covered. Show only the provider and count? Owner: web.
- **At 360 px** the provider dialog's "Název" cuts long names, and the monthly report table scrolls sideways. Owner: web.
- **Unpaid booking with no cards closes the phone sheet after "Odbavit",** as `check-in-fidelity.spec.ts` requires. Should "Nezaplaceno" keep it open? Owner: owner.
- **A person who is also staff at the same centre** keeps their account id on `audit_personal_data_access` and on staff work; the canary has no such person. **A restore into an absent centre** cannot re-apply later erasures (ADR-0089). Both for the lawyer's list and the runbook.
- **`SupportGrant.reason` may name a person** and no erasure reaches it; it is also logged with `LOG_BODY_ENABLED=true`. **A blocked customer can delete and return clean.** Owner: design, owner if a centre complains.
- **`LOG_BODY_ENABLED` must stay off in production:** `POST /me/profile` logs the name with it on. Owner: hosting.
- **Seed gap:** no login account has an expired student status. Owner: seed.
- **Card and design drift to tidy:** G-B2's and G-B9's literal figures differ from the seed; `docs/design-language.md` §5 needs the row height animation as a noted exception; the customer-booking design §18.7 stays superseded by the per-court lists. Owner: design.

## UI left over from this session (2026-10-31)

- **Calendar:** native context menu on unchosen cells can make the next click only close it (owner kept the menu 2026-10-30). Owner: owner.
- **Customer search:** the phone calendar header squeezes search to 180 px; in the new-booking dialog results start below the fold with a keyboard up, so scroll the panel into view on open. Owner: web.
- **Court map:** the desktop panel does not scroll to an off-screen court; a sold-out day beside usable days loses watch and alternatives in Časy on desktop (recorded deviation). Not exercised: reduced motion, 768 px touch. Owner: web, QE.
- **Home:** not checked in the light theme; the biggest case to check is 2 tiles of 343×241 at 1280 with no description. Owner: QE.
- **Contrast:** `primary.dark` hover on a yellow accent has 3.68 (Pokračovat and others). Check the buttons. Owner: web.
- **Autosave check at the left edge of price cells:** the owner may want to look. **Desktop dialog panel** still overflows, left as is. Owner: owner.
- **`.cd-top` in the drawing** may still show a Profil link, though the desktop nav shows the avatar only. **The sport button** is 60 px against 73 px chips; the orchestrator kept 60. Owner: design.
- **Months paste** knows one word form. Owner: web.

## Test coverage gaps from the Playwright pass (2026-10-31)

Run 2 of the pass: 483 passed, 21 failed; 18 passed alone, 2 were stale and fixed, 1 was the dev-server paint budget. QE judged all five cards ready once ADM-5 and BEN-4 flows landed. Worth adding, none blocking:

- **Check-in:** a merge re-pointing attendance; the kiosk sibling reason; G-K17 camera failure.
- **Notifications:** design §9's table in Mailpit.
- **Centre administration:** a merged customer through both profiles; walk-in and dismissal rows; filters on Back.
- **Benefit cards:** a new activity row; a late cancel on a pending use; off on a disabled provider; a coverage change after declaration; 768 and 1024 px.
- **Customer data:** desk confirm on an anonymised profile; `no_address` outbox; a platform admin's Keycloak login kept; a person also staff at the same centre; 768 and 1024 px. The canary scan does not cover files on disk or Mailpit.
- **The tooling:** a full parallel run has not been done (owed at the end of this batch); 4 workers in api e2e took 14.6 min, 2 unmeasured; `reception-calendar.spec.ts:64` and `:131` failed in dev shards too; `customer-search.spec.ts:71` fails on preview (timing); the spec map needs a review.
- **Flakes to name if they recur:** `booking-picker.spec.ts` on full runs; "coverage changed during the hold" once in a group run; the customers, account and form vitest group (2 unnamed failures under load); `ClosureDialog`'s timeout under load.
- **Process kills:** "exit 127" on api and Vite. It is likely how any killed process shows here; the owner was updating the agent stack that day. Investigate only if kills continue after the evening of 2026-10-31. `scripts/stack-exit-log.mjs` now tells a stack's own exit from an outside stop.

## Money cards in progress (2026-10-31)

- **Payments T1 → T9:** the seed must keep `test-customer` free of debt on a copy not reseeded for six days (the Tennis six days out becomes a debt). **G-P5's "Poznámka"** is dropped in W3 (owner delegated). **Number series backfill** under FORCE RLS for a non-superuser owner is unproven: the dev owner is a superuser. Owner: payments QE.
- **Comgate simulator assumptions:** nine in the payments plan's T4 note extend the first-contact checklist, design §16.
- **Credit:** a `CREDIT_TOP_UP_OFF` refusal reaches the dialog only from a stale screen. Owner: CW2.
- **Answered by the data-migration design, closed when its tasks land:** customer numbers vs imported numbers (§10.2), review of imported archived catalogue items (§3.4), `CustomerCardDto` profile origin (§10.3), the importer writing `BookingParticipant` (§8.1), imported attendance `CheckInMethod`, `ExternalRef` re-pointing and erasure (§10). Payments' amendments §2.1, §2.2, §2.7, §7.8: check them against the plan before T5a.
  - Narrowed 2026-11-02: review of archived items, profile origin, participants and `ExternalRef` have landed. Customer numbers became "Adopted profile numbers" under "Import and restores (2026-11-02)". Check the payments amendments at I14.
- **Process wording:** CLAUDE.md's QA doctrine point 5 should reflect ADR-0121. Owner: owner.

### wiki-staleness 2026-10-31

- `.wiki/features/customers.md` and `.wiki/features/platform-foundation.md`, not touched by this sync, still link their ADRs as `decisions.md#adr-…`; the ADRs live in the archive files. The ids resolve; the anchors do not. Repair on each card's next touch. The `/wiki-sync` staleness gate names only `decisions-archive.md`: read it as `decisions-archive*.md`.

## Before the first live centre (2026-10-31)

Nothing here blocks building. Pointers, not copies: the answer's place in the code is named in each design.

- **Accountant:** payments design §17 (items 1–12; item 4 holds a Slovak centre back from desk payments); credit design §16 (Q1, Q2, Q10–Q13, Q14); passes design §19.1 (A1–A9); customer-data design §2.7 (retention periods). Replaces the "VAT" line in [open-questions-archive.md](open-questions-archive.md) and "VAT on a cancellation fee line" below.
- **Lawyer:** credit design §16 (Q3–Q9, Q14, Q15); passes design §19.2 (L1–L7); customer-data design §2.7; data-migration design §16 item 2 (keyed hashes of erased people, dated marketing consents); payments design §17 item 13 (privacy notice); the GDPR processing contract (spec §11 item 10), which also blocks the first migration.
- **Lawyer, this session:** does delivering phones and notes to the browser in the hover prefetch count as a view under XC-16 (ADR-0123)?
- **Lawyer, centre modules (2026-11-02):** the privacy text on attendance and the entry code.
- **Accountant, centre modules (2026-11-02):** VAT on a 1× pass sold and drawn at once.
- **Hosting, database (2026-11-02):** the session time zone stays UTC, since `created_at` columns are plain timestamps.
- **Comgate account:** the first-contact checklist in payments design §16 plus the plan's T4 additions; the switch per environment in the plan's "Owner handoffs"; real Apple Pay and Google Pay.
- **Security review (XC-23, plan task S1):** notify, credentials, refund permission, tenant isolation, voucher codes, the gate and void routes; only then `PAYMENTS_LIVE_ALLOWED=true`. Includes the production Keycloak items in "Accounts and sign-in (2026-10-29)" in [open-questions-archive.md](open-questions-archive.md).
- **Sender domain:** `MAIL_FROM_ADDRESS`, SPF, DKIM, DMARC, the SMTP secret per environment, Keycloak's `smtpServer` and `emailTheme: bookthesport` (notifications design §16).
- **Devices:** tablet camera and https on the centre's network, USB scanner on a Czech Windows layout, a tablet on the kiosk screen all day ([check-in card](features/check-in.md)); the 250 ms long press on a real tablet; the search panel with a real phone keyboard; the length toggle's hover on a real phone; `screen-sign-in`'s six cells on a phone.
- **Hosting, deployment entries:** `booking-holds-expire`, `booking-complete`, `booking-reminders`, `notifications-send`, `student-status-expiry`, `customer-anonymise` (daily), `account-erasure-finish` (hourly), `staff-role-reconcile`, `web-hosts-ensure`, and with their cards `payments-work`, `comgate-ips-check`, `credit-expiry`, `products-work`, `import-purge`.
- **Hosting, secrets and roles:** `bts_customer_search`, `bts_customer_erasure`, `bts_import` provisioned before their migrations; `PAYMENT_SECRET_KEYS`, `IMPORT_TOMBSTONE_KEY`, `PAYMENT_EGRESS_IPS`; voucher PDFs encrypted at rest (passes design §19); backup retention.
  - Added 2026-11-03: `VOUCHER_CODE_PEPPER`, set once per deployment and never changed (ADR-0155); deployment entries for the import's daily `import-purge` and the cron jobs above have no config yet.
- **Data:** the first real export file and the channel for receiving it (data-migration design §22); a centre's terms on credit (credit design Q15).
- **Accountant, from the reviews (2026-11-01):** an invoice on a payment drawn on credit or a voucher (`invoiceAllowed` doesn't decide it); a correcting document for an accepted refund that later fails, whose credit note stands, and a re-issue writes a second; VAT rows (top-up receipts have none, a non-CZK company has no decided rates); the date of taxable supply on an invoice; late money's documents, printing the order's current lines pro rata.
- **Lawyer, credit expiry mail (2026-11-01):** "Kredit {amount} u {centre} propadne {date}.", now with the `lapsesOn` date (ADR-0127).
- **Comgate, real `PUT` (2026-11-01):** the credentials check sends the test flag even when the centre is live; check it against a real account before go-live.
- **Production import (2026-11-01):** the `bts_import` role before `20261101110100_import_tables`; `IMPORT_STORE_DIR`, `IMPORT_TOMBSTONE_KEY`, both required in stage and production.

## Closing run of the money cards, not done (2026-11-01)

The owner closed Payments, Credit and Passes without these; [ADR-0131](decisions-archive-4.md) has the evidence. None reopens that.

- **Requirement walk:** no evidence that CRD-1–3, CRD-5, CRD-6 and PAS, MEM, VOU were walked one by one. Next: `quality-engineer` walks them on a fresh stack, a verdict per requirement, before the first live centre.
  - Still open 2026-11-02: the walk of Credit and Passes has not been done.
- **Independent review:** not done for the start date, on-demand documents, audit keys (`df0cedc5`) and the import work. Next: `code-quality-engineer` at high risk on those diffs, in the next batch.
  - Narrowed 2026-11-02. The import work: reviewed at `9a143856`, reported as no critical, 5 high, 6 medium; the plan's "Review H1" to "Review L4" notes and their fixes are in git. The API side of the start date, play date, on-demand documents and audit keys: reported as reviewed with nothing concrete; the report is outside git, so the repo can't confirm it. Left: the web side of `b633efa1` and `7b9bc8af`.
- **A clean full run on the last commit:** none exists. Next: `node scripts/e2e-parallel.mjs --shards 4` with a QE verdict table, judging first `admin-resources.spec.ts:109`, `centre-administration.spec.ts:290` and `reception-calendar.spec.ts:959` (the first paint), then `node scripts/verify.mjs` and `npm run test:e2e:pg`, at the next batch end.
  - Narrowed 2026-11-02, from the QE report on sport-presets, whose logs are outside git, so the repo can't confirm the results; it confirms only that the commits and tests exist. `admin-resources.spec.ts:109`, `centre-administration.spec.ts:290` and `reception-calendar.spec.ts:959` (the first paint, passing on its production stack) passed in the full browser run at `d3e68d45` and a rerun. `node scripts/verify.mjs` at `481014c1`: 2 stale api failures and a mobile environment failure, each with a verdict. `npm run test:e2e:pg`: 65 of 69, fixed in `d9a1ebff`; no later full run of either is on record. Left: one clean full browser run.
  - Narrowed 2026-11-03, from the closing QE pass of centre modules and data migration, whose logs are outside git: one full run, `node scripts/verify.mjs` with 1 api fixture failure and 4 web test races, `node scripts/e2e-parallel.mjs` on 2 shards 671 passed and 9 failed, all 9 green alone, no product bug; the test fixes followed (ADR-0159). Left: a clean full run on one commit.
- **Silent test-stack deaths:** unknown on a quiet machine. Next: in that run, nothing else on the machine, and read the shards' restart lines against `scripts/stack-exit-log.mjs`'s log line.
  - Still open 2026-11-03: the closing run was not quiet either (the owner was gaming; a shard's api restarted twice under memory load).

## Money cards, carried over (2026-11-01)

From the plans' running notes; not rechecked since. All low, none blocks.

- **For the owner:** a payment landing between a court's start and end still confirms (review item 11); a goodwill use is drawn last in value terms; a membership bought ahead leaves a gap on the horizon, overrulable; a product's name stays in its audit values (V2); expiry that took test money can be restored as real credit after the switch (`restoreExpired`).
- **For the owner or lawyer:** a desk download of a voucher whose buyer was erased isn't logged (V6). A crash during prepare can leave an unserved PDF with a never-valid code; nothing sweeps these.
- **Membership reminder:** it reads `reminderEmails`, so turning off booking reminders stops it too; the drawn second switch was never built (V11).
- **Lost push:** a late `PAID` on a plain `cancelled` attempt whose push is lost is found only by a refresh of the return page (§5.5).
- **Small:** going back to a paid order's checkout reads "Čas na dokončení vypršel"; nothing stops archiving a group or activity a live product names (a sale then refuses).
- **Likely flakes:** `reception-move.spec.ts:309`, the fidelity family of `customer-data.spec.ts`, the customer search performance suite under load; `notify-source`'s `beforeAll` over 30 s, even alone.

## Spec wording behind the app (2026-11-01)

- **CAL-7** says "accent outline, MS" for cards to verify; it is now a dashed caution frame, with the accent ring outside it when selected (mockup updated; wiki-sync doesn't edit the spec). Next: change the sentence in `docs/spec.md` at the next spec edit. Owner may check that the selection ring on a yellow accent in light isn't too faint.

## Presets, price reads and owner tweaks (2026-11-02)

- **P1, the surface name is hidden in the calendar view when courts share one value.** A named surface should read beside a court even when every court in view has the same surface. Owner: web.
- **Reception's sport dropdown scrolls with no cue** that the list goes on. Owner: web.
- **Move preview still answers 409** on a time without a price; the other reads answer 200 (ADR-0137). Owner: owner.
- **Unpriced cells aren't marked** in the calendar or in Časy. Owner: design.
- **Desk create only toasts `PRICE_UNAVAILABLE`,** with the old quote still showing. Owner: web.
- **Seed dates run out:** every dated price list ends in 2027, and two Playwright tests of the unpriced answer fail from 1 May 2027. Owner: seed.
- **Pricing design §4, §5 and the customer-booking text** still describe a 409 on a preview. ADR-0137 supersedes them. Owner: design, at the next edit.
- **The `control-edge` sweep** did not audit select triggers, chips, inputs, segmented controls, `/self-check-in` or the kiosk (ADR-0138). Owner: web.
- **Review of the presets web batch:** a report says T7 to T9 were not reviewed; `824417a3`–`9dadf23b` fixed what the review of batch A and the price reads found. The tasks were medium risk (ADR-0121), so none is owed by rule. Unconfirmed from the repo. Owner: orchestrator.
- **Flakes to name if they recur:** `centre-look.spec.ts:679`, `staff-phone-nav.spec.ts:48`, payments-fidelity's G-P6 debt notice, G-B5 `CheckoutCards` under load.
- **Spec-side leftover:** the modules design's §14 and §9.8 example "Vypnuto: Rezervace, Kredit" can't happen under MOD-2's rules, which keep Rezervace or Permanentky on. Owner: design.

## Platform console and centre links (2026-11-02)

- **Two links still use the custom domain in dev:** the setup invitation's redirect (`PlatformCentresService.senderFor`) and `webHost` in the console list; `centreLinkHost` is the rule everywhere else. Owner: platform-administration.
- **Should a platform admin be offered customer onboarding at all?** Kept: only a deliberate press creates a profile. Owner: owner.
- **Watch: two blank pages under load** (the console's sign-in callback, and `/` after a revoke); not repeated, not explained. Owner: QE.

## Import and restores (2026-11-02)

- **Adopted profile numbers:** an adopted customer keeps our number, so an old printed card finds nothing (design §10.1 taken over §10.2). Owner: owner.
- **Across a restore:** a customer block, the `reminder_emails` opt-out and a repeat refund are not carried the way access is (ADR-0143). What should each do? Owner: design.
  - Narrowed 2026-11-03: block and opt-out are carried (ADR-0152). Left: a repeat refund, and a blocked customer added since the snapshot gets a fresh unblocked profile on signing in again. Known limit: a watch changed since the snapshot rewinds and can still mail.
- **A failed chunk names a seq range, not a row** (NFR-11). Owner: data-migration.
- **A student status ending in the first 11 days after go-live gets no notice.** Owner: data-migration.
- **Adoption of soft-deleted rows:** review L3 fixed exceptions and closures; `liveByName` and the other keys in `ADOPTIONS` were not checked. Owner: data-migration.
- **A true overpayment** can't be carried until credit loads (I14); today the centre settles it in the old system first. Owner: data-migration.
  - Narrowed 2026-11-03: credit and debts load since I14, with `bookings_overpaid` in `verify` (must be 0); whether an overpaid future booking now carries to credit isn't recorded in the plan. Owner: data-migration.
- **A batch held back from the purge** keeps personal data past its 30 days while nobody acts (`IMPORT_PURGE_HELD_BACK`, review M6). Owner: lawyer's list.
- **Prelive note:** `/check-in` and the support layout have no G-M2 note; `/self-check-in` was not walked. **Audit lines** drop the file name from `commit:<file>`. **Copy:** I9's report reads "1 lidí bylo". Owner: web.
- **`customer-data.spec.ts:1344` was red on main** at W1; not rechecked here. Owner: QE.

## Modules and entry, while building (2026-11-02)

- **`arrive` ignores the stored `checkInMode` when the module is on** (`api/src/products/entries/entries.service.ts`). Owner: centre-modules.

## Centre modules at close (2026-11-03)

Centre modules is Done. From its plan's running notes and the review; each is low unless it says otherwise.

- **Switch order matters for a new centre:** its policy refunds to credit (`defaultBookingRows`), so Kredit refuses to go off until the policy changes, and that route needs Rezervace. Kredit first, then Rezervace, works; the other way round needs Rezervace back on. Owner: design.
- **Same-day entry undo answers 404 once Check-in is off** (`entries.undo` needs both Check-in and Permanentky). Owner: centre-modules follow-up.
- **"Vypnuto, ale" has no owner:** money that lands in an off Kredit (ADR-0150) shows on the console only; nothing alerts anyone, and `credit-expiry` against such a balance was not exercised. Owner: owner.
- **Still reachable with Kredit off:** a no-show of a started booking, a free staff cancel of a running booking under a closure, a manual refund of credit money on a played booking or a holding, a voucher voided after the switch. Each lands on credit by ADR-0150. Owner: owner.
- **An admin who moved the policy off credit** keeps reading "storna vrací peníze na kredit" until the courts on the old version start, with no way out but waiting. Owner: design.
- **`TopUpOutcome` links to the wallet after Kredit goes off.** **G-CM7** draws "1 vstup · Koupíte na recepci" on the passes page, but `GET /me/products/at-desk` answers `[]` where a gateway exists, so at `stena` the desk's product shows on the home page only. Owner: design.
- **Esc after a desk sale at phone width** doesn't close the sheet: the focus goes back to a "Prodat vstup" that has gone. A tap and the drag work. Owner: web.
- **Left on purpose, staff can still see of an off module:** the look editor's preview, the audit log's "Rezervace" filter, the customer export's columns, the merge dialog's block line, the go-live dialog's counts, "Firma a platby" with Online platby off. Revisit if a centre is confused. Owner: owner.
- **Watch:** an unexplained `networkidle` hang on jih's desktop admin about 15 pages in; one stalled `page.goto` on `stena`; web console CSP and `:first-child` warnings. Owner: QE.
- **No verdict recorded** for `sport-presets.spec.ts:613` (Squash tile colour on the public home) and `desk-passes.spec.ts:420` (Kalendář heading after the sign-in redirect; the spec passed alone). Owner: QE.
- **Load more can skip an order** crossing a page boundary when one leaves the upcoming list: `GET /me/orders` and `GET /me/bookings` page by offset. Owner: web, api.
- **Should `MyOrderDto` gain `confirmedAt`?** Pay-later's success moment reads router state today. Owner: api.

## Data migration, built (2026-11-03)

Built; G1 closed; QE2 green. R1, the rehearsal, needs a test environment. From the plan's running notes and the two money and import reviews.

- **R1 rehearsal** needs a hosted test environment with a real export file (design §22). Owner: owner, hosting.
- **Not verified in a browser:** using an imported pass or redeeming an imported voucher at checkout; `revert` and `golive`. Owner: QE at R1.
- **Imported documents:** the 20 MB PDF limit is the agent's choice. A PDF with no customer in the file is `internal`, though its text may name someone. Owner: owner.
- **An imported voucher has no purchaser,** so it is a bearer instrument in no customer's holdings (owner aware). **An imported membership ending within 7 days** gets `membership_expiry` soon after opening, and the go-live sheet doesn't count it. Owner: owner.
- **Debt readings, each a product call:** a debt with no booking has no row, so the wallet's rows can sum below its total; a written-off history booking reads "Zaplaceno"; `orderPayableMinor` of an upcoming court includes a past sibling's debt; a refund after play writes a native debt down rather than reopening it. Owner: owner.
- **A charge written off on an upcoming booking that becomes a no-show:** `payment.outstandingMinor` 0 while `fee.outstandingMinor` is the whole fee, and the write-off and the revenue reversal count the loss twice (review L1). A reporting problem, no cash path. The staff card still shows the storno X after a write-off. Owner: accountant.
- **Review lows left:** a fee part with a future `due_at` shows "Dluh" while the wallet says nothing (L2); PDF file names survive erasure and purge in `ImportBatch.counts` (L4); a changed `as_of` with the same balance posts nothing, so the expiry anchor stays old (L5). Owner: data-migration.
- **Accepted:** voiding an imported membership doesn't void the free-time passes loaded beside it (the runbook says to void them); a code under 8 characters can't be found by last four; `bookings_overpaid` can hold `golive` while a gateway refund is pending. An imported voucher hashed before ADR-0155 reads as changed on a repeat load; no real load exists yet.
- **A void with no refund keeps no free-text note** (needs a column). **No-show and move** give no reason when imported money goes to credit; only the cancel dialog names it. Owner: design.
- **Not checked:** whether a receipt paying a history debt prints the old source price. Owner: QE.
- **G1 not measured:** `adapt`, a slow disk or a remote database, two centres loading at once, a final load over many staff edits, more than 500 PDFs. Owner: hosting at R1.
- **Tests:** `e2e/spec-map.json` lacks the import step files; spec-local booking helpers (`booking-constraints`, `booking-move`) don't take `freeSlot`; `kurt4Closure` can overlap another closure; other `day(14)` evening specs can hit the seeded 17. 11. holiday on other dates; no two-desk e2e spec for a second entry. Owner: QE.
- **Flaky under memory load at the closing run:** `accounts-sign-in.spec.ts:199`, `notifications-delivery.spec.ts:284`, `centre-administration.spec.ts:1063`, `check-in-entries.spec.ts:119`, `check-in-modes.spec.ts:84`, `reception-calendar.spec.ts:530`, the customer data "Exportovat" control, `payments-desk.spec.ts:56` on a used database, `my-bookings` ECONNRESET then `SLOT_TAKEN`. Owner: QE, if they recur on a quiet machine.

## After the closing run (2026-11-03)

From the data-migration and centre-modules plans' running notes after close, and the review of `a4d6416a`. Each is low.

- **A reverted batch's stray-number documents** (`DOCUMENT_NUMBER_STRAY`) leave no reserved number, so a later counter can print one again unless the batch is re-committed (review L4). Holding numbers outside `billing_document` is a schema change. Is the runbook's "a revert always needs a new check and commit" enough? Owner: owner.
- **A schema change refuses older snapshots:** `importedLastVisitAt` changed the schema fingerprint, so a pre-deploy snapshot answers `SCHEMA_CHANGED` to `revert`. Recheck any batch in flight across a deploy. Owner: data-migration, at R1.
- **The phone customer list shows no last visit** for anyone, native or imported; the column exists on desktop only. Owner: design.
- **The desk draw route takes a membership's free-time pass** while the QR entry refuses it (older than ADR-0160). Owner: passes.
- **Icons:** `docs/html/files/mockups.html` still draws the old marks until a mockup refresh (ADR-0163). Not checked in a browser: the swaps in merge, duplicates, check-in benefit, payment return, the platform menu and the audit log. Owner: design, QE.
- **Sport presets carry no unit word,** so bowling reads "4 kurty"; a lane word ("dráha") is new copy the mockups would draw first. Owner: design.
- **The mockup's Jih sample copy** still names stolní tenis and pickleball, which Jih doesn't seed; the live copy keeps the old Jih text until a reseed. Owner: design.
- **Imported documents on mobile:** the app has no listing. Owner: mobile.
- **Not rerun:** the pg performance spec after customer search's recency started reading `imported_last_visit_at` (review L2). Owner: QE.
- **Small leftovers:** an emotion dev warning on `'& > :first-child'` in `web/src/components/ListSurface.styles.ts`; a dev favicon 404. Owner: web.
