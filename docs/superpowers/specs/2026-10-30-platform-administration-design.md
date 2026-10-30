# Platform administration — design (2026-10-30)

## 1. Scope

**In scope**
- **PLT-1**, creating a centre: name, structured address, slug, optional custom domain, currency, language, timezone, first centre admin.
  - The first admin is invited through `StaffService.invite`.
  - The api registers the centre's Keycloak redirect URIs itself.
- **PLT-2**, suspend and reactivate a centre (the web state included).
- **PLT-3 / XC-6**, export and restore one centre, including its document bytes.
- The XC-20 default half: platform screens and DTOs carry configuration and aggregates only, never customer personal data.
- Open-question work owned here: the scope of the api's Keycloak client, the `staff` role never being revoked, the stale e-mail mirror, `Centre.updatedBy`, and the custom-domain guard.

**Out of scope**
- **XC-20 grants and their logging (`SupportGrant`, `PersonalDataAccess`) move to the customers card.** No route reads customer personal data yet, and no mockup has a grant screen, which strict fidelity forbids building without one. The binding shape is in §11.
- PLT-4 (P9).
- Editing a centre's slug or domain after creation (open question).
- TLS for custom domains (hosting).
- Admin-triggered OTP reset for a lost authenticator. It is reassigned to centre-administration, because the staff screen is theirs.

## 2. Platform access model (ADR-0030 draft)

**`Access.platformAdmin()`** is a third requirement kind in the existing `AccessGuard` (`api/src/auth/authorization/access.decorator.ts` and `access.guard.ts`).
- It needs no centre and no `StaffMember` read.
- A token without realm role `platform_admin` gets the same 404 body Nest gives an unknown route (as ADR-0016 does for staff).
- `platform_admin` without `otp` in `amr` gets 403 `TWO_FACTOR_REQUIRED`.

**Every platform controller is `@CentreScope('none')`.** So no centre is resolved, no tenant transaction opens and no per-centre throttle applies. The route-inventory spec is extended: `platformAdmin` must have scope `none`, and `Access.staff` must not have it.

**Host pinning.** Platform routes answer 404 unless `req.hostname === PLATFORM_HOST`.
- `PLATFORM_HOST` is a new api config value (Joi, required) and a new web `env.js` value. Dev: `platform.localhost`.
- Why: a platform admin's token on a centre origin must not reach platform APIs if that origin were ever compromised.

**Reserved slugs.** A centre can never take `platform`, `www`, `api`, `admin`, `app`, `auth`, `id`, `mail`, `static`, or the first label of `PLATFORM_HOST`. The list is a code constant in `src/platform/centres/reserved-slugs.ts`.

**`PlatformActor`** (`src/platform/platform-actor.service.ts`) lazily upserts the caller's `UserAccount` once per request with `UserAccountService.syncIdentity` inside a `PlatformDb.run`. That id is the audit actor and `updatedBy`. A platform admin may never have called `/me`, because `/me` needs a centre.

## 3. Database clients (ADR-0031 draft)

**A second Prisma client:**
- `PLATFORM_PRISMA_CLIENT`, created by the existing `createPrismaClient` with `PLATFORM_DATABASE_URL`.
- Login `bts_platform`. Dev: `postgresql://bts_platform:bts_platform@localhost:5432/bookthesport`.
- Provided only in `PlatformModule` (not global).

**`PlatformDb.run(fn, { isolationLevel? })`** (`src/platform/db/platform-db.service.ts`):
- Runs `platformClient.$transaction`, then `SET LOCAL ROLE bts_platform` (a no-op in prod; it keeps PGlite-superuser tests honest, like TenantDb).
- Sets a CLS flag for its duration.

**Never mixing tenant and platform clients:**
- `PlatformDb.run` refuses when `txHost.isTransactionActive()` or the flag is set.
- `TenantDb.run` refuses when the flag is set.
- A platform request is a sequence of steps, each either `PlatformDb.run` or `TenantDb.run`, never nested. Keycloak calls happen between steps.

**Tests:** `createTestApp` builds the platform client on the same `PrismaPGlite` adapter instance as the main client, so the two share one transaction mutex. api-dev verifies concurrent requests in T2.

**Dependency-cruiser rules (`api/.dependency-cruiser.cjs`):**

| Rule | From | To (forbidden) |
|---|---|---|
| `platform-db-private` | `^src/(?!platform/)` | `^src/platform/db/` |
| `platform-module-leaf` | `^src/(?!platform/\|app\.module\.ts$\|cron/)` | `^src/platform/` |
| `snapshot-store-private` | `^src/(?!platform/snapshots/snapshot\.service\.ts$\|platform/snapshots/store/)` | `^src/platform/snapshots/store/` |

## 4. Keycloak (ADR-0032 draft; T4)

**Per-host redirect URIs, added by the api:**
- `KeycloakAdminService.ensureWebRedirectHosts(hosts)` reads `bookthesport-web` and adds `${PUBLIC_WEB_SCHEME}://<host>[:PUBLIC_WEB_PORT]/*` to `redirectUris` and to `post.logout.redirect.uris`. `webOrigins` stays `+`.
- It writes the client back with `PUT` only when something is missing, under an in-process mutex, re-reading before the `PUT`. It only ever adds URIs.
- It runs on centre create and before every admin invitation, so the fix is idempotent.
- Hosts registered: `<slug>.<every CENTRE_BASE_DOMAINS entry>`, plus the custom domain.

**Scoping the service account (the production blocker), dev realm:**
- Realm `adminPermissionsEnabled` (fine-grained admin permissions v2). `bookthesport-api-admin` gets:
  - users: view and manage;
  - map-roles limited to role `staff`;
  - manage on client `bookthesport-web` only;
  - and a deny on users holding `platform_admin`.
- **Probe first** and record the results in the running notes. The token must not be able to map `platform_admin`, reset `test-platform-admin`'s credentials, or edit `bookthesport-mobile`. It must be able to do everything `StaffService` needs, plus the client `PUT`.
- If v2 cannot express the deny on `platform_admin` users, keep the rest and record that residual as an open question. Do not drop the scoping.

**Platform host in the realm:** `http://platform.localhost:5173/*` and `:4173/*` are added statically to the web client's redirect and post-logout URIs.

**ADR-0003 clarification:** this is not authorisation sync. Keycloak still receives no centres or roles beyond `staff`.

## 5. Suspension (PLT-2; ADR-0033 draft)

**api**
- `CentreResolver` also selects `status`, and `ResolvedCentre` gets `status`.
- `CentreGuard`: a suspended centre answers 503 `CENTRE_SUSPENDED` with the generic message (ADR-0014). It does this before authentication, mirroring the 404-before-401 order.
- The exception is routes marked `@AvailableWhenSuspended()`: the centre-context controller (JSON and `.js`) and the public `files` controller (logo).
- The route-inventory spec pins that allowlist exactly.
- `CentreContextDto` gains `suspended: boolean`. This touches centre-look's DTO, hence the precondition.
- Suspend and reactivate call `CentreResolver.invalidate(slug)` and `invalidate(customDomain)`. With more than one replica, the residual is up to 60 s (accepted, noted).
- Data is untouched.

**web**
- `boot()` maps `suspended` to a new kind `'suspended'`. `BootFallbackView` shows the centre's logo, name and the copy `boot.suspended` ("Rezervace v tomto centru jsou nyní nedostupné.").
- It uses the "centre not found" state composition. No mockup exists for this state, so this is a recorded deviation.
- Staff and customers on that host see the same view.

## 6. Snapshots: export and restore (XC-6; ADR-0034 draft)

**Generic and catalog-driven, so future tables are covered automatically.**
- The tenant table set is every `public` table with `relforcerowsecurity`.
- Order: a topological sort of the foreign keys between them. Self-references are row-sorted in JS.
- Append-only tables are those where `NOT has_table_privilege('bts_platform', t, 'DELETE')` (today `audit_log_entry`).

**Export**
- A background job. `POST` answers 202, and only one data job runs per centre at a time.
- `PlatformDb.run` at `REPEATABLE READ`, read-only: `row_to_json` for each tenant table `WHERE centre_id = $1`, plus the `centre` row and the referenced `identity_user_account` rows. "Referenced" means FK columns to it plus every `updated_by` value.
- Every `Document`'s bytes are read through a new narrow facade, `DocumentBytes` (`src/documents/document-bytes.service.ts`, exported by `DocumentsModule`), so the rule `documents-store-private` holds.
- The stream is gzip NDJSON, then AES-256-GCM. The header carries format version, key id and IV; the GCM tag is at the end.
- Files go to `SnapshotStore` (filesystem driver, `SNAPSHOT_STORE_DIR`):
  - `<snapshotId>.snapshot` (the encrypted archive);
  - `<snapshotId>.manifest.json`, unencrypted: centre id, slug, name, `schemaFingerprint`, per-table counts, size, sha256, created at.
- `schemaFingerprint` is a hash of table, column and type from the catalog for the tenant tables, `centre` and `identity_user_account`.

**Restore**
- Requested with `POST /platform/restores { snapshotId }`, so it works across databases. The manifest is read from the store; the DB row is optional.
- Preconditions: schema fingerprint equal (else `SNAPSHOT_SCHEMA_MISMATCH`), and the centre is **suspended or absent** in this database (else `CENTRE_NOT_SUSPENDED`).
- If the centre exists, an automatic `pre_restore` snapshot is taken first.
- Pass 1 decrypts the whole file to a temp file and verifies the tag and counts.
- Pass 2 is one `PlatformDb.run`:
  - Accounts are remapped by `keycloakSubject`; missing ones are created via `app_sync_user_account`. An e-mail held by another subject gives `RESTORE_ACCOUNT_CONFLICT`.
  - Self-FKs are nulled, then rows are deleted in reverse order `WHERE centre_id = $1`. **Append-only tables are never deleted.**
  - The `centre` row is updated, or inserted with its snapshot id; a slug or domain taken by another centre gives `CENTRE_SLUG_TAKEN` / `CENTRE_DOMAIN_TAKEN`. Status stays `suspended`.
  - Rows are inserted with `jsonb_populate_recordset`. Account columns are rewritten. Sequence-backed integer PKs are re-keyed (omitted). Append-only rows are inserted only when the centre was absent.
  - A post-check compares per-table counts with the manifest; a mismatch rolls back.
- Document bytes are written before pass 2 (an atomic put, keys are per document). Files of documents no longer present are deleted after commit (best effort).
- Then the resolver cache is invalidated and the platform audit entry is written.
- The admin reactivates the centre explicitly.

**Jobs**
- An in-process runner, `src/platform/snapshots/data-job.runner.ts`.
- On bootstrap, rows still `running` are marked `failed` / `INTERRUPTED`.
- Mutual exclusion per centre: `pg_advisory_xact_lock` on `centre-data:<id>`, plus partial uniques.
- Retention: `SNAPSHOT_RETENTION_DAYS` (default 30). Expired archives are deleted and their rows set to `expired` when the next job starts.

**XC-20:** no route downloads an archive. The platform admin operates snapshots but never reads them.

**Disaster recovery runbook** (into `ARCHITECTURE` or the dev-env doc later): restore the daily full backup into a scratch database, run the api there, export the centre, then restore that snapshot into production (same release).

**New invariants**, enforced in `tenancy-invariants.e2e-spec.ts`:
1. No append-only tenant table has a Restrict FK into a deletable tenant table.
2. No FK references a sequence-backed tenant PK.
3. `bts_app` has no privilege on `platform_centre_snapshot` or `platform_centre_restore`.
4. Every tenant table is in the exporter's set.

## 7. API contract

All routes are `@CentreScope('none')` and `Access.platformAdmin()`, with tag `platform` (`src/platform/config.ts`). The web regenerates its client; mobile is untouched.

| Verb + route | Body / query | Response |
|---|---|---|
| `GET /platform/me` | — | 200 `PlatformMeDto { email, firstName\|null, lastName\|null }` |
| `GET /platform/centres` | `PlatformCentreQueryDto extends PaginatedQuery { search?, status?: CentreStatus }` | 200 `PlatformCentrePage` (ADR-0022) |
| `GET /platform/centres/summary` | — | 200 `{ active, suspended }` |
| `POST /platform/centres` | `CreateCentreDto` (below) | 201 `PlatformCentreDto` |
| `POST /platform/centres/:centreId/suspend` | — | 200 `PlatformCentreDto` (idempotent; audited only on change) |
| `POST /platform/centres/:centreId/reactivate` | — | 200 `PlatformCentreDto` (idempotent) |
| `POST /platform/centres/:centreId/admin-invitation` | `{ email }` | 204 |
| `POST /platform/centres/:centreId/snapshots` | — | 202 `CentreSnapshotDto` |
| `GET /platform/centres/:centreId/snapshots` | `PaginatedQuery` | 200 `CentreSnapshotPage` |
| `POST /platform/restores` | `{ snapshotId: uuid }` | 202 `CentreRestoreDto` |
| `GET /platform/restores/:restoreId` | — | 200 `CentreRestoreDto` |

**`PlatformCentreDto`:** `id, name, slug, customDomain|null, webHost, status, suspendedAt|null, currency, defaultLanguage, timezone, adminStatus: 'none'|'invited'|'active', createdAt`.
- `webHost` is the custom domain, else `<slug>.<first base domain>`.
- `adminStatus` is an aggregate over active `centre_admin` memberships (activated or not). No names, no e-mails.

**`CreateCentreDto`** (whitelisted):
- `name` 1–120.
- `slug`: the `centre_slug_format` regex, not reserved.
- `customDomain: string | null`: the DOMAIN_FORMAT regex, lower-cased, not equal to or under any `CENTRE_BASE_DOMAINS` entry, not `PLATFORM_HOST`.
- `addressStreet`, `addressPostalCode`, `addressCity`: the same validators as centre-look's site-details DTO, all required.
- `firstAdminEmail`.
- `currency`: `CZK` | `EUR`.
- `defaultLanguage`: `cs` | `en`.
- `timezone`: in `Intl.supportedValuesOf('timeZone')`.

**`POST /platform/centres` flow** (manual steps, no request transaction):
1. One `PlatformDb.run` inserts `Centre`, plus `CentreSite` with `BASE_DESIGN` colours (`src/site/look/base-design.ts`), the address and `termsVersion` 1, plus an `AuditLogEntry` (`centreId` null, `actorKind` platform_admin, `entityType` `Centre`). P2002 maps to `CENTRE_SLUG_TAKEN` / `CENTRE_DOMAIN_TAKEN` by target.
2. `ensureWebRedirectHosts`.
3. `StaffService.invite(centreId, { email, role: centre_admin, canRefund: true, canExport: true, firstName: null, lastName: null }, redirectUri = centre origin, actorSubject)`.
   - A failure in step 2 or 3 is logged, and the answer is still 201 with `adminStatus: 'none'`. The row then offers the re-invite, like the staff invite's `invitationSentAt: null`.

**`admin-invitation`:**
- 409 `CENTRE_HAS_ADMIN` when an active, activated `centre_admin` exists. This covers the first admin, a retry, and recovery after every admin was deactivated.
- A pending membership with that e-mail is resent; otherwise it invites.

**Error codes**, all added in T2 to avoid merge conflicts: `CENTRE_SLUG_TAKEN`, `CENTRE_SLUG_RESERVED`, `CENTRE_DOMAIN_TAKEN`, `CENTRE_DOMAIN_NOT_ALLOWED`, `CENTRE_SUSPENDED`, `CENTRE_HAS_ADMIN`, `CENTRE_NOT_SUSPENDED`, `DATA_JOB_RUNNING`, `SNAPSHOT_NOT_READY`, `SNAPSHOT_SCHEMA_MISMATCH`, `RESTORE_ACCOUNT_CONFLICT`.

**`StaffService` changes** (T3a): an internal invite input with nullable names (Keycloak 26's user profile asks for names on first sign-in; the list shows names only after activation anyway, per ADR-0023); `resendInvitationAt(centreId, …)` without CLS; and resend re-grants `staff` (idempotent `grantStaffRole`).

`AuditService.recordPlatform(tx, change, actorAccountId)` writes `centreId` null with `actorKind` platform_admin; `AuditedEntity` gains `Centre`, `CentreSnapshot` and `CentreRestore`.

## 8. Schema delta and ERD delta

**`Centre`**
- Add `suspendedAt DateTime? @db.Timestamptz(3) @map("suspended_at")` and `updatedBy String? @map("updated_by")`.
- Hand-SQL CHECK `centre_suspension_consistent`: `(status = 'suspended') = (suspended_at IS NOT NULL)`.

**New platform-level models** (no RLS). Each has the audit block verbatim; `updatedBy` is not needed because no user edits them.
- **`CentreSnapshot`** → `platform_centre_snapshot`: `id uuid(7)`, `centreId uuid` (no FK), `kind SnapshotKind`, `status SnapshotStatus @default(running)`, `schemaFingerprint String?`, `byteSize BigInt?`, `sha256 String?`, `counts Json?`, `failureCode String?`, `requestedByAccountId uuid?` (FK → `UserAccount`, SetNull), `finishedAt`, `expiresAt`.
- **`CentreRestore`** → `platform_centre_restore`: `id`, `centreId` (no FK), `snapshotId` (no FK), `preRestoreSnapshotId?` (no FK), `status RestoreStatus @default(running)`, `counts Json?`, `failureCode?`, `requestedByAccountId?` (FK SetNull), `finishedAt`.
- Hand-SQL: partial unique `(centre_id) WHERE status = 'running'` on each; `REVOKE ALL … FROM bts_app` on both.

**Enums:** `SnapshotKind` (`manual`, `pre_restore`, `pre_import`), `SnapshotStatus` (`running`, `ready`, `failed`, `expired`), `RestoreStatus` (`running`, `completed`, `failed`).

**Migration:** one, `platform_administration`, generated, with the hand-SQL appended. Low risk: additive. The CHECK holds for existing rows because all are `active`.

**ERD (diagram 1) fragment for `api-dev` to land with the schema:**
```mermaid
  UserAccount |o--o{ CentreSnapshot : requests
  UserAccount |o--o{ CentreRestore : requests
  Centre {
    timestamptz suspendedAt "nullable; set iff status = suspended (CHECK)"
  }
  CentreSnapshot {
    uuid id PK
    uuid centreId "no FK: outlives restores, travels between databases"
    SnapshotKind kind
    SnapshotStatus status
    uuid requestedByAccountId FK "nullable, SetNull"
    string schemaFingerprint
    bigint byteSize
    jsonb counts "rows per table; aggregates only"
    timestamptz expiresAt
  }
  CentreRestore {
    uuid id PK
    uuid centreId "no FK"
    uuid snapshotId "no FK: may come from another database"
    uuid preRestoreSnapshotId "nullable, no FK"
    RestoreStatus status
    uuid requestedByAccountId FK "nullable, SetNull"
  }
```

**`Entities` rows:**
- `CentreSnapshot` | `platform_centre_snapshot` | **Platform-level.** One export of a single centre: kind, status, schema fingerprint, size, sha256, per-table counts, expiry. The encrypted archive lives in the snapshot store, never in the document store; bts_app has no access. | XC-6, PLT-3, XC-27
- `CentreRestore` | `platform_centre_restore` | **Platform-level.** One restore of a snapshot into a suspended or absent centre, with its automatic pre-restore snapshot. | XC-6, PLT-3, NFR-10
- The `Centre` purpose gains "suspension date".

**Enums:** add the three enums above.

**Design choices** (new):
- **28.** Snapshots are catalog-driven encrypted archives in a separate store. Alternative: per-model exporters, or `pg_dump` with a filter. Why: new tables are covered automatically, and only the BYPASSRLS role runs it.
- **29.** Job rows carry `centreId` without an FK. Why: they survive a restore and a cross-database move.

**Not changed:** `SupportGrant` and `PersonalDataAccess` stay approved and pending (customers card). `CentreSettings` stays pending; its card adds it to the creation transaction and backfills.

**Seed** (`api/prisma/seed/`): add centre `zapad` ("Sportcentrum Západ"), suspended, `suspendedAt` 2026-10-01. Recorded deviation: Sever's custom domain is not added, because jih already carries `sportcentrum-jih.test`.

## 9. Web (strict)

**Shell**
- In `main.tsx`, before `boot()`: when `window.location.hostname === env.PLATFORM_HOST`, render `PlatformApp`, with the base theme `createAppTheme()` (no look) and i18n with default `cs`.
- `env.ts` gets `PLATFORM_HOST` (optional); `public/env.js` gets `'platform.localhost'`.

**New files**
- Shell: `web/src/platform/{PlatformApp.tsx, platformRouter.tsx, platformRoutes.ts, PlatformLayout.tsx (+.styles.ts), RequirePlatformAdmin.tsx}`.
  - `RequirePlatformAdmin` reads `GET /platform/me`: 404 shows `NotFoundView`, 403 `TWO_FACTOR_REQUIRED` shows `TwoFactorRequiredView`.
- Screen: `web/src/features/platform-centres/{CentresView.tsx, CentresStats.tsx, CentresTable.tsx, CentreRowMenu.tsx, CreateCentreDialog.tsx, createCentre.schema.ts, RestoreDialog.tsx, centre.format.ts}` and tests.

**Composition per `screen-platform-centres`**
- Sidebar: BT logo, "Centra", and the "who" block (name, "Správce platformy").
- Page header: "Centra" with the caption "N centra · bez přístupu k osobním údajům zákazníků" and the "Nové centrum" button.
- Stat tiles: Aktivní centra and Pozastavená (from `/summary`); Stav systému (from `GET /health`).
- Search, plus the chips Všechna / Aktivní / Pozastavená (a short fixed set).
- Table:
  - Centrum: the name, with "CZK · čeština · Europe/Prague" underneath.
  - Doména: `webHost`, plus "Vlastní doména" when there is one.
  - Stav: a badge, plus "od <date>" when suspended.
  - Akce: Pozastavit / Obnovit provoz, and the ⋯ menu.
- The shield `InfoNote` at the bottom.

**⋯ menu:** "Exportovat data" (toast "Export spuštěn"), "Obnovit ze zálohy" (disabled with the hint "Nejprve pozastavte centrum" unless suspended), "Pozvat správce" (only when `adminStatus` is `none` or `invited`).

**RestoreDialog:** the centre's ready snapshots as a list (date, kind, size), a confirm step, then polling `GET /platform/restores/:id`.

**CreateCentreDialog**
- Name; address as street / PSČ / city, reusing centre-look's site-details field validation.
- "Adresa rezervací": the slug input with the `.<base domain>` suffix is always shown; the Vlastní doména segment adds the domain input.
- First admin e-mail; currency segment (CZK / EUR); language and timezone as `AppSelect` dropdowns (the timezone list from `Intl.supportedValuesOf`).
- The footer caption from the mockup.
- Field errors come from the error codes via `t('errors.<CODE>')`.

**Deviations from the mockup.** Under strict fidelity each needs a recorded brainstorming decision in the running notes:
1. The "Tarif" column is dropped (PLT-4 is P9).
2. The "Rezervací dnes" tile is dropped (no bookings exist yet).
3. The "Stav systému" sidebar entry is dropped (no screen).
4. The address is three fields instead of one.
5. The slug stays visible next to the custom domain.
6. The "Pozvat správce" menu item is added.
7. RestoreDialog and the suspended boot view follow the existing dialog and state compositions, since neither has a mockup.

If the owner wants these drawn, team-lead runs `/generate-mockups` in gap mode before T8 and T9.

**Dependency-cruiser rules (`web/.dependency-cruiser.cjs`):**

| Rule | From | To (forbidden) |
|---|---|---|
| `platform-console-no-centre` | `^src/(platform\|features/platform-)` | `^src/(centre\|features/(?!platform-))` |
| `centre-app-no-platform-console` | `^src/(app\|centre\|features/(?!platform-))` | `^src/(platform\|features/platform-)` |

## 10. Tasks

At most 3 in parallel. Phase A: T1 ∥ T2 ∥ T4. Phase B: T3a ∥ T3b ∥ T5. Phase C: T7 ∥ T6 ∥ T9. Phase D: T8. Phase E: QE.

**Token for every real-runtime check:**
```bash
CODE=$(cd e2e && npm run -s totp -- test-platform-admin)
TOKEN=$(curl -s -X POST http://localhost:8180/realms/bookthesport/protocol/openid-connect/token \
  -d grant_type=password -d client_id=bookthesport-web -d username=test-platform-admin \
  -d password=test-platform-admin -d totp=$CODE | jq -r .access_token)
P='-H "Host: platform.localhost" -H "Authorization: Bearer $TOKEN"'
```

**T1 (api-dev): schema, migration, ERD, seed, invariants.**
- Files: `api/prisma/schema.prisma`, migration `*_platform_administration`, `api/prisma/seed/*` (zapad), `api/test/tenancy/tenancy-invariants.e2e-spec.ts` (the 4 new invariants from §6), `docs/erd.md`.
- Accept: the drift check is empty; the seed is idempotent; on real PostgreSQL, `SELECT` on `platform_centre_snapshot` as `bts_app` fails; the CHECK rejects `status = 'suspended'` with a null date.
- Evidence: the psql transcript.

**T2 (api-dev): platform access and DB client.**
- Files: `src/platform/{platform.module.ts, config.ts, platform-actor.service.ts, platform-me.controller.ts, *.dto.ts}`, `src/platform/db/*`, `src/auth/authorization/{access.decorator.ts, access.guard.ts}`, `src/tenancy/tenant-db.service.ts` (refuse inside PlatformDb), `src/config/{schema.ts, app-config.service.ts}` (`PLATFORM_DATABASE_URL`, `PLATFORM_HOST`), `.example.env`, `test/config/.env.test`, `src/common/dto/error.dto.ts` (all codes), `src/app.module.ts`, `api/.dependency-cruiser.cjs` (3 rules), the `createTestApp` platform client, `test/utils/auth.utils.ts` (platform identity), `test/auth/route-access-inventory.e2e-spec.ts`, `test/platform/platform-access.e2e-spec.ts`.
- Accept: the security matrix (§12) for `/platform/me`; nesting is refused in both directions.
- Evidence: `curl $P localhost:8080/platform/me` gives 200; the same with `Host: jih.localhost` gives 404; a test-centre-admin token gives 404.

**T4 (api-dev): Keycloak realm (dev-env change, ADR-0032).**
- Files: `keycloak/realm-export.json` (platform host URIs, FGAP v2 for `bookthesport-api-admin`), `.wiki/dev-environment.md` changes reported (not written).
- Probe first (§4); re-import with `docker compose up -d --force-recreate keycloak`.
- Evidence: curl transcripts for the four probe outcomes, and a browser login at `http://platform.localhost:5173` reaching the redirect.

**T3a (api-dev; after T1, T2, T4): centres.**
- Files: `src/platform/centres/{platform-centres.controller.ts, platform-centres.service.ts, platform-centre.dto.ts, platform-centre.mapper.ts, reserved-slugs.ts}`, `src/apis/keycloak-admin/keycloak-admin.service.ts` (`ensureWebRedirectHosts`), `src/staff/staff.service.ts` (nullable names, `resendInvitationAt`, re-grant on resend), `src/audit/audit.service.ts` (`recordPlatform`), `test/platform/centres.e2e-spec.ts` (MSW Keycloak handlers asserting the bearer token and the merged client representation).
- Evidence: `curl $P -X POST localhost:8080/platform/centres -d '{…"slug":"testovaci","firstAdminEmail":"spravce@testovaci.test"…}'` gives 201 with `adminStatus: invited`; the invite mail is in Mailpit with a link to `testovaci.localhost:5173`; the Keycloak client shows the new URIs; the `GET` list shows 5 centres.

**T3b (api-dev; after T1, T2): suspension.**
- Files: `src/tenancy/{centre-resolver.service.ts, centre-context.store.ts, centre.guard.ts, available-when-suspended.decorator.ts}`, `src/centre/centre-context.{controller,dto,service}.ts`, `src/files/files.controller.ts`, suspend/reactivate in the T3a service (coordinate: T3b owns the guard; T3a owns the two endpoints), `test/tenancy/suspended-centre.e2e-spec.ts`.
- Evidence: `curl -H 'Host: zapad.localhost' localhost:8080/site/public` gives 503 `CENTRE_SUSPENDED`; `centre-context` gives `suspended: true`; after `POST …/reactivate` the same curl gives 200 within 60 s, and immediately on the same replica.

**T5 (api-dev; after T1, T2): snapshots.**
- Files: `src/platform/snapshots/{snapshot.service.ts, restore.service.ts, catalog.ts, archive.ts, data-job.runner.ts, snapshots.controller.ts, restores.controller.ts, *.dto.ts, *.mapper.ts}`, `src/platform/snapshots/store/{snapshot-store.ts, filesystem.driver.ts}`, `src/documents/document-bytes.service.ts`, config (`SNAPSHOT_STORE_DIR`, `SNAPSHOT_ENCRYPTION_KEY` as base64 of 32 bytes, `SNAPSHOT_ENCRYPTION_KEY_ID`, `SNAPSHOT_RETENTION_DAYS`), `test/platform/snapshots.e2e-spec.ts`.
- The spec covers:
  - Two `createTestApp` instances on two PGlite databases with one store directory: export jih in A, restore into B, and B's per-table counts equal the manifest.
  - Same database: export jih, mutate jih (add a photo, change the look), suspend, restore. Jih matches the snapshot, sever's per-table counts and a row checksum are identical, and audit rows are kept.
  - Restore of an active centre gives 409; a fingerprint mismatch gives 409; a concurrent job gives 409; a tampered archive fails the job.
- Evidence: real-stack curl of export → poll → suspend jih → restore → poll → `completed`; a psql count comparison for sever before and after; reactivate.

**T6 (api-dev; after T3a, T4): staff-role reconciler and stale mirror.**
- Files: `src/platform/cron/staff-role-reconcile.task.ts`, `src/cron/staff-role-reconcile.ts` (`runTask`), `KeycloakAdminService.{listStaffRoleMembers, revokeStaffRole}`.
- Revoke `staff` when the account has no active membership that is activated or still within the invitation lifespan, and never for `platform_admin` holders.
- Stale mirror: `/me` sync on `ACCOUNT_CONFLICT` re-reads the holder via `getUser` outside the transaction, re-syncs it, and retries once (in `src/customer/me.*` and `src/identity/user-account.service.ts`; the route becomes `@ManualTenantTransaction()`).
- Tests: `test/platform/staff-role-reconcile.e2e-spec.ts`, `test/customer/me-conflict.e2e-spec.ts`.
- Evidence: `node dist/cron/staff-role-reconcile.js` on the real stack revokes the role of a deactivated `e2e-*` member (Keycloak role-mappings curl before and after).

**T7 (web-dev; after T3a, T3b): shell, list, create, suspend, re-invite.** Files as in §9, plus `cs` / `en` `translation.json`.
- Evidence: agent-browser at `http://platform.localhost:5173` with a real login as test-platform-admin and TOTP; the list shows 4 seeded centres with zapad "Pozastaveno"; create "Testovací centrum" and the invite arrives in Mailpit; suspend and reactivate a centre; `--mui-*` variables are asserted on the badges and buttons.

**T9 (web-dev; after T3b):** the suspended boot view (`web/src/centre/boot.ts`, `BootFallbackView.tsx`, i18n).
- Evidence: `http://zapad.localhost:5173` shows the view with the centre's name.

**T8 (web-dev; after T5, T7):** export / restore menu and `RestoreDialog`.
- Evidence: export jih, suspend, restore from the list, reach `completed`, reactivate.

**QE (phase end):**
- `e2e/web/specs/platform-centres.spec.ts`: login with TOTP, list and filters, create with the Mailpit invite, suspend/reactivate, non-platform user gets not-found.
- `e2e/web/specs/centre-suspended.spec.ts`.
- `e2e/web/specs/platform-snapshots.spec.ts`: export, restore, sever unchanged via the api counts.
- Each criterion is checked against PLT-1/2/3, XC-6 and `screen-platform-centres`.

## 11. ADR drafts (for `/wiki-sync`, append-only)

- **ADR-0030 — Platform console and access.** Own host `PLATFORM_HOST`. `Access.platformAdmin()` with `@CentreScope('none')`. Non-platform callers get 404; no OTP gets 403 `TWO_FACTOR_REQUIRED`. Routes are pinned to the platform host. Reserved slugs. Extends ADR-0016.
- **ADR-0031 — Platform database client.** `PLATFORM_DATABASE_URL` (login `bts_platform`). `PlatformDb.run` with `SET LOCAL ROLE bts_platform`. It does not nest with `TenantDb`; requests are steps. Only `src/platform` uses it (`platform-db-private`). Implements ADR-0010's "platform module only".
- **ADR-0032 — Keycloak writes for centre hosts.** The api appends per-host redirect / post-logout URIs to `bookthesport-web` on centre create and invite. `bookthesport-api-admin` is scoped with admin permissions v2 (users manage minus `platform_admin` holders, map-roles `staff` only, manage on `bookthesport-web` only). Clarifies ADR-0003 and ADR-0017 (adds revoke `staff`, see ADR-0035). Resolves the production blocker for the api's Keycloak client.
- **ADR-0033 — Suspended centre.** 503 `CENTRE_SUSPENDED` before authentication on every centre-scoped route except `@AvailableWhenSuspended()` (centre-context, public files). `CentreContextDto.suspended`; the web shows the suspended state in the centre's look. Data kept; 60 s cache residual across replicas.
- **ADR-0034 — Single-centre snapshots (XC-6).**
  - Catalog-driven export of the forced-RLS tables, the centre row, referenced accounts and document bytes, as gzip NDJSON with AES-256-GCM.
  - Stored in a snapshot store outside the document store, with platform-level job rows. Never downloadable (XC-20).
  - Restore only into a suspended or absent centre: an automatic `pre_restore` snapshot first, a schema fingerprint match, account remap by Keycloak subject, re-keying of serial PKs. Append-only logs are never deleted.
  - Retention 30 days.
  - Implements ERD Choice 19 and ADR-0007's rollback.
- **ADR-0035 — The `staff` realm role is reconciled.** A scheduled task revokes it when no active membership is activated or within the invitation lifespan; a resend re-grants it. Inviting an existing customer needs no consent: they still accept from their mailbox, and an unaccepted invite stops affecting their sign-in after the lifespan. Clarifies ADR-0017.

**Binding note for the customers card** (not an ADR yet):
- XC-20 is a `SupportGrant` issued by a centre admin to one platform admin, at most 72 h, revocable.
- Support-readable customer **read** routes declare it explicitly. The platform admin needs an active grant at the request's centre; mutations stay staff-only.
- Every read writes `PersonalDataAccess` with kind `support_view` and its `supportGrantId`.
- The card's XC-20 seed scenario (404 without a grant, allowed and logged with one, 404 after expiry) moves there, with a gap mockup for the grant screen.

## 12. Security test plan

- **Every platform route:**
  - no token: 401;
  - test-customer and test-centre-admin: 404 with the unknown-route body;
  - test-platform-admin without OTP: 403 `TWO_FACTOR_REQUIRED`;
  - valid token on a centre host: 404.
- **`CreateCentreDto` 400s:** an extra field (`status`, `id`); a bad slug; a reserved slug (`CENTRE_SLUG_RESERVED`); a domain under `localhost` or equal to `PLATFORM_HOST` (`CENTRE_DOMAIN_NOT_ALLOWED`); an unknown timezone; `USD`. Duplicates give 409.
- **Shape:** a DTO key-set assertion that no platform DTO carries profile, person or e-mail fields, `firstAdminEmail` excepted on input.
- **Isolation:** jih's export contains no row whose `centre_id` differs from jih; a restore leaves sever's checksums identical; `bts_app` cannot `SELECT` the snapshot tables (catalog).
- **Suspension:** the allowlist is pinned; the 503 comes before the 401.
- **Archives:** a tampered or other-key archive fails; there is no route that streams an archive.
- **Keycloak MSW handlers** assert the service-account bearer token and that only `bookthesport-web` is written.

## 13. Open questions

**This card closes:**
- Production redirect URIs per centre host (ADR-0032).
- Custom domains on the platform's own domain (validation in T3a).
- Suspended centre in the web (ADR-0033).
- The `staff` realm role never revoked (ADR-0035).
- The production blocker on the api's Keycloak client scope (ADR-0032; only partly, if the probe cannot deny on `platform_admin` users).
- The stale e-mail mirror conflict (T6).
- `Centre.updatedBy` (T1).

**Reassigned:** Lost authenticator goes to centre-administration.

**New:**
- Hosting for the snapshot store (object storage) and for the encryption key in the secret store.
- Deployment entry for the `staff-role-reconcile` cron (hosting).
- GDPR erasures done after a snapshot must be re-applied on restore. Owner: customer-data-gdpr.
- Slug or domain change after creation.
- A throttle on platform routes (they are scope `none`).

**Unchanged:** custom-domain TLS (hosting).

## 14. Risks

- **FGAP v2 expressiveness** (T4 probe). Fallback: keep the residual, but the scoping still lands.
- **Generic restore versus future guard triggers** (e.g. imported-history bookings are immutable). Binding for later cards: such triggers must allow the platform restore, via `current_user = 'bts_platform'` and the `app.platform_restore` setting. Add an invariant test once the first trigger exists.
- **Large centres.** A restore is one transaction (set `statement_timeout` for the job); chunking is deferred to XC-27 tooling.
- **In-process job runner.** Only correct with a single replica, the same constraint as ADR-0012. Interrupted jobs are marked `failed` at boot.
- **Two Prisma clients on one PGlite.** They share the adapter instance; T2 verifies concurrency.
- **Resolver cache** delays suspension by up to 60 s on other replicas.
- **Overlap with centre-look.** Sequencing per the precondition above.

## Card update for `/wiki-sync`

- XC-20 moves to the customers card (see §11), and its seed scenario goes with it.
- Mockup deviations as listed in §9.
- Seed: zapad suspended; jih's existing custom domain covers the custom-domain case.
- Add a link to the LOCKED plan doc once `/team-lead` writes it.

## Early task notes (T4)

Keycloak 26.4, dev realm. Built over the admin REST API on a throwaway container, exported with `partial-export`, pasted into `keycloak/realm-export.json`, then imported fresh twice (throwaway container, then the dev stack via `docker compose up -d --force-recreate keycloak`). The probe below ran against the re-imported dev stack (`localhost:8180`) with a `client_credentials` token of `bookthesport-api-admin`.

**What the realm now carries (FGAP v2):**
- `adminPermissionsEnabled: true`; the `admin-permissions` client is in the export with its `authorizationSettings`.
- Policies: `bookthesport-api-admin scoped-admin` (role policy on the client role `bookthesport-api-admin/scoped-admin`, positive) and `not bookthesport-api-admin scoped-admin` (same role, negative = deny). The role is held only by the service account; the account cannot map it (probed). See "Fix: user search returned nothing" below for why this is a role policy.
- Permissions:
  - `api-admin: users`: Users, all users, scopes `view`, `manage`, `map-roles`.
  - `api-admin: map role staff`: Roles, only `staff`, scope `map-role`.
  - `api-admin: client bookthesport-web`: Clients, only `bookthesport-web`, scopes `view`, `manage`.
  - `api-admin: never platform admins`: Users, user `test-platform-admin`, scopes `manage`, `map-roles`, `reset-password`, `impersonate`, `manage-group-membership`, deny policy.
- Service account realm-management roles: `query-users` and `query-clients` only. `manage-users` and `view-users` are gone. `query-clients` is needed for `GET /clients?clientId=bookthesport-web`: without it the list call answers 403, while `GET /clients/{id}` works through FGAP alone. The list then returns only the clients the account may view.
- FGAP resources point at internal ids, so the export now pins `id` on role `staff` (`370b06ec-…`) and client `bookthesport-web` (`2acc0c5b-…`). Users already had fixed ids.
- `bookthesport-web` also gets `http://platform.localhost:5173/*` and `http://platform.localhost:4173/*` in both redirect URIs and post-logout URIs.

**Probe (service-account token, re-imported dev realm; superseded by the post-fix probe below, which asserts results as well as status):**
```
    PASS  [MUST WORK] findUserByEmail test-reception@example.com -> 200
    PASS  [MUST WORK] createUser -> 201
    PASS  [MUST WORK] findUserByEmail new user -> 200
    PASS  [MUST WORK] getUser -> 200
    PASS  [MUST WORK] getCredentials (normal user) -> 200
    PASS  [MUST WORK] deleteCredential (normal user password) -> 204
    PASS  [MUST WORK] role-mappings/realm/available -> 200
    PASS  [MUST WORK] map staff -> 204
    PASS  [MUST WORK] role-mappings/realm/composite -> 200
    PASS  [MUST WORK] execute-actions-email (CONFIGURE_TOTP, UPDATE_PASSWORD) -> 204
    PASS  [MUST WORK] GET /clients?clientId=bookthesport-web (query-clients) -> 200
    PASS  [MUST WORK] GET client bookthesport-web -> 200
    PASS  [MUST WORK] PUT client bookthesport-web (unchanged rep) -> 204
    PASS  [MUST FAIL] available roles must not list platform_admin -> 403
    PASS  [MUST FAIL] map platform_admin to the new user -> 403
    PASS  [MUST FAIL] map platform_admin to test-customer -> 403
    PASS  [MUST FAIL] map realm-management/realm-admin to the new user -> 403
    PASS  [MUST FAIL] reset-password test-platform-admin -> 403
    PASS  [MUST WORK] GET credentials test-platform-admin (view: allowed by design, metadata only) -> 200
    PASS  [MUST FAIL] DELETE OTP credential test-platform-admin -> 403
    PASS  [MUST FAIL] PUT test-platform-admin (change e-mail) -> 403
    PASS  [MUST FAIL] execute-actions-email to test-platform-admin -> 403
    PASS  [MUST FAIL] DELETE test-platform-admin -> 403
    PASS  [MUST FAIL] GET client bookthesport-mobile -> 403
    PASS  [MUST FAIL] PUT client bookthesport-mobile -> 403
    PASS  [MUST FAIL] PUT client admin-permissions -> 403
    PASS  [MUST FAIL] PUT realm (disable adminPermissions) -> 403
```
State afterwards, read with the admin token: `test-platform-admin` still has `password,otp` and its own e-mail; `test-customer` has no `platform_admin`; `bookthesport-mobile` redirect URIs are unchanged. The only realm role `role-mappings/realm/available` returns to the service account is `staff`. The deny is load-bearing: with the deny permission removed, the same token gets 204 on `PUT /users/<test-platform-admin>`. With the deny in place it gets 403.

**End to end:** a snapshot api built from HEAD `8669e9b` ran on port 8147 against the re-imported realm. `POST /staff` with `Host: jih.localhost`, as `test-centre-admin` with password + TOTP, answered 201 with `invitationSentAt` set. Mailpit received the e-mail ("Aktualizujte svůj účet"), and the new user holds `staff`. `cd e2e && npm run verify` passes, 33 tests.

**Fix: user search returned nothing (after e193084).** QE found that the scoped account got `[]` from `GET /users?email=…&exact=true`, and 0 from `users/count`. `findUserByEmail` never found anyone, so inviting an existing account answered 503. The first probe checked only status codes (200 with an empty list counted as a pass); every search check now asserts the result.
- Cause: Keycloak builds the user-search filter by *partial evaluation* of the Users permissions, and partial evaluation ignores client policies. Single-resource checks (`GET /users/{id}`, the `PUT` on the client) did honour the client policy.
- Tried a user policy on the service-account user. Search then works, but every single-resource check answers 403 (`GET /users/{id}`, `POST /users`, `GET` on the web client). Not used.
- Adopted: a role policy on the client role `bookthesport-api-admin/scoped-admin`, assigned to the service account. It works for search and for single checks. The deny is the negative of the same policy. Dropping the deny permission still turns `PUT /users/<test-platform-admin>` from 403 into 204, so the deny is still what blocks it.
- `view-users` (realm-management) would also fix search, but it is a blanket realm role outside FGAP. Not used.
- Probe after the fix (service-account token, dev realm re-imported at `localhost:8180`):
```
    PASS  [MUST WORK] findUserByEmail test-reception@example.com -> 200 (1 item(s))
    PASS  [MUST WORK] findUserByEmail test-platform-admin@example.com (view kept) -> 200 (1 item(s))
    PASS  [MUST WORK] users/count > 0 -> 200 (8)
    PASS  [MUST WORK] createUser -> 201
    PASS  [MUST WORK] findUserByEmail new user -> 200 (1 item(s))
    PASS  [MUST WORK] getUser (new user) -> 200
    PASS  [MUST WORK] getUser test-customer -> 200
    PASS  [MUST WORK] findUserByEmail test-customer@example.com (existing account) -> 200 (1 item(s))
    PASS  [MUST WORK] getCredentials (normal user) -> 200 (1 item(s))
    PASS  [MUST WORK] deleteCredential (normal user password) -> 204
    PASS  [MUST WORK] role-mappings/realm/available -> 200 (1 item(s))
    PASS  [MUST WORK] map staff -> 204
    PASS  [MUST WORK] role-mappings/realm/composite -> 200 (4 item(s))
    PASS  [MUST WORK] execute-actions-email (CONFIGURE_TOTP, UPDATE_PASSWORD) -> 204
    PASS  [MUST WORK] GET /clients?clientId=bookthesport-web (query-clients) -> 200 (1 item(s))
    PASS  [MUST WORK] GET client bookthesport-web -> 200
    PASS  [MUST WORK] PUT client bookthesport-web (unchanged rep) -> 204
    PASS  [MUST FAIL] available roles must not list platform_admin -> 403
    PASS  [MUST FAIL] map platform_admin to the new user -> 403
    PASS  [MUST FAIL] map platform_admin to test-customer -> 403
    PASS  [MUST FAIL] map realm-management/realm-admin to the new user -> 403
    PASS  [MUST FAIL] map client role bookthesport-api-admin/scoped-admin to the new user -> 403
    PASS  [MUST FAIL] reset-password test-platform-admin -> 403
    PASS  [MUST WORK] GET credentials test-platform-admin (view: allowed by design, metadata only) -> 200 (2 item(s))
    PASS  [MUST FAIL] DELETE OTP credential test-platform-admin -> 403
    PASS  [MUST FAIL] PUT test-platform-admin (change e-mail) -> 403
    PASS  [MUST FAIL] execute-actions-email to test-platform-admin -> 403
    PASS  [MUST FAIL] DELETE test-platform-admin -> 403
    PASS  [MUST FAIL] GET client bookthesport-mobile -> 403
    PASS  [MUST FAIL] PUT client bookthesport-mobile -> 403
    PASS  [MUST FAIL] PUT client admin-permissions -> 403
    PASS  [MUST FAIL] PUT realm (disable adminPermissions) -> 403
```
- End to end on a snapshot stack built from HEAD `465fb6d` (api on port 8163, web on `127.0.0.31:5173` with `E2E_HOST_RESOLVER_RULES='MAP *localhost 127.0.0.31'`).
  - Inviting the existing account `test-customer@example.com` at jih as `test-centre-admin` (password + TOTP) answered 201 with `invitationSentAt` set, and Mailpit received the e-mail.
  - Afterwards I deactivated that membership and removed `staff` from test-customer again, to restore the seed state.
  - `E2E_BROWSER_CHANNEL=chrome npx playwright test web/specs/staff.spec.ts`: 7 passed, including "staff without an authenticator are denied at sign-in and pointed at the invitation".

**Residuals:**
- **The deny lists users, not a role.** FGAP v2 has no "users holding role X" resource, and a role policy only describes the caller, not the target user. So the deny lists platform admins one by one. Every new platform admin must be added to `api-admin: never platform admins` in the same step that grants the role. Until then, the api account can reset that admin's credentials, but still cannot grant `platform_admin`.
- **A group-based deny also works** (probed: a Groups `manage-members` deny on a group that holds the admin gives 403 on reset-password and OTP delete). It would turn the deny into "members of `platform-admins`" if `platform_admin` were granted only through that group. Not adopted: it changes how the role is granted and how holders are enumerated (T6 reads role members). This is an open question for `/wiki-sync`.
- **Platform admins stay visible.** `view` on all users is kept, so `findUserByEmail` still finds a platform admin, and credential *metadata* (`GET …/credentials`, types and ids, no secrets) stays readable. Nothing can be changed.
- Production: the same permissions apply. The secret comes from the secret store, and the per-user deny list is part of the platform-admin onboarding runbook.
- `.wiki/dev-environment.md` (to be reported to `/wiki-sync`): the api admin client is scoped by FGAP v2. To give it a new admin capability, edit the `admin-permissions` permissions, not the realm-management roles.
