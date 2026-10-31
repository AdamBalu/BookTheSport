# Open questions

Unresolved questions for BookTheSport. A question is a top-level bullet under a `##` / `###` section; its answer is recorded in place as a `- Resolved …` sub-bullet. Landed only via `/wiki-sync`.

## Setup (2026-10-29)

- **`HOSTNAME` config variable collides with the shell.**  Git Bash and Linux shells export `HOSTNAME=<machine name>`, which overrides the api's `.env` value, so the api binds to the machine's IPv6 address and `localhost` is refused. Workaround: `HOSTNAME=0.0.0.0 npm run start:dev`. Renaming the variable (e.g. `HOST`) deviates from the backend reference and needs an ADR.
  - Resolved 2026-10-29: renamed to `HOST` (ADR-0013).
- **Stack-lock ADR not yet landed.** The scaffolds follow the default stacks, overriding the handoff's Spring Boot 3 + Next.js (owner decision 2026-10-29). Deviations reported by the scaffolds: api sample renamed `demo`; Expo SDK 58 instead of 57 (Jest 30, expo-router `root: './app'`, MMKV v4 API, async query persister); mobile knip `ignoreBinaries: ["maestro"]`. Land via `/wiki-sync` or the first `software-architect` run.
  - Resolved 2026-10-29: landed as ADR-0001 (and ADR-0002 for the design decision).

## Spec generation (2026-10-29)

Raised by `/generate-spec-from-materials`; each mirrors a tag in `docs/spec.md` §11.

- **First payment gateway.** Recommendation: Comgate (centres already have contracts, lower fees on small CZK payments, bank buttons, Google Pay and Apple Pay); Stripe with Connect second. Confirm current Comgate fees, test mode and recurring-payment approval; lock in an ADR (spec PAY-1).
  - Resolved 2026-10-29: Comgate first, verified from its public 2026 Start price list and API docs (owner will not contact Comgate). Details in spec PAY-1 and XC-9; the ADR is software-architect's.
- **Keycloak tenant model.** Recommendation: one realm; staff centre memberships and roles as token claims; one customer identity across centres with a profile per centre (spec §6).
  - Resolved 2026-10-29: one realm and one customer identity with a profile per centre; staff memberships and roles live in the api database, not in token claims (ADR-0003).
- **Custom-domain TLS and address-to-centre mapping** (spec XC-4, §6).
  - Partly resolved 2026-10-29: address-to-centre mapping by ADR-0009; TLS for custom domains stays open until the first custom-domain centre.
- **Hosting and the secret store per environment** (spec XC-18, §6).
- **MultiSport partner API access** for software vendors, and how Centrum Viktoria records MultiSport visits today (spec BEN-6).
- **GTS Alive (ISIC) verification API terms** for a software vendor (spec STU-3).
- **Centrum Viktoria padel price tables:** are the two tables summer and winter seasons? (spec §11).
- **"Student confirmations" at Centrum Viktoria:** what are they, and do other centres use similar schemes? Modelled as a benefit card provider meanwhile (spec BEN-1).
- **VAT:** are typical centres VAT payers, and which rates apply to court hire versus passes and vouchers? Needs an accountant before P2 (spec PRC-8, PAY-4).
  - Partly resolved 2026-10-30: each price list picks one of its currency's curated rates, none preselected (ADR-0046). Whether typical centres are VAT payers, and the rates for passes and vouchers, still need an accountant before P2.
- **GDPR processing contract template** between the operator and each centre; legal input before the first paying centre (spec XC-17).

## Data model (2026-10-29)

- **Import tooling has no feature card.** Spec XC-27 puts the import tooling (canonical format, dry-run report, first adapter) in P3, but no `.wiki/features/` card owns it. Create one with `/change-request` before P3 starts; the data model side is ADR-0007.

## Platform foundation (2026-10-29)

- **Production redirect URIs per centre host.** Keycloak has no wildcard hosts; PLT-1 must register each centre host (admin API or deploy step), in tension with ADR-0003's "no admin-API sync". Owner: platform-administration.
- **Custom domains on the platform's own domain.** A `custom_domain` must never equal or sit under a `CENTRE_BASE_DOMAINS` entry; the write path must reject it. Owner: platform-administration.
- **Suspended centre in the web.** A `suspended` centre currently boots like an active one; what guests and staff see is platform-administration's call.
- **Rate-limit store and budget split.** In-memory limits hold for one replica only; a few client IPs at the per-client limit can exhaust a centre's total budget (ADR-0012). Revisit with hosting.
- **Production `/api` routing.** `web/nginx.conf` has no `/api` location; the ingress must route `/api` to the api same-origin (ADR-0009). Hosting decides.
- **Brand colours as non-text marks.** Only text on the accent is guaranteed 4.5:1; the availability dot, selection ring and focus outline are not checked for 3:1 (WCAG 1.4.11). Owner: centre-look (TEN-3).
  - Resolved 2026-10-30: marks and accent text use the derived `accentInk` (ADR-0024).
- **Saving the customer's language choice.** The web reads a stored `bts-language` override but nothing writes it yet (NFR-7 "a customer can switch"). Owner: accounts-sign-in or the customer profile.
  - Resolved 2026-10-29: the profile stores the language (`PATCH /me/profile`), and it wins over the stored device choice.
- **Court popover width.** The mockup's court popover is 320 px wide, the shared dropdown sizes to content (≥ 260 px); the consuming card decides.

## Accounts and sign-in (2026-10-29)

- **Production blocker: the api's Keycloak client is platform-admin-equivalent.** `manage-users` can grant `platform_admin` and reset any credentials. Scope it with fine-grained admin permissions v2 (map only role `staff`), secret from the secret store. Owner: hosting / platform-administration.
- **Production realm checklist.** Reusable OTP off, direct grants off on web and mobile clients, `sslRequired` external, real SMTP, per-host redirect URIs, generated client secret, `bts_identity_writer` provisioned and granted to the migration role before the first deploy. `default.reference.maxAge` must stay ≥ the SSO session max lifespan.
- **Lost authenticator.** A staff member who loses the phone cannot recover by e-mail; an admin-triggered OTP reset is needed before the first live centre. Owner: centre-administration or platform-administration.
- **The `staff` realm role is never revoked.** Not on deactivation and not after a failed invite; a centre admin can thereby make a customer answer OTP prompts at every centre. Revoke through a cross-centre view when no active membership remains, and decide whether inviting an existing customer needs their consent. Owner: platform-administration.
- **Stale e-mail mirror conflict.** If a user changes their Keycloak e-mail and has not signed in since, a new user registering with the old e-mail gets 409 ACCOUNT_CONFLICT. Resolution: on conflict, re-read the holder from Keycloak outside the request transaction and re-sync. Owner: platform-administration.
- **Customer numbers vs imported numbers.** `customer_number_seq` can collide with imported numeric customer numbers. Owner: the import card (XC-27).
- **GDPR delete vs staff memberships.** `StaffMember → UserAccount` is Restrict while GDPR-4 deletes the account. Owner: customer-data-gdpr.
- **Centre branding on Keycloak pages; terms text at onboarding** (`termsVersion` 1 has no text yet). Owner: centre-look.
  - Resolved 2026-10-30: Keycloak pages carry the centre look (ADR-0027); terms text is edited in the details editor and shown at onboarding.
- **Sign-out across centre hosts.** Signing out at one centre host leaves another host's tab signed in until its tokens expire. Hosting decides on front- or back-channel logout.
- **Themed toasts.** Notifications still use the toast library's own colours instead of the design tokens.
  - Resolved 2026-10-30: toasts use the design tokens and follow `screen-component-toast` (roles, a close button on persistent toasts and Esc, placed above sheet footers and the tab bar through `toastFloor`), portalled to the body so toasts over dialogs are announced.
- **Invitation e-mails.** Keycloak's default copy reads oddly for an empty action list; an earlier invitation link stays valid after a resend. Branded e-mails come later.
- **Dev data from e2e runs.** Staff rows cannot be deleted, so each staff spec run leaves `e2e-*` members in the dev database.

## Centre look (2026-10-30)

- **Map renders per centre.** Each save with a moved point fetches 6 OSM tiles; an import or bulk path needs a cap or queue. The production tile source and a User-Agent with a real contact belong to hosting.
- **Audit values and personal data.** The audit log stores changed values verbatim with no per-entity field allowlist, and GDPR anonymisation cannot update it (append-only). Owner: architect, with customer-data-gdpr.
- **Orphan files.** Files left after a crash between storing and the row step have no sweeper yet. Owner: hosting, with the object-storage driver.
- **Keycloak hardening.** An allow-list of centre hosts in the theme, and removing the inline `onsubmit` in `register.ftl` so a strict script CSP is possible.
  - Resolved 2026-10-30: strict `script-src 'self'`, theme script in `page.js` and `centre-look.js`, the host allow-list is Keycloak's own redirect-URI check (ADR-0051).
- **Centre name length.** The api has no maximum; the Keycloak theme caps it at 120. Owner: platform-administration (centre create/edit).
- **Public text pages on desktop** keep the top-bar nav, which `screen-public-text` does not draw. Owner: design.
- **Dark-mode cards.** A MUI `Card` reads lighter than a list next to it (Paper elevation overlay); a `MuiCard` `backgroundImage: 'none'` override would align them app-wide.
  - Resolved 2026-10-30: `MuiPaper` `backgroundImage: 'none'` in `web/src/app/theme.ts`.
- **Photo deletion has no undo.** The api deletes the file at once; an undo needs a soft delete in the contract.
- **Preview day chips** in the look editor are drawn as bordered tiles; the mockup draws them plain.
- **English labels** in the details editor ("Terms and cancellation rules", "House rules") differ from the public page titles.
- **Concurrent `GET /me` after a sign-up** can answer one 500 (`PrismaClientValidationError`). Owner: accounts-sign-in.
  - Resolved 2026-10-30: `app_sync_user_account` retries once on its own e-mail-index conflict (ADR-0049).
- **Platform admins and the api's Keycloak client.** The deny on platform admins lists users one by one; each new platform admin must be added to it (a group-based deny is the alternative). Owner: platform-administration.

## Platform administration (2026-10-30)

- **Custom domains are redirect URIs without an ownership check.** A mistyped or lapsed domain stays a valid OAuth redirect for the shared realm; whoever controls it could capture sign-ins of any user. Needs a DNS ownership check before registering, and removal on domain change or centre deletion. Owner: platform-administration follow-up, before the first live custom domain.
- **Staff role held without a membership is never checked.** The reconciler would need realm-management `view-realm` to list role members. Owner: owner decision (ADR-0035).
- **A Keycloak user deleted while its mirror keeps the e-mail** makes `/me` answer 409 for a new account with that e-mail. Owner: accounts-sign-in.
  - Resolved 2026-10-30: the holder is tombstoned on Keycloak's own user-not-found answer (ADR-0049).
- **Restore and GDPR.** Erasures made after a snapshot are not re-applied on restore; consent records are re-keyed and later ones carried over by timestamp. Owner: customer-data-gdpr.
- **Snapshot hosting.** Object storage for the snapshot store, the key in the secret store, and a keyring so rotating the key keeps old archives restorable. Owner: hosting.
- **Single-replica job runner.** Interrupted jobs are marked at api boot, so deploys must stop the old api before starting the new one. Owner: hosting.
- **Cron schedules** for `staff-role-reconcile` and `web-hosts-ensure` have no deployment entry yet. Owner: hosting.
- **Large centres.** A restore holds the centre in memory and runs in one transaction; chunking belongs to XC-27 tooling.
- **Platform routes have no throttle** (scope none). Owner: architect.
  - Resolved 2026-10-30: a third limiter `platform` (ADR-0050).
- **Slug or domain change after creation** is not supported. Owner: platform-administration follow-up.
- **The api e2e suite runs on PGlite only.** The pg driver adapter reported unique violations differently and slipped through; a small real-PostgreSQL smoke run would catch the next one. Owner: architect.
  - Resolved 2026-10-30: `npm run test:e2e:pg` runs curated suites on the dev PostgreSQL (dev-environment.md, "Real-PostgreSQL smoke run"); not part of `verify`.
- **Platform console details.** No phone mockup; suspend acts without a confirmation; the list loads 100 centres without paging; centre contexts reach the console bundle through `web/src/app/providers.tsx` (never mounted there).
- **Lost authenticator reset** moves to centre-administration.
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
- **Per-activity cancellation policies** (not drawn; `Activity.cancellationPolicyId` pending). Owner: design, when a centre asks.
- **Holds while a gateway payment is pending:** extend `holdExpiresAt`? Owner: payments.
- **A played, unpaid pay-later booking becomes debt** once the ledger binding lands (ERD Choice 5); the interim `settledByBooking` counts a booking's lines once `confirmed_paid`, and the per-booking allocation is the ledger binding's job (ADR-0053). Owner: payments / ledger card.
- **A released hold writes no `watch_slot_free` rows** (only expiries and cancellations do), so watchers aren't told about an abandoned checkout. Owner: design.
- **VAT on a cancellation fee line** copies the booking's first price line's rate; whether that is right is undecided. Owner: owner / accountant.
- **v1 copy that reads oddly without credit or online payment:** "Pak rezervuje jen se zálohou", "Ve výchozím stavu se platí předem", "Kredit nikdy nejde do minusu", "Na kredit · Výchozí". Waits for the owner's decision on moving Credit earlier. Owner: owner.
- **`DayMeDto.blocked` has no period**, so the limit notice can't say "za 90 dní"; proposed additive `blocked.periodDays`. Owner: api.
- **G4 draws nearest free times on a closed day** but §2.11 gives alternatives only for sold-out days. Owner: design.
- **QE pg flake watch:** "ten parallel holds of one slot by ten customers" failed once before the assertion fixes, not reproduced since. Owner: QE at phase-end `test:e2e:pg`.
- **QE hygiene:** `accounts-sign-in.spec.ts` leaves "Petra Telefonní" account profiles (17 on the dev DB) sharing phones; the spec must clean up or use QE-prefixed data. Owner: QE (accounts-sign-in).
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
- **Production provisioning** of `bts_customer_search` (BYPASSRLS) and `pg_trgm`, `unaccent`, `btree_gin` before the customers migration deploys. Owner: hosting.
- **`SETTLEMENT.owedPastDueOf`** must be implemented by the ledger binding (ADR-0005). Owner: credit/payments.
- **The personal-data log has no reader yet.** Owner: centre-administration.
- **Support requests notify nobody;** the centre admin learns of one only on the screen or by phone. Owner: notifications.
- **`SupportGrantDto` lacks `approvedAt`, `endedAt`, `endedByName`,** so G-S1's captions aren't complete. Owner: customers api.
- **Support has no group filter:** `GET /customer-groups` isn't a support read; adding it to the support routes (it holds no personal data) would bring G-S3's filter back. Owner: customers api. Related low finding: a support viewer's Studenti badge has no student icon, because `grantableGroups` is empty for support.
- **`PlatformSupportRequestDto` has no centre time zone,** so console times show on the operator's clock. Owner: customers api.
- **Student card type, card number and expiry e-mail** on "Ověřit studenta". Owner: student-status.
- **Benefit card numbers as a search identifier,** if centres want it. Owner: benefit-cards.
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
- **First-paint budget test** ("the staff home is the calendar…") is red on the dev server at about 1200 ms against 1000 ms, with or without the fixes. Owner: QE.
- **Device handoff:** the 250 ms long press to drag a booking is unverified on a real tablet; only touch emulation ran. Owner: owner.
- **Dev DB leftovers wait on the owner:** 18 QE no-show rows on jih Squash weekdays 1–24 December 2026, and the "Petra Telefonní" profiles behind about 259 duplicates. A bulk cleanup was refused by the permission check and not retried. Owner: owner.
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
- **Sender domain, DNS records and production SMTP;** asynchronous bounces stay invisible until a provider exists. Owner: hosting.
- **Production realm:** `emailTheme: bookthesport`, and deploy `keycloak/themes/bookthesport` including `email/`. Owner: hosting.
- **Which language should a reset e-mail use?** It follows the locale stored at sign-up, not the customer's current one, because a stored locale beats `ui_locales`; the api may not write Keycloak users. Owner: NOT-3 / identity.
- **Raw queries passing a bare `Date`** rely on the session being UTC; the send worker's pg test found it and passes ISO text. Owner: api.
- **`openRange` callers with no `centreId`** read across centres under the dev superuser. Owner: seed.
- **The importer must write `BookingParticipant`:** a booking without one checks in with no attendance row. Owner: data migration (XC-27).
- **Benefit provider limit of 20** counts disabled providers, and providers are never deleted, so a centre at 20 can't free a place. Owner: benefit-cards.
- **Benefit card drawing calls to confirm:** "Použito karet: 2" above the declared count; "Odeberte doplněk, nebo rezervujte přímo na recepci" for a must-prepay customer at the maximum; "Zaplaceno" on the hover card excludes coverage; past waiting blocks stay unfaded. Owner: owner.
- **Watch e-mail limit:** at most one e-mail per 15 minutes per watch departs from BKG-16's one per freed booking; removing it is one condition. Owner: owner.
