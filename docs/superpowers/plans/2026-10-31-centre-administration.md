# Centre Administration Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task.

**Goal:** A centre admin can see who did what at their centre and find it quickly, and a staff member who loses a phone can get back in without BookTheSport's help.

**Architecture:** see the design. In short:
- `src/audit/log/` is one read-only query over the three existing append-only sources (`AuditLogEntry`, staff `BookingEvent`, `PersonalDataAccess`), with a mandatory window of at most 92 days. There is no new table; only indexes change in the schema.
- A route-inventory spec makes every staff mutation declare where it is logged.
- The authenticator reset is `StaffService.resetTwoFactorAt`, called by the centre admin or, for a sole admin, by the platform. Keycloak is called outside any transaction.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26, React 19, MUI 9, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-31-centre-administration-design.md`. It is binding and cited as §N.
- Its §11 is the task list (files, interfaces, tests and evidence per task) and §11.1 the security test plan. This plan does not repeat them; it adds only the decisions below.
- Spec IDs: ADM-5, ADM-2 (staff audit entries), XC-26 and XC-16 ("every change is audited"), ADM-1 (the one remaining navigation entry). ADM-1's other parts, ADM-2's screens and ADM-3 are already met (§1.1).
- **Out of this plan: ADM-4's P2-T1, P2-T2 and P2-T3.** They run with the Payments card, which also takes `Activity.paymentMethods`. §2.5 fixes only their shape.
- Mockups: `screen-admin-audit-log`, `screen-admin-staff`, `screen-platform-centres`, plus the gap drawings G-A1 and G-A2 (§10.2), not drawn yet.

## Global Constraints

- **Fidelity and copy:**
  - Effective fidelity: strict. Deviations D1–D4 (§10.1) are recorded by the web tasks.
  - All copy goes through `t()`, cs + en, and is gender-neutral. Actions read as neutral nouns.
  - Copy promises only what v1 does: no refund or online-payment promise. The reset's setup e-mail is Keycloak's own, so it may be promised.
  - No explainer cards or KPI tiles. Open-ended lists are dropdowns. Tokens only. Touch targets at least 44 px.
- **Data and privacy:**
  - Never edit an applied migration. `docs/erd.md` changes in the same commit as the schema (T2; never its line 3).
  - New audit values hold ids, enums and booleans only: no name or e-mail. The CSV holds no customer names.
  - The reader is read-only but for its one export entry. Its SQL is static with parameters, and every branch filters the centre.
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

None. The calls in §14.1 stand and can be overruled.

## Plan decisions (beyond the design)

- **P1 — The reset never touches a shared test user.** §13.11's warning is binding: a reset on `test-reception` breaks every other agent's sign-in. T3, T6 and QE use a dedicated user they invite themselves. §11 T3's fallback of restoring the OTP secret on `test-reception` is dropped.
- **P2 — Cross-card seams with customer-data-gdpr.** Both T1s extend `AuditedEntity`, so whichever lands second adds its entities to `AUDIT_CATEGORIES` (§3.3). If the GDPR card's T1 is on main when T2 starts, T2 includes its entities from the start. T2 reuses `src/common/csv/csv-cell.ts` if the GDPR card's T3 has landed, and creates it at that path otherwise. The anonymised-label test uses a local fixture until GDPR's T2 is on main. T4 adds the `CustomerExport` seed row only if GDPR's T3 is on main.
- **P3 — ERD.** The Choice is numbered at landing (§3.2's 86 is indicative), from the latest on main.
- **P4 — Migration timestamps are hand-set** after the latest on main, because the machine clock trails them. Rerun the drift check after the last rebase.
- **P5 — A growing `AUDITED_WRITES`.** The coverage spec fails for a route with no decision, so other cards' running tasks will hit it after they rebase. T1 lists every route on main when it lands, and its failure message names the file to edit. Other cards add their own routes as part of their task.
- **P6 — Gap drawings are patched directly.** §10.2's `/generate-mockups` is replaced by a dispatched agent patching `docs/html/files/mockups.html` with a script, because the fragments in the scratchpad have diverged from the repo. Stable anchors stay.
- **P7 — Performance evidence on its own database.** `audit-log-performance.e2e-spec.ts` generates its 1 000 000 rows in the pg harness, never on the shared dev database. A throwaway database serves any evidence that would disturb the shared one, and is dropped afterwards.

## Phases

- **A:** T1.
- **B:** T2 ∥ T3. Both need T1.
- **C:** T4. It needs T2.
- **Drawings:** G-A1, G-A2 (P6). They may be drawn earlier, in parallel.
- **D:** T5 ∥ T6. T5 needs T2, T4 and G-A1; T6 needs T3 and G-A2.
- **E:** QE, then `/wiki-sync`.

Dependency summary: T1 → {T2, T3}; T2 → T4; T2 + T4 + G-A1 → T5; T3 + G-A2 → T6; all → QE.

## Review Focus

§12 lists the cases reviewers check against the design. These are the failure modes the design implies but no task's tests exercise; each test below is added to the owning task.

1. **Rows sharing an instant across a page boundary.** A union of three sources often has equal timestamps; paging must not repeat or lose a row.
   - T2 test: rows from all three sources with one `created_at`, straddling a page: pages 1 and 2 together hold each row exactly once, in one stable order (`at`, then `id`).
2. **The window's edges.** The admin picks exactly the limit, or swaps the dates.
   - T2 test: exactly 92 days accepted, 93 → 400; `from` after `to` → 400; a single day accepted; no dates → the default window, with its bounds in centre time.
3. **The CSV opened in a spreadsheet.** An export is read in Czech Excel, in the centre's time.
   - T2 test: the same BOM, `;` and CRLF as the benefit report; times in centre-local across a DST change; an empty result is the header alone.
4. **The admin resetting a person who is not there.** A deactivated or never-activated member, or one reset twice.
   - T6 test: the row menu offers no reset for the admin's own row, a deactivated member or a not-yet-activated one; 429 `RATE_LIMITED` shows the rate-limited state and leaves the dialog open.
5. **Changing a filter while the list is loading.** A slow answer for the old filter must not replace the new one, and the list must start again.
   - T5 test: with "Načíst další" already used, a filter change restarts from the first page with the new count; an answer held back for the old filter is ignored; "Zrušit filtry" on an empty result clears them and refetches once.

## Implementation notes (running)

### Design decisions

- T1: an action that is not a change of state (`invitationResent`, and T3's `twoFactorReset`) passes `oldValues: {}`, never `null`, which means "created". The entry stores `invitationResent: null → true`. T2's action mapping and `flattenChanges` read it that way.
- T1: `AuditChange.anchors` holds ids a reader filters by. They are stored on each side that has values, although unchanged, and alone never make an entry. A membership's renewal and revocation would otherwise lose `customerProfileId` to the changed-fields-only rule, and T2's customer filter reads it.
- T1: a dismissal's `entityId` is the row's id, and its values hold `profileAId` and `profileBId`. T2's customer filter reads those two for `CustomerDuplicateDismissal`; §2.2 does not list them.
- T1: a walk-in's entry is `oldValues: null` with `{ customerProfileId, source: 'walk_in' }`, so T2 finds it by `entityId` as §2.2 says.
- T1: a reactivation's values add `deactivated`, because a reactivation with the same grant would otherwise diff to nothing and leave no entry.
- T1: `AUDITED_WRITES` also covers `Access.kiosk()` routes (`POST /self-check-in`), and fails on a line whose route is gone. To add a route: one line `'<METHOD> /<path>': 'audit' | 'booking_event' | 'read' | 'none: <why>'` in `api/test/audit/audit-coverage.e2e-spec.ts`.
- T1: `recordAs(tx, centreId, change, actorKind, actorAccountId = null)` fails closed for `platform_admin` without a platform actor. `StaffService.recordChange` picks `record` for a staff actor and `recordAs` otherwise, so GDPR's T1 merges with it, not beside it.
- T3: the resend and the reset share one private `StaffService.sendInSlot`: refuse, claim, Keycloak, release on any throw, audit afterwards. The release now also restores `updatedBy`, so a refused reset leaves the row as it was.
- T3: "own membership" compares the Keycloak subject with the caller's, so one check covers the staff and the platform path.
- T3: the platform-admin and disabled checks run after the claim and before the first deletion, so a refused reset deletes nothing and gives the slot back. A second press within the minute reaches no Keycloak call at all.
- T3: the platform path answers 404 `NOT_FOUND` for an e-mail that is no active centre admin there, before any Keycloak call. T6's inline state (G-A2) reads the 404 of this mutation. The path registers the centre's hosts first, because Keycloak refuses the link for an unknown host and that must not come after the OTP is gone.
- T3: the platform path takes any active centre admin, as §2.4 says; "sole admin" is the operator's reason, not an enforced rule.
- T2: for T5: `object.label` null with `deleted: true` reads "Smazaný záznam"; null with `deleted: false` is an entity with no name of its own (`CentreSettings`, `CustomerExport`, `OpeningSchedule`…), so the row's action says what it is. Named: price list ("Squash · Zima 2026/27"), activity, resource, add-on, customer group, benefit provider, staff member, customer; a booking's label is its customer's name, and the client adds "· rezervace".
- T2: for T5: `changes[].field` is the path of the value (`rows.0.priceMinor`), so its label key is the last segment, with a humanised fallback. A contact edit is `{ field: 'changedFields', to: 'phone, email' }`. A move is `resource` (names), `startsAt` (ISO) and `totalMinor` when each differs. An amount on a booking event is `feeMinor`, `refundMinor` or `waivedFeeMinor`, with `from` null.
- T2: the ids a reader filters by (`customerProfileId`, `profileAId`, `profileBId`) never read as a change, also on a created entry, where they are in the values.
- T2: a move's `to` comes from the next move's `from`, else the booking as it stands: one read of the moved events on the page, because the event stores only where it came from.
- T2: a booking event's free-text `reason` stays out of the row and the file (the CSV has no customer names, and a reason can hold one). A refund's reason is Payments' decision (§7).
- T2: a row of a merged duplicate names the survivor, and a filter on the duplicate's id finds the same history as the survivor's.
- T2: an action name no enum value matches throws, so a new audited entity must extend `AuditActionEnum`; the enum's spec fails first, listing it.
- T2: `csvFile` in `src/common/csv/csv-cell.ts` holds the BOM, separator and CRLF beside `textCell`, and `visits-csv.ts` uses both. GDPR's T3 reuses them.
- T2: GDPR's T1 landed first, so `CustomerExport` and `CustomerErasure` are in the map and the enum. An erasure is found by `entityId`; GDPR's T2 must write the profile id there, or the customer filter misses it.
- T6: the console's row action shows on every centre, whatever its `adminStatus`, as G-A2 draws it beside "Pozvat správce". A centre with no active admin answers the drawn "no active admin with that e-mail" state.
- T6: `STAFF_ACCOUNT_DISABLED` gets its own copy in the reset's dialogs, because `errors.STAFF_ACCOUNT_DISABLED` speaks of inviting. The mapping is `utils/resetTwoFactorError.ts`, shared by both features.
- T4: the seed's own rows in `audit_log_entry` and `audit_personal_data_access` hold negative ids, and only those are replaced on a run, so a real row is never touched and two runs print the same counts. A row id can read `audit:-1`: the client must treat it as an opaque string. Negative ids stay below every real one, so `ORDER BY id DESC LIMIT 1` still finds the real entry, which the e2e specs rely on.
- T4: the booking rows sit on four Padel bookings of their own (`AUDIT_LOG_IDS`) for a new desk customer, Radek Šimek, so no other seed's booking gains a history that contradicts it and no seeded customer gains a strike. `writeBookings` replaces their events, so they need no reserved ids.
- T4: for T5: the price row's field is `rows.0.cells.0.amountMinor`, 30000 → 35000, labelled "Squash · Squash 2026/27" (the seeded list's name). The label key is still the last segment.

### Deviations

- T1: §2.3 says each entry is written in the same database step as the change. The resend's entry has its own step after Keycloak succeeded, as §2.4 has for the reset, because an append-only row must not claim a mail a failed send never delivered. If that step fails, the mail has gone and the request answers 500.
- T1: a repeated dismissal writes no second entry, so `upsert` became `createManyAndReturn` with `skipDuplicates`. The answer stays 204.
- T1: the evidence ran on a throwaway database (P7), which was dropped afterwards, so restoring the flag was not needed on the shared one. It was still restored there.
- T3: a disabled Keycloak account answers the existing 409 `STAFF_ACCOUNT_DISABLED`, which §2.4 does not list. Keycloak would otherwise refuse the e-mail only after the OTP was deleted.
- T3: §11 T3's "sign in → the OTP setup" does not exist in this realm: a staff sign-in without OTP is denied, and enrolment is only through the e-mail's link. The evidence signs in with no code and with the old code (both 401), then completes the link's setup and signs in with the new code.
- T2: §4's DTO gains `object.deleted`. With `label` alone, a row with no name of its own could not be told from a hard-deleted one, and `CentreSettings` would read "Smazaný záznam".
- T2: `GET /audit-log/actors` leaves out a member who never activated, against §4's "every membership". They have done nothing and have no name to show (ADR-0023), so a null name would read "Smazaný účet".
- T2: the spec is `test/audit/audit-log-read.e2e-spec.ts`, because §11's `audit-log.e2e-spec.ts` already holds the write side's tests.
- T2: `shortStaffName` is copied into the service: `src/booking/staff-name.ts` is behind `booking-public-surface`, and widening a boundary for four lines is not worth it.
- T2: the evidence ran before T4's seed, so `total 40+` and Jakub Bývalý's rows are not shown. The throwaway database had the seed's staff booking events, real writes, and stand-in rows for the price cell and the waiver. T4 owns the seed's shapes.
- T6 (strict): the failed state in G-A2 reads "Nic se nezměnilo. Zkuste to prosím za chvíli." The code renders "Přihlašovací služba teď neodpovídá. Zkuste to prosím znovu." A 503 can come after the OTP was deleted (T3's tradeoff), so "nothing changed" would be false, and an immediate retry is what finishes the job. The state stays inline in the dialog as drawn, not a toast, so the retry is one press.
- T6 (strict): Zrušit and the close button are disabled while the request runs; the "Sending" frame draws them enabled. A dialog closed mid-request would lose the failed state of an action that may already have deleted the OTP.
- T6 (strict): "Znovu aktivovat" is not drawn in G-A2's menu; it takes "Deaktivovat"'s lock icon.
- T4: §9's "one more reception" is not added. `test-invited-reception` already makes jih's three reception with `test-reception` and `test-reception-refund`, and a further active member with no realm user would answer 404 to the staff screen's reset (measured).
- T4: Jakub Bývalý is written by `audit-log.seed.ts`, not `identities.seed.ts` as §11 lists, so `identities.seed.ts` and `tenancy-invariants` are unchanged. Every api suite runs `seedIdentities` and `staff.e2e-spec.ts` pins jih's list at four. He has no realm user: `staff-role-reconcile` counts him as not found and does not fail.
- T4: `test/audit/audit-log-seed.e2e-spec.ts` is added, which §11 T4 does not list, to hold "seed twice → identical counts" and §9's shapes.
- Owner decision, strict: below the `sm` breakpoint the staff navigation is a menu button in the top bar, opening the sidebar's links, who is signed in and sign-out in the phone bottom sheet (`ResponsiveSurface`). The wrapped bar took about 460 px above the page title at 375 px, and G-A1-phone and the other phone frames draw no navigation; no phone navigation is drawn anywhere, so the menu icon and the sheet's "Menu" title are new. From `sm` up nothing changes. Support and platform shells keep their bar, as they have one or two links.
- Deviation (strict, owner 2026-11-01, screen-admin-staff `.sidebar`): from the `md` breakpoint up the staff sidebar collapses to a 72 px icon rail, a per-device choice that starts expanded. On the rail each name is in a tooltip, "Nastavení" is a hairline in the same place, who is signed in stacks the avatar over sign-out, and links scroll without a visible scrollbar in a short window. The toggle is a row under who is signed in, so it stays in place through the change; no frame draws it. Only the staff shell: platform and support keep their sidebar.
- Deviation (strict, owner 2026-11-01, screen-admin-staff `.sidebar`, the collapsed rail the frames do not draw): in a short window the rail scrolls the active link clear of its edge on load and on navigation, and the links fade out over 24 px (`sidebarRailFade`) at the edge with more behind them, by a mask so that it holds on either theme. No scrollbar, 44 px targets kept. The expanded sidebar keeps its thin scrollbar and takes no fade, but also keeps the active link in sight.
- Deviation (strict, owner 2026-11-02, screen-admin-staff `.sidebar`, the collapsed rail the frames do not draw): the rail's name tooltips are gone. On hover or keyboard focus one item grows to the right over the page, icon in place, with the expanded sidebar's label and its hover or current look, opaque across the rail's edge (`components/rail/RailGrow`, in a portal so the rail does not clip it). Width takes `pageEnter` (200 ms) on opening, nothing under reduced motion; moving between items swaps at once, with a 120 ms (`trackOut`) wait on leaving to cross the gap. Touch shows nothing, Esc dismisses it. The toggle grows too; the logo keeps its own name in the link.
- Deviation (strict, owner 2026-11-02, screen-admin-staff `.sidebar .who`, and the platform, support and phone-menu places that share `SidebarWho`): the row is one button with the avatar, name and role; a click opens a small menu with "Odhlásit se", so the drawn sign-out icon is gone. The menu opens upwards in a portal, to the right of the rail. On the rail the button grows like the links, showing name and role. The area holds no other profile link, so the menu has the one item.

### Tradeoffs

- T3: a failure after the OTP deletion (logout or e-mail) answers 503 with no audit entry, as §2.4 says, and the OTP stays deleted. The slot is released, so the admin can retry at once, and the retry finishes the job. Until then the person cannot sign in, and only `KEYCLOAK_ADMIN_FAILED` in the log shows it.
- T2: a staff export row is told from a customer's own copy by its actor, because `PersonalDataAccess` has no actor kind. Once a staff account is erased (`SetNull`), that staff member's per-profile rows look like customers' own copies and show without a customer filter. It needs an erased staff account with a list export in the window, and the rows are still true, so no column was added.
- T2: the file stops at the newest 50 000 rows (§2.2) with nothing in it saying so; `rowCount` in its entry shows the cap was hit. The 92-day window keeps this far away at today's volumes.
- T2: each branch reads its own `limit + offset` newest rows and the outer query pages over them, so a deep page costs more but a first page does not sort the window. Measured at 1 000 000 rows over 180 days (146 000 in the window), p95: default 115 ms, tenth page 112 ms, money 69 ms, staff member 54 ms, customer 260 ms (the slowest; it has no index on the anchors in the values and scans the window), the file at 50 000 rows 1.9 s, inside the tenant transaction's 5 s.

### Open questions

- T3: the logout ends Keycloak's sessions, but the api validates access tokens locally, so one already issued keeps working until it expires (`accessTokenLifespan` is 1800 s in the dev realm). Is up to 30 minutes acceptable for "a lost phone may be a stolen one"? Nothing here depends on the answer; shortening the lifespan or checking the user's not-before would be a separate change.
- T2: should the file say when it was cut at 50 000 rows? Owner: design, when a centre gets near it.
- T5: after opening a row and going back, the filters and "Načíst další" start over, because they live in the page's state, not the URL (a customer's id in a URL is not personal, but nothing asked for it). Say so if an admin working through a list finds that tiresome.
- T5: a row shows its first change and "a další N" as drawn, and the rest is only in the CSV. Does an admin need them on screen (the row's detail is not drawn)?

### T5 notes

- Design decision: `AppSelect` gains `alwaysSearch` (the "Personál" search field on top with a short list) and `note` on an option ("· deaktivováno" on the label's line, as drawn; `caption` sits under it).
- Design decision: "Zrušit filtry (n)" counts the period as one filter, once it differs from the default. Filters live in `useAuditFilters`; a refused period stays in the fields, marked, while the list and the file keep the last one that stood.
- Design decision: the file's cap needs no api change. The client counts the records of the blob it just saved (quote-aware) and at 50 000 shows a persistent warning toast with the decided copy. The owner's decision closes T2's open question for the screen; the file itself still says nothing.
- Design decision: a list change restarts by query key, with no `keepPreviousData`, unlike the customer list: old rows must never stand under a new filter in a log. An export invalidates the list, since its own entry joins it.
- Design decision: changes whose field ends in `Id`/`Ids` or whose value is a uuid are not shown or counted (`activityId`, `supersedesId`, `noteId`…): T2 strips only the anchors, and a uuid says nothing on a row.
- Design decision: `tapRows`, `RowLink` and `Pager` moved from the customer list's styles to `DataTable.styles.ts` (second occurrence). `SurfaceTrigger` now marks `aria-invalid`, which it passed along unstyled; a date field with an error gets the drawn ring everywhere.
- Deviation D1: actions read as nouns (owner's rule), as G-A1 draws.
- Deviation D2: no refund rows; "Peníze" holds fees and waivers.
- Deviation D3: the filter row per G-A1 replaces the first frame's search box and period control.
- Deviation D4: "Smazaný účet" and a deactivated member's rows per G-A1.
- Deviation: G-A1's "Squash, 60 min: 300 Kč → 350 Kč" reads "Cena: 300 Kč → 350 Kč". A change's field is `rows.0.…`; the row's activity and length are not on the wire, and the task's evidence asks only for the amounts.
- Deviation: §11 T5 says the route redirects reception. `RequireStaff` shows "K této stránce nemáte přístup" in the shell, as on every admin route; the entry is gone and the api answers 403.
- Tradeoff: the `Personál` sheet on a phone has the shared `AppSelect` confirm footer, which G-A1's sheet does not draw; it is the component's standard behaviour.
- Deviation (settles the T5 open question on going back): the filters and the number of loaded pages now live in the history entry's `location.state`, not page state and not the URL (XC-16), written with a replace on each change. No app back link leads from a row's target to the log, so the return is the browser's Back; the customer card's only link back is the not-found state's, to the customer list. A nav click is a fresh visit with the defaults. The visit goes in the query key so a fresh visit never opens on cached pages; a return the cache no longer holds walks back page by page in an effect, because the observer cannot ask for several pages and a fetch started before it mounts is aborted by StrictMode's resubscribe. The scroll position is kept in memory per visit and restored once the pages are in.
- Tradeoff: the picked customer's id and name sit in the tab's history state, so they outlive a sign-out in that tab's session history. They render only behind the admin route.

### QE fix notes

- Design decision: a member who has not activated answers `{ type: 'staff', label: null, deleted: false }` and reads "Pozvaná osoba", opening the staff screen. No e-mail: §2.3 keeps names and e-mails out of the log's reach (ADR-0063 extended to staff), §2.2 has the screen show a name and nothing else, and the staff screen is one click away. An erased account stays `deleted: true`, "Smazaný záznam", whether or not it ever activated, because `erasureRequestedAt` decides, as on the staff screen.
- Design decision: the customer filter's budget is met in the query, with no index and no migration. Two causes, measured with `EXPLAIN ANALYZE` as `bts_app` at 1 000 000 rows: the `LIMIT` made the planner walk the whole window backwards along `created_at` and filter 66 000 rows per branch, and `$1 IS NULL OR booking_id IN (…)` kept the `IN` from becoming a join. With a customer each branch reads through `OFFSET 0`, and the bookings filter is its own fragment. `AuditLogRepository.page` at the same data: 201 ms → 81 ms; the unfiltered path is unchanged. `audit-log-performance.e2e-spec.ts`: customer p95 138 ms (QE: 311–328 ms), budget 300 ms unchanged.
- Design decision: the anchors in the values get no index, because PostgreSQL would not use it. An expression index on `COALESCE(new_values, old_values)->>'customerProfileId'` was built and tested: under forced RLS the planner ignored it, because `->>` is not leakproof, and the plan still rechecked 11 071 rows. The only index that would work is on a stored generated column, a table rewrite and a schema change this budget no longer needs. If the customer filter slows down on real volumes, that column is the next step.
- Design decision: a booking's row carries an optional `object.bookingSlot { date, activityId }`, where the booking sits now. The link's `date` and `activity` are enough: `useCalendarParams` already reads both, so `reception-calendar` is untouched. The field is optional, so no typed web fixture breaks.
- Design decision: a `CustomerExport` row gains a `group` change with the group's current name, resolved when read like every other name, so it also appears in the CSV next to `groupId`. A group is not personal data, so §2.2's "no customer names" holds.
- Design decision: `GET /audit-log/actors` answers the full name only for members whose short names collide. The rows keep the short name, as drawn. Two identical full names stay indistinguishable; nothing on the wire could tell them apart without exposing an e-mail.
- Design decision: any row with `rowCount` leads with it ("36 řádků · a další 2"). The other values remain counted in "a další", and readable in the CSV.
- Deviation (strict, G-A2): "Zrušit" in the reset dialog stays the paper button, where G-A2 draws `btn text`. The mockups are split: of the dialogs with a cancel, 24 draw `btn text` and 21 draw `btn secondary sm`, and `AppDialog` renders one `SecondaryButton` for all of them, so every implemented dialog looks like this one. Changing this dialog alone would make it the odd one out; changing `AppDialog` would break the 21 frames that draw the paper button. Open for the owner: pick one cancel style for all dialogs.
- Tradeoff: the e2e reset test timed its one-a-minute wait from before the invitation's request, with one second to spare, and failed once under load. It now counts from the answer.
- Out of this task: the phone navigation height, which goes to the owner.
- Deviation (strict, owner 2026-10-31, screen-component-field-save and every row that draws `.fsave`): the status takes no layout space, so the drawn 28 px slot column is gone, controls end on the row's edge and the reminder cell's text is end-aligned instead of centred, to clear the status inside it (design-language §6).
- Deviation (strict, owner 2026-11-01, screen-admin-audit-log, G-A1): the log pages with the customer list's numbered pager instead of "Načíst další", because it can hold very many entries; the frames are redrawn. The page lives in the history entry with the filters, not in the URL: a page number without its filter would open a different list.
- Tradeoff (2026-11-01, ADM-5): a page of the log reads its keys from `(centre_id, created_at, id, …)` alone, then fetches its own rows; these three indexes replace the `(centre_id, created_at)` ones. Index-only scans need all-visible pages, which autovacuum keeps on these append-only tables; a table it has not reached falls back on the heap, at the old speed. The CSV export keeps the plain read, which is faster for 50 000 rows.
- Deviation (strict, owner 2026-11-01, screen-admin-staff `.sidebar .who`): the row drops its drawn 8 px side padding and takes an 8 px gap instead of 10; the sign-out target overhangs the row by its 12 px inner space and needs no gap of its own. The drawn row has no sign-out button; with it, "Správce centra" and "Recepce · Refundace" wrapped in the 88 px left over. Now 128 px, and the longest role is 126 px.
- Deviation (strict, owner 2026-11-01, screen-admin-staff `.sidebar`, and the platform and support shells that share it): from the `md` breakpoint up the sidebar is the window's height and stays in place while the page scrolls, with who is signed in pinned at its bottom on every page; the frames draw it as tall as the page because they are static. In a short window the staff links scroll between the logo and that row. The bar below `md` and the phone menu are unchanged.
Deviation from `screen-admin-price-lists` (owner-asked, 2026-11-01): the line under the price grid says what is wrong instead of one catch-all, with the wording of the products fix: "Cena může být nejvýš {limit}." for a price over the limit, "Zadejte cenu jako 300 nebo 12,50." for one that is no number, both when cells differ. The grid is a saved form with no per-field autosave, so this line is where a refused cell says it, not an X tooltip.
