# Decisions (ADRs)

Architecture decision records for BookTheSport. **Append-only**: an existing ADR is never edited — it is superseded by a new ADR that references the old one by ID. Entries land only via `/wiki-sync`.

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
