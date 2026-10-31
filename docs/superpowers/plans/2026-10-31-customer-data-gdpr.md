# Customer Data (GDPR) Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A customer can take a copy of what a centre holds about them and can end their relationship with that centre or with the product. Afterwards nothing identifies them, while the centre's history and figures stay exactly as they were. Staff can do the same for someone with no login, and every staff export is logged.

**Architecture:** see the design. In short:
- A new module `src/customer-data/` holds the erasure core, the export and the retention job, with one step per owner of rows behind the steps port.
- A profile is anonymised in place, its merged duplicates with it, in one transaction. `anonymisedAt` and `deletedAt` move together under a CHECK.
- The login goes through a resumable state machine, with Keycloak only ever called outside a transaction. Two definer functions under a new role `bts_customer_erasure` do the only tenant-crossing work.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26, React 19, MUI 9, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-31-customer-data-gdpr-design.md`. It is binding and cited as §N.
- Its §11 is the task list (files, interfaces, tests and evidence per task) and §11.1 the security test plan. This plan does not repeat them; it adds only the decisions below.
- Spec IDs: GDPR-1, GDPR-2, GDPR-4, XC-16 (staff exports), XC-17 (the job and the document sweep). GDPR-3 and the rest of XC-16 are already met (§1.1).
- Mockups: `screen-account-profile`, `screen-admin-customers`, `screen-reception-customer-card`, `screen-admin-staff`, plus the gap drawings G-D1–G-D5 (§10.2), not drawn yet.

## Global Constraints

- **Fidelity and copy:**
  - Effective fidelity: strict. Deviations D1–D5 (§10.3) are recorded by the web tasks.
  - All copy goes through `t()`, cs + en, and is gender-neutral ("Anonymizovaný profil").
  - Copy promises only what v1 does: no online payment, no credit, no promised e-mail, no accounting documents (D2).
  - No explainer cards or KPI tiles. Settings autosave per field. Open-ended lists are dropdowns. Tokens only. Touch targets at least 44 px.
- **Data and privacy:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema (T1; never its line 3).
  - An erasure never changes a money row, a booking status or `version`. It only clears `updated_by`.
  - No personal value in an audit entry, access row, log line, error detail or `details` field. No staff name in the copy.
  - Keycloak is called only from the eraser, only after the protected-role check, never in a transaction. A platform admin's Keycloak user is never deleted.
- **Gates (owner, 2026-10-30):**
  - Per task: `ts:check`, `lint:check`, `knip`, `depcruise` in the touched workspace, plus only the touched or added suites. Use `npm run test:e2e -- --testPathPatterns=<yours>`; pg-only specs use `npm run test:e2e:pg -- --testPathPatterns=<yours>`.
  - The full `node scripts/verify.mjs` and the full `npm run test:e2e:pg` run **once, at card end** (QE). This overrides §11's per-phase wording.
  - Every task still needs the real-runtime evidence named in §11, as the named `test-*` users with TOTP, against the agent's own api and Vite on free ports, never 4173 or 8113–8115. If agent-browser hangs, use the Playwright fallback in `.wiki/dev-environment.md`.
  - Reviews never block the next task.
- **Parallel agents:**
  - **At most 3 tasks at once.**
  - Each agent works in its own worktree of origin/main, with `node_modules` junctioned. It removes the junctions before `git worktree remove`.
  - Commit from a private `GIT_INDEX_FILE`, then advance main with `git update-ref refs/heads/main NEW OLD` after checking `HEAD^ == OLD`, then push. A commit made with `commit-tree` skips the hooks, so run ts:check and lint first. Never use `--no-verify`, not even on temporary commits.
  - Never touch `git stash`. Never delete rows from the shared dev database by hand.
  - Check that a port is really yours before curling; other agents hold ports.
  - If you add a required DTO field, report exactly which typed web fixtures break.
  - Stop every api and Vite process before reporting.

## Owner questions (§14)

None changes what gets built. The owner is told of §14.1 call 3 (staff notes and block reasons are in the customer's copy). The legal checks in §2.7 are for a lawyer and an accountant before the first live centre; the recommendations stand until then.

## Plan decisions (beyond the design)

- **P1 — The new role reaches the shared cluster first.** The migration's preflight refuses a cluster without `bts_customer_erasure`, and `01-roles.sql` only runs on a fresh volume. T1 creates the role once on the shared cluster as its owner before applying the migration, as `bts_customer_search` was (`.wiki/dev-environment.md`), and writes the statement into its report for `/wiki-sync`. Until T1 lands, nobody else applies its migration.
- **P2 — Erasures run on a throwaway database.** Evidence for T2, T5 and T6 runs on a database migrated and seeded for the purpose, then dropped:
  - T5's job must never run on the shared dev database or the live copy, because it would anonymise other agents' old rows and they would not come back.
  - T6 suspends and restores a centre, which would take jih away from the owner's live copy and from other agents.
  - T2's anonymise evidence needs T7's seed, which comes later. T2 uses its own fixtures and states so; T7's evidence then shows the seeded people.
- **P3 — Keycloak evidence uses fresh users.** T4 and QE create their own users through the admin API, on the shared Keycloak, and those users are the only ones deleted. No `test-*` user is ever deleted or has its credentials changed. T7 adds `test-customer-erase` to the running realm with a users-only `partialImport` (`ifResourceExists: SKIP`), never by recreating the container.
- **P4 — The design's dependency line is partly ahead of main.** Benefit-cards T4 and T6 and notifications T3 and T5 may still be landing. Nothing here waits for them. The tables exist, and T2's catalog spec fails loudly for any table added later that holds a person's reference, so whichever lands second maps it. T7 seeds Erika's benefit use with the same tables and rebases on what has landed.
- **P5 — Cross-card seams with centre-administration.** Both T1s extend `AuditedEntity`. Whichever card's task lands second adds its entities to `AUDIT_CATEGORIES` (centre-administration design §3.3). ERD Choices continue from the latest on main at landing (§3.4's 81–85 are indicative). T3 creates `src/common/csv/csv-cell.ts`; if centre-administration T2 landed it first, T3 reuses it.
- **P6 — Migration timestamps are hand-set** after the latest on main, because the machine clock trails them. Rerun the drift check after the last rebase.
- **P7 — Gap drawings are patched directly.** §10.2's `/generate-mockups` is replaced by a dispatched agent patching `docs/html/files/mockups.html` with a script, because the fragments in the scratchpad have diverged from the repo. Stable anchors stay.
- **P8 — The live copy.** The orchestrator migrates the live database and provisions the role. Agents never run `customer-anonymise` or `account-erasure-finish` against it.

## Phases

- **A:** T1.
- **B:** T2 ∥ T3. Both need T1.
- **C:** T4 ∥ T5. Both need T2.
- **D:** T6 ∥ T7. T6 needs T2 and T4; T7 needs T4 and T5.
- **Drawings:** G-D1–G-D5 (P7). They may be drawn earlier, in parallel.
- **E:** T8 ∥ T9. T8 needs T3, T4, G-D1 and G-D2; T9 needs T2, T3, T5 and G-D3–G-D5.
- **F:** QE, then `/wiki-sync`.

Dependency summary: T1 → {T2, T3}; T2 → {T4, T5}; T2 + T4 → T6; T4 + T5 → T7; T3 + T4 + drawings → T8; T2 + T3 + T5 + drawings → T9; all → QE.

## Review Focus

§12 lists the cases reviewers check against the design. These are the failure modes the design implies but no task's tests exercise; each test below is added to the owning task.

1. **Coming back with the same e-mail.** A person whose login went must be able to sign up again, as a stranger to the old history.
   - T4 test: after the login is removed, a new Keycloak subject with the same e-mail signs in: a fresh mirror and a fresh profile with a new customer number; nothing links to the anonymised profile, and the tombstone does not collide.
2. **Staying on the product after leaving one centre.** With the login kept for another centre, the same token must not find or recreate the old profile.
   - T4 test: delete at jih with a profile at sever: `GET /me` at jih answers no profile, onboarding there creates a new profile, not the old one; sever is unchanged.
3. **The double click.** The customer presses "Smazat" twice, or retries after a dropped connection.
   - T4 test: two `DELETE /me/profile` in a row: the second answers without a 500 and writes no second `CustomerErasure` entry. The same for the staff route in T2.
4. **An old code or link after anonymising.** A customer's saved QR or a stale booking link must show nothing about them.
   - T2 test: a desk lookup with the anonymised booking's QR and the hover card and panel show the label with no contacts; the label follows the centre's language at jih (cs) and sever (en).
5. **The preview going stale in the dialog.** The dialog said nothing blocks, and the customer books in another tab.
   - T8 test: preview with no blockers, then the delete answers 409 `ERASURE_BLOCKED [upcoming_booking]`: the dialog stays open and shows the blocker, and nothing signs the customer out.

## Implementation notes (running)

### Design decisions

- T1: `app_sync_user_account`'s first check reads the row `FOR NO KEY UPDATE`, with no filter on `erasure_requested_at` in its `WHERE`. A sync racing the request waits and sees it, and a sync already in flight cannot write the old e-mail back over a strip. The upsert below already held the same lock, so nothing new contends.
- T1: `app_account_erasure` enforces the order: `strip` and later need the request, `erased` and `remove` need the strip. Each step is safe to repeat. An unknown account raises.
- T1: `releaseStaleEmail` answers false for a holder in erasure, so a stranger with that e-mail gets `ACCOUNT_CONFLICT`, not `ACCOUNT_ERASURE_PENDING`.
- T1: T1 needed importers for `personal-data-map.ts` and `config.ts`, or `no-orphans` and knip fail. So the catalog spec `test/customer-data/personal-data-map.e2e-spec.ts` landed here complete; T2 keeps it. `test/utils/anonymised.utils.ts` is a fixture for later readers, using `ANONYMISED_NAME`.
- T1: `PERSONAL_DATA_MAP` also lists `identity_staff_member` (kept), which §2.1 does not name: it is a tenant table with a foreign key to the account, so the catalog needs it.
- T1: `PersonalDataInput` and `StepBlocker` are not exported yet, because knip refuses an export nobody imports. T2 adds `export` when the steps use them. The step list is empty until T2.
- T1: added rule `booking-personal-data-step-binding` (as `booking-merge-step-binding`), since `booking-public-surface` now admits the step.
- T3: the steps' `export` bodies live in `booking-personal-data.export.ts` and `customer-personal-data.export.ts`, beside the class files T2 also writes, so whichever lands second only keeps the one-line delegation. If T3 lands first, its `blockers` and `erase` reject rather than do nothing, until T2 replaces them.
- T3: coverage is two pinned lists in `export-canary.e2e-spec.ts`: `COPY_SECTIONS` (each `inCopy` table of the map, and where it shows in the file, non-empty on the fixture) and `OUTSIDE_THE_COPY`. A table added to the map, or a section emptied, fails the spec; both were checked by mutation.
- T3: the copy takes the profile's shared lock for its read, so a merge or an erasure waits for it or came first. A merged id answers 409 `CUSTOMER_MERGED` and an anonymised one 409 `CUSTOMER_ANONYMISED`, both from `share`.
- T3: a single-customer staff export's `CustomerExport` entry has `entityId` = the profile and `{ format: 'json', groupId: null, rowCount: 1 }`; the list's has `entityId` = the centre. Neither holds a personal value.
- T3: a stored E.164 phone skips the cell guard, because `+` would otherwise gain an apostrophe on every row; anything else in that column goes through it.
- T2: the watch race is closed: `WatchesService.save` re-reads the profile under its row lock, through `BookingEligibilityService.assertNotAnonymised`, the check `assertCanBook` already made. One indexed read; 404 `PROFILE_NOT_FOUND`, as a hold. Proven in the pg spec.
- T2: the canary needle list holds names in their folded form too, so a search key left behind is found. The scan reads every table from the catalog, filtered by each row's own `centre_id` (the test owner is a superuser, so RLS does not bind it). It leaves out `identity_user_account` by name: the mirror is the login's, which T4 removes.
- T2: a `CustomerErasure` entry has `oldValues: {}`, so it reads `CustomerErasure.changed` as the audit log's spec expects; `entityId` is the profile id, so the customer filter finds it (eaddaaa).
- T2: `ErasureReapplyService` resolves a named duplicate to its survivor: the erasure took them together, and `erase` refuses a merged id.
- T2: `CANARY`'s planted-leftover test and a mutation run both show the scan fails: dropping the soft-deleted notes and two `updated_by` clears from the steps gave `customer_note`, `benefit_card_use` and `sales_order_line` hits.
- T4: `DELETE /me/profile` commits the request and the erasure in one tenant step. Its first statement is the sync, whose row lock on the account orders it against onboarding elsewhere; a refusal under the profile lock rolls the request back, so a blocked customer is never left signed out. Account lock before profile locks, the order a hold and a sync already take.
- T4: `DELETE /me/account` preflights every centre, makes the request in its own step, then hands the rest to `resume`. A crash anywhere after that is the same path as the hourly task. `resume` erases with mode `everywhere`, not `resume`: a profile erased by the task needs its `CustomerErasure` entry, or a restore would bring it back (§2.8).
- T4: a second press after the request answers 200 from the machine (and finishes it), not 409. After a per-centre delete with the login kept it answers 404 `PROFILE_NOT_FOUND`. `GET /me`, onboarding and the preview answer 409 in every state.
- T4: all three self-service routes need a live profile at this centre, else 404. So `DELETE /me/account` at a centre where the caller has no profile answers 404, and a staff token with no profile gets §11.1's 404.
- T4: the preview reads the platform role from the token, so it answers with Keycloak down. Only the delete asks the admin API.
- T4: `KeycloakUserEraser.delete` re-reads the role itself, so the guard cannot be skipped by a caller; the realm's "never platform admins" deny policy is a second one. The probe confirmed `bookthesport-api-admin` may delete: `manage` on Users is enough, no realm change.
- T4: the canary's exclusion of `identity_user_account` by name is gone. The scan now skips only the one row of a login kept for another centre (`keptAccountId`), and `account-erasure.e2e-spec.ts` scans with nothing skipped after the 24 h removal.
- T4: orchestrator decision 6: `PATCH /staff/:id` on a member whose account is in erasure answers 409 `ACCOUNT_ERASURE_PENDING`, any field, not only reactivation. An invitation that finds an account in erasure answers the same.
- T4: `accountErased` follows `erasureRequestedAt`, not the strip, so a member between request and strip already shows no e-mail or name.
- T5: `ProfileErasureService.eraseInactive(tx, id, now, stillInactive)` shares `erase`'s locks and runs the fragment under them (§6). `erase`'s signature is unchanged. A mutation run without the check fails the spec.
- T5: the fragment reads a merged duplicate's creation, sign-in and its own person's check-ins as the survivor's activity. Bookings need no such step, because a merge moves them all.
- T5: `created_at` is a `timestamp` holding UTC, while the other instants are `timestamptz`. The fragment converts the cutoff for it, so the session's zone never matters.
- T5: a run walks each centre by id, so a profile the re-check keeps cannot loop it. Each batch reads the centre's status and period again, so a suspension or a longer period stops the next batch.
- T5: `customer-anonymise` stays out of `notifications-loop.mjs`, with a comment there and a pin in `inactivity.e2e-spec.ts`. The loop runs on the shared database, and an erasure is final.
- T5: what a run by hand does on a fresh seed: nothing. Measured on a throwaway database: 0 of 43 profiles at the default 36 months. `anonymise-seeded.e2e-spec.ts` also holds it at the shortest period, 12 months. Every seeded profile was created by the seed, and a creation counts as activity. So nothing seeded can qualify for at least 12 months after seeding, whatever the period.
- T5, binding for T7: T7's backdated people change this on purpose. At 36 months a run anonymises Karel only (a rerun of the seed restores him); a period of 12 takes Marie too. T7 names them in `anonymise-seeded.e2e-spec.ts`, adds its seed to that spec's list, and must keep every other seeded person's `createdAt` undated.
- T7: a rerun un-erases through `restoreErasedProfile` (`identities.seed.ts`), called first by `seedProfile`, `seedDeskProfile` and pricing's Eva writer, so any seeded person comes back, not only §9's. It is a no-op on a live row. An `anon-…` number takes a new one from the sequence. `seedIdentities` clears the account's erasure columns.
- T7: calm for the notifications seed: Erika's upcoming bookings are 10 days out, past the largest lead (168 h), so `markOtherReminders` has no need to cover them although this seed runs after it. Her pending row is the reminder the sweep would write, due the day before the booking, and the seed writes it again after `closeEarlierRows` and `markOtherReminders` have closed or deleted it.
- T7: the audit log and the benefit report keep their figures: her past bookings are 70 or more days back (last month reaches 62 at most), the online ones write only customer events, the old desk ones are years outside the log's window, and the anonymised profile has no `CustomerErasure` entry. The spec holds both.
- T7: Erika's card use is confirmed on a paid, checked-in Squash visit. Only fee parts are debt (`owedPastDueOf`), so her one blocker of that kind is the no-show's fee, 300 Kč on the seeded list, not §10's 150 Kč example.
- T6: reactivation has a guard, because §2.8 says a centre is never reactivated with resurrected people and "failed" alone would allow it. `counts` now commits inside pass 2's transaction, so a row with `counts` means the data changed. `assertErasuresReapplied` refuses with 409 `ERASURE_REAPPLY_FAILED` while the latest such restore has not completed. This also covers an api that died between pass 2 and the re-apply (`INTERRUPTED`). A later restore that failed before pass 2 does not clear it.
- T6: the re-apply runs the login rule (`afterProfileErased`) after each batch. A DB failure there fails the restore; a Keycloak failure stays with the hourly task, as for the job. `afterProfileErased` now answers at once for a mirror with `erasedAt` set, so Keycloak is not asked about a deleted user.
- T6: a subject `deleted:…` (an anchor in an archive) counts as erased without asking Keycloak, which would answer a 404 that is not user-not-found, so the restore would fail.
- T6: a re-apply batch has T5's 60 s transaction timeout: the same 200 erasures, and a batch over the limit would fail the restore every time.
- T9: "shorter" is measured against the saved value, not the shown one. After a failed save the field shows a value nobody saved, and a pick above it could otherwise shorten without the dialog.
- T9: the dialog's confirm goes through the field's autosave, so it keeps the drawn "Zkráceno" beat on success. On a failure the dialog closes and the field shows the X, whose click saves again.
- T9: the anonymise dialog reads the preview with `staleTime: 0` and shows the skeleton on every fetch: an irreversible action must not be decided on an old count. A refusal (not a 5xx) reads the preview again.
- T9: `csvRowCount` moved from `features/audit-log` to `src/utils/csvRowCount.ts`, since the list export is its second user. The list's toast counts the file's rows, because the route answers only the file.
- T9: `staff.format` is typed properly: `StaffWithLogin` and the `hasLogin` guard replace the stopgap `email ?? ''` of 0e9ac3c. Only a member with a login reaches the name helpers, the menu and the dialogs.
- T9: a stored period outside the seven options (the api takes 12–120) is added to the dropdown as "18 měsících", so the field is never blank.
- T9: `errors.ERASURE_REAPPLY_FAILED` reads alone on reactivation and after "Obnovení se nepodařilo." in `RestoreDialog`. `errors.IDENTITY_UNAVAILABLE` reads well after that prefix, so it stays unchanged.
- T8: the open dialog is in the address (`/profile?delete=centre|everywhere`), not §10.1's `state.reopen`: `reauthenticate` already carries a return path through the sign-in, the dialog then reopens with no effect, and a reload keeps it.
- T8: a 409 `ACCOUNT_ERASURE_PENDING` signs out from the http interceptor, only on `/me` routes: T4's `PATCH /staff/:id` answers the same code about the member being edited, and must not sign the admin out.
- T8: a stale preview's 409 `ERASURE_BLOCKED` re-reads the preview and shows its blockers with their counts and amounts. `details` holds only names and kinds, so the line "něco se mezitím změnilo" shows only when the fresh preview has no blocker.
- T8: a 404 `PROFILE_NOT_FOUND` on `DELETE /me/profile` counts as done, with the login kept: it is the retry after a lost answer (T4). On "everywhere" it stays a failure.
- T8: `pending` signs out locally (`signOutHere`), not through `signoutRedirect`: `pending` means Keycloak is failing, and the redirect would land on its error page, not the home with the toast.
- T8: "Smazání se nepovedlo a nic se nezměnilo" shows only for 503 `IDENTITY_UNAVAILABLE`, where the api guarantees it (§5.2). Any other failure, a lost answer included, gets the same line without that promise.
- T8: `AppDialog` gains `sheetOnPhone` and `plainActions`, off by default, so other dialogs are unchanged. `DangerButton`, when refused, is now the danger button at reduced strength (.bk-off), in every dialog that disables one.
- T8: the preview's query key carries the opening's number, so a reopened dialog never shows an earlier read; `gcTime: 0` drops it.

### Deviations

- T1: `bts_customer_erasure` also holds `SELECT (actor_account_id)` on `booking_event`, one column beyond §3.3. The detach filters on `actor_account_id IS NOT NULL`, so a retry neither rewrites rows nor miscounts.
- T1: `remove` catches `restrict_violation` as well as `foreign_key_violation`. PGlite raises 23001 for the `Restrict` FK from `identity_staff_member`; §3.3 names only the latter.
- T1: touched `src/customer-desk/merge/profile-merge.service.ts`, not in §11's list: the merge reads profiles itself rather than through `readLive`, and an anonymised survivor would otherwise reach the CHECK as a 500. It now answers 409 `CUSTOMER_ANONYMISED`.
- T1: a hold after anonymisation, in sequence, answers the existing **409** `PROFILE_NOT_FOUND` from `requireCaller` (the link is null by then). Only the raced path reaches `assertCanBook` and answers §5.5's **404**. The route cannot reach it in sequence, so the spec calls the service directly; T2's pg concurrency spec covers the race.
- T1: three existing specs soft-deleted a profile, which the CHECK now refuses: `booking-rules`, `student-status-expiry` and `customer-constraints` now use an anonymised row, with their assertions unchanged.
- T3: `POST /customers/export` is `@ManualTenantTransaction()` with one `TenantDb.run` and a 30 s timeout, not the request transaction of §4.1. Measured on real PostgreSQL at 50 000 profiles it took about 16 s and failed with P2028 under the default 10 s. The file and its log stay one transaction (§13.14), so it cannot be split. `TenantDb.run` gained an optional `{ timeout }`; the budget stays §4.3's 30 s. `test/pg/customer-list-export-performance.e2e-spec.ts` holds it.
- T3: `csv-cell.ts` came from centre-administration T2 (P5's other branch, on main as eaddaaa), reused as it is.
- T3: a body-less `POST /customers/export` is the whole list, documented `required: false`. The validation pipe hands an absent body through as undefined, which the perf spec caught as a 500.
- T3: the list's filename is `bookthesport-customers-<slug>.csv`, which §2.5 does not name. Its headers and yes/no follow the centre's default language, as the benefit report's file does.
- T2: `POST /customers/:customerId/anonymise` answers `AnonymisedCustomerDto { anonymisedAt }`, not §4.1's `ErasureResultDto`. `loginOutcome: kept_other_profiles`, `loginRemoved` and `pending` would each tell centre staff about another centre, the leak orchestrator decision 1 closes on the preview. `ErasureResultDto` and `LoginOutcomeEnum` are self-service only (T4). T4's login rule on this route stays out of its answer.
- T2: `CustomerErasurePreviewDto` has no `loginOutcome` (orchestrator decision 1).
- T2: `ErasureMode` has a fifth kind, `everywhere`, beyond §5.1: §5.1's trigger list needs the value, and `resume` writes no entry. Neither checks blockers. T4 uses it after its preflight.
- T2: `PersonalDataInput` gains `language`, the centre's default, which the customer step writes (§2.2). §7.1 lists no such field.
- T2: outside §11's list: `src/customer-data/erasure/customer-erasure.service.ts` (the controller's thin facade, holding the manual transaction), `src/customer-desk/card/*` (`anonymisedAt`), `src/booking/watches/watches.service.ts`, `src/booking/bookings/eligibility.service.ts`, `test/utils/notifications.utils.ts` (`workerHarness` takes a root module), `test/customer-data/erasure-outbox.e2e-spec.ts`.
- T2: evidence on a throwaway database with seeded `test-customer-debt` (no Karel before T7, P2).
- T4: the signed-in token for the evidence came from a scripted authorization-code + PKCE sign-in (the real Keycloak login form, `auth_time` present), not agent-browser. §11's `$ERASE` part waits for T7, so a fresh user with profiles at jih and sever stood in for it.
- T4: `CustomerErasurePreviewDto` stays without `loginOutcome` and the staff answer without `ErasureResultDto` (T2, orchestrator decision 1). `ErasureCountsDto` is a new shared base of the two preview DTOs (jscpd).
- T4: a body on `DELETE /me/*` answers 400 `VALIDATION_FAILED` through a small `NoBodyInterceptor`, because a `@Body()` DTO would put a body parameter into the generated clients.
- T4: `resume` also holds an account with an active membership, which §2.4 does not name: an invitation could slip in between the request and the check. It logs `ACCOUNT_ERASURE_HELD` and deletes nothing.
- T4: outside §11's list: `src/identity/user-account.service.ts` (`isErasurePending` exported), `src/staff/staff.service.ts` (decision 6), `src/customer-data/erasure/no-body.interceptor.ts`, `test/customer-data/erasure-{canary,fixtures}`, `test/pg/customer-erasure-concurrency.e2e-spec.ts`, `test/platform/staff-role-reconcile.e2e-spec.ts`, `test/staff/staff.e2e-spec.ts`, `test/config/jest-e2e-pg.json`.
- T4: `StaffMemberDto.email` is nullable and `accountErased` required. T9 owns the web side.
- T5: the job calls `afterProfileErasedOrLog`, T4's wrapper of `afterProfileErased`, not `afterProfileErased` directly. A throw after the commit would fail the centre and lose the other accounts of that batch, whose links are already null. The wrapper logs the account id and the hourly task finishes the request.
- T5: a profile batch runs with a 60 s transaction timeout, not the default 10 s. 200 erasures measured 4.0–5.4 s on real PostgreSQL, and a batch over the limit would fail that centre again every night.
- T5: the retention routes' specs are in their own `retention.e2e-spec.ts`, with `retention-fixtures.ts`, `anonymise-seeded.e2e-spec.ts` and `test/pg/customer-anonymise.e2e-spec.ts` added; §11 names only the inactivity spec. Outside §11's list: `src/catalogue/availability/local-time.ts` (`subtractMonths`, the one month helper of §13.13), `src/customer-data/erasure/profile-erasure.service.ts`, `scripts/notifications-loop.mjs` (a comment), `test/audit/audit-coverage.e2e-spec.ts`. `src/audit/audit.service.ts` needed no change.
- T5: evidence on a throwaway database with T5's own SQL fixtures, as T7's Karel and Marie do not exist yet (P2). The login's removal used a fresh Keycloak user (P3).
- T7: outside §11's list: `test/utils/auth.utils.ts` (the new user's realm roles), `prisma/seed/{customers,pricing}.seed.ts` (`restoreErasedProfile`), `test/customer-data/anonymise-seeded.e2e-spec.ts` (T5's binding), `docs/testing-guide.md` (the owner's line).
- T7: evidence on a throwaway database (P2; the seed archives a hand-made price list on the shared one). v1 has no route that settles a fee, so the `$ERASE` run removed the no-show's fee part with SQL there to reach the delete; the seed's rerun put it back.
- T7: the realm stores `test-customer-erase@example.com` as the username, as it does for every test user (e-mail as username); signing in as `test-customer-erase` works like the others.
- T6: §2.8 step 2 moved ahead of pass 2. §2.8 inserts the mirror, then asks Keycloak after the commit and strips it. That breaks twice: a person who came back with the same e-mail makes the insert fail `RESTORE_ACCOUNT_CONFLICT` on every run, and after a failed re-apply the rerun no longer sees the mirror as inserted by it, so it stays a holder. Now Keycloak is asked first, outside any transaction, about the archive's accounts missing here, and pass 2 inserts a gone one already stripped, through `app_account_erasure`'s own steps. The hourly task removes it 24 h later. The row and its state commit together, so a rerun has nothing to recover.
- T6: a Keycloak failure on that question fails the job with a new code, `IDENTITY_UNAVAILABLE`, not `ERASURE_REAPPLY_FAILED`: nothing has changed, so the centre may reopen.
- T6: fixed a bug already on main: restoring over a centre with a merged profile failed `INTERNAL`. Pass 2 nulled `merged_into_id` before its delete, which the CHECK `customer_profile_merge` refuses while `merged_at` is set. `merged_at` is now cleared with it (`PAIRED_WITH_SELF_REFERENCE`). Found by the merged-duplicate test. The seed has no merged profile, which is why it never showed.
- T6: outside §11's list: `src/customer-data/erasure/{erasure-reapply,account-erasure}.service.ts`, `src/customer-data/customer-data.module.ts` (exports the re-apply), `src/platform/snapshots/{data-job.runner,snapshots.enum}.ts`, `src/platform/centres/platform-centres.service.ts`, `src/common/dto/error.dto.ts`, `openapi.json`. No new route, so no `AUDITED_WRITES` line.
- T6: evidence on a throwaway database (P2) with the seeded Karel, plus a fresh Keycloak user (P3). The removed mirror and the returning stranger were made with SQL there. The failing re-apply used a temporary trigger there that refuses `bts_app`'s anonymising update.
- T9 (D1): "Anonymizovaný zákazník" reads "Anonymizovaný profil" (G-D3 draws it so).
- T9 (D3): the anonymised row is not in the customer list; the api leaves it out, and the web adds nothing.
- T9 (D4): the note composer gains the caption "Zákazník si může své údaje vyžádat." (G-D5). It is inline, not a dialog (orchestrator decision 3).
- T9 (D5): the list has no "Kredit" column.
- T9: G-D3's "Tím zmizí i přihlášení zákazníka." and "Přihlášení zákazníka zůstane." are not implemented. The preview gives only `hasLogin` (orchestrator decision 1), and either line would tell staff about another centre. With a login the dialog says "Zákazník se k tomuto profilu už nepřihlásí.", true in every case; without one it says nothing.
- T9: the caption "Příští běh: 3." reads "Příští běh: 3 zákazníci" (orchestrator decision 4).
- T9: `staff.status.deactivated` changes from "Deaktivován" to "Deaktivováno" on every deactivated row, not only the erased one (orchestrator decision 6, and G-D5 draws both so).
- T9: outside §11's list: `features/audit-log/{auditLog.format,useAuditDownload,AuditLogView.test}` (`csvRowCount`), `features/platform-centres/RestoreDialog.test.tsx` and `errors.ERASURE_REAPPLY_FAILED` (orchestrator's addition after T6), `src/app/tokens.ts`.
- T9: evidence ran through Playwright with system Chrome, not agent-browser (the known hang after the Keycloak redirect), on a throwaway database that is now dropped (P2). The `=` name was set with SQL there, and an erased staff row with `erasure_requested_at` set by SQL there, as the seed has neither.
- T8: orchestrator decision 5: with a stale sign-in the action reads "Přihlásit se znovu" with a caption, not "Smazat" as §10.1 words it. A "Smazat" that deletes nothing would mislead.
- T8: orchestrator decision 2: a blocker at another centre has its name and no link. A blocker at this centre under "Smazat všude" keeps the "Moje rezervace" link, which G-D1 does not draw for that row, because the customer can act on it here.
- T8: G-D1 draws "Kopii svých údajů si stahujete v každém centru zvlášť." on the many-centres frame only, not on the staff-login or failure frames with two centres. It shows whenever "everywhere" lists several centres and nothing blocks (§2.5).
- T8: the toast for a kept platform login is not drawn; it follows the staff one's wording.
- T8: `reauthRequired` loses to a blocker: a refused dialog shows the blockers and a disabled "Smazat", as a re-sign-in could not help yet.
- T8: evidence: v1 has no route that settles a fee (T7), so `test-customer-erase`'s fee part was deleted with SQL on the throwaway database, in place of §11's "have the admin waive". It ran on Playwright with Chrome rather than agent-browser, for the download and the colour schemes. `pending`, the 503, the slow and failed reads and the stale preview's first read were stubbed at the network; the rest ran against the real api and Keycloak.
- T8: the testing guide also gets the desk's lines T9 left open (orchestrator's request): export, retention and anonymise. That closes T9's open question on them.
- QE fixes: G-D3 and G-D4 draw "Zrušit" as the text button, but the owner keeps it as the app's shared paper button in every dialog, so `AnonymiseCustomerDialog` and `ShortenRetentionDialog` keep `SecondaryButton`.

### Tradeoffs

- T1: `allowAnonymised` is passed for every `checkInCore` call, not only for ended bookings. A live booking of an anonymised profile cannot normally exist (upcoming bookings block), and the time rules of check-in still apply.
- T3: `accessLog`'s `you` is an `export` row with a null actor. A staff export whose actor's account was later hard-deleted (SetNull) also reads `you`; the table has no other way to tell them apart, and §13.1 forbids storing the customer's id. Rare, and it names nobody.
- T3: a document whose file is missing gives `contentBase64: null` and a captured error, not a failed export: a lost file must not cost the person the rest of their copy.
- T3: the copy leaves out a booking's `qrToken`, `pricingTrace` and an event's `details`, and an outbox row's `payload` and `dedupeKey`: a bearer code, internals, possible staff data, and a mail body (§2.1). The copy's `bookings[].lines` repeat the rows in `orders[].lines`, as §2.5 names both.
- T2: clearing `updated_by` with `updateMany` also moves `updated_at` on those rows (Prisma's `@updatedAt`). No figure, status or `version` reads it; the figures spec compares every other column byte for byte.
- T2: a `held` booking past its `holdExpiresAt` still blocks until the sweep writes it, as §2.3.1 says literally. The sweep runs every few minutes, and a booking row of an anonymised profile never stays live.
- T2: until T4 lands, the staff route leaves the login alone: a customer anonymised at their only centre keeps a login with no profile.
- T4: on the staff route and the job the login rule runs after the commit (§2.3 step 6). A crash in that gap leaves a login with no profile and nothing to resume it: the link is already null, and no state records it. Rare; the fix would be a new column.
- T4: if Keycloak cannot answer the role check after a staff or job erasure, the rule makes the request anyway so the hourly task can finish. If that person is in fact a platform admin, the task never strips or deletes them, but `GET /me` answers 409 until an operator clears `erasure_requested_at`, and every run logs `ACCOUNT_ERASURE_HELD` to Sentry. `app_account_erasure` has no cancel step, and adding one needs a migration for a case this rare. Self-service and "everywhere" check first and answer 503, so they cannot reach this.
- T4: a booking made between the "everywhere" preflight and its erasure is anonymised with the rest (§13.10: the request was accepted). The `request` step narrows the window but a hold does not sync, so it does not close it.
- T4: the hourly task's failure reason logs the error's name only, because a Prisma message can carry values.
- T5: a period extended while a batch is running applies from the next batch, so that one batch can still take someone the new period would keep. Taking the configuration lock for a batch would stall the centre's settings for seconds, for a window this small at night.
- T5: one profile that always fails holds back its whole centre, including the document sweep, because its batch rolls back each night. The run exits non-zero every time, so it is seen, not silent.
- T7: `CustomerErasure` entries survive a rerun, because the log keeps what happened: a seeded person erased and restored leaves an entry, so a snapshot restore on that database would erase them again. Accepted for dev data.
- T7: the seed cannot restore a Keycloak user. "Delete everywhere" as `test-customer-erase` would need another users-only `partialImport`, which is why §9 sends that flow to a fresh user.
- T7: Erika's sever booking has no reminder row, so it mails once when it comes within sever's lead, 9 days after a seed run if nothing reseeds first. One mail to Mailpit.
- T6: Keycloak is asked once per missing account, in sequence. In the same database that is a handful; a restore into a new database asks for every account of the centre, which adds minutes to a large one. Such a restore is rare and the centre is suspended throughout.
- T6: the check and pass 2 are separate, so the hourly task could remove a mirror in between, and it would then come back with its e-mail. The check runs right before pass 2 to keep that window to moments; a lock across a Keycloak loop is not worth it.
- T6: a restore into a database on another Keycloak realm finds every user gone and strips every mirror it inserts. That is §2.8's rule taken literally, and it surfaces at once as nobody being able to sign in.
- T6: the login rule on a re-erased profile can remove a login the first erasure kept: a member active then and deactivated since now has no reason to keep it. §2.4's table says the same; only the moment is late.
- T6: a restore's stored `counts` are pass 2's, taken before the re-apply, so they can list a document the re-apply then deleted. No DTO exposes them.
- T6: after a failed re-apply the resurrected people stay in the suspended database, and their files on disk, until a rerun. They are served to nobody, because the centre cannot reopen.
- T5: an unswept `held` booking counts as activity until the hold sweep marks it `expired`: this keeps a person a little longer, never the reverse.
- T5: T2's erasure deletes a document whose `retainUntil` is today; the sweep waits until the day after (§5.4's `retainUntil < today`). Both are as designed, and only that one day differs.
- T9: the export's filenames are written by the web from the centre's slug, matching the api's `Content-Disposition` values, because `downloadPostedFile` takes a name. If the api renames the files, the web keeps the old names until it is changed too.
- T9: a retention pick that happens while an impact request is still running can open the dialog for the earlier pick. The admin sees the period it names and can cancel, so there is no guard for it.

### Open questions

- T1: `WatchesService` takes the same profile row lock as a hold but has no re-check, so a watch racing an erasure can land on an anonymised profile. No personal data, and §5.5 names only the hold. T2 to decide.
- T1: `CustomerCardDto.anonymisedAt` (§4.2) is in no task's file list (§7.2 names `src/customer-desk/card/*`). T9 needs it, so T2 should add it.
- T3: the list CSV has 9 columns and no filter but the group, as §2.5. The web's `ExportButton` must say that text search is ignored (§10.1).
- T3: `DocumentBytes.read` buffers a file in memory and the copy holds base64 of every file. No subject documents exist before Payments, so nothing is sized today; §2.5 leaves that re-check to Payments.
- T2: T1's two questions are closed: the watch re-check is in, and `anonymisedAt` is on the card.
- T2: a person who is also staff at the same centre keeps their account id on `audit_personal_data_access` and on staff work (§13.15). Staff work, not customer data; the canary fixture has no such person. For the lawyer's list if it matters.
- T2 (orchestrator decision 7): a debt on an anonymised card is read-only in v1. Owner: payments: settling by order must still work on an anonymised profile.
- T4: with `LOG_BODY_ENABLED=true` a request body is logged as sent, so `POST /me/profile` logs the name, and the test env has it on. Off in `.example.env`; not new here, and no T4 route takes a body. Owner: hosting: it must stay off in production.
- T4: should the hourly task join the dev loop? P8 keeps it away from the live copy, and `notifications-loop.mjs` is what the live copy runs. It stays out for now; the line is in the report.
- T5: `docs/testing-guide.md` says "Every background job runs by itself on this copy", which is no longer true now that `customer-anonymise` exists and stays out of the loop. Owner: the orchestrator; §11 gives no task that line.
- T5: `customer-anonymise` has no schedule yet. Owner: hosting (daily, §16).
- T6: the web has no copy for `errors.ERASURE_REAPPLY_FAILED` yet. `RestoreDialog` falls back to `errors.INTERNAL`, which does not tell the admin to run the restore again. Owner: T9 or QE (cs + en); `IDENTITY_UNAVAILABLE` should be checked for fit in the same dialog.
- T6: the limit §2.8 states stands: a restore into an absent centre has no later log, so `restore-erasure.e2e-spec.ts` pins that such a person's profile comes back live, linked to a stripped mirror when the Keycloak user is gone. For the operator's runbook, and the lawyer's list if it matters.
- T9: `docs/testing-guide.md` has no lines yet for the desk's export, retention dropdown and anonymise dialog; this task was `web/` only. Owner: the orchestrator.
