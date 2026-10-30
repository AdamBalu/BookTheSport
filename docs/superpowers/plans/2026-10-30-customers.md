# Customer Search and Card Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Reception finds any customer within 300 ms, opens one card with everything it checks and acts on it: grant memberships, block, edit contact, notes. An admin lists customers and merges duplicates, and platform support gets time-boxed read-only access by approval.

**Architecture:** see the design. In short:
- Search runs through the tenant-scoped SECURITY DEFINER function `app_customer_search`, using folded trigram indexes.
- A new module, `src/customer-desk/`, holds the card, desk writes, merge and support.
- Booking data comes through the booking-owned `CustomerBookingsReader`.
- Merge follows the profile lock protocol and a fixed list of steps that later cards extend.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite (pg_trgm, unaccent, btree_gin), React 19, MUI 9, TanStack Query, Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-customers-design.md`. It is binding and cited as §N. Its §12 is the task list (files, interfaces, tests and evidence for each task), and this plan does not repeat it. Spec IDs: CUS-1–CUS-7, XC-16, XC-20, NFR-1, AUTH-5, STU-1, PRC-3. Mockups: the anchors on `.wiki/features/customers.md`.

## Global Constraints

- **Fidelity and copy:**
  - Effective fidelity: strict. Gap drawings G-Q*, G-C*, G-L*, G-M1 and G-S* (§11.2) land before phase D. Each deviation D1–D9 (§11.1) is recorded by the web task that ships it.
  - All copy goes through `t()`, cs + en. Copy promises only what the system does. Open-ended lists use dropdowns.
- **Data and audit:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema.
  - Audit entries about customers hold ids, dates and field names, never personal values (ADR draft E).
  - Search text never goes in a URL: search and list are POST.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, plus the touched tests.
  - At phase end: the full `node scripts/verify.mjs` and `npm run test:e2e:pg`.
  - Every task still needs the real-runtime evidence named in §12.
- **Parallel agents:**
  - Each agent works in its own worktree of origin/main and commits from it.
  - Advance main with `git update-ref refs/heads/main NEW OLD`, check `HEAD^ == OLD`, then push.
  - Never touch `git stash`. Never use ports 4173 or 8113–8115.
  - The Customer booking card is being built in parallel. This card's booking edits (`eligibility.service.ts`, the availability DTO enum, `customer-summary/`, the `booking-public-surface` rule) are additive and land only after booking's T2–T5 are on main.

## Owner questions (§14)

1. Only opening a card, and every support read, is logged as a personal-data view; searches and lists are not. Proceeding with the recommended **yes**; pending the owner.
2. A merge cannot be undone in the app. Proceeding with the recommended **accept for v1**; pending the owner.

## Phases

- **A:** T1.
- **B:** T2 ∥ T3 ∥ T4.
- **C:** T5 ∥ T6 ∥ T7.
- **D:** T8 ∥ T9 ∥ T11. Needs the gap drawings.
- **E:** T10.
- **F:** QE.

## Implementation notes (running)

### Design decisions

- T1: `app_customer_search` (migration `20261030134620_customers`) drives each query shape through one index, gated by one-time filters, and applies every criterion afterwards in `matched`. Name tokens use the trigram index; a 2-character prefix uses a `[lo, lo || U+10FFFF)` range on the `COLLATE "C"` prefix indexes, because a LIKE with a parameter pattern gets no btree range. Phone fragments and the e-mail fragment use their trigram indexes. PostgreSQL < 18 plans a SQL function body generically, so `$1 IS NULL OR …` would never become an index condition. T2's `EXPLAIN` assertion (§5.3) is the check on this.
- T1: the semantics T2 builds on:
  - A query of exactly one name token and nothing else also matches that token as an e-mail fragment (`email_alt`).
  - No criterion at all lists every live profile (the list without `q`). The search service must not call the function when every token was dropped.
  - Identifier hits (number, exact phone, exact e-mail, QR) resolve a merged profile to its survivor. Name and fragment hits skip merged profiles.
  - `word_start`: every name token starts a word (after a space or a hyphen). It is false for phone and e-mail hits.
  - Tier 2 orders by the latest visit, then by word start, then by folded last name, first name and id.
  - `today` and `recent` look only at the bookings of the hit profiles (`IN (ranked)`). Scanning the whole 90-day window per call was not needed.
- T1: `bts_customer_search` on the existing dev cluster was created by a one-off as the cluster owner (`CREATE ROLE bts_customer_search NOLOGIN BYPASSRLS; GRANT bts_customer_search TO bookthesport;`), not by the migration. Reason: ADR-0010 says no migration creates roles, and BYPASSRLS needs a superuser, which production's migration role is not. The migration asserts the role and refuses to run without it, as `20261029184852_identity_writer_provisioned` does. `pg-global-setup.ts` now requires the role, and `pglite-db.ts` creates it.
- T1: the trigram indexes on plain columns and `booking_centre_starts` are also declared in `schema.prisma` (`type: Gin`, `ops: raw(...)`, `map:`). Without that, the drift check generated `DROP INDEX` for them. Expression and partial indexes are invisible to the diff. The drift check (`migrate dev --create-only`) is now empty.
- T1: `NoStoreInterceptor` is already on `WalkInController`. `POST /customers/walk-in` answers a customer's contact, and it is the desk's "Nový zákazník" path (§7.6). The T2/T3 controllers add the same `@UseInterceptors(NoStoreInterceptor)`.
- T1: `PersonalDataAccessService` writes `createdAt` from the api clock, not the database default, so the 5-minute window (`CARD_VIEW_COALESCE_MS`) and a frozen test clock agree. `recordSupport` resolves the platform admin's `UserAccount` by token subject. T7 may switch that to the actor context's support grant.
- T1: the seed's new account profiles are `jihBlocked` (…107), `jihDup` (…108) and `severBlocked` (…109) in `PEOPLE_IDS`. The block, Tomáš Černý and the other customers fixtures are T4's (`CUSTOMER_IDS`).
- T3: the settlement port gains `outstandingPastDue(tx, profileId, now)`: the past-due parts `owedPastDue` sums, each with what is still outstanding of it. The interim binding takes what `owedPastDue` takes off an order (its bookings' own settlements, up to their own fees; one private `feesCovered` serves both) off its fee parts in `seq` order. The card's unpaid items come from it, so `Σ items = owedMinor` holds under every binding, and the desk never decides itself which parts count. §7.2 named only `owedPastDue` and `settled`; with those two the reader would have restated the interim "fee parts only" rule.
- T3: a fee due part has no reference to its line (ERD Choice 45). The reader pairs the n-th fee part of an order with its n-th fee line (both are written together, one per fee), falling back to the last fee line. A charge part names the order's booking only when the order has exactly one.
- T3: `feeRateBp` is the percent tier of the booking's own policy (no-show or cancellation) whose fee on the booking's price lines equals the fee line, rounded half up as pricing rounds. A fixed fee, or a fee no tier explains, answers null. No stored tier reference exists on seeded or imported fees.
- T3: the reader's upcoming list is the customer-booking "upcoming" definition (`confirmed_unpaid`, `confirmed_paid`, `checked_in`; not imported history; `endsAt > now`), ordered by start, at most 5 in total (§7.2, "today first, ≤ 5"). Past is every booking ever confirmed that is not upcoming, so upcoming + past = `historyCount`. A booking's payment uses `SETTLEMENT.settledByBooking` (booking T5, §18.5), as `/me/bookings` does.
- T3: the reader also has `historyCounts(tx, profileIds)` (bookings ever confirmed per profile), for the card's duplicates (`ProfileSideDto.bookingCount`). T2's list rows and T6's pairs can reuse it. `summaries` (§7.2) is not shipped: knip refuses an unused class member, so T2 adds it with its first caller.
- T3: `BookingEligibilityService.blockOf` now reads its rule, window and strike count through `src/booking/bookings/strikes.ts` (`lateCancelRule`, `strikesSince`, `strikesOf`, `limitApplies`), the same helpers the reader uses. Its behaviour is unchanged.
- T3: the card's desk enums (`src/customer-desk/card/customer-card.enum.ts`) mirror booking's and pricing's values under the same Swagger names (`BookingStatus`, `PaymentState`, `GroupJoinRule`, `GroupValidityKind`), because the desk may not import those modules' enum files (depcruise). The web gets one type for each name. `GroupMembershipSource`, `DebtItemKind` and `CustomerBookingScope` are new names.
- T3: a membership is `revocable` for the viewer unless it comes from a membership product, is in the automatic group, or is in a manual group and the viewer is reception. `grantedAt` is the row's `createdAt`. T5 may move it to the renewal time when it renews in place.
- T4: `customers.seed.ts` runs after the booking seed in one jih transaction. It resets first and then writes. The reset rewrites the desk profiles' contacts, then un-merges and un-blocks every seeded jih and sever profile, clears trust and the limit lift on the profiles it owns (the booking seed owns its six), and deletes the dismissals of the Černý pair. The writes then go back by fixed id: its 9 bookings with their orders, lines, due parts, participants and events (`cb000000-…01nn`, orders `cb100000-…`), Eva's Členové row and her Studenti verifier (test-reception), the note `c4000000-…01` and the expired grant `c5000000-…01`. A later live Členové row on Eva is revoked, so the seeded row fits the overlap exclusion again. Contacts are reset before the un-merge, so an e-mail a merge filled into the survivor never hits `customer_profile_email_live`.
- T4: seeded amounts are fixed at 400 Kč/h (`priceListId` null, the booking seed's Badminton precedent) rather than quoted, so Eva's fees are exactly 100 Kč (30 min, cancelled 7 h before: the < 12 h 50 % tier, taken from the payment) and 150 Kč (cancelled 5 h before: the < 6 h 75 % tier, a `fee` due part at the cancellation) on any weekday. Courts: D0 Kurt 1 19:00 (Jiří) and Kurt 2 18:00 (Eva). The rest avoid D+1/D+2 (the booking seed's fillers) and Kurt 4 (the closure).
- T4: Petr Dvořák's block is at a fixed instant (2026-10-20 08:15Z). Its one audit entry (`{blocked:false}` → `{blocked:true}`, actor test-centre-admin) is found again by that instant, so reruns write no second entry.
- T4: `volume.ts` inserts 50 000 desk profiles with self persons at each of jih, sever, skript and zapad (§5.3's "other centres' rows present"). It uses one `generate_series` INSERT per table and centre, ids `c30000<cc>-…` / `c31000<cc>-…`, `ON CONFLICT DO NOTHING`, and ends with `ANALYZE`. Customer numbers are `900000 + n`, because `customer_number_seq` starts at 100000 and the dev database is already at 100514: the first try with `100000 + n` collided and the conflict skip dropped those profiles. Each centre gets its own phone block (`+420790…` at jih). It is refused unless `ENV` is development, test or local.
- T1 fix (orchestrator decision, supersedes §3.2's "`bts_platform` keeps its default access" for this table): `audit_personal_data_access` is append-only for `bts_platform` too (migration `20261030144405_customers_view_log_and_search`). The snapshot catalog therefore classes it append-only like `audit_log_entry`: a restore never deletes or re-inserts its rows, so views written after a snapshot survive. Its `customer_profile` and `centre_support_grant` FKs are dropped (ERD Choice 60): the tenancy invariant "no append-only tenant table has a FK into a deletable one" requires it, and with a RESTRICT FK the restore could not delete the profiles it replaces. The platform request route still inserts through `bts_platform`.
- T1 fix (orchestrator decision, supersedes the identifier line above for contacts): only a customer-number or QR hit on a merged profile resolves to its survivor. An exact phone or e-mail hit on a merged profile is no hit, because the contact may since belong to someone else.
- T1 fix: `app_customer_search` now takes its LIKE fragments raw (name, prefix and digit tokens, `p_email_fragment`). It folds them first and then escapes `\`, `%` and `_`, because the fold turns full-width `％` and `＿` into metacharacters. T2's service must pass tokens unescaped. The function also skips soft-deleted profiles, persons and memberships, and clamps the page to `least(coalesce(p_limit, 8), 100)` (100 = the list's largest `pageSize`).
- T1 fix: the imported-history exemption re-points the booker only to the survivor of the profile the booking names now (`merged_into_id` of `OLD.booker_profile_id`). The merge step must therefore set `merged_into_id` on the duplicate before it moves the bookings.
- T1 fix: `MeService.createProfile` takes `CustomerProfileLock.share` on the claimable profile before the claim, and the claim's `updateMany` adds `LIVE_PROFILE`. `CustomerProfileLock.shareMany(tx, ids)` (sorted, deduplicated) is for a write that touches several profiles: one `share` call per transaction, or one `shareMany`.

### Deviations

- T1: `src/customer-desk/config.ts` is not shipped. knip (unused file) and the dependency-cruiser `no-orphans` rule both refuse a file nothing imports. The first of T2/T3 to land creates it with §4's full constant list, and the second rebases onto it.
- T1: §3.3's `StaffMember |o--o{ CustomerGroupMembership : grants` is not drawn in diagram 1. The ERD conventions draw a foreign key into another diagram as an attribute only, so diagram 2 shows `grantedByStaffId`, and Choice 52 says so. The existing `SupportGrant` lines now carry their nullable cardinality (`UserAccount |o--o{ SupportGrant : requests`, `StaffMember |o--o{ SupportGrant : approves`, `UserAccount |o--o{ PersonalDataAccess`).
- T1: `app_customer_search` takes one parameter more than §5.2: `p_today date`, after `p_group_id`. The group filter needs the centre's local date, and the function cannot derive it without reading `centre.timezone`, which is outside its column grants.
- T1: `customer-constraints.e2e-spec.ts` is in the curated `test:e2e:pg` list, because it maps a unique violation by index name. The new `test/customer/profile-helpers.e2e-spec.ts` covers `CustomerProfileLock`, `OnlineStandingService` and `mergedProfileIds`, which have no route yet.
- T1: `test/utils/auth.utils.ts` (realm roles) and `tenancy-invariants.e2e-spec.ts` (`IDENTITY_PROFILES`) gain the two new users and three profiles. Their types require it.
- T3: `src/customer-desk/config.ts` ships with only the constants the card routes use (`CUSTOMER_DESK_TAG`, `CUSTOMER_PARAM`, `CARD_PATH`, `BOOKINGS_PATH`), not §4's full list. knip refuses unused exports as it refuses unused files. Each later task adds its own constants.
- T3: the card's mapper method is `mapCustomerCardToDto(profile, extra)` (house vocabulary), not §4.2's `toCard`. Its `extra` also carries `bookingCounts`, `noteCount` and `timezone`. There is no `today` in it: the service filters memberships by today.
- T3: notes return the newest 50 with `noteCount`; there is still no notes listing route. One would be cheap: `GET /customers/:customerId/notes` with a `PaginatedQuery` over the same select and mapper. It is offered to the orchestrator, not built.
- T4: `api/.dependency-cruiser.cjs` gains one `no-orphans` exception, `^prisma/seed/volume\.ts$`. It is an npm-script entry, like `index.ts`, so nothing imports it. The file was outside T4's list.
- T4: the volume seed's `--remove` is not atomic. It deletes the attached rows and persons, runs `VACUUM customer_person`, then deletes the profiles. `customer_person` has no index on `(centre_id, customer_profile_id)`, so each profile delete's foreign-key check scans the table. With 200 000 dead persons unvacuumed, the removal took 446 s; with the vacuum it takes 63 s. A failed removal is finished by running it again.
- T1 fix: the view log's append-only rule is not carried the way `customer_consent` is (read the later rows, delete, re-insert, re-append the rows whose profile still exists). That needs `DELETE`, which the orchestrator's revoke takes away. The `audit_log_entry` pattern keeps every row instead, including the view of a profile that the restore removes. `recordSupport` callers must therefore validate the grant themselves (JSDoc, T7).

### Tradeoffs

- T1: the fold is `SET search_path`-pinned, so PostgreSQL never inlines it. The index side is precomputed. The query side folds each token once, plus each candidate row on the trigram recheck and the name sort. T2's performance spec measures it.
- T1 fix: `audit_personal_data_access.customer_profile_id` and `support_grant_id` are no longer checked by the database. The writers resolve the profile (`share`) and the grant before they record a view. A view can outlive its profile after a restore, as an audit entry can.

### Open questions

- T1: `PaginatedQuery` is fixed, but `StaffQueryDto` and `CentreSnapshotQueryDto` override `pageSize` with `@IsNumber()`. class-validator then drops the inherited `@IsInt()`, so those two lists still accept `pageSize=1.5`. Owner: staff and platform-administration (a one-word fix each).
- T1: production needs `bts_customer_search` (NOLOGIN BYPASSRLS, the migration role a member) and the extensions `pg_trgm`, `unaccent` and `btree_gin` before `20261030134620_customers` deploys. Owner: hosting, with the production checklist.
- T4: `customer_person` has no index on its profile key `(centre_id, customer_profile_id)`, so every `person where customerProfileId …` read scans the centre's persons. That covers the card, the merge, the search enrichment and the volume removal's foreign-key checks. At 50 000 per centre it is worth a migration (a btree index). Owner: T2/T3 or a patch. T2's performance spec should show whether the enrichment needs it.
- T4: the dev database holds 17 live account profiles "Petra Telefonní", left by `e2e/web/specs/accounts-sign-in.spec.ts` (created 2026-10-29/30). They share the walk-in's phone `+420 777 123 456` and `+420 603 111 222`. On this dev database, `+420 777 123 456` therefore returns 18 hits, not Petr alone, `777 123` returns 20, and the duplicates list carries their pairs. On a fresh seed the §10.1 numbers hold. The seed never deletes QE rows. Owner: QE (sweep them or give the spec a cleanup).
- Explainer cards (owner request, follows the mockup commit 7a84675): the web drops the Personál role cards, the Skupiny zákazníků join-rule cards and the lowest-price note (it stays on Ceníky), and the platform console's KPI tiles (with the api health tile) and privacy note. Role and join-rule facts move to one caption on each dialog option; the console subtitle now carries live counts ("4 centra · 1 pozastavené · …", the suspended part only when there is one). The table's join-rule captions keep their mockup text. The staff home has no tiles (one sign-in line), so it stays. The booking-rules debt note is left to the T10 autosave agent.
- Deviation (owner request, no new mockup frame): "Den a měsíc" (Každý rok do) and the court season's "Sezóna od/do" are the shared `DatePickerField` in a yearless mode (`FormDayMonthField`): month and day views, the header shows the month only and opens a month grid, the field reads "30. 6.". The form holds MMDD numbers; the mockup still draws text inputs. 29 February can be picked (the calendar uses the leap year 2024) and follows the api's rule: 28 February in a non-leap year. `parseMmdd` is gone.
