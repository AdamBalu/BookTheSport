# Open questions

Unresolved questions for BookTheSport. A question is a top-level bullet under a `##` / `###` section; its answer is recorded in place as a `- Resolved …` sub-bullet. Landed only via `/wiki-sync`.

Sections older than "Platform administration (2026-10-30)" are in [open-questions-archive.md](open-questions-archive.md); their open items still stand.

## Platform administration (2026-10-30)

- **Custom domains are redirect URIs without an ownership check.** A mistyped or lapsed domain stays a valid OAuth redirect for the shared realm; whoever controls it could capture sign-ins of any user. Needs a DNS ownership check before registering, and removal on domain change or centre deletion. Owner: platform-administration follow-up, before the first live custom domain.
- **Staff role held without a membership is never checked.** The reconciler would need realm-management `view-realm` to list role members. Owner: owner decision (ADR-0035).
- **A Keycloak user deleted while its mirror keeps the e-mail** makes `/me` answer 409 for a new account with that e-mail. Owner: accounts-sign-in.
  - Resolved 2026-10-30: the holder is tombstoned on Keycloak's own user-not-found answer (ADR-0049).
- **Restore and GDPR.** Erasures made after a snapshot are not re-applied on restore; consent records are re-keyed and later ones carried over by timestamp. Owner: customer-data-gdpr.
  - Resolved 2026-10-31: erasures are re-applied after pass 2 (ADR-0089); a restore into an absent centre remains the stated limit.
- **Snapshot hosting.** Object storage for the snapshot store, the key in the secret store, and a keyring so rotating the key keeps old archives restorable. Owner: hosting.
- **Single-replica job runner.** Interrupted jobs are marked at api boot, so deploys must stop the old api before starting the new one. Owner: hosting.
- **Cron schedules** for `staff-role-reconcile` and `web-hosts-ensure` have no deployment entry yet. Owner: hosting.
- **Large centres.** A restore holds the centre in memory and runs in one transaction; chunking belongs to XC-27 tooling.
  - Partly resolved 2026-10-31: snapshots stream, restore stays one transaction (ADR-0117).
- **Platform routes have no throttle** (scope none). Owner: architect.
  - Resolved 2026-10-30: a third limiter `platform` (ADR-0050).
- **Slug or domain change after creation** is not supported. Owner: platform-administration follow-up.
- **The api e2e suite runs on PGlite only.** The pg driver adapter reported unique violations differently and slipped through; a small real-PostgreSQL smoke run would catch the next one. Owner: architect.
  - Resolved 2026-10-30: `npm run test:e2e:pg` runs curated suites on the dev PostgreSQL (dev-environment.md, "Real-PostgreSQL smoke run"); not part of `verify`.
- **Platform console details.** No phone mockup; suspend acts without a confirmation; the list loads 100 centres without paging; centre contexts reach the console bundle through `web/src/app/providers.tsx` (never mounted there).
- **Lost authenticator reset** moves to centre-administration.
  - Resolved 2026-10-31: ADR-0080.
- Resolved: **centre name length** is 1–120 on create (PLT-1).

## Resources and opening hours (2026-10-30)

- **An exception may start in the past.** Only `dateTo` before today is refused, so a create or edit that ends today or later changes the hours of past days. Refuse `dateFrom` before today on create, and a change of a past `dateFrom` on edit? Owner: design.
- **"Platí od" on an upcoming version adds, it does not move.** Picking another day while an upcoming version is open saves a second version; the opened one stays until deleted. Should it move the version (delete and save as one step)? Owner: design.
- **`PUT /opening-hours/schedules` upserts an existing upcoming `validFrom` silently.** The web now opens that version instead of saving over it; should the api refuse it unless the client asks to replace? Owner: design.
- **Rename and restore have no drawings.** Renaming a sport (the ⋯ menu's Přejmenovat) reuses the "Nový sport" dialog with Název only; restoring an archived court or add-on shows Obnovit where Archivovat is drawn. Draw them as G2 / G5 states? Owner: orchestrator (`/generate-mockups`).
- **Christmas hours.** The seed has 24.–26. 12. as a public holiday 8–20; the mockup's exceptions list and public card draw "Vánoce · Zavřeno". Which is the demo truth? Owner: owner.
- **Public hours card on error** is hidden (the card disappears), since no error state is drawn for it. Draw one, or keep hiding? Owner: design.
- **Scope select width on `screen-admin-opening-hours`.** The mockup stretches the scope dropdown across the column; the shipped one is content-width. Being fixed (`web/src/features/opening-hours/ScopeSelect.tsx`).
- **"Kurty pro <sport>" lowercases the sport name** (`web/src/features/catalogue/CourtsCard.tsx`, as the mockup's "Kurty pro tenis"); a name such as an acronym or a brand reads wrong. Keep the name as entered? Owner: design.
- **`PaginatedQuery` accepts `pageSize` 0 and 1.5** (`api/src/common/dto/paginator.dto.ts`: `@IsNumber` and `@Max(1000)`, no integer or minimum check). It is the base of every list query. Owner: architect.
- **Resolver load on large windows.** A 31-day staff window over 200 resources is 6 200 resource-days in memory per call; the public booking card must call it per activity and day. Measure before customer-booking ships. Owner: customer-booking.
- **`wallClock` and `centreToday` overlap** in `web/src/utils/localTime.ts`: both read the centre's calendar through `Intl`, one memoised per zone, the other building a formatter per call. Fold into one. Owner: web.
- **The staff-role reconciler's 15-minute in-flight grace** (`api/src/platform/cron/staff-role-reconcile.task.ts`) keys on any active membership's `updatedAt`, so any recent write to a membership, not only an invitation, holds off a revoke for 15 minutes. Raised during this card, outside its scope. Owner: platform-administration.
- **Reordering activities and resources.** `sortOrder` has no UI; new items are appended. Owner: design, when a centre asks.
- **Several ranges per weekday** (a lunch break): the model and the `ranges` contract allow it, v1 validates one. Owner: design.
- **Add-on VAT rate** (`AddOn.vatRateBp` in the ERD) is not stored yet. Owner: pricing (PRC-8, with the VAT question).
  - Partly resolved 2026-10-30: an add-on takes the VAT rate of the list that prices its booking (ADR-0046); `AddOn.vatRateBp` moves to payments (PAY-4, ADM-4).
- **Flag bookings left outside shortened hours, a new closed day or a shortened season** (without e-mail), through the same derived flag as closures. Recommended yes. Owner: customer-booking.
- **Review flow for imported (archived) catalogue items** (ERD Choice 18). Owner: the import card (XC-27).
- Resolved: **a season whose start equals its end** (e.g. 0501–0501) is ambiguous, so the api refuses it with 400 `INVALID_SEASON`; the CHECK still allows it (ADR-0037).
- Resolved: **ERD Choice 7** names `ResourceClosure` (Choice 31) among the soft-deleted models (ADR-0041).
- Resolved: **existing bookings inside a new closure** (the mockup's own note) are never cancelled; impact goes through `CLOSURE_IMPACT` (ADR-0038).
- Resolved: **the per-record foreign-centre 404 helper** handed over by platform-foundation is `expectForeignCentre404` (`api/test/utils`), used by the catalogue and staff specs.

## Pricing (2026-10-30)

- **A surcharge cannot express "weekdays but not holidays".** Price rows replace on a holiday, surcharges only add (ADR-0048), so a weekday surcharge also applies on a holiday of that weekday. Is an exclusion needed? Owner: owner, then design.
- **Dialog footers in the mockup are inconsistent** (15 secondary small buttons vs 11 text buttons, the customer groups among them). The app follows the shared `AppDialog` footer everywhere (`web/src/components/AppDialog.tsx`). Unify the mockup. Owner: design.
- **A quote outside the activity's `minMinutes` / `maxMinutes`** (a multiple of the slot, at most 480) is priced; only booking refuses it, so the desk can price any length. Should pricing refuse it? Owner: customer-booking.
- **Future-dated memberships** (`validFrom` after today) are not recomputed by `applyToExisting`; they keep their granted end. Owner: design, if the customers card grants ahead of time.
- **`/impact.endedCount`** (members who would lose the group today) is not drawn; the dialog folds them into "ztratí dříve". Owner: design.
- **The preview skips the save's carried-archived-group check** (it has no `supersedesId`), so it can price a body that a save rejects with 409 `CUSTOMER_GROUP_ARCHIVED`. Owner: pricing follow-up.
- **Customer-groups dialog leftovers:** the yearly "30. 6." format is not locale-aware in English; `ImpactCard` concatenates translated fragments; the `.b-neutral` ring is missing on the neutral `StatusBadge`. Owner: web.
- **QE gaps:** G8 "no activities" is verified by a component test only; the phone layout of Ceníky was not exercised; the overlap-conflict recompute (`conflictCount > 0`) is reachable on the real stack only once customers grants memberships. Owner: QE with customers.
- **Case-insensitive group names with Č, Ř** follow the database collation (`lower(name)`); the dev PostgreSQL and PGlite were not compared. Owner: architect.
- **Code comments cite the draft ADR numbers** ("ADR-0040 draft" … "ADR-0044 draft" in `api/.dependency-cruiser.cjs` and `api/src`), which now name other ADRs; the landed ids are ADR-0043–ADR-0047. Re-point them. Owner: architect.
- **Mockup leftover:** the audit-log row "Squash · Zima 2026/27". Owner: design.
- Resolved: **the G5 "Svátky" surcharge chip** gets `Surcharge.publicHoliday` with additive semantics (ADR-0048).
- Resolved: **editing a published list that has a successor or an open draft** — the screen shows it read-only with a link (ADR-0044).
- Resolved: **copying a list across price units** keeps the amounts and warns.

## Accounts and identity follow-ups (2026-10-30)

- **Identity-mirror repairs are not audited** (ADR-0049): they need a centreless write path (a platform step or a SECURITY DEFINER function, actor kind system). Owner: accounts-sign-in.
- **A deleted user's old customer profile keeps `email_normalized`**, so the new account gets 409 from `POST /me/profile` at that centre. Release or erase it with GDPR erasure? Owner: accounts-sign-in with customer-data-gdpr.

## Web and design follow-ups (2026-10-30)

- **The mockup frame is 1100 px against a 956 px stage at a 1280 px viewport**, so every screen is clipped on the right. Owner: design.
- **On a phone `AppDialog` is a centred dialog** (e.g. the profile edit dialog), not the drawn bottom sheet; only `ResponsiveSurface` footers and the tab bar are toast floors. Owner: design with web.
- **A toast container that exists when a MUI dialog opens is `aria-hidden`** until the dialog closes (MUI hides siblings). Owner: web.
- **List stagger cap:** the web follows the design token (8 steps), the mockup script `Math.min(i, 8)`, so the 9th and later rows differ by 45 ms; the open-state label "Skrýt" was added for strict fidelity. Align the mockup? Owner: design.

## Customer booking follow-ups (2026-10-30)

- **Deployment entry for `booking-holds-expire`** (every minute), with the other cron jobs. Owner: hosting.
- **Notifications must ship before the first live centre:** confirmation, expiry, watch and closure outbox rows are written but not sent. Owner: notifications.
  - Resolved 2026-10-31: shipped (ADR-0075); only the deployment entries remain, in the first-live list.
- **Per-activity cancellation policies** (not drawn; `Activity.cancellationPolicyId` pending). Owner: design, when a centre asks.
- **Holds while a gateway payment is pending:** extend `holdExpiresAt`? Owner: payments.
  - Decided 2026-10-31: ADR-0094.
- **A played, unpaid pay-later booking becomes debt** once the ledger binding lands (ERD Choice 5); the interim `settledByBooking` counts a booking's lines once `confirmed_paid`, and the per-booking allocation is the ledger binding's job (ADR-0053). Owner: payments / ledger card.
- **A released hold writes no `watch_slot_free` rows** (only expiries and cancellations do), so watchers aren't told about an abandoned checkout. Owner: design.
- **VAT on a cancellation fee line** copies the booking's first price line's rate; whether that is right is undecided. Owner: owner / accountant.
  - Moved 2026-10-31: payments design §17 item 7.
- **v1 copy that reads oddly without credit or online payment:** "Pak rezervuje jen se zálohou", "Ve výchozím stavu se platí předem", "Kredit nikdy nejde do minusu", "Na kredit · Výchozí". Waits for the owner's decision on moving Credit earlier. Owner: owner.
- **`DayMeDto.blocked` has no period**, so the limit notice can't say "za 90 dní"; proposed additive `blocked.periodDays`. Owner: api.
- **G4 draws nearest free times on a closed day** but §2.11 gives alternatives only for sold-out days. Owner: design.
- **QE pg flake watch:** "ten parallel holds of one slot by ten customers" failed once before the assertion fixes, not reproduced since. Owner: QE at phase-end `test:e2e:pg`.
- **QE hygiene:** `accounts-sign-in.spec.ts` leaves "Petra Telefonní" account profiles (17 on the dev DB) sharing phones; the spec must clean up or use QE-prefixed data. Owner: QE (accounts-sign-in).
  - Resolved in practice 2026-10-31: leftover dev and test data may be deleted without asking; `test-*` users and the seed stay.
- **Floating summary on short viewports:** it now reserves space and folds on calendar taps below 820 px high; confirm the behaviour feels right. Owner: owner.
- Resolved: **design-language drift** — `docs/design-language.md` §6 now records the light-mode container ring, per-field autosave and the no-explainer/KPI-card rule.
- Resolved: **re-consent after a terms bump** is asked at checkout; **court popover width** uses the shared dropdown; **resolver load** bounded to sold-out days (design §16).
- Resolved: **the full seed failing on an overlapping Studenti membership** — fixed in `api/prisma/seed/pricing.seed.ts` (revokes the overlapping live row first).

## Customers web follow-ups (2026-10-30)

- **`HitGroupDto` has no group kind**, so search rows can't show the student icon; the card infers the student group as desk-verified with `document` validity. Proposed additive group kind. Owner: customers api.
- **`CustomerCardDto` has no profile origin**, so "Importovaný profil · od <date>" isn't shown; add `origin`/`importedAt` with the XC-27 importer. Owner: data migration.
- **`ProfileSideDto` / `MergePreviewDto` lack side badges and the names of the revoked membership and carried block** that G-M1 draws. Owner: customers api.
- **Staff booking rows on the card aren't clickable** (no staff booking detail yet). Owner: reception-calendar.
- **Search logs `q` when `LOG_BODY_ENABLED=true`** (dev/test): PII in logs; prod must keep it off, and a logging-PII case for `/customers/search` is missing. Owner: customers api.
- **Search p95 ~195 ms** against a 300 ms budget, flaky under CPU load. Owner: customers QE.
- **Dev DB leftovers:** about 259 "possible duplicates" come from agent-created test profiles; cleanup needs the owner's OK. Owner: owner.

## Customers follow-ups (2026-10-31)

Resolved by the customers card:
- Resolved: **`PaginatedQuery` accepts `pageSize` 0 and 1.5** (`@IsInt()` and `@Min(1)` on the base class; the override below remains).
- Resolved for customer entities: **Audit values and personal data** (ADR-0063). Other entities stay open.
- Resolved: the accounts-sign-in note on `emailNormalized` (unique among unmerged profiles; GDPR adds its own condition) and platform-administration's XC-20 note (ADR-0062).

Open:
- **Online sale paths must call `OnlineStandingService.onlineBlocked`** (credit top-up, passes, vouchers, payments). Owner: credit, passes-memberships-vouchers, payments.
- **Merge steps for later data** (credit `profile_merge` ledger transaction, passes, membership products, benefit-card uses, attendance, `ExternalRef`). Owner: each card.
- **GDPR over merges:** export and anonymisation over merged profiles; `anonymisedAt` in the live predicate, the search function and the e-mail unique. Owner: customer-data-gdpr.
  - Resolved 2026-10-31: ADR-0084.
- **Production provisioning** of `bts_customer_search` (BYPASSRLS) and `pg_trgm`, `unaccent`, `btree_gin` before the customers migration deploys. Owner: hosting.
- **`SETTLEMENT.owedPastDueOf`** must be implemented by the ledger binding (ADR-0005). Owner: credit/payments.
- **The personal-data log has no reader yet.** Owner: centre-administration.
  - Resolved 2026-10-31: ADR-0079.
- **Support requests notify nobody;** the centre admin learns of one only on the screen or by phone. Owner: notifications.
  - Unchanged 2026-10-31: it needs a staff recipient, which NOT-1 does not ask for. Owner moves to platform-administration.
- **`SupportGrantDto` lacks `approvedAt`, `endedAt`, `endedByName`,** so G-S1's captions aren't complete. Owner: customers api.
- **Support has no group filter:** `GET /customer-groups` isn't a support read; adding it to the support routes (it holds no personal data) would bring G-S3's filter back. Owner: customers api. Related low finding: a support viewer's Studenti badge has no student icon, because `grantableGroups` is empty for support.
- **`PlatformSupportRequestDto` has no centre time zone,** so console times show on the operator's clock. Owner: customers api.
- **Student card type, card number and expiry e-mail** on "Ověřit studenta". Owner: student-status.
- **Benefit card numbers as a search identifier,** if centres want it. Owner: benefit-cards.
  - Resolved 2026-10-31: not stored (XC-14).
- **Czech collation in the list order** ("ch" after "h") isn't applied to the folded names. Owner: design, if a centre notices.
- **`StaffQueryDto` and `CentreSnapshotQueryDto` override `pageSize` with `@IsNumber()`,** so those two lists still accept 1.5. Owner: staff, platform-administration.
- **The request `reason` of a support request is logged with `LOG_BODY_ENABLED=true`** (test env only; support may paste a name into it). Owner: logging.
- **QE not run:** the `seed:volume` typing run for NFR-1 on the real stack (the performance spec ran on its own volume), and the merge dialog's revoked-membership and carried-block rows. Real QR scanner hardware is untested; a burst of keys is. Owner: QE.
- **Low QE findings:** the sidebar role truncates ("Podpora Boo…") where G-S3 and G-M1 show it in full; the "?" button covers a note's ⋯ menu at the viewport edge until scrolled; jih's "Otevřít centrum" goes to its custom domain, which doesn't resolve in dev. Owner: web.

## Reception calendar follow-ups (2026-10-31)

Answered by this card:
- Resolved: **the panel's sibling courts**: shown as "Spolu s …" with links, not drawn, recorded as a deviation. **Multi-court desk bookings** and **moving a court whose sibling ended** landed (ADR-0066, ADR-0068).
- Resolved: **student card type, number and expiry e-mail** (customers follow-ups): the type and number are dropped (ERD Choice 70); the reminder is queued, and sent by notifications.

Open:
- **Staff booking rows on the customer card** still aren't clickable, though the card's "Nová rezervace" now opens the calendar with the customer picked. Owner: web.
- **Full gate honesty.** A full Playwright run across all specs has not been done since many cards landed; the e2e workspace's `verify` only lists specs. Owner: orchestrator, before a release.
  - Partly resolved 2026-10-31: a Playwright pass ran; a full parallel run is still owed. See "Test coverage gaps from the Playwright pass (2026-10-31)".
- **First-paint budget test** ("the staff home is the calendar…") is red on the dev server at about 1200 ms against 1000 ms, with or without the fixes. Owner: QE.
  - Resolved 2026-10-31: the test skips on a dev server, by the owner's decision; a dev run adds a production-build stack for it (`e2e/README.md`).
- **Device handoff:** the 250 ms long press to drag a booking is unverified on a real tablet; only touch emulation ran. Owner: owner.
- **Dev DB leftovers wait on the owner:** 18 QE no-show rows on jih Squash weekdays 1–24 December 2026, and the "Petra Telefonní" profiles behind about 259 duplicates. A bulk cleanup was refused by the permission check and not retried. Owner: owner.
  - Resolved 2026-10-31: the owner allows deleting leftover dev and test data without asking; 18 test centres went.
- **Charge part after a sibling cancel** stays at the full order amount until a move re-plans it; debt counts fee parts only, so nothing is wrong today. Owner: the ledger binding.
- **Words dropped from the panel** (G-R19, G-R21): `holdExpiresAt`, the current tier's percent, the price group per line, the strike window. Owner: api, if the owner wants them back.
- **Q1:** no recording of desk payments until Payments; a paid booking stays "Nezaplaceno". **Q2:** rows are 28 px with a mouse, 44 px on touch. Both proceed on the design's recommendation and await the owner.
- **The customer calendar's lost-tap window:** the time slots hold quick taps in a ref because the router commits a tap in about 95 ms; the calendar has the same window and was left alone. Owner: web.
- **A wide centre's grid:** one element per row and column, 1 200 cells at 40 courts, not measured in the browser. Owner: web, when a centre has that many.
- **Refused in v1, by design:** staff bookings outside opening hours; moving a booking to another activity on a shared court. **Not built:** printing the day; a remembered default activity per staff member. Owner: design, when a centre asks.
- **Customer booking design §18.7 and G7, G32, G33, G36** are superseded by the per-court time lists in Časy; the plan's running notes record it, the design was not edited. Owner: design.

## Check-in, notifications and benefit card notes (2026-10-31)

These cards are in progress; their status is unchanged.

- **Deployment entries** for `booking-complete` (every 5 minutes), `booking-reminders` (every 5 minutes), `notifications-send` (every minute) and `student-status-expiry` (daily), with the other cron jobs. Owner: hosting.
  - Moved 2026-10-31: the first-live list.
- **Sender domain, DNS records and production SMTP;** asynchronous bounces stay invisible until a provider exists. Owner: hosting.
  - Moved 2026-10-31: the first-live list.
- **Production realm:** `emailTheme: bookthesport`, and deploy `keycloak/themes/bookthesport` including `email/`. Owner: hosting.
- **Which language should a reset e-mail use?** It follows the locale stored at sign-up, not the customer's current one, because a stored locale beats `ui_locales`; the api may not write Keycloak users. Owner: NOT-3 / identity.
- **Raw queries passing a bare `Date`** rely on the session being UTC; the send worker's pg test found it and passes ISO text. Owner: api.
- **`openRange` callers with no `centreId`** read across centres under the dev superuser. Owner: seed.
- **The importer must write `BookingParticipant`:** a booking without one checks in with no attendance row. Owner: data migration (XC-27).
  - Answered 2026-10-31: data-migration design §8.1, closed when its task lands.
- **Benefit provider limit of 20** counts disabled providers, and providers are never deleted, so a centre at 20 can't free a place. Owner: benefit-cards.
- **Benefit card drawing calls to confirm:** "Použito karet: 2" above the declared count; "Odeberte doplněk, nebo rezervujte přímo na recepci" for a must-prepay customer at the maximum; "Zaplaceno" on the hover card excludes coverage; past waiting blocks stay unfaded. Owner: owner.
- **Watch e-mail limit:** at most one e-mail per 15 minutes per watch departs from BKG-16's one per freed booking; removing it is one condition. Owner: owner.
  - Resolved 2026-10-31: kept, and an e-mail inside the limit is deferred, not dropped (ADR-0075).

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
- **Passes:** G-V14's "Prodloužit ho můžete v účtu nebo na recepci" is untrue for a product off sale (proposed: leave the sentence out, or name only the place it is sold in). G-V12: no error is named for turning "Rezervuje se" off on an activity with courts (proposed: 409 with the field's X, "Nejdřív odeberte kurty."). `TOTAL_LINE_KINDS` lacks `discount` (V3 fixes it). Owner: V2, V11, W1.
  - Resolved 2026-11-01: G-V14's sentence now names only where the product is sold (`membership-mail.source.ts`); G-V12 answers `ACTIVITY_HAS_RESOURCES`, "Nejdřív odeberte kurty."; `TOTAL_LINE_KINDS` holds `discount`.
- **Answered by the data-migration design, closed when its tasks land:** customer numbers vs imported numbers (§10.2), review of imported archived catalogue items (§3.4), `CustomerCardDto` profile origin (§10.3), the importer writing `BookingParticipant` (§8.1), imported attendance `CheckInMethod`, `ExternalRef` re-pointing and erasure (§10). Payments' amendments §2.1, §2.2, §2.7, §7.8: check them against the plan before T5a.
- **Process wording:** CLAUDE.md's QA doctrine point 5 should reflect ADR-0121. Owner: owner.

### wiki-staleness 2026-10-31

- `.wiki/features/customers.md` and `.wiki/features/platform-foundation.md`, not touched by this sync, still link their ADRs as `decisions.md#adr-…`; the ADRs live in the archive files. The ids resolve; the anchors do not. Repair on each card's next touch. The `/wiki-sync` staleness gate names only `decisions-archive.md`: read it as `decisions-archive*.md`.

## Before the first live centre (2026-10-31)

Nothing here blocks building. Pointers, not copies: the answer's place in the code is named in each design.

- **Accountant:** payments design §17 (items 1–12; item 4 holds a Slovak centre back from desk payments); credit design §16 (Q1, Q2, Q10–Q13, Q14); passes design §19.1 (A1–A9); customer-data design §2.7 (retention periods). Replaces the "VAT" line in [open-questions-archive.md](open-questions-archive.md) and "VAT on a cancellation fee line" below.
- **Lawyer:** credit design §16 (Q3–Q9, Q14, Q15); passes design §19.2 (L1–L7); customer-data design §2.7; data-migration design §16 item 2 (keyed hashes of erased people, dated marketing consents); payments design §17 item 13 (privacy notice); the GDPR processing contract (spec §11 item 10), which also blocks the first migration.
- **Lawyer, this session:** does delivering phones and notes to the browser in the hover prefetch count as a view under XC-16 (ADR-0123)?
- **Comgate account:** the first-contact checklist in payments design §16 plus the plan's T4 additions; the switch per environment in the plan's "Owner handoffs"; real Apple Pay and Google Pay.
- **Security review (XC-23, plan task S1):** notify, credentials, refund permission, tenant isolation, voucher codes, the gate and void routes; only then `PAYMENTS_LIVE_ALLOWED=true`. Includes the production Keycloak items in "Accounts and sign-in (2026-10-29)" in [open-questions-archive.md](open-questions-archive.md).
- **Sender domain:** `MAIL_FROM_ADDRESS`, SPF, DKIM, DMARC, the SMTP secret per environment, Keycloak's `smtpServer` and `emailTheme: bookthesport` (notifications design §16).
- **Devices:** tablet camera and https on the centre's network, USB scanner on a Czech Windows layout, a tablet on the kiosk screen all day ([check-in card](features/check-in.md)); the 250 ms long press on a real tablet; the search panel with a real phone keyboard; the length toggle's hover on a real phone; `screen-sign-in`'s six cells on a phone.
- **Hosting, deployment entries:** `booking-holds-expire`, `booking-complete`, `booking-reminders`, `notifications-send`, `student-status-expiry`, `customer-anonymise` (daily), `account-erasure-finish` (hourly), `staff-role-reconcile`, `web-hosts-ensure`, and with their cards `payments-work`, `comgate-ips-check`, `credit-expiry`, `products-work`, `import-purge`.
- **Hosting, secrets and roles:** `bts_customer_search`, `bts_customer_erasure`, `bts_import` provisioned before their migrations; `PAYMENT_SECRET_KEYS`, `IMPORT_TOMBSTONE_KEY`, `PAYMENT_EGRESS_IPS`; voucher PDFs encrypted at rest (passes design §19); backup retention.
- **Data:** the first real export file and the channel for receiving it (data-migration design §22); a centre's terms on credit (credit design Q15).
- **Accountant, from the reviews (2026-11-01):** an invoice on a payment drawn on credit or a voucher (`invoiceAllowed` doesn't decide it); a correcting document for an accepted refund that later fails, whose credit note stands, and a re-issue writes a second; VAT rows (top-up receipts have none, a non-CZK company has no decided rates); the date of taxable supply on an invoice; late money's documents, printing the order's current lines pro rata.
- **Lawyer, credit expiry mail (2026-11-01):** "Kredit {amount} u {centre} propadne {date}.", now with the `lapsesOn` date (ADR-0127).
- **Comgate, real `PUT` (2026-11-01):** the credentials check sends the test flag even when the centre is live; check it against a real account before go-live.
- **Production import (2026-11-01):** the `bts_import` role before `20261101110100_import_tables`; `IMPORT_STORE_DIR`, `IMPORT_TOMBSTONE_KEY`, both required in stage and production.

## Closing run of the money cards, not done (2026-11-01)

The owner closed Payments, Credit and Passes without these; [ADR-0131](decisions.md) has the evidence. None reopens that.

- **Requirement walk:** no evidence that CRD-1–3, CRD-5, CRD-6 and PAS, MEM, VOU were walked one by one. Next: `quality-engineer` walks them on a fresh stack, a verdict per requirement, before the first live centre.
- **Independent review:** not done for the start date, on-demand documents, audit keys (`df0cedc5`) and the import work. Next: `code-quality-engineer` at high risk on those diffs, in the next batch.
- **A clean full run on the last commit:** none exists. Next: `node scripts/e2e-parallel.mjs --shards 4` with a QE verdict table, judging first `admin-resources.spec.ts:109`, `centre-administration.spec.ts:290` and `reception-calendar.spec.ts:959` (the first paint), then `node scripts/verify.mjs` and `npm run test:e2e:pg`, at the next batch end.
- **Silent test-stack deaths:** unknown on a quiet machine. Next: in that run, nothing else on the machine, and read the shards' restart lines against `scripts/stack-exit-log.mjs`'s log line.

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
