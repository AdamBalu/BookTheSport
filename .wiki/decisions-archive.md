# Decisions archive

ADR-0001–ADR-0012 (moved 2026-10-30) ADR-0013–ADR-0023 (moved 2026-10-30, pricing sync) ADR-0024–ADR-0031 (moved 2026-10-31, customers sync) and ADR-0032–ADR-0036 (moved 2026-10-31, reception calendar sync), verbatim from [decisions.md](decisions.md) to keep it under 300 lines. They are **in force** unless a later ADR supersedes them by id. Append-only like `decisions.md`; entries land only via `/wiki-sync`.

## ADR-0001 — Stack lock: agent-stack default stacks

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `api/`, `web/` and `mobile/` use the agent-stack default stacks, as scaffolded by `/setup-project`: NestJS 11 + Prisma 7 + PostgreSQL 17 + Keycloak 26 (realm `bookthesport`); React 19 + Vite 8 + MUI 9 + TanStack Query 5; Expo SDK 58 + React Native 0.88 + Paper 5. TypeScript ~6.0 everywhere. Gate tools: ESLint 10, knip 6, jscpd 5 (threshold 3), dependency-cruiser 18.
- **Supersedes:** the "Stack (decided)" section of `docs/materials/booking-system-handoff.md` (Spring Boot 3 + Next.js). Owner decision, 2026-10-29.
- **Why:** every agent-stack agent, reference blueprint, `/generate-erd` sync mode and the OpenAPI → Orval client pipeline assume the defaults. The handoff's binding rules carry over unchanged and are implemented in this stack: PostgreSQL row-level security per `centre_id`, the exclusion constraint against double bookings, ledger-based balances, prices computed only on the server, per-centre look applied as CSS variables without a flash of the wrong design.
- **Deviations from the reference implementations:**
  - Sample modules are named `demo` (`DemoItem`, `/demo/items`) instead of `products`; deletable.
  - Placeholder roles `USER`, `TECH_ADMIN`, `PRODUCTS_ADMIN` remain until the first feature that defines the BookTheSport role model.
  - CI (`.github/workflows/ci.yml`) runs one matrix job per tool per workspace.
  - Keycloak runs `start-dev` with its embedded database; two public PKCE clients, `bookthesport-web` and `bookthesport-mobile` (`keycloak/realm-export.json`).
  - web: `useRoles` narrows roles with a type guard because typescript-eslint flags the reference's cast (`no-unsafe-enum-assignment`).
  - mobile: Expo SDK 58 instead of the validated 57, which brings Jest 30, `@react-native/jest-preset`, the expo-router route root pinned to `./app` in `mobile/app.config.ts` (SDK 58 otherwise picks `src/app/`), the MMKV v4 API, and the async query persister (the sync one is deprecated). knip `ignoreBinaries: ["maestro"]` (external CLI) and an eslint ignore for the generated `expo-env.d.ts`, each with its reason inline.
  - Dependency overrides within current majors to clear audited advisories (`api/package.json`, `mobile/package.json`, commit 86d9771). The remaining findings need a major bump inside expo, eas-cli or jest tooling, or have no fixed release (`deepmerge`); all of them are dev/build tooling, not shipped code.

## ADR-0002 — One base design, no skin families in version 1

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Version 1 ships one base design built on the owner's own design language. The skin families in the handoff (Clean, Sport, Handmade, Premium) are not built now. A centre's own look in version 1 is its logo and brand colours, possibly a font pair from a curated list, applied as values on top of the base design.
- **Supersedes:** the "Each centre its own look" skin-family requirement in `docs/materials/booking-system-handoff.md`, for version 1.
- **Why:** one genuinely great base design brings more value than several themes; building skins now would cost time without customer value.
- **Binding:** components read only named design values (CSS variables / theme tokens), never hardcoded colours, fonts or radii, so skins remain a cheap later addition.

## ADR-0003 — Staff authorisation lives in the api database

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Keycloak holds identity, passwords, 2FA and two realm roles only (`staff`, `platform_admin`). A staff member's centres, role per centre and the Refund / Export grants are rows in `identity_staff_member` (`StaffMember` in `docs/erd.md`), read by the api on every request. One customer identity spans centres, with one `CustomerProfile` per centre.
- **Supersedes:** the spec §6 recommendation to carry centre memberships and roles as token claims (open question "Keycloak tenant model").
- **Why:** revoking a role takes effect at once instead of at token expiry, one person can hold different roles at different centres, and no Keycloak admin-API sync is needed.

## ADR-0004 — Tenant isolation: forced RLS plus composite tenant foreign keys

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Every tenant table has `ENABLE` + `FORCE ROW LEVEL SECURITY` with the policy `centre_id = current_setting('app.centre_id')::uuid`; the api connects as a non-owner role and sets `SET LOCAL app.centre_id` per transaction. Every tenant-to-tenant reference is a composite FK `(centre_id, x_id) → (centre_id, id)`, backed by `@@unique([centreId, id])` on every tenant model. Only the platform module uses a BYPASSRLS role. All of it lands in the first migrations.
- **Why:** PostgreSQL FK checks bypass RLS, so a plain FK can silently link rows of two centres; the composite key makes that impossible. Consequence: optional composite FKs cannot use `SetNull`, so they use `Restrict`.

## ADR-0005 — Money: double-entry ledger, every sale an Order

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** All money and use balances are double-entry `LedgerEntry` rows (per customer credit, order, voucher, pass and provider, plus centre system accounts); a deferred trigger keeps every transaction at zero sum, and postings use an optimistic `version` check. Every sale is an `Order` with immutable lines (the PRC-7 price snapshot) and due parts; a debt (BKG-13) is a due part past its due time. Balances are queries or views, never stored columns.
- **Why:** combined payments (benefit card + credit + card), receivables, refunds, fee waivers and imported opening balances all reconcile through one mechanism, and instalments (XC-25) need no new structure.

## ADR-0006 — Configuration changes never rewrite the past (XC-26 mechanics)

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** What a customer holds either copies its terms (pass allowances, membership horizon, group `validUntil`) or references an immutable version. A `PriceList` or `CancellationPolicy` that has been used is never edited: an edit inserts a superseding row with its children from an effective date and closes the predecessor. Configuration in use is archived (`archivedAt`, FK `Restrict`), never deleted. Live centre settings are plain current values, with old and new values in the audit log.
- **Why:** covers every case spec XC-26 names with less machinery than generic temporal versioning on every table.

## ADR-0007 — Built for import from other systems (XC-27)

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:**
  - One generic `ExternalRef` table maps (source, entity type, external id) to our row, so an import re-run upserts instead of duplicating, and merged duplicates keep all their old ids.
  - Credit, voucher, debt and pass-use balances arrive as one `opening_balance` entry per account at cutover, against a per-centre `migration_equity` account; the source statement is kept read-only in the batch report.
  - Past bookings are stored with `origin = imported_history`: immutable and outside the double-booking constraint. Imported future bookings are fully constrained.
  - Consents are an append-only `ConsentRecord` log with source and original date; imported prices, courts and activities land as drafts; billing numbering continues from a `startNumber`.
  - Source files load into an `import_staging` schema outside the ERD; a dry-run report precedes every commit; a bad import is undone by restoring the per-centre snapshot taken just before commit (XC-6).
- **Why:** owner: migrating centres in is "extremely important". Designing it into the first schema avoids a later refactor of every table.

## ADR-0008 — Profiles are claimed automatically only by a verified e-mail

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** A walk-in or imported profile is linked to a new account automatically only when the sign-up e-mail matches and Keycloak reports it verified. A phone-number match only offers the claim; reception confirms it at the desk. Spec AUTH-5 is updated accordingly.
- **Why:** phone numbers are not verified before SMS (P4); automatic claim by phone would let anyone take over a profile with its credit and passes.

## ADR-0009 — The centre is resolved from the request address; the api is same-origin

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** The api is served under `/api` on every centre host (ingress in production, the Vite proxy with the Host header kept in dev; no CORS). It resolves the centre, in order, from the path prefix `/c/<slug>` (only when `CENTRE_PATH_PREFIX_ENABLED`, allowed only for ENV development/test/local), a single label under the longest matching `CENTRE_BASE_DOMAINS` entry, then `centre.custom_domain`. `X-Forwarded-*` is trusted only per `TRUST_PROXY` (a hop count or proxy list, never `true`; required in stage and production), and the ingress must overwrite, not append, `X-Forwarded-Host` / `X-Forwarded-For`. Dev serves the web on `<slug>.localhost`, with explicit Keycloak redirect URIs per seeded centre.
- **Why:** XC-4 with no centre header to forge or forget; Keycloak has no host wildcards in redirect URIs; same-origin removes CORS.
- **Consequence:** each production centre host needs its redirect URI registered; resolutions are cached for 60 s (`CentreResolver.invalidate` exists for the platform card).

## ADR-0010 — One tenant transaction per request; database roles

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** Every centre-scoped request runs in one interactive transaction opened by a global interceptor, with `SET LOCAL ROLE bts_app` and `set_config('app.centre_id', …, true)`, reads included (deviates from the reference rule "no transaction on reads"). Guards and jobs use `TenantDb.run(centreId, fn)`, which refuses to nest. `bts_app` is the runtime login (data read/write, read-only on platform tables, no CREATE on `public`); `bts_platform` has BYPASSRLS for the platform module only; migrations and the seed run as the owner via `MIGRATION_DATABASE_URL`. Every tenant table calls `app_enable_tenant_rls()` in its creating migration; `api/test/tenancy/tenancy-invariants.e2e-spec.ts` enforces RLS shape, `(centre_id, id)` uniqueness, composite FKs and platform-table grants from the catalog. Streams or long external calls must not run inside the request transaction.
- **Why:** implements ADR-0004; the forced role per transaction keeps tests under the PGlite superuser honest and makes owner credentials in the runtime fail closed. XC-7 concurrency is provable only on real PostgreSQL (PGlite has one connection).

## ADR-0011 — Centre design values before first paint (ARC-4)

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `web/index.html` loads `/api/centre-context.js` synchronously after `/env.js`; the api serialises `CentreContextDto` as escaped JSON into `window.__CENTRE_CONTEXT__` (`Cache-Control: private, no-cache`, `Vary: Host, X-Forwarded-Host`). The SPA validates it with the generated zod schema and builds the MUI theme (`cssVariables`) and i18n synchronously before the first render. `null` = no centre at this address; `undefined` = load failure; invalid = error. Brand colours are `#RRGGBB` (DB CHECK + OpenAPI pattern); the web falls back to the base design on anything else.
- **Why:** an SPA with no server rendering; the script carries data only, so XC-19 (no centre JavaScript) holds.

## ADR-0012 — Per-centre rate limits (XC-5)

- **Date:** 2026-10-29
- **Status:** Accepted
- **Decision:** `@nestjs/throttler` with a per centre+IP limiter (600/min) and a per-centre total (6000/min), plus a per-IP limiter on unknown-centre lookups (60/min) that blocks before the database is queried. Env-configured, applied before authentication, health exempt; 429 `RATE_LIMITED` with a standard `Retry-After`. In-memory storage while the api runs as one replica; a shared store is mandatory with a second replica.
- **Why:** the smallest correct noisy-neighbour guard within the Nest ecosystem.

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
