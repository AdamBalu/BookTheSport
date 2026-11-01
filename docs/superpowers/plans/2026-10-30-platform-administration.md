# Platform administration Implementation Plan — LOCKED

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A platform admin creates, suspends, reactivates, exports and restores centres from a console on its own host. Suspended centres show one sentence in their own look.

**Architecture:** There is a platform-only api module (`src/platform/`) on a second Prisma client (`bts_platform`, BYPASSRLS), guarded by `Access.platformAdmin()` and pinned to `PLATFORM_HOST`. A suspension is a 503 from `CentreGuard` before authentication. Snapshots are catalog-driven encrypted archives in their own store. The web renders `PlatformApp` instead of `boot()` on the platform host.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 / PGlite, Keycloak 26.4 (FGAP v2), React 19 + MUI 9 + TanStack Query + Orval, Playwright.

**Spec:** `docs/superpowers/specs/2026-10-30-platform-administration-design.md` (the binding design; this plan cites it as §N). Spec IDs: PLT-1, PLT-2, PLT-3, XC-6, XC-20 (default half), XC-27. Mockups: `docs/html/files/mockups.html#screen-platform-centres` (three states: list with ⋯ menu open, Nové centrum dialog, Obnovit ze zálohy dialog) and `#screen-centre-suspended`.

## Global Constraints

- Effective fidelity: **strict**. The mockup deviations of design §9 are now drawn (commit 2456e63). The only remaining deviation: the menu's "Obnovit ze zálohy" is disabled with the hint "Nejprve pozastavte centrum" unless the centre is suspended (state not drawn).
- Every platform route: `@CentreScope('none')` + `Access.platformAdmin()`, tag `platform`, 404 unless `req.hostname === PLATFORM_HOST`.
- Platform DTOs carry configuration and aggregates only. No customer or staff names, no e-mails, except `firstAdminEmail` on input and `PlatformMeDto` (the caller's own identity).
- `PlatformDb.run` and `TenantDb.run` never nest, in either direction.
- Error codes (all added in T2): `CENTRE_SLUG_TAKEN`, `CENTRE_SLUG_RESERVED`, `CENTRE_DOMAIN_TAKEN`, `CENTRE_DOMAIN_NOT_ALLOWED`, `CENTRE_SUSPENDED`, `CENTRE_HAS_ADMIN`, `CENTRE_NOT_SUSPENDED`, `DATA_JOB_RUNNING`, `SNAPSHOT_NOT_READY`, `SNAPSHOT_SCHEMA_MISMATCH`, `RESTORE_ACCOUNT_CONFLICT`.
- Copy: `boot.suspended` = "Rezervace v tomto centru jsou nyní nedostupné."; all UI copy via `t()`, cs + en.
- Reserved ports: **4173 and 8112 belong to the owner's live copy**. Never bind them, never kill those processes.
- Multi-agent commit rule (binding): build a private index from the current HEAD (`GIT_INDEX_FILE=<scratch>/idx git read-tree HEAD`), add only your own paths, check that `git diff --cached --name-only HEAD` lists only them, and check that HEAD has not moved before `git commit`. Never `git add -A`, never `--no-verify`, never commit through the shared index.
- Running notes: every implementer appends Design decisions / Deviations / Tradeoffs / Open questions to `## Implementation notes (running)` below **as they work**.

## Review Focus

1. **A platform token on a centre host, or a centre token on the platform host.** Expected: 404 both ways. The test is in T2's `platform-access.e2e-spec.ts`, which covers every route through the route inventory.
2. **Suspending while a customer is mid-session.** Expected: their next api call gets 503 `CENTRE_SUSPENDED`. The web then shows the suspended view on the next boot, not a broken page. The test is in T3b: an authenticated `/me` on zapad gives 503 before 401/403. T9 covers boot with `suspended: true`.
3. **Restore while another job runs, or a double-click on "Obnovit data".** Expected: the second request gives 409 `DATA_JOB_RUNNING`, and nothing is half-applied. The T5 spec fires two concurrent `POST /platform/restores` and expects exactly one 202.
4. **Creating a centre whose Keycloak or mail step fails.** Expected: 201 with `adminStatus: 'none'`; the row offers "Pozvat správce"; a retry invites. The T3a spec makes MSW fail `PUT /clients/{id}` and then `POST /admin-invitation` succeeds.
5. **A custom domain that is the platform host, or sits under a base domain (`x.jih.localhost`, `PLATFORM.LOCALHOST` in upper case).** Expected: 400 `CENTRE_DOMAIN_NOT_ALLOWED`, case-insensitively. The test is a T3a DTO case.

---

### Task T1 (api-dev): schema, migration, ERD, seed, invariants

Design §8, §6 "New invariants".

**Files:**
- Modify: `api/prisma/schema.prisma`, `docs/erd.md` (diagram fragment, Entities rows, Enums, Design choices 28–29, `Last updated`; never line 3)
- Create: `api/prisma/migrations/<ts>_platform_administration/migration.sql` (generated + hand SQL: CHECK `centre_suspension_consistent`, partial uniques `(centre_id) WHERE status = 'running'`, `REVOKE ALL … FROM bts_app` on both new tables)
- Modify: `api/prisma/seed/*` (centre `zapad` "Sportcentrum Západ", suspended, `suspendedAt` 2026-10-01, with a `CentreSite` like the others)
- Modify: `api/test/tenancy/tenancy-invariants.e2e-spec.ts` (the four invariants of §6)

**Interfaces — produces:** Prisma models `CentreSnapshot`, `CentreRestore`; enums `SnapshotKind`, `SnapshotStatus`, `RestoreStatus`; `Centre.suspendedAt`, `Centre.updatedBy`.

- [ ] Invariant tests first; they fail on the missing tables and grants.
- [ ] Schema + migration + ERD in one commit (`feat(api): add platform administration schema`).
- [ ] Seed zapad; run the seed twice and expect no diff.
- [ ] `npm run verify` green.
- [ ] Real runtime: `npm run migrations:run` on the dev DB; a psql transcript showing `SET ROLE bts_app; SELECT 1 FROM platform_centre_snapshot` → permission denied, and `UPDATE centre SET status='suspended' WHERE slug='jih'` → CHECK violation.

### Task T2 (api-dev): platform access and DB client

Design §2, §3, §12 (`/platform/me` rows).

**Files:** as listed in design §10 T2.

**Interfaces — produces:**
- `Access.platformAdmin(): AccessRequirement`
- `PlatformDb.run<T>(fn: (tx: PlatformTx) => Promise<T>, opts?: { isolationLevel?: Prisma.TransactionIsolationLevel }): Promise<T>`
- `PlatformActor.accountId(): Promise<string>`
- `AppConfigService.platformHost`, `.platformDatabaseUrl`
- `GET /platform/me` → `PlatformMeDto`
- Test helpers `platformAdminToken()` and `platformHost` in `test/utils/auth.utils.ts`
- The `createTestApp` platform client on the shared PGlite adapter
- All error codes in `error.dto.ts`

- [ ] `platform-access.e2e-spec.ts`: no token → 401; customer / centre admin → 404 with the unknown-route body; platform admin without `otp` amr → 403 `TWO_FACTOR_REQUIRED`; valid token with `Host: jih.localhost` → 404; valid → 200 `PlatformMeDto`.
- [ ] Nesting tests: `PlatformDb.run` inside `TenantDb.run` throws, and the reverse throws. Two concurrent platform + tenant requests both succeed (shared mutex).
- [ ] Route inventory: `platformAdmin` ⇒ scope `none`; `Access.staff` ⇒ never scope `none`.
- [ ] The three dependency-cruiser rules of §3; `npm run verify` green.
- [ ] Real runtime: the three curls of §10 T2, with responses.

### Task T3a (api-dev; after T1, T2): centres

Design §7 (centres routes, `CreateCentreDto`, create flow, admin-invitation, `StaffService` changes, `recordPlatform`), §12.

**Files:** as listed in design §10 T3a.

**Interfaces — consumes:** T2 `PlatformDb`, `PlatformActor`; T4 realm.
**Interfaces — produces:**
- `PlatformCentresService.{list, summary, create, suspend, reactivate, inviteAdmin}`
- `PlatformCentreDto`, `PlatformCentrePage`, `CreateCentreDto`, `PlatformCentreQueryDto`
- `KeycloakAdminService.ensureWebRedirectHosts(hosts: string[]): Promise<void>`
- `AuditService.recordPlatform(tx, change, actorAccountId)`
- `suspend`/`reactivate` set `status` + `suspendedAt` and call `CentreResolver.invalidate(slug)` / `invalidate(customDomain)`. T3b owns the resolver and guard; T3a owns the two endpoints.

- [ ] `centres.e2e-spec.ts`: the list, filters and search; summary `{active: 3, suspended: 1}` on seed; create → 201 `adminStatus: 'invited'`, the MSW Keycloak `PUT` body holding the new URIs and only `bookthesport-web` written; Review Focus 4 and 5; the §12 DTO 400s; duplicates → 409; `CENTRE_HAS_ADMIN`; the DTO key-set assertion (no person fields).
- [ ] `npm run verify` green.
- [ ] Real runtime: the §10 T3a curl, the Mailpit message link, the Keycloak client URIs, and a list of 5.

### Task T3b (api-dev; after T1, T2): suspension

Design §5.

**Files:** as listed in design §10 T3b (excluding the suspend/reactivate endpoints, which belong to T3a).

**Interfaces — produces:** `ResolvedCentre.status`; `@AvailableWhenSuspended()`; `CentreContextDto.suspended: boolean`; `CentreResolver.invalidate(key: string): void` (export if not already public).

- [ ] `suspended-centre.e2e-spec.ts`: zapad `/site/public` → 503 `CENTRE_SUSPENDED`; an authenticated `/me` on zapad → 503 (before 401/403, Review Focus 2); `centre-context` and `.js` → 200 with `suspended: true`; the logo file → 200; the route inventory pins the allowlist exactly.
- [ ] `npm run verify` green.
- [ ] Real runtime: the §10 T3b curls.

### Task T5 (api-dev; after T1, T2): snapshots

Design §6, §7 (snapshot/restore routes), §12 (isolation, archives).

**Files:** as listed in design §10 T5.

**Interfaces — produces:**
- `POST/GET /platform/centres/:centreId/snapshots` → `CentreSnapshotDto { id, kind, status, byteSize|null, createdAt, finishedAt|null, expiresAt|null, failureCode|null }`, `CentreSnapshotPage`
- `POST /platform/restores`, `GET /platform/restores/:restoreId` → `CentreRestoreDto { id, centreId, snapshotId, status, failureCode|null, createdAt, finishedAt|null }`
- `DocumentBytes.{read(documentId), write(documentId, bytes), delete(documentId)}`

- [ ] `snapshots.e2e-spec.ts`: the cases of §10 T5 plus Review Focus 3.
- [ ] `npm run verify` green.
- [ ] Real runtime: the §10 T5 sequence with the psql count comparison for sever.

### Task T6 (api-dev; after T3a): staff-role reconciler and stale mirror

Design §10 T6, ADR-0035 draft. Files, tests and evidence as listed there.

### Task T7 (web-dev; after T3a, T3b): shell, list, create, suspend, re-invite

Design §9 (Shell, New files, Composition, ⋯ menu items "Exportovat data" and "Pozvat správce", CreateCentreDialog). The ⋯ menu ships with all three items; "Exportovat data" and "Obnovit ze zálohy" wire up in T8, and until then T7 renders them disabled.

**Interfaces — consumes:** regenerated Orval hooks for the `platform` tag.
**Interfaces — produces:** `CentreRowMenu` props `{ centre: PlatformCentreDto; onExport(); onRestore(); onInvite() }` for T8.

- [ ] Component tests: the table rows from MSW mocks; filter chips; the badge "Pozastaveno · od 1. 10. 2026"; create-dialog validation and server error mapping via `t('errors.<CODE>')`; "Pozvat správce" only for `adminStatus` `none`/`invited`; `RequirePlatformAdmin` 404 → NotFound, 403 → TwoFactorRequired.
- [ ] Two web dependency-cruiser rules of §9; `npm run verify` green.
- [ ] Real runtime: the §10 T7 evidence (agent-browser at `http://platform.localhost:5173`, TOTP via `cd e2e && npm run -s totp -- test-platform-admin`), the 8-item fidelity checklist against `screen-platform-centres`, and `--mui-*` variables asserted.

### Task T9 (web-dev; after T3b): suspended boot view

Design §5 web, mockup `screen-centre-suspended`.

- [ ] `boot.ts` maps `suspended: true` → kind `'suspended'`; `BootFallbackView` renders the centre logo, name and `t('boot.suspended')` in the centre's look; component tests.
- [ ] Real runtime: `http://zapad.localhost:5173` shows the view; fidelity checklist.

### Task T8 (web-dev; after T5, T7): export and restore

Design §9 ⋯ menu + RestoreDialog; mockup state 3.

- [ ] `RestoreDialog`: the list of ready snapshots (date, kind label, size), selection, "Obnovit data", polling `GET /platform/restores/:id` until `completed`/`failed`; "Obnovit ze zálohy" disabled with the hint unless suspended; "Exportovat data" → toast "Export spuštěn"; `DATA_JOB_RUNNING` → error toast.
- [ ] Real runtime: the §10 T8 evidence.

### QE (phase end)

Design §10 QE. Preconditions: dev stack up; migrations applied; seed applied (4 centres incl. zapad suspended); api and web on non-reserved ports. Specs: `e2e/web/specs/platform-centres.spec.ts`, `centre-suspended.spec.ts`, `platform-snapshots.spec.ts`.

## Phases

A: T1 ∥ T2 (T4 done) → B: T3a ∥ T3b ∥ T5 → C: T6 ∥ T7 ∥ T9 → D: T8 → QE → `/wiki-sync`.

## Implementation notes (running)

### Deviations (after the closing run)
- Owner request, guided fidelity: the customer layout carries one thin line for a platform admin with no staff role and no grant at this centre ("Jste přihlášeni jako správce platformy…", link "Otevřít konzoli"). No mockup draws it; `/me`'s existing `platformAdmin` decides, so nothing about access changed.

### Design decisions
- T4 (done before this plan): FGAP v2 scoping with a role policy on `bookthesport-api-admin/scoped-admin`; see design "Early task notes (T4)".
- The mockup deviations of design §9 were drawn into `screen-platform-centres` and a new `screen-centre-suspended`, instead of being recorded as deviations (strict fidelity).
- T1: `bts_platform` gets an explicit `GRANT SELECT, INSERT, UPDATE, DELETE` on both job tables. It does not rely only on the default privileges of `20261029161221_tenancy_foundation`, which hold only for objects created by the role that set them. `bts_app` gets `REVOKE ALL`.
- T1: the partial uniques are named `platform_centre_snapshot_one_running` and `platform_centre_restore_one_running`. T5 maps a 23505 on them to `DATA_JOB_RUNNING`.
- T1: both job tables get an index on `(centre_id, created_at)` for the per-centre history list. It is not in design §8.
- T1: seed `zapad` (`a1b2c3d4-…-000000000004`), suspended since 2026-10-01T08:00Z, accent `#B4532A`. Its CentreSite is sparse: Západní 12, 635 00 Brno, +420500300400.
- T2: the "inside a platform step" CLS flag is `PlatformStepStore` in `src/tenancy/platform-step.store.ts`, not in `src/platform/db/`. `TenantDb` must read it, and `core-not-to-domain` forbids tenancy importing the platform module. `PlatformDb` sets it in a child CLS context (`cls.run({ ifNested: 'inherit' })`), so the caller's context never carries it.
- T2: the platform client lives in `PlatformDbModule` (`src/platform/db/platform-db.module.ts`, not global), imported by `PlatformModule`. T3a/T5 sub-modules import `PlatformDbModule` directly; `platform-db-private` keeps it inside `src/platform/`.
- T2: `Access.platformAdmin()` checks host, then role, then `otp`; a wrong host and a missing role give the same unknown-route 404. It runs before any centre or StaffMember logic and sets the actor context with `platformAdmin: true, staff: null`.
- T2: `GET /platform/me` is two steps: `PlatformActor.accountId()` (sync from the token), then a read of the mirrored `UserAccount`. So it answers the mirrored values and exercises `PlatformDb` in every real request.
- T2: `PlatformActor` reads the token from nestjs-cls's saved request (`CLS_REQ`) and caches the sync promise per request; it uses `UserAccountService.sync` (which normalises the e-mail and refuses a token without one, then calls `syncIdentity`).
- T2: the route inventory moved to `test/utils/route-inventory.utils.ts`; `platform-access.e2e-spec.ts` runs the §12 matrix over every `platformAdmin` route it lists (path parameters filled with a fixed uuid), so T3a/T5 routes are covered on arrival.
- T3b: `@AvailableWhenSuspended()` sits on the class of `CentreContextController` (JSON and `.js`) and `FilesController`. The check runs in `CentreGuard` only once a centre resolved, so `CentreScope('none')` routes (platform, health) never see it. It also runs before the rate limiter, so a suspended centre's requests are not counted.
- T3b: `route-access-inventory.e2e-spec.ts` pins the allowlist as `<Controller>.<handler>` names (`CentreContextController.get`, `CentreContextController.getScript`, `FilesController.get`), using its own small walker in the spec, because `test/utils/route-inventory.utils.ts` is T3a's.
- T3b: `CentreContextDto.suspended` is derived (`status === suspended`); `status` stays as it was.
- T3a: `adminStatus` is `active` once an active `centre_admin` signed in with 2FA, `invited` while one has an invitation out (`invitationSentAt` set), else `none`. A pending membership whose setup e-mail failed counts as `none`, so the row offers "Pozvat správce" (Review Focus 4), and `admin-invitation` resends to that same member.
- T3a: the platform reaches Keycloak only through `StaffService` (`registerCentreWebHosts`, `invite`, `resendInvitationAt`), so `keycloak-admin-only-from-staff` stays as it is. `StaffModule` now exports `StaffService`.
- T3a: `admin-invitation` answers its errors (503 `IDENTITY_UNAVAILABLE` when Keycloak or the e-mail fails, 429 within the resend cooldown, 409 `STAFF_EXISTS` for a pending reception with that e-mail). Only `create` swallows the step 2/3 failure.
- T3a: a new centre's `secondaryColor` is `BASE_DESIGN.light.accentStrong` (`#0B5E54`); the base design defines no secondary colour. The accent is the base accent.
- T3a: `customDomain` accepts two labels or more, each 1–63 of `[a-z0-9-]`, a subset of the resolver's DOMAIN_FORMAT, so every accepted domain resolves. Besides the base domains and the platform host, a domain under the platform host is refused too.
- T3a: suspend/reactivate use a conditional `updateMany` (`status <> target`), so two concurrent calls change and audit once. The resolver is invalidated on every call, changed or not. Audit `old/newValues` hold `status` and `suspendedAt`; create audits the configuration columns.
- T3a: the list orders by name, then id; `search` is a case-insensitive `contains` over name, slug and custom domain, and a blank search is no filter.
- T3a: `webOriginOf` (`src/utils/web-origin.utils.ts`) builds every centre origin (StaffService, KeycloakAdminService, platform). The Keycloak fake's web-client `redirectUris` is now the only redirect check of `execute-actions-email` (`registeredRedirects` removed; one staff spec case adjusted).
- T3a (T2 review): the route inventory flags a non-`platformAdmin` route under `/platform` and `platformAdmin` outside it; the guard lower-cases `req.hostname`; the spoofing and rejected-step cases are pinned in `platform-access.e2e-spec.ts`.
- T3a (T3b review): `CentreResolver` keeps a per-key generation that `invalidate`/`invalidateCentre` bump; a lookup in flight across an invalidation answers what it read but never caches it. `invalidateCentre({ slug, customDomain })` drops both keys and runs after the `PlatformDb` commit. A `CENTRE_SUSPENDED` 503 is logged at warn (`code: CENTRE_SUSPENDED`), no longer as an unhandled error.
- T5: `PlatformDb.run` options are now `{ isolationLevel?, maxWait?, timeout? }`, passed straight to `$transaction` (this updates the T2 interface line). Data-job steps use `DATA_JOB_STEP` (`maxWait` 30 s, `timeout` 15 min) plus `SET LOCAL statement_timeout = '10min'`; request steps keep Prisma's defaults.
- T5: `DataJobRunner.start` runs every job in `cls.run({ ifNested: 'override' })`. nestjs-cls 6 has no `'isolate'`; `override` is its empty-context mode. A job never starts inside a `PlatformDb.run` callback, and this is documented on `PlatformDb.run`. A job gets its actor id as an argument, because the empty context has no request.
- T5: every job start is `DataJobRunner.claim(tx, centreId)` in the same step as the row insert: `pg_advisory_xact_lock(hashtextextended('centre-data:<id>', 0))`, then no running row in either job table. Pass 2 takes the same lock. A 23505 on `platform_centre_snapshot_one_running` still maps to 409 `DATA_JOB_RUNNING`.
- T5: archives are sealed and opened in memory: gzip NDJSON, then AES-256-GCM. The whole header (`BTSSNAP`, version, key id, IV) is the GCM additional data. A restore authenticates the entire archive before it parses a line. Rows are `row_to_json`, with bigint and numeric exported as text so JS never rounds them.
- T5: `catalog.ts` exports two functions.
  - `tenantTableNames`, which invariant 4 now calls.
  - `readCatalog`. It reads columns, the sequence-backed PK (omitted on insert, so re-keyed), the append-only flag (`NOT has_table_privilege('bts_platform', t, 'DELETE')`), the account columns (single-column FKs to `identity_user_account` plus `updated_by`), the self-FKs and the topological order. The schema fingerprint is a sha256 over the sorted `table.column:type` of the tenant tables, `centre` and `identity_user_account`.
- T5: the restore order is:
  1. verify the archive: size and sha256 against the manifest, the GCM tag, per-table counts, and every row belonging to the manifest's centre;
  2. the `pre_restore` export (only if the centre exists);
  3. the document bytes;
  4. pass 2;
  5. delete the orphaned files and invalidate the old and new slug and domain in the resolver.
- T5: pass 2 sets the centre row's `updated_at` and `updated_by` (the restoring platform admin) itself, because `@updatedAt` does not apply to raw SQL. Restored tenant rows keep the snapshot's audit columns, with `updated_by` remapped. An absent centre is inserted `suspended`, with `suspended_at` = now.
- T5: the platform audit entry (`CentreRestore`, `centreId` null, via T3a's `AuditService.recordPlatform`) is written in the restore's start step, atomic with the job row. `recordPlatform` fails closed outside a platform-admin request context, and the job runs in an empty one. The outcome lives on the job row (`status`, `counts`, `failureCode`, `preRestoreSnapshotId`). A manual export is not audited; its row carries `requestedByAccountId`.
- T5: `failureCode` is the `DataJobFailure` enum:
  - `INTERRUPTED`, `ARCHIVE_INVALID`, `COUNTS_MISMATCH`, `INTERNAL`;
  - the ErrorCode names `SNAPSHOT_SCHEMA_MISMATCH`, `CENTRE_NOT_SUSPENDED`, `CENTRE_SLUG_TAKEN`, `CENTRE_DOMAIN_TAKEN`, `RESTORE_ACCOUNT_CONFLICT`;
  - a stored code the api does not know reads as `INTERNAL`.
- T5: `POST /platform/restores` answers 404 when there is neither a job row nor a manifest. It answers 409 `SNAPSHOT_NOT_READY` when a row of this database is not `ready`, or the row exists but the manifest is gone. A snapshot from another database is restored from its manifest alone.
- T5: the snapshot list uses `CentreSnapshotQueryDto`: `pageSize` defaults to 20 and must be 1–100; newest first. An unknown centre lists no rows (the job rows have no FK).
- T5 (T1 review): the four advisory items are done.
  - Invariant 1 now forbids any FK from an append-only tenant table into a deletable one (Restrict, No action, Cascade, Set null, Set default).
  - A new invariant asserts that bts_app has no table- or column-level (`has_any_column_privilege`) privilege on any `platform_*` table with a `centre_id`.
  - Both `*_one_running` partial uniques are tested in `snapshots.e2e-spec.ts`.
  - The advisory lock is taken in `claim`.
- T9: `boot()` maps `suspended: true` to `{ kind: 'suspended', centre }` (`BootContext` in `web/src/centre/boot.ts`) and keeps the centre's language, theme and font pair. `main.tsx` renders it inside `ShellProviders` (no `AuthProvider`, no `QueryClient`), so `/centre-context.js` is the only api request; observed on the real stack.
- T9: the mockup's `.cu-logo-lg` now appears twice (public-home hero, suspended view), so it moved to `web/src/components/CentreLogoMark.tsx` (second occurrence promotes). `StateView` takes either `tone` + `icon` (the badge) or a `mark`.
- T5 review: every archive starts with an authenticated `meta` record: `snapshotId`, `centreId`, `schemaFingerprint`, and `createdAt` (the database clock at the export's first REPEATABLE READ query). Pass 1 refuses `ARCHIVE_INVALID` unless the manifest equals it. The live catalog is then compared with that verified fingerprint. The request also refuses a manifest whose `snapshotId` differs from the requested id.
- T5 review: pass 2 runs `SET LOCAL statement_timeout` first, then `set_config('app.platform_restore', 'on', true)` (design §14), then the data-job lock, then `SELECT status FROM centre … FOR UPDATE`, and re-checks `suspended`. `PlatformCentresService.setStatus` refuses a *reactivation* with 409 `DATA_JOB_RUNNING` while a restore row of that centre is `running`, under the same advisory lock (`assertNoRunningRestore`). A suspension stays idempotent and is not refused.
- T5 review: consent records written after the snapshot (by `customer_consent.created_at` against the sealed `createdAt`) are read before the delete. After the inserts, those whose profile still exists are re-appended with new ids, and the post-check expects manifest count + carried. A withdrawal therefore survives a restore. Erasures in general stay an open question (customer-data-gdpr).
- T5 review: a manual export now writes `recordPlatform` (`CentreSnapshot`) in its start step, like the restore's `CentreRestore`.
- T5 review: missing accounts are inserted directly (`INSERT … ON CONFLICT DO NOTHING RETURNING id`), never through `app_sync_user_account`, whose upsert would rewrite an existing row. No returned row means `RESTORE_ACCOUNT_CONFLICT`.
- T5 review: further hardening in pass 1, the restore and the logs:
  - pass 1 requires every `document_bytes` key to start with `<centreId>/` and to match a `document` row of the archive;
  - a failed restore deletes only the files it newly wrote (`DocumentBytes.exists` before each put);
  - a P2002 on `platform_centre_restore_one_running` maps to `DATA_JOB_RUNNING`;
  - `CreateRestoreDto.snapshotId` is lower-cased, so an upper-case id gives 404 or 409, never 500;
  - Joi refuses both the `.example.env` and the `.env.test` key in stage and production;
  - job errors go to Sentry through `scrubbedError`, which masks Postgres `Key (…)=(…)` and `DETAIL:` values.
- T6: the reconciler is two-way (T6 review). It lists every account with a membership and decides each one in its own `PlatformDb` step right before its Keycloak call. `staff` is granted (or kept) while one active membership (not deactivated, not deleted) is activated or invited within `INVITATION_LIFESPAN_HOURS`. Otherwise it is revoked, unless an active membership was written in the last 15 minutes (an invitation in flight, `in_flight`): that grace only holds off a revoke and never earns a grant, so an expired invitation never gets `staff` (second review). The grant heals a revoke that raced an invitation or a reactivation. No transaction is open during a Keycloak call.
- T6: `KeycloakAdminService.revokeStaffRole` and `ensureStaffRole` read the effective roles first. A `platform_admin` holder is never revoked (and needs no grant), `staff` held only through a group or composite is left alone (`inherited`), otherwise the direct mapping is deleted or added. The existing FGAP permissions (`api-admin: users` map-roles, `api-admin: map role staff` map-role) allow both (live); the deny still answers 403 on `test-platform-admin`. `keycloak/realm-export.json` is unchanged.
- T6: one failing account does not stop the run; the run then exits non-zero (`runTask`). Revocations are logged (`STAFF_ROLE_REVOKED` with the subject, then `STAFF_ROLE_RECONCILED` with counts), not audited: `recordPlatform` fails closed outside a platform-admin request.
- T6: the cron entries boot `PlatformCronModule` (`src/platform/cron/`), not `AppModule` (T6 review): booting the app ran `DataJobRunner.onApplicationBootstrap`, which marked the live api's running exports and restores `INTERRUPTED`. The module imports only what the tasks need (CLS without middleware via the shared `clsRootModule`, Prisma, config, logging, tenancy, `PlatformDbModule`, `StaffModule`), never `SnapshotsModule`. `runTask(rootModule, token)` deviates from reference §8 for this and logs the failure before exiting 1. knip gets the `src/cron/*.ts` entry. The tasks reach Keycloak through `StaffService` (`ensureStaffRole`, `revokeStaffRole`, `registerCentreWebHosts`), which re-exports `StaffRoleOutcomeEnum`.
- T6: `GET /me` is `@ManualTenantTransaction()`. Its step syncs and reads; on `ACCOUNT_CONFLICT`, `UserAccountService.releaseStaleEmail` reads the e-mail's holder (a tenant step), reads the holder from Keycloak with no transaction open, re-syncs it in its own step, and `get` retries once. It stays 409 when the holder still has the e-mail, is gone from Keycloak, has no e-mail, or its new e-mail is held by another stale mirror (one repair, never a chain). Keycloak unreachable gives 503 `IDENTITY_UNAVAILABLE`.
- T6 (T3a review): `ensureWebRedirectHosts` runs its read-merge-`PUT` under the in-process mutex and a session-level Postgres advisory lock (`SESSION_LOCK`, `PgSessionLock`: its own short-lived `pg` connection, `lock_timeout` 30 s, never inside a transaction), so replicas of the api serialise. Every `PUT` is still followed by a confirming re-read, merged and written again when a URI is gone (a write from outside the api), at most 3 writes, then 503. A second cron task, `WebHostsEnsureTask` (`src/cron/web-hosts-ensure.ts`), re-ensures the hosts of every centre that is not deleted.
- T6 (second review): the session lock's `pg` client has an `error` listener (logged as `SESSION_LOCK_CONNECTION_FAILED`; the lock dies with the session instead of the process) and `connectionTimeoutMillis` = `HTTP_TIMEOUT`, with `connect()` inside the `try`, so the client is always ended. `test/prisma/session-lock.e2e-spec.ts` pins this with a fake client: unlock and end even when the work throws, end when the connect fails.
- T6 (T3a review): `call()` already had a timeout: axios `timeout` from `HTTP_TIMEOUT` (HttpModule), which only bounds an idle socket. Every call now also carries `AbortSignal.timeout(HTTP_TIMEOUT)` as a whole-call deadline.
- T6 (T3a review): `setStatus` takes the audit's old values from `SELECT status, suspended_at … FOR UPDATE` (`lockStatus`), then calls T5's `assertNoRunningRestore` (data-job lock), then the conditional update: the centre row first, then the advisory lock, the order a restore's pass 2 uses, so the two never deadlock. On real PostgreSQL, six concurrent suspend/reactivate calls on skript audited a consistent chain.
- T6 (T3a review): a custom domain may not be, or sit under, the host of `KEYCLOAK_PUBLIC_ORIGIN`, `KEYCLOAK_BASE_URL` or `ISSUER` (when set). The api has no host of its own in config; it is served on the centre hosts and the platform host, which are already blocked. `test/config/.env.test` gets an `ISSUER` for the case.
- T6 (T3a review): the route inventory's `pathProblem` collapses repeated `/` and lower-cases before comparing, and is probed with `/platform/x` variants. The fake web client carries `protocolMappers` and `defaultClientScopes`, so the create round-trip asserts them.
- T6 (T3a review): Keycloak calls and the service-account token request each carry `AbortSignal.timeout(HTTP_TIMEOUT)`; `releaseStaleEmail` compares normalised e-mails on both sides; the reconciler counts outcomes by `StaffRoleOutcomeEnum`.
- T6 (T6 review): `PATCH /staff/{id}` is `@ManualTenantTransaction()`. Its update is one tenant step; when that step reactivated a member who qualifies (activated, or invited within the lifespan), `staff` is granted after the commit. Both post-commit grants (this one and `invite`'s second grant) are best effort: a failure is logged as `STAFF_ROLE_GRANT_FAILED` with the exception's own message only (never a raw transport error), the request still completes (the invitation e-mail still goes out), and the next reconcile run grants the role.
- T6 (T6 review): the Keycloak fake labels its calls `METHOD /path` (`GET /users/:id/role-mappings/realm/composite`), and has `beforeCall`/`afterCall` hooks and `inheritedRoles`. Specs cover the per-account re-check, inherited `staff`, and the invite race.
- T7: `main.tsx` checks `window.location.hostname === env.PLATFORM_HOST` before `boot()` and loads `src/platform/PlatformApp` with a dynamic import, so the platform router never registers its sign-in navigator on a centre host. Language `resolveLanguage('cs')` (a stored choice wins), theme `createAppTheme(null)`.
- T7: `providers.tsx` now has `SessionProviders` (auth, axios binder, query client, `ShellProviders`, snackbar). `AppProviders` adds the two centre contexts inside it; `PlatformApp` uses it directly. `ShellProviders` carries the outer `Sentry.ErrorBoundary` (T9 review), so for both apps the boundary sits inside the theme and i18n providers.
- T7: the base domain beside the subdomain input is `PLATFORM_HOST` without its first label (`platform.localhost` → `localhost`), following the platform label of §2; no new env value.
- T7: second occurrences promoted to `web/src/components/`: `DataTable.styles` (frame + table), `SidebarShell.styles` + `SidebarWho` (staff and platform shells), `form/FieldRow` (PSČ beside the town), `CaptionNote`, `RowMenuButton`, `TableSkeleton`, `Grid3`, `visuallyHidden`. `SegmentedControl` and `AppSelect` gained `onSurface` (mockup `.dialog .seg` / `.dialog .input`), `FormTextField` `hiddenLabel` (the subdomain and custom-domain inputs have only an aria-label in the mockup). New `FormSelectField` / `FormSegmentField` bind them to react-hook-form. Test helper `openRowMenu` in `src/test/menu.ts`.
- T7: the status chips are `aria-pressed` toggle buttons in a labelled group. Search queries the api per keystroke with `keepPreviousData` (a short list; no debounce).
- T7: `CentreRowMenu`'s `onExport` / `onRestore` are optional; without a handler the item renders disabled, so T8 enables them by passing handlers. Restore is also disabled unless the centre is suspended, with the hint under its label.
- T7: create-dialog server errors: `CENTRE_SLUG_*` on the subdomain field, `CENTRE_DOMAIN_*` on the custom-domain field, `VALIDATION_FAILED` details on the field named by their leading property (copy `errors.VALIDATION_FAILED`), anything else a toast. A 201 with `adminStatus: none` gives a persistent warning toast pointing to "Pozvat správce".
- T7: the table body and the stat tiles rise in with the shared stagger (mockup ENTER_SEL covers `.table tbody` and `.grid3`).
- T7 (api follow-up): `PlatformMeDto.centreBaseDomain` (required) answers `PlatformCentresService.centreBaseDomain()`, the same first `CENTRE_BASE_DOMAINS` entry every `webHost` is built from, so the subdomain suffix in the create dialog cannot drift from the real address when `PLATFORM_HOST` and the base domain differ (supersedes the `PLATFORM_HOST`-minus-first-label line above).
- T8: `RestoreDialog` polls in the submit's own continuation, not in an effect. `useRestoreRun` posts `POST /platform/restores`, then reads `getRestoresGetQueryOptions(id)` (`staleTime: 0`) through `queryClient.query` every 1.5 s (`RESTORE_POLL_MS`) until `completed` or `failed`. A ref plus the button's loading state make a second click a no-op; the api's `DATA_JOB_RUNNING` stays the backstop (Review Focus 3). While it runs, Zrušit, × and Escape are disabled (`AppDialog` `closeDisabled`).
- T8: only `ready` snapshots are listed (one page of 100, filtered in render); the newest is preselected, as the mockup draws the first card selected. Date and time are on the centre's clock (`formatCalendarDate` + the new `formatClockTime`, two-digit hours as drawn); the size is decimal MB through `Intl` (one decimal under 10 MB, never under 0.1 MB, so the 495 KB jih archive reads "0,5 MB").
- T8: shared extensions instead of local copies: `ChoiceGroup` is extracted from `ChoiceCards` (controlled `value`/`onChange`, `stacked`, `srOnlyLabel`; titles in tabular figures, mockup `.lbl.tnum`); `AppDialog` gains `width` (560 px, `mockupTokens.console.restoreDialogWidth`), `submittingLabel` and `closeDisabled`; `InfoNote` gains tone `warning` (canvas card, `warning.main` icon).
- T8: "Exportovat data" is `useCentreExport` (toast "Export spuštěn", error toast from the code, then invalidates that centre's snapshot list). A finished or refused restore invalidates the centre list, the summary and that centre's snapshots (the `pre_restore` export appears there). `useCentresRefresh` now returns the `Promise.all` of its invalidations.
- T7 review (fixed with T8): the create dialog's `.<suffix>` is `usePlatformMe().data.centreBaseDomain`; the `baseDomain()` derivation from `PLATFORM_HOST` is gone. Suspend and reactivate run `useCentresRefresh` as the hook-level `onSettled`, which TanStack awaits, so the button stays loading until the row is re-read. `usePlatformMe` retries only network and 5xx errors; the 404 "not found" view offers "Odhlásit se". `env.PLATFORM_HOST` is lower-cased by the schema. `main.tsx` loads `App` with a dynamic import too.
- T7 review (fixed with T8): `platform-console-no-centre` also forbids `src/components/(CentreLogo|CentreLogoMark|TermsVersion).tsx`. The `.tsx` anchor matters: `PlatformLayout` shares `CentreLogo.styles` (`Mark`, `Name`), which reads no centre. `centre-app-no-platform-console` now applies to everything under `src/` except the console itself and `main.tsx`.
- T8 review: a failed restore poll ends the run only on a 4xx. A network error or 5xx waits one more interval per failure in a row (at most 4 × 1.5 s), and 10 failures in a row end it, because the job runs on regardless. `isTransientError` (`src/utils/apiError.ts`) is shared with `usePlatformMe`'s retry. The loop stops when the dialog unmounts, through a mounted ref cleared in an effect cleanup. `RestoreDialog` and `InviteAdminDialog` keep showing their centre through the close animation (`useLastNonNull`, `src/components/`).
- T8 review: `main.tsx` fetches the `App` / `PlatformApp` chunk while the fonts load (`Promise.all`). A failed load is sent to Sentry and renders `ErrorView` inside `ShellProviders`, never a white screen.

### Deviations
- T1: the tenancy invariants classify a tenant table as "has `centre_id` and is not named `platform_*`". The two job tables carry a `centre_id` without being tenant tables (no RLS, no FK), so the `platform_` prefix is now the binding convention for any platform-level table with a `centre_id`.
- T1: `test/centre/centre-context.e2e-spec.ts` (suspended-centre fixture) now sets `suspendedAt`, which the new CHECK requires. T3b owns that spec next.
- T2: test env `PLATFORM_HOST=platform.bookthesport.test` (the test base domain), and the "centre host" in the spec is `jih.bookthesport.test`, not `jih.localhost`; the dev evidence uses `platform.localhost` / `jih.localhost`.
- T3b: `AllExceptionsFilter` (not in the §10 T3b file list) counts `CENTRE_SUSPENDED` as a deliberate 503: it is logged, not captured. Otherwise every page view of a suspended centre would be a Sentry event.
- T3b: the 503 body is `{ statusCode: 503, code: 'CENTRE_SUSPENDED', message: 'Service unavailable.' }`, the same generic wording as `IDENTITY_UNAVAILABLE` (ADR-0014).
- T3a: besides the §10 T3a files, `src/platform/centres/` has `platform-centres.module.ts`, `config.ts` and `platform-centre.enum.ts`, and `site-details.dto.ts` exports its address length limits for `CreateCentreDto`.
- T5: `DocumentBytes.{read, write, delete}` take the Document's `storageKey`, not its id, for three reasons: the store is keyed by storage key, a restore writes the bytes before their rows exist, and a platform step cannot read a row through `TenantDb`.
- T5: pass 1 decrypts in memory; there is no plaintext temp file (design §6). No decrypted personal data ever touches a disk.
- T5: the snapshot store's provider is `SNAPSHOT_STORE_PROVIDER` in `snapshot.service.ts`, because `snapshot-store-private` forbids even the module file from importing `store/`. Files beyond the §10 T5 list:
  - `snapshots.module.ts`, `config.ts`, `snapshots.enum.ts`, `snapshot-manifest.ts`;
  - `test/config/snapshot-store.setup.ts`, a per-spec mkdtemp store, registered in `jest-e2e.json`;
  - a snapshot volume in `api/Dockerfile`;
  - a shared `storeDirectory()` Joi helper in `schema.ts`, which `DOCUMENT_STORE_DIR` now uses too.
- T5: `customer_consent` stays deletable by bts_platform, so re-keying is accepted. Revoking DELETE would make it append-only for restore. But its FK `(centre_id, customer_profile_id) → customer_profile` would then block deleting profiles, which is exactly what the widened invariant 1 forbids, and a restore could never replace a centre's profiles. A restore therefore deletes the centre's consent rows and re-inserts the snapshot's with new ids. There is no migration and no schema change, so the ERD is unchanged.
- T5: the real-runtime suspend and reactivate of jih used the psql fallback, because T3a's endpoints were not committed yet.
- T9: the dispatch named `CentreLogo`, which is the app-bar logo (32 px mark plus the name). The mockup draws `.cu-logo-lg` (56 px, no name, the name is the `h1`), so the view uses `CentreLogoMark`.
- T9: the accent shows on the logo mark, as drawn; the sentence keeps the `.cap` text-secondary colour of `screen-centre-suspended`, not the accent.
- T6: there is no `KeycloakAdminService.listStaffRoleMembers`. `GET /roles/staff/users` answers 403 to the scoped account: it needs realm-management `view-realm`, and the FGAP v2 Roles type has only map-role scopes. `view-realm` is a blanket realm read outside FGAP, which the T4 rule excludes, so the candidates come from the memberships.
- T6: the identity mirror reaches Keycloak only through the read-only `KeycloakUserReader` (`getUser`), under a new dependency-cruiser rule `identity-reads-keycloak-users-only` (the reader, its module and the DTO types); `keycloak-admin-only-from-staff` keeps everything else out (T6 review). This boundary change is ADR material for ADR-0035 (or a clarification of ADR-0017).
- T6: the design's evidence names `node dist/cron/staff-role-reconcile.js`. Per the dispatch, it ran from source through ts-node.
- T6 (T6 review): `pg` (^8.23.1, already installed through `@prisma/adapter-pg`) and `@types/pg` are now direct dependencies of the api, for the session lock's own connection.
- T6 (T6 review): the `INTERRUPTED` sweep stays in `DataJobRunner.onApplicationBootstrap`. Moving it into `main.ts` would make `main.ts` import the platform module, which `platform-module-leaf` forbids; the dedicated cron module is the fix.
- T7: the sidebar "who" block keeps the sign-out button, as `StaffLayout` does; the mockup draws none. With it, "Správce platformy" ellipsises in the 232 px sidebar.
- T7: states not drawn: "Stav systému" shows "Služba hlásí potíže" (warning colour, alert icon) when `GET /health` fails; an empty search or filter shows the inline `StateView` "Nic nenalezeno"; "Pozvat správce" opens a small `AppDialog` with one e-mail field (design §9).
- T7: the ⋯ button's aria-label is "Další akce: <název centra>" (unique per row, as on the staff list) instead of the mockup's static "Další akce: export dat, obnovení ze zálohy".
- T8: the mockup's `data-confirm="Obnovuji…"` swaps the label for a check and "Obnovuji…". The button shows the spinner beside "Obnovuji…" while the job runs (the existing data-confirm precedent is loading + toast; a check would claim a finished restore), then a success toast.
- T8: states not drawn: loading (three skeleton cards shaped like the backup cards), no ready backup (a muted note pointing to "Exportovat data", "Obnovit data" disabled), list load error (a warning note). A failed job keeps the dialog open with the toast "Obnovení se nepodařilo. <errors.CODE>"; copy added for `INTERRUPTED`, `ARCHIVE_INVALID`, `COUNTS_MISMATCH`.
- T8: `PlatformMeDto.centreBaseDomain` (b16b2b2) is added to the web's `/platform/me` mock fixture, because the regenerated type requires it and `ts:check` failed on HEAD without it.
- T7 review (fixed with T8): `platform.centres.privacyNote` keeps only its first sentence ("Osobní údaje zákazníků zde nevidíte."). There is no support-access grant and no access log, and copy promises only what the system does. This closes the T7 open question on the shield note.
- T7 review (fixed with T8): two more states not drawn. A failed `/summary` shows "—" with the muted caption "Nepodařilo se načíst" in both count tiles. An empty list with the filter on "Všechna" and no search is "Zatím tu není žádné centrum" and points to "Nové centrum" in words; the header button stays the only create action.

### Tradeoffs
- T1: invariant 4 ("every tenant table is in the exporter's set") checks the design's definition, `relforcerowsecurity` from the catalog, because the exporter does not exist yet. Invariants 1, 2 and 4 already hold on the current schema; only invariant 3 (and the `bts_app` read test it changes) failed before the migration.
- T2: the host-pinning check compares `req.hostname`, which follows `X-Forwarded-Host` only when `TRUST_PROXY` trusts the hop, the same rule as centre resolution.
- T2: the regenerated `ErrorCode` enum gains 11 codes; if the web keeps an exhaustive cs/en map, its `verify` needs their copy at the next `generate-api` (T7).
- T3b: without `invalidate`, a status change shows only after the 60 s resolver cache expires (pinned by a spec case). On the real stack, a psql flip of zapad still answered 503 until the restart.
- T3b: the 503 is not documented per route in the OpenAPI (it can come from any centre-scoped route); the web handles it through `ErrorCode.CENTRE_SUSPENDED`.
- T3a: `ensureWebRedirectHosts` serialises in-process and, across replicas, with a session-level advisory lock (T6). Only a write from outside the api (an admin in the Keycloak console) can still land between the read and the `PUT`; the confirming re-read writes again (at most 3 writes, then 503), and `WebHostsEnsureTask` and every `admin-invitation` re-register the hosts.
- T5: the whole centre (rows plus base64 document bytes) is held in memory during an export and a restore, and a restore is one transaction. Chunking is deferred to the XC-27 tooling (design §14). The real jih archive is 495 KB.
- T5: a restore loses consent rows given or withdrawn after the snapshot, like GDPR erasures made after a snapshot (design §13, owner customer-data-gdpr).
- T5: in the PGlite tests both clients share one mutex, so the advisory lock is never contended there. Exclusion is proven by the claim check and the partial uniques; the real-runtime run used real PostgreSQL.
- T9: "`suspended: false` gives the normal app" is pinned at `boot()` level (kind `ok`, which `main.tsx` renders as `App`); the `main.tsx` branch itself is not unit-testable (top-level await, the real `AuthProvider`).
- T5 review: carrying consents works by record timestamp. A record created just before the export's snapshot moment but committed after it could still be missed. That window is a single commit.
- T6: `staff` granted without a membership row is never reconciled (a manual realm grant, or an invitation that failed between its first grant and the membership). An invitation grants the role again after its membership commits, and the reconciler's grant heals any revoke that still raced it on its next run (T6 review).
- T6: every account whose memberships are all inactive costs one Keycloak read per run (`not_held`), indefinitely.
- T6: in PGlite the centre row lock is never contended; the spec pins the audit chain, and the real-PostgreSQL run showed it. The re-write after a lost `PUT` is shown by a spec (the fake loses N writes), not live: dev has one replica.
- T6: in the tests, `SESSION_LOCK` runs the same advisory-lock SQL on PGlite's one session, so it never contends there; cross-replica exclusion rests on real PostgreSQL (`WebHostsEnsureTask` ran live under it).
- T7: "Pozastavit" acts on one click, without a confirmation (none drawn); "Obnovit provoz" undoes it.
- T7: the list asks for 100 centres (the api allows 1000) and has no paging UI.
- T8: the dialog cannot be closed while a restore runs; a reload of the page loses only the progress display (the job runs on and the list shows the outcome). The dialog never picks up a restore started elsewhere.
- T8 review (LOW 8, accepted for now): `PlatformApp` uses `SessionProviders` from `src/app/providers`, so the two centre contexts' modules reach the console bundle. They are never mounted there, and the `platform-console-no-centre` rule does not cover `src/app/`.

### Open questions
- T4 residual: the deny on platform admins lists users one by one; a group-based deny is possible (design, Residuals).
- T1 → T5: switch invariant 4 in `tenancy-invariants.e2e-spec.ts` to the exporter's own table-set query, once it exists, so the spec tests the code rather than a copy of its SQL.

- T1 review (advisory, assigned to T5):
  - assert that bts_app has no privilege, table- or column-level, on any `platform_*` table with `centre_id`, so the prefix cannot be an RLS escape hatch;
  - widen invariant 1 to forbid CASCADE / SET NULL / SET DEFAULT from append-only tables into deletable tenant tables;
  - test both `*_one_running` partial uniques;
  - take `pg_advisory_xact_lock` on every job start, because the partial uniques do not exclude an export running alongside a restore.
- T1 review → T5 / architect: `customer_consent` is append-only for bts_app, but bts_platform can delete it, so a restore re-keys consent rows. Either revoke DELETE from bts_platform or accept the re-keying and record why.
- T1 review (LOW): the migration adds the CHECK without backfilling. This is safe today, because every existing row is active.
- T3b: the shared tree failed `ts:check` on T3a's half-done `keycloak-admin` files, so `npm run verify` ran green in an isolated worktree (HEAD `cb2dc64` plus T3b only). The real-runtime api also ran from that worktree.
- T3a: PGlite sorts the list in C collation (`Sportcentrum <script>…` first); real PostgreSQL may order names differently. No spec depends on the dev order.
- T5 → dev environment (`/wiki-sync`): the api no longer boots without `SNAPSHOT_ENCRYPTION_KEY` and `SNAPSHOT_ENCRYPTION_KEY_ID` (Joi). A developer's `api/.env` must copy them from `.example.env`. The archives live in `api/.data/snapshots`.
- T9: the shared tree's uncommitted `api/openapi.json` drops `CentreContextDto.suspended` against HEAD (055fb0a and later). Whoever regenerates it must keep `suspended`, or the web's `generate-api` breaks `ts:check`. T9's `verify` and real runtime therefore ran in a worktree of HEAD 055fb0a.
- T5 review → hosting: marking `INTERRUPTED` at boot assumes one replica, so deploys must use a Recreate strategy, never a rolling one. A second instance would mark the first one's running job failed.
- T5 review → hosting / key management: rotating `SNAPSHOT_ENCRYPTION_KEY` makes every older archive unrestorable (`ARCHIVE_INVALID`, key id mismatch) until a keyring (several key ids) exists.
- T5 review (test gaps): no tenant table has a self-FK yet, so `orderSelfReferenced` and the self-FK nulling are not exercised. Sever's `centre` row and its referenced accounts are now in the restore assertions (`platformRows`).
- T6 → seed (done in the T6 fix): `test-invited-reception`'s invitation is `PENDING_INVITED_AT`, one hour before the start of today (UTC), so it never leaves the lifespan and two seed runs on the same day write the same value. Runs on different days differ in that one field.
- T6: a mirror whose Keycloak user was deleted keeps its e-mail, so a new account with that e-mail gets 409 on every `/me`. Releasing it (e.g. renaming it to `<subject>@deleted.invalid`) needs a decision.
- T6 → ADR-0035: grant `view-realm` so the reconciler can also list role members (it would catch `staff` held without a membership)? Not done: owner decision.
- T6 → dev environment (`/wiki-sync`): cron jobs run as `node dist/cron/<name>.js` (dev: ts-node from source). The reconciler needs no new env and no realm change; no schedule exists yet (hosting).
- T7: the shield note promises that a centre admin can grant temporary access to personal data and that every access is recorded. No such feature exists yet, and copy should promise only what the system does; kept verbatim from the mockup under strict fidelity.
- T7: real-runtime residue: centre "Squash Ostrov" (`ostrov`) was created through the console and left suspended in the dev database; its invitation to spravce@squashostrov.test is in Mailpit.
- QE fix (PLT-1, Deviation): `@prisma/adapter-pg` reports a P2002 with only the index name (`meta.driverAdapterError.cause.constraint = { index: "centre_slug_key" }`, plus `table`), no columns; PGlite reports `constraint.fields`. `uniqueViolationFields` now resolves an index name through an index → columns map that `PrismaModule.onModuleInit` reads once from `pg_index` (all unique indexes on the search path, so the hand-SQL partial uniques resolve too); a failed load only warns (`UNIQUE_INDEX_CATALOG_FAILED`) and the P2002 falls back to the generic `CONFLICT`. Affected on real PostgreSQL before the fix: centre slug/domain (`CENTRE_SLUG_TAKEN`/`CENTRE_DOMAIN_TAKEN`), walk-in and `/me` e-mail races, snapshot/restore `DATA_JOB_RUNNING`. Staff `STAFF_EXISTS` checks only `code === P2002` and was never affected.
