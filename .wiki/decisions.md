# Decisions (ADRs)

Architecture decision records for BookTheSport. **Append-only**: an existing ADR is never edited — it is superseded by a new ADR that references the old one by ID. Entries land only via `/wiki-sync`.

ADR-0001–ADR-0012 (stack lock, base design, staff authorisation, tenant isolation, money ledger, XC-26 mechanics, import readiness, profile claims, centre from the request address, tenant transactions and roles, design values before first paint, rate limits) are in force and live verbatim in [decisions-archive.md](decisions-archive.md).

## ADR-0013 — `HOSTNAME` renamed to `HOST`

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** The api bind-address variable is `HOST` (deviation from the backend reference).
- **Why:** Git Bash and Linux shells export `HOSTNAME`, which overrode `.env` and bound the api to the machine's IPv6 address.

## ADR-0014 — Error envelope with stable codes

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Every error answers `ErrorDto { statusCode, code, message, details? }` (OpenAPI-documented); `code` is a closed enum that domain cards extend; `message` is English for developers and clients translate `code` via `t('errors.<CODE>')`. Prisma and other internal errors reach logs and Sentry by name and code only; 5xx bodies are always generic, except the health route's own 503 body.
- **Why:** NFR-7 needs error copy through `t()`; NFR-11 keeps personal data out of logs.

## ADR-0015 — The `e2e/` workspace

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `e2e/` is a workspace with the same gate scripts as the others (configs derived from the frontend reference, since no e2e reference exists). Its `test` script only lists the Playwright specs, so CI needs no running stack; `test:web` runs them against the real stack. Env knobs: `E2E_WEB_PORT`, `E2E_BROWSER_CHANNEL`, `E2E_HOST_RESOLVER_RULES`. CI runs one job per tool for it.
- **Why:** CLAUDE.md "Static analysis doctrine" pt 1 applies to `e2e/` once it has a `package.json`; real-stack runs need Keycloak and seeded data CI does not have.

## ADR-0016 — Declarative access with one global AccessGuard

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `AccessGuard` is the fourth global guard (after centre, throttling and JWT). Routes declare `@Public()`, `Access.signedIn()` or `Access.staff(minRole)`; anything undeclared is denied, and `api/test/auth/route-access-inventory.e2e-spec.ts` fails the build for it. Method-level metadata of either kind overrides class-level. A staff route reads `StaffMember` through `TenantDb.run` on every request: no active membership at this centre → 404 with the same body as an unknown route (XC-3); token without `otp` in `amr` → 403 TWO_FACTOR_REQUIRED; role too low → 403 FORBIDDEN. `Access.staff` needs a resolved centre.
- **Supersedes:** ADR-0001's placeholder roles (USER / TECH_ADMIN / PRODUCTS_ADMIN, now removed). Implements ADR-0003.
- **Why:** instant revocation, one decision point, and foreign-centre staff indistinguishable from nonexistent routes. Accepted residual: a known route still answers 401 and carries rate-limit headers where an unknown one does not.

## ADR-0017 — Staff two-factor sign-in and invitations through Keycloak

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** The realm role `staff` marks every account that must use 2FA (`platform_admin` is a composite of it). Custom flows `bts browser` and `bts direct grant` require OTP for `staff`; a staff user without OTP is denied ("finish setup from your invitation link") and can enrol only through the e-mailed action token. `bts reset credentials` resets the password only and asks staff for their existing OTP; authenticator changes (`CONFIGURE_TOTP`, `delete_credential`) require a fresh sign-in (`max_auth_age` 0); a password change signs out other sessions. The api re-checks `amr`. Staff are invited by the service-account client `bookthesport-api-admin` (find or create the user, delete untrusted credentials of an unverified account, grant only `staff`, send `execute-actions-email`); the setup link is built from the resolved centre, never from request headers. Keycloak's default blocking brute-force detector stays on: one of two exactly simultaneous sign-ins of one account fails and succeeds on retry, rather than letting parallel guessing undercount failures.
- **Clarifies:** ADR-0003 — Keycloak never receives centres, roles or grants; its only writes are user creation and the single marker role.
- **Why:** XC-15 enforced by the identity provider and verified by the api; a mailbox alone never yields a staff session.

## ADR-0018 — Platform identity rows written through a SECURITY DEFINER function

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `identity_user_account` is read-only for `bts_app`. `app_sync_user_account(subject, email, first, last)` (owner `bts_identity_writer`: NOLOGIN, no superuser, no BYPASSRLS, only SELECT/INSERT/UPDATE on that table; fixed search_path; EXECUTE only for bts_app and bts_platform) upserts it and writes only when something changed. `bts_identity_writer` is provisioned outside migrations like the other roles. Nothing authorises or claims by `identity_user_account.email`.
- **Why:** the tenant runtime role never gets general write access to platform tables (ADR-0010), and the staff list needs names without admin-API calls inside the request transaction.

## ADR-0019 — Sign-up in two steps; Keycloak sign-in pages in the base design

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Keycloak registers the shared login (names, e-mail, password, verified e-mail, reset). The centre profile with phone, language and the terms / privacy / marketing consents is created in the app on the first visit to each centre (`POST /me/profile`). The Keycloak pages use the FreeMarker theme `bookthesport` (parent `base`) with tokens and fonts generated from `web/src/app/tokens.ts`; they carry no centre branding until centre-look solves it.
- **Why:** consents and phone are per centre (AUTH-1, ERD Choice 17) and Keycloak cannot see the requesting centre; Keycloakify was rejected as disproportionate.

## ADR-0020 — Dev stack for sign-in

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Mailpit (SMTP 1025, UI 127.0.0.1:8025) receives Keycloak mail; test users have fixed Keycloak ids matched by the seed and seeded TOTP secrets (raw `bts-dev-totp-<user>`, codes from `npm run -s totp -- <user>` in `e2e/`); reusable OTP codes are allowed in the dev realm only; the realm re-imports with `docker compose up -d --force-recreate keycloak` without touching PostgreSQL.
- **Why:** real-identity verification (CLAUDE.md QA doctrine pt 3) for 2FA users and e-mail flows.

## ADR-0021 — Routes with manual tenant transactions

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `@ManualTenantTransaction()`: the centre resolves and the guards run, but no request transaction opens; each database step is its own `TenantDb.run(centreId, fn)`. Used for routes that call external services (staff invite and resend).
- **Extends:** ADR-0010 and the "Long work outside the request transaction" pattern.
- **Why:** no database connection is held during Keycloak calls.

## ADR-0022 — Paginated responses are named per resource

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** A paginated response schema is named after its resource (`StaffMemberPage`), not the reference implementation's shared `GetManyAndCount`.
- **Deviates from:** the backend reference implementation's `GetPaginatedDto`.
- **Why:** with one shared name, every new list silently overwrites the previous schema in `openapi.json` and breaks generated clients.

## ADR-0023 — Staff invitations reveal nothing across centres

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** An invite answers with the names the admin typed; the list shows a member's real name only after their first two-factor sign-in at this centre; admin-typed names are written only for a Keycloak user the invite created; an already set-up account still receives an (empty-action) invitation mail. Accepted residual: `STAFF_ACCOUNT_DISABLED` reveals that a disabled account exists.
- **Why:** an admin at one centre must not learn whether a person has an account or what name they registered elsewhere (GDPR).

## ADR-0024 — The centre palette is derived on the api

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** The api is the only implementation of colour contrast. A written accent or secondary colour must carry text at 4.5:1 with white or the hue ink (no darkening to black), else 400 `BRAND_COLOUR_UNREADABLE` with the nearest readable lightness suggested. Every mark and accent-coloured text uses a derived `accentInk` (≥ 4.5:1 on canvas and surface in both schemes); `accentStrong` and the dark steps are capped below white. The palette is computed on every read, served in centre-context, and the web only applies it. A stored colour that fails is read as its suggestion.
- **Extends:** ADR-0011.
- **Why:** one algorithm cannot drift; WCAG 1.4.11 marks and readable text hold for any centre colour.

## ADR-0025 — Documents and image uploads

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Files sit behind a `DocumentStore` port (filesystem driver in v1, `DOCUMENT_STORE_DIR`, absolute in stage/production; object storage decided with hosting). Uploads are re-encoded on the server: raster metadata stripped, SVG logos parsed with an allowlist (no text, filters, embedded images or external references → 400 `SVG_NOT_SUPPORTED` with a reason) and rasterised in a child process killed after 5 s. Public files are served at `/api/files/:id`, immutable, with `nosniff` and a sandbox CSP. `document` and `audit_log_entry` cannot be updated by either runtime role.
- **Why:** an uploaded file must never run code, leak location data, or exhaust memory or CPU shared by every centre.

## ADR-0026 — Curated font pairs

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Four SIL OFL pairs, self-hosted via `@fontsource-variable` (Manrope; Outfit/Inter; Sora/Source Sans 3; Fraunces/Inter), all with Czech and Slovak diacritics (tested from the woff2 cmaps). The key list is an api enum; the first render waits up to 1.2 s for the pair and never fails.
- **Why:** a centre's own feel without a second design system or third-party font hosts.

## ADR-0027 — The centre look on the Keycloak pages

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** A static theme script takes the centre origin from `redirect_uri` on validated login pages only (never on `error`), fetches the centre-context JSON, validates every value, and applies it only as CSS variables, a font-pair attribute and `textContent`; the page stays hidden for at most 1.5 s and never animates from the base design. `GET /centre-context` allows CORS for the Keycloak origin only.
- **Supersedes:** the "no centre branding" clause of ADR-0019. A scoped exception to ADR-0009's "no CORS".
- **Why:** one shared login realm that still looks like each centre, with no centre script on the auth domain.

## ADR-0028 — Audit log

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `AuditService.record` writes one `AuditLogEntry` in the same transaction as each configuration change, holding only the changed fields and the actor's account; nothing for a no-op. The table is append-only for both runtime roles; the actor becomes null when an account is deleted.
- **Implements:** ADR-0006.
- **Why:** XC-26 needs who changed what, and a log that can be edited proves nothing.

## ADR-0029 — Maps without third-party embeds

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** When a centre's map point changes, the api renders a static image from OSM tiles (config-only tile URL, identifying User-Agent, https in production, size and time limits, raster formats only) and stores it as a public Document with attribution; a failed render saves the details without a map. "Navigovat" links to Mapy.com.
- **Why:** visitors' browsers never contact a map provider, and no consent banner is needed for the public page.

## ADR-0030 — Platform console and access

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** The platform console lives on its own host, `PLATFORM_HOST`. Platform routes are `@CentreScope('none')` + `Access.platformAdmin()` and are pinned to that host (compared case-insensitively). A wrong host or a caller without `platform_admin` gets the unknown-route 404; a platform admin without `otp` gets 403 `TWO_FACTOR_REQUIRED`. The route inventory requires every `/platform` route to be `platformAdmin` and the reverse. A centre can never take a reserved slug (`src/platform/centres/reserved-slugs.ts`), nor a custom domain equal to or under a base domain, the platform host or the Keycloak hosts.
- **Relies on:** the ingress overwriting `X-Forwarded-Host`, and no global CORS in the api.
- **Extends:** ADR-0016.
- **Why:** a platform admin's token used on a centre origin must never reach platform APIs.

## ADR-0031 — Platform database client and steps

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `PLATFORM_DATABASE_URL` (login `bts_platform`, BYPASSRLS) backs a second Prisma client used only under `src/platform` (depcruise `platform-db-private`). `PlatformDb.run(fn, { isolationLevel?, maxWait?, timeout? })` and `TenantDb.run` refuse to nest in either direction; a platform request is a sequence of steps with Keycloak calls between them. Cron tasks boot `PlatformCronModule`, never `AppModule`, so lifecycle hooks of the api (e.g. the data-job sweep) never run in a cron process. Writes that must be serialised across replicas outside any transaction take a session-level advisory lock on their own connection (`src/prisma/session-lock.ts`).
- **Implements:** ADR-0010's "platform module only".
- **Why:** BYPASSRLS stays confined to one module, and no transaction is ever held across an external call.

## ADR-0032 — Keycloak writes for centre hosts

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** On centre create and on every admin invitation, the api adds the centre's hosts to `bookthesport-web`'s redirect and post-logout URIs. It only adds, under the session lock, re-reading after each write (at most 3 writes); `src/cron/web-hosts-ensure.ts` re-ensures every centre. `bookthesport-api-admin` is scoped with fine-grained admin permissions v2: users view/manage, map-role `staff` only, manage on `bookthesport-web` only, and a deny on each platform-admin user (listed one by one; part of platform-admin onboarding).
- **Clarifies:** ADR-0003 (still no authorisation sync) and ADR-0017.
- **Why:** per-centre hosts need registered redirects, and the api's admin client must not be able to touch platform admins or other clients.

## ADR-0033 — Suspended centre

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Every centre-scoped route of a suspended centre answers 503 `CENTRE_SUSPENDED` before rate limiting and authentication, except routes marked `@AvailableWhenSuspended()` (centre context and public files; the allowlist is pinned by a spec). `CentreContextDto.suspended` drives the web's suspended page in the centre's own look. Suspend and reactivate invalidate both resolver keys after commit; other replicas follow within 60 s. Reactivation is refused while a restore runs. Data is kept.
- **Why:** a suspended centre is visibly closed without losing data or leaking anything beyond its name and look.

## ADR-0034 — Single-centre snapshots (XC-6)

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** An export is a catalog-driven archive of the centre's forced-RLS tables, its `centre` row, the referenced accounts and its document bytes, as gzip NDJSON under AES-256-GCM, with a sealed first record (snapshot id, centre id, schema fingerprint, creation time) the unencrypted manifest must match. Archives live in a snapshot store outside the document store; no route ever returns one (XC-20). Restore runs only into a suspended or absent centre, after an automatic `pre_restore` snapshot, with a matching fingerprint; it locks the centre row, never deletes append-only tables, re-keys serial PKs, maps accounts by Keycloak subject without updating existing ones, and carries over consent records written after the snapshot. Exports and restores are audited. One data job per centre (advisory lock plus partial uniques); retention 30 days; an in-process runner marks interrupted jobs at api boot.
- **Implements:** ERD choice 19 and ADR-0007's rollback.
- **Why:** XC-6 and NFR-10 need one centre restorable without touching the others, and future tables must be covered without new code.

## ADR-0035 — The `staff` realm role is reconciled

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `src/cron/staff-role-reconcile.ts` grants `staff` to every account with a qualifying membership (active and activated, or invited within the lifespan) and revokes it from the rest; a membership written in the last 15 minutes only holds off a revoke. It never touches `platform_admin` holders or an inherited `staff`. Invite grants again after its membership commits; reactivating a qualifying member grants after commit. Candidates come from the database memberships, because the api's admin client cannot list role members. `src/identity/` reaches Keycloak only through the read-only `KeycloakUserReader` (depcruise `identity-reads-keycloak-users-only`), used to release an e-mail held by a stale account mirror.
- **Clarifies:** ADR-0017.
- **Why:** a deactivated member must not keep a role that changes their sign-in, and a reactivated one must get it back without a manual step.

## ADR-0036 — Catalogue changes: schedule versions, archive, immutable past

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Weekly hours are `OpeningSchedule` versions per scope (the centre, or one resource, which may follow the centre with `usesCentreHours`); the version in force on a day is the scope's latest `validFrom` on or before it. A version that started before the centre's today is immutable; today's is in force (editable, not deletable: 409 `OPENING_SCHEDULE_PAST`); a save from today on upserts that date's version, and an upcoming one is hard-deleted with its hours. Exceptions and closures are soft-deleted; an exception that ended before today and a closure that has ended are immutable (409 `OPENING_EXCEPTION_PAST` / `RESOURCE_CLOSURE_PAST`), and no edit moves an exception's end before today. Activities, resources and add-ons have no delete route: archive and restore are idempotent, an archived item gets no new courts or add-ons (409 `CATALOGUE_ITEM_ARCHIVED`), leaves the resolver and stays readable by id. A write audits only a change.
- **Implements:** ADR-0006 and ADR-0028 for RES; ERD Choice 30.
- **Why:** bookings store instants and reference no version, so the past stays true without copies; "in use" spans tables later cards add, and one archive rule never needs extending.

## ADR-0037 — Centre-local configuration, instant events

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Configuration is centre-local: days as `YYYY-MM-DD` (`@db.Date`), times of day as minutes 0–1440 (1440 = 24:00; no overnight range, past midnight is two days' ranges), seasons as MMDD (a start after the end wraps the year; start equal to end is refused, 400 `INVALID_SEASON`; 0229 reads as 0228 in a non-leap year). Events (closures now, bookings later) are `timestamptz` instants. Only `api/src/catalogue/availability/local-time.ts` converts, on `@date-fns/tz` (depcruise `local-time-only-in-catalogue`): a day is as long as it is, a spring-forward gap resolves to the transition instant, a fall-back time to the earlier offset, an unknown zone throws. The calendar-date check lives once in `api/src/common/validation/local-date.ts`; `IsLocalDate` adds the wire bound of years 2000–2100, an instant query parameter must name its offset, and date windows are bounded arithmetically before any list of days is built. The web sends and receives local dates and minutes and never builds an instant; it reads the centre's day and clock only through `Intl` in the centre timezone (`web/src/utils/localTime.ts`).
- **Implements:** NFR-8; ERD Choice 32.
- **Why:** "7:00" means local time whatever the offset, a closure crosses midnight and DST as entered, and one conversion point keeps DST bugs testable in one place.

## ADR-0038 — Closures never cancel; impact through the `CLOSURE_IMPACT` port (RES-7)

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Every closure create, update and delete calls `CLOSURE_IMPACT` (`api/src/catalogue/closures/closure-impact.port.ts`) in the closure's own transaction after the write; a port that throws rolls back the closure and its audit entry. `closureSaved(tx, closure, previous)` returns the total of affected bookings under the saved window (the answer's `affectedBookingCount`); an unchanged `PATCH` calls `countAffected` instead; `GET /resource-closures/impact` and the list (`countAffectedMany`, one call per page) are read-only totals, the edited closure's own bookings included. `ClosureImpactModule` (global) binds `NoBookingsClosureImpact` (zeros) until customer-booking swaps `useClass` in `closure-impact.module.ts` for its implementation, which injects only global providers and is imported there as its class file only. That implementation writes one `NotificationOutbox` row per newly affected booking (kind `resource_closure`, `dedupeKey` `resource_closure:<closureId>:<bookingId>`, ids-only payload) and never cancels, moves or re-statuses a booking. "Affected" is defined in the port file. The reception flag is derived from the overlap, never stored. The web shows the impact banner only when the count is above 0.
- **Implements:** RES-7; ERD Choice 35.
- **Why:** the closure ships before bookings exist without claiming flags or e-mails it cannot deliver, and the booking side binds later with no catalogue or web change and no module cycle.

## ADR-0039 — One availability resolver

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `AvailabilityService.resolve` is the only computation of open and bookable resource time. In the caller's tenant transaction it loads the resources, the schedule version in force on `from` per scope plus those starting inside the window, the exceptions and the closures, and hands them to the pure `resolveAvailability` (`availability.resolver.ts`: no Nest, Prisma or generated imports, depcruise `catalogue-resolver-pure`). Precedence per resource and day: outside the season nothing is open; then the resource's exception, the centre's exception, the resource's version (unless it follows the centre), the centre's version, else closed. Ranges become instants; closures overlapping the day are clipped to it and subtracted into `bookable`. Only a live resource serving a live activity takes part. For `audience=customer` (needs `activityId`) `bookable` starts at now, and days after today + `horizonDays` keep `open` and `inSeason` with an empty `bookable`; staff are never limited. A window is at most 31 days. Consumers subtract bookings themselves. Outside `src/catalogue` only `catalogue.module`, `availability.service`, `availability.types` and the closure-impact port and module are importable (depcruise `catalogue-public-surface`). Staff read it at `GET /catalogue/availability`; the public card uses `centreHours`, pricing `publicHolidays`.
- **Implements:** RES-2, RES-3, RES-4; XC-25 (camp sessions consume the same windows).
- **Why:** booking, the reception calendar and pricing must agree on when a court is open, and a pure function tests precedence and DST without a database.

## ADR-0040 — Per-centre catalogue write lock

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Every activity, resource, add-on, schedule, exception and closure write (archive, restore and delete included) first takes `CatalogueScope.lock()` (`api/src/catalogue/catalogue-scope.ts`), a transaction-scoped `pg_advisory_xact_lock` on `catalogue:<centreId>`. Reads take none. It replaces the design's `FOR UPDATE` on the involved activity rows.
- **Why:** the per-centre limits, the resource name rule (no other live resource sharing an activity may carry the name, case-insensitively, which no index can express), the archived-parent rules and a closure racing its court's archive are checked with no concurrent write in between; catalogue writes are rare admin actions, so one lock per centre costs nothing. The lock per activity, resource and add-on write path is asserted in `api/test/catalogue/catalogue-write-lock.e2e-spec.ts`; concurrency itself cannot be tested on PGlite (ADR-0010).

## ADR-0041 — Soft-deleted models are queried explicitly

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `SOFT_DELETE_MODELS` (`api/src/prisma/soft-delete.extension.ts`) is `OpeningException` and `ResourceClosure` for now (ERD Choice 7). Their rows are always queried directly with an explicit `deletedAt: null`, never through a relation `include`. A by-id write reads the active row first (404 otherwise), repeats `deletedAt: null` in its `update` / `softDelete` `where`, so the loser of a write/delete race gets P2025 → 404, and from then on uses the row's id rather than the path parameter (audit `entityId`, filters, port arguments). Configuration (activities, resources, add-ons) is archived, not soft-deleted.
- **Why:** the extension filters only top-level reads (`findMany`, `findFirst`, `findUnique`, `count`), never a nested `include` or an `update`, so an implicit read would resurrect deleted rows; an upper-case path UUID would otherwise audit a second spelling of the id.

## ADR-0042 — Constraint violations are mapped by the model written

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** A P2002 from a create, rename or restore of a model whose only other unique is `(centre_id, id)` is mapped by that model (`withNameRule` in `api/src/catalogue/catalogue-scope.ts` → `ACTIVITY_NAME_TAKEN` / `ADD_ON_NAME_TAKEN`), never by the column list: a `lower(name)` partial unique reports `["centre_id", "lower(name"]` on PGlite and `["centre_id"]` under `@prisma/adapter-pg`. A 23P01 arrives on both adapters as P2039 with the SQLSTATE in `meta.driverAdapterError.cause.originalCode` and the constraint only in the message; `rethrowOverlap` (`api/src/catalogue/opening-hours/overlap.ts`) maps it by the model written to `OPENING_EXCEPTION_OVERLAP` / `RESOURCE_CLOSURE_OVERLAP`, with the constraint name (`exclusionViolation`) only as a cross-check, so an empty name under a localised `lc_messages` still maps. Services pre-check in the same transaction; the constraint is the race backstop. Each mapping is proven on real PostgreSQL as well as PGlite.
- **Clarifies:** ADR-0014 and the "Unique violations" pattern.
- **Why:** an unmapped race answered 500, and a mapping that holds on one adapter only passes the PGlite suite and fails in production.
