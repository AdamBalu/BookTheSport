## platform-foundation: design (software-architect)

I wrote no files. I did run one probe in the scratchpad against the installed PGlite 0.5.13, which reports PostgreSQL 18.6. These all work there: `CREATE ROLE … BYPASSRLS`, `SET ROLE` and `SET LOCAL ROLE`, `ENABLE`/`FORCE ROW LEVEL SECURITY` with a `current_setting` policy (0 rows without the setting, 1 row with it, `WITH CHECK` rejects a write for another centre), a BYPASSRLS role seeing every row, and `btree_gist` (from `@electric-sql/pglite/dist/contrib/btree_gist`) with an `EXCLUDE USING gist` constraint that rejects overlaps.

Two limits apply:
- PGlite has one connection, so **real concurrency (two parallel inserts) can only be proven on real PostgreSQL.**
- The PGlite session runs as superuser. RLS is therefore only exercised inside transactions that run `SET LOCAL ROLE bts_app` (see ADR-0010).

---

### (a) Scope

**In scope**
1. **Database roles and RLS.**
   - `bts_app` is the runtime login: no BYPASSRLS, data read/write only.
   - `bts_platform` has BYPASSRLS. The role is provisioned now; its Prisma client is wired by platform-administration.
   - Migrations and seed run as the owner through a separate `MIGRATION_DATABASE_URL`.
   - SQL helpers `app_current_centre_id()` and `app_enable_tenant_rls(regclass)`.
   - `btree_gist` is enabled in the first migration (ARC-5).
2. **Centre resolution (XC-4).** In order: the dev/test path prefix `/c/<slug>` (env-gated, api only), then `<slug>.<base domain>`, then `customDomain`. Results are cached for 60 s. `CentreGuard` checks the result per route.
3. **Tenant transaction per request.** A global interceptor opens one interactive transaction per centre-scoped request and runs `SET LOCAL ROLE bts_app` plus `set_config('app.centre_id', $1, true)`. `TenantDb.run(centreId, fn)` gives the same thing to guards, jobs and the seed.
4. **Entities `Centre` and `CentreSite`**, plus the enums `CentreStatus`, `Currency`, `Language`. CentreSite lands with the brand colours only.
5. **Endpoints** `GET /centre-context` (JSON, part of the contract) and `GET /centre-context.js` (the pre-paint boot script, ARC-4).
6. **Cross-cutting api work:**
   - Error envelope with stable `code` values.
   - Per-centre rate limits (XC-5).
   - Logs without personal data (NFR-11): route template instead of the URL, query keys only, centreId included, Sentry `beforeSend` scrub, body logging forbidden in stage/prod.
   - `HOSTNAME` renamed to `HOST`.
   - dependency-cruiser boundary rules.
   - Catalog-driven tenancy tests that enforce ADR-0004 on every future table.
7. **web:**
   - Tokens taken verbatim from `docs/design-language.md` §7.
   - MUI theme with `cssVariables` and light/dark colour schemes, Manrope self-hosted.
   - Motion primitives and the loader rule (300 ms delay, 400 ms minimum).
   - i18n in cs and en.
   - Centre bootstrap without a flash of the wrong design.
   - Shared `AppSelect` (popover on desktop, bottom sheet on phones), `AvailabilityDatePicker` and `DateRangeCalendar` on the free MUI DateCalendar (ARC-6).
   - A DEV-only component showcase route.
8. **Dev stack:** a Postgres init script creates the roles; the realm gets redirect URIs for `<slug>.localhost`; the Vite `/api` proxy keeps the Host header.
9. **Idempotent seed:** centres `jih`, `sever` and `skript` (the XSS-name centre) with two distinct brandings.

**Out of scope (moved, with reasons)**
- **XC-7 exclusion constraint, its concurrency seed and the DST seed** → customer-booking. The constraint needs `booking`, which needs Resource, Activity, Order and CustomerProfile. The foundation only enables `btree_gist` and proves it under PGlite. The 23P01 → 409 `BOOKING_OVERLAP` mapping lands with the first code that can raise it.
- **Ledger core** (LedgerAccount/Transaction/Entry, deferred zero-sum trigger, version check) and its 630 CZK seed → the first card that creates `Order` (expected customer-booking), per ADR-0005. Reason: knip treats unused class members as errors, and a ledger with no caller would be dead code.
- **AuditLogEntry and the audit writer** → the first card that writes configuration (centre-look `PUT /admin/look`). Pattern for that card: `AuditService.record(tx, { entityType, entityId, oldValues, newValues })` in the same transaction, actor from CLS, values from a mapper's whitelisted snapshot.
- **NotificationOutbox** → notifications. **Per-centre encrypted secrets** → payments. Suggested shape: AES-256-GCM with a key id, keyring from env.
- **Per-record foreign-centre 404 (XC-3)** → resources-opening-hours, the first by-id tenant read. Mechanism: the app filter plus RLS lead to `P2025`, which answers 404. The shared `expectForeignCentre404` helper lands there.
- **Demo module and placeholder roles stay**, and are removed by accounts-sign-in, as ADR-0001 already says. They are the only authenticated route, so they serve as the JWT + tenancy pipeline proof. Removing them now would leave `Role` and `RolesGuard` with no consumer (knip).
- **Not in this card:** CentreSite logo, font pair, terms and public details (centre-look); XC-6 export/restore and PLT-1 (platform-administration); 2FA (accounts-sign-in); mobile (P7).

---

### (b) API contract

| Route | Auth | Centre | Responses |
|---|---|---|---|
| `GET /centre-context` | `@Public()`: Guests see centre pages (permission matrix), no personal data | required | 200 `CentreContextDto`; 404 `CENTRE_NOT_FOUND`; 429 `RATE_LIMITED` |
| `GET /centre-context.js` | `@Public()`, `@ApiExcludeEndpoint()` | optional | 200 `application/javascript`, body `window.__CENTRE_CONTEXT__=<json>;` (`null` when no centre resolves), `Cache-Control: no-cache`, ETag, `X-Content-Type-Options: nosniff` |
| `GET /health` | `@Public()` | none | 200; never throttled |
| `/demo/items*` (existing) | `@Roles(PRODUCTS_ADMIN)` unchanged | required | unchanged; removed by accounts-sign-in |

```ts
CentreContextDto {
  id: string               // uuid
  slug: string
  name: string             // raw text, clients render it as text only (XC-19)
  status: 'active' | 'suspended'
  currency: 'CZK' | 'EUR'
  defaultLanguage: 'cs' | 'en'
  timezone: string         // IANA
  brand: CentreBrandDto | null   // null = base design
}
CentreBrandDto { accent: string; secondary: string; tertiary: string | null }   // '#RRGGBB'
ErrorDto { statusCode: number; code: ErrorCode; message: string; details?: string[] }
ErrorCode = NOT_FOUND | CENTRE_NOT_FOUND | CONFLICT | VALIDATION_FAILED | UNAUTHORIZED | FORBIDDEN | RATE_LIMITED | INTERNAL
```

**Contract rules**
- `message` is English and never shown to users; the web maps `code` to `t('errors.<CODE>')`.
- `P2025` → 404 `NOT_FOUND`; `P2002` → 409 `CONFLICT`. Version conflicts are rethrown as `ConflictException` at the call site.
- The `.js` body is `JSON.stringify` with `<`, `>`, `&`, U+2028 and U+2029 escaped as `\uXXXX`.

**Centre scope.** Every route needs a resolved centre unless it carries `@CentreScope('optional' | 'none')`.

**Global guard order** (one ordered list in `AuthModule`): `CentreGuard` → `CentreThrottlerGuard` → `JwtAuthGuard` → `RolesGuard`. An unknown centre therefore answers 404 before any 401.

**Resolution** (`CentreResolver`):
1. If `CENTRE_PATH_PREFIX_ENABLED`, `^/c/([a-z0-9-]{1,63})(/|$)` is stripped from `req.url` by a plain Express middleware registered in `configureApp`, before Nest routing.
2. Otherwise `req.hostname`, lowercased (it honours `X-Forwarded-Host` when `TRUST_PROXY` is set), is checked as a single label under one of `CENTRE_BASE_DOMAINS`.
3. Otherwise it is looked up as `centre.custom_domain`.
4. Otherwise there is no centre.

A slug that fails the format check never reaches the database.

**Client impact.** `npm run openapi:dump`, commit `api/openapi.json`, then `npm run generate-api` in web. The OpenAPI paths have no prefix. The existing committed spec serves as the card's "`GET /openapi.json`"; no new endpoint is added.

---

### (c) Schema delta

**`api/prisma/schema.prisma`** (DemoItem stays):

```prisma
enum CentreStatus { active suspended  @@map("centre_status") }
enum Currency     { CZK EUR           @@map("currency") }
enum Language     { cs en             @@map("language") }

model Centre {            // platform-level, no RLS
  id              String       @id @default(uuid(7)) @db.Uuid
  slug            String       @unique
  customDomain    String?      @unique @map("custom_domain")
  name            String
  status          CentreStatus @default(active)
  currency        Currency
  defaultLanguage Language     @map("default_language")
  timezone        String       @default("Europe/Prague")
  site            CentreSite?
  // audit block verbatim (createdAt / updatedAt / deletedAt)
  @@map("centre")
}
model CentreSite {        // tenant-scoped
  id             String  @id @default(uuid(7)) @db.Uuid
  centreId       String  @unique @map("centre_id") @db.Uuid
  accentColor    String  @map("accent_color")
  secondaryColor String  @map("secondary_color")
  tertiaryColor  String? @map("tertiary_color")
  centre Centre @relation(fields: [centreId], references: [id], onDelete: Restrict)
  // audit block verbatim; updatedBy arrives with centre-look's write path
  @@unique([centreId, id])
  @@map("centre_site")
}
```

**Migration** `api/prisma/migrations/<ts>_tenancy_foundation/migration.sql`: generated with `--create-only`, then this block appended:

```sql
-- agent-stack:hand-sql (ADR-0010): not expressible in schema.prisma
CREATE EXTENSION IF NOT EXISTS btree_gist;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='bts_app')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='bts_platform') THEN
    RAISE EXCEPTION 'roles bts_app and bts_platform must be provisioned first (.wiki/dev-environment.md)';
  END IF; END $$;
GRANT USAGE ON SCHEMA public TO bts_app, bts_platform;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bts_app, bts_platform;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO bts_app, bts_platform;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO bts_app, bts_platform;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO bts_app, bts_platform;
REVOKE INSERT, UPDATE, DELETE ON centre FROM bts_app;            -- platform-level: tenant role reads only
DO $$ BEGIN IF to_regclass('_prisma_migrations') IS NOT NULL THEN
  REVOKE ALL ON _prisma_migrations FROM bts_app, bts_platform; END IF; END $$;   -- absent under PGlite
CREATE FUNCTION app_current_centre_id() RETURNS uuid LANGUAGE sql STABLE
  AS $$ SELECT nullif(current_setting('app.centre_id', true), '')::uuid $$;      -- '' after a reset must not throw
CREATE FUNCTION app_enable_tenant_rls(tbl regclass) RETURNS void LANGUAGE plpgsql AS $$ BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('CREATE POLICY tenant_isolation ON %s USING (centre_id = (SELECT app_current_centre_id())) WITH CHECK (centre_id = (SELECT app_current_centre_id()))', tbl);
END $$;
SELECT app_enable_tenant_rls('centre_site');
ALTER TABLE centre ADD CONSTRAINT centre_slug_format CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$');
ALTER TABLE centre ADD CONSTRAINT centre_custom_domain_lower CHECK (custom_domain = lower(custom_domain));
ALTER TABLE centre_site ADD CONSTRAINT centre_site_colours_hex CHECK (
  accent_color ~ '^#[0-9A-F]{6}$' AND secondary_color ~ '^#[0-9A-F]{6}$'
  AND (tertiary_color IS NULL OR tertiary_color ~ '^#[0-9A-F]{6}$'));        -- XC-19: no CSS/JS injection via colours
```

Convention for every later tenant table: in the same migration, `SELECT app_enable_tenant_rls('<table>');` plus `@@unique([centreId, id])`, and composite FKs `(centre_id, x_id) → (centre_id, id)`.

**ERD delta.** No diagram, Entities or Enums change: Centre, CentreSite and the three enums are already approved. CentreSite's `logoDocumentId`, `fontPairKey` and `termsVersion` stay approved and pending until centre-look lands them. `api-dev` updates only `Last updated: <date> — platform-foundation: Centre, CentreSite (brand colours) implemented`.

---

### (d) Tasks (at most 2 agents in parallel: T1 ∥ T3, then T2 ∥ T3, then T4)

**T1 — api-dev: database roles, tenancy schema, harness, seed** (no dependencies)

Files:
- `docker-compose.yml`: mount `./docker/postgres/init` on `/docker-entrypoint-initdb.d:ro`.
- `docker/postgres/init/01-roles.sql`: `CREATE ROLE bts_app LOGIN PASSWORD 'bts_app'; CREATE ROLE bts_platform LOGIN BYPASSRLS PASSWORD 'bts_platform';` (dev only, password = username).
- `keycloak/realm-export.json`: add `http://{jih,sever,skript}.localhost:{5173,4173}/*` to the `bookthesport-web` redirectUris.
- `api/prisma/schema.prisma` and the migration from (c).
- `api/prisma.config.ts`: datasource from `MIGRATION_DATABASE_URL`.
- `api/.example.env`:
  - `DATABASE_URL=postgresql://bts_app:bts_app@localhost:5432/bookthesport`
  - `MIGRATION_DATABASE_URL=postgresql://bookthesport:bookthesport@localhost:5432/bookthesport`
- `api/test/pglite-db.ts`: `new PGlite({ extensions: { btree_gist } })`, and `CREATE ROLE bts_app NOLOGIN; CREATE ROLE bts_platform NOLOGIN BYPASSRLS;` before the migrations.
- `api/prisma/seed/centres.seed.ts`:
  - Exports `seedCentres(client)`; upserts by fixed ids; tenant rows go in a transaction with `set_config('app.centre_id', …, true)`.
  - Refuses to run when `ENV=production`.
  - Rows:
    - jih: id `a1b2c3d4-0000-4000-8000-000000000001`, "Sportcentrum Jih", CZK, cs, Europe/Prague, customDomain `sportcentrum-jih.test`, accent `#0F7C6E`, secondary `#14202B`.
    - sever: id `…0002`, "Sportcentrum Sever", EUR, en, Europe/Bratislava, accent `#1D4ED8`, secondary `#0E141A`.
    - skript: id `…0003`, `Sportcentrum <script>alert(1)</script>`, CZK, cs, accent `#6D28D9`.
- `api/prisma/seed/index.ts` and an `api/package.json` script `"seed"` (ts-node with dotenv, like `openapi:dump`).
- `api/knip.json`: add `prisma/seed/**/*.ts` to project and the index to entry.
- `api/.dependency-cruiser.cjs`: orphan exception `^prisma/seed/index\.ts$`.
- `api/tsconfig*.json`: include `prisma/seed`.
- `api/test/tenancy/tenancy-invariants.e2e-spec.ts`, through `createTestApp()` and `PRISMA_CLIENT` `$queryRaw` on pg_catalog. It asserts:
  1. Every public table with `centre_id` has relrowsecurity, relforcerowsecurity and a `tenant_isolation` policy.
  2. Every such table has a unique index on `(centre_id, id)`.
  3. Every FK between two tables that both have `centre_id` includes `centre_id` in its key.
  4. `bts_app` has no INSERT, UPDATE or DELETE on `centre`.
  5. `btree_gist` is installed.
  6. RLS behaviour: in a transaction with `SET LOCAL ROLE bts_app`, `centre_site` returns 0 rows without the setting, exactly the jih row with jih set, and a sever row inserted under jih fails `WITH CHECK`.
- `docs/erd.md`: Last updated.

Acceptance: `npm run verify` is green; the seed run twice leaves identical counts.

Real-runtime check:
1. `docker compose down -v && docker compose up -d`, then `npm run migrations:run`, then `npm run seed` twice.
2. Run `docker compose exec postgres psql -U bts_app -d bookthesport` and check:
   - `select count(*) from centre_site` → 0.
   - `begin; select set_config('app.centre_id','a1b2c3d4-0000-4000-8000-000000000001',true); select count(*) from centre_site; commit;` → 1.
   - Inside the same jih transaction, inserting or updating a row with sever's `centre_id` → "violates row-level security policy".
   - `insert into centre …` → permission denied.

This infrastructure task has no HTTP surface; the psql transcript is its evidence.

**T2 — api-dev: tenancy pipeline, centre-context and cross-cutting** (depends on T1)

Files:
- `api/src/app.setup.ts`: `configureApp(app)` sets `trust proxy`, the path-prefix middleware and the ValidationPipe. Used by `src/main.ts` and by `test/create-app.ts`, which also gains an optional `{ rateLimits }` override of the `RATE_LIMIT_OPTIONS` provider.
- `api/src/tenancy/`: `tenancy.module.ts`, `centre-path-prefix.middleware.ts`, `centre-resolver.service.ts`, `centre.guard.ts`, `centre-scope.decorator.ts`, `tenant-transaction.interceptor.ts` (`txHost.withTransaction` + `lastValueFrom(next.handle())`), `tenant-db.service.ts`, `centre-context.store.ts` (typed CLS key `centre: { id, slug, timezone, currency }`).
- `api/src/centre/`: `config.ts` (`CENTRE_CONTEXT_TAG`), `centre-context.controller.ts`, `.service.ts`, `.dto.ts`, `.mapper.ts`, `.enum.ts`.
- `api/src/throttling/throttling.module.ts` and `centre-throttler.guard.ts` (`@nestjs/throttler`):
  - `client` limiter keyed by `centreId:ip`, `RATE_LIMIT_CLIENT_PER_MINUTE`, default 600.
  - `centre` limiter keyed by `centreId`, `RATE_LIMIT_CENTRE_PER_MINUTE`, default 6000.
  - A 429 carries `RATE_LIMITED`.
- `api/src/common/dto/error.dto.ts`, `api/src/common/exceptions/app.exception.ts`, `api/src/common/filters/all-exceptions.filter.ts` (envelope).
- `api/src/auth/auth.module.ts`: guard order.
- `api/src/health/health.controller.ts`: `@CentreScope('none')`, `@SkipThrottle()`.
- `api/src/logging/logging.interceptor.ts`: `route: req.route?.path`, `queryKeys`, `centreId`; no `originalUrl` or query values.
- `api/src/main.ts`: Sentry `beforeSend` drops `request.query_string`, `request.data` and `user`.
- `api/src/config/schema.ts` and `app-config.service.ts`:
  - `HOST` replaces `HOSTNAME`.
  - `CENTRE_BASE_DOMAINS` (required, comma list).
  - `CENTRE_PATH_PREFIX_ENABLED` (default false, must be false when `ENV=production`).
  - `TRUST_PROXY` (default false).
  - The `RATE_LIMIT_*` values.
  - `LOG_BODY_ENABLED` must be false when ENV is production or stage.
- `api/src/app.module.ts`: modules wired; transaction adapter `defaultTxOptions: { timeout: 10_000, maxWait: 2_000 }`.
- `api/src/openapi.ts`: `ErrorDto` as an extra model.
- `api/.dependency-cruiser.cjs`: rule `core-not-to-domain`, from `^src/(tenancy|throttling|prisma|auth|config|logging|common|utils)/` to `^src/` with pathNot `^src/(tenancy|throttling|prisma|auth|config|logging|common|utils|health|api|apis)/`.
- `api/.example.env` and `test/config/.env.test`: `CENTRE_BASE_DOMAINS` is `localhost` in dev and `bookthesport.test` in test; prefix enabled; test rate limits set to 100000.
- `api/openapi.json`: regenerated.
- Grep `HOSTNAME` across `api/`, Dockerfile and CI.

Tests:
- `test/centre/centre-context.e2e-spec.ts`:
  - `/c/jih` → jih brand; `Host: sever.bookthesport.test` → sever; `Host: sportcentrum-jih.test` → jih; uppercase host → jih.
  - `/c/nope`, a bare host, `a.b.bookthesport.test` and `jih.bookthesport.test.evil.com` → 404 `CENTRE_NOT_FOUND`.
  - The `.js` route returns escaped `<script`, and `null` on a bare host.
  - A garbage bearer token on the public route → 200.
- `test/tenancy/tenant-transaction.e2e-spec.ts`: `TenantDb.run` isolation, and `current_setting` is set inside the request.
- `test/throttling/rate-limit.e2e-spec.ts`: client limit → 429; exhausting jih does not throttle sever; `/health` is never 429.
- `test/logging/logging-pii.e2e-spec.ts`: `jest.spyOn` on `CustomLogger`; the log has no query values, no Authorization, and includes centreId.
- `test/demo/demo.e2e-spec.ts`: moved to `/c/jih/...`. Adds: 404 `CENTRE_NOT_FOUND` comes before 401; the existing 401/401/403 triple; whitelist 400.
- `test/utils/centre.utils.ts`: calls `seedCentres`.

Acceptance: verify is green and the openapi diff is committed.

Real-runtime check (`npm run start:dev`):
- `curl -s localhost:8080/c/jih/centre-context`
- `curl -s -H 'Host: sever.localhost' localhost:8080/centre-context`
- `curl -s -H 'Host: sportcentrum-jih.test' localhost:8080/centre-context`
- `curl -si localhost:8080/c/nope/centre-context` → 404 `CENTRE_NOT_FOUND`
- `curl -s localhost:8080/c/skript/centre-context.js` → escaped name
- `T=$(token for test-products-admin)`, then `curl -H "Authorization: Bearer $T" localhost:8080/c/jih/demo/items` → 200; without the token → 401.
- 601 requests in a loop → 429 `RATE_LIMITED`.
- Quote one REQUEST_START log line showing `route` and `centreId` and no query values.

**T3 — web-dev: base design system and shared components** (no dependencies; effective fidelity **strict**; anchors `screen-component-dropdown` and `screen-component-date-picker`)

Files:
- `web/src/app/tokens.ts`: design-language §7 verbatim.
- `web/src/app/theme.ts`, exporting `createAppTheme(brand?: CentreBrand | null)`:
  - `cssVariables: { colorSchemeSelector: 'class' }`; `colorSchemes` light and dark from tokens.
  - Typography: h1 = pageTitle, h2 = cardTitle, body1, button (no uppercase), subtitle1 = label, caption, and a custom `figure` variant with tabular numbers.
  - `shape.borderRadius` 16; `spacing: 2`, with named `layout` constants (gap 5, section 10, card 8, chip 5/6.5).
  - Overrides: Button height 52 and minimum target 44; inputs 52 with a 1.5 px accent focus ring; Card with no border and `shadow-card`.
- `web/src/app/brand.ts`, `deriveBrand(accent)`:
  - The base accent `#0F7C6E` returns the token values verbatim.
  - Any other accent gets: `onAccent` by WCAG luminance; `accentTint` as a 7% (light) or 18% (dark) mix into the surface; a dark step as a lighter OKLCH step of the same hue.
  - centre-look refines this later with contrast tooling.
- `web/src/app/motion.ts`, `web/src/components/motion/Enter.tsx` (surface: 8 px rise) and `StaggerGroup.tsx` (6 px rise, 45 ms apart, cap of 8, reduced motion = opacity only at half duration, only `transform`/`opacity` animated, plays on mount only).
- `web/src/components/surface/ResponsiveSurface.tsx`: Popover at `sm` and up, bottom sheet (radius 24) below.
- `web/src/components/select/AppSelect.tsx`:
  - Options shaped `{value, label, disabledReason?, adornment?, tooltip?}`.
  - Check mark on the current choice; disabled options show their reason.
  - Search field above lists longer than 10.
  - Keyboard: arrows, Enter, Esc, typeahead.
  - Phone sheet with title, subtitle and a confirm button.
  - `role=listbox`/`option` semantics.
- `web/src/components/date/dayjs.ts` (utc and timezone plugins, cs/en locales).
- `web/src/components/date/AvailabilityDatePicker.tsx`:
  - DateCalendar with a `slots.day` dot: accent = something free, grey = sold out.
  - Past days faded; today outlined in the centre `timezone`.
  - `onMonthChange` for fetching.
- `web/src/components/date/DateRangeCalendar.tsx`: first click sets the start, second the end, the days between are tinted; no MUI X Pro.
- `web/src/components/FullPageSpinner.tsx`: 300 ms delay, 400 ms minimum.
- `web/src/i18n/i18n.ts`: `initI18n(language)`, cs + en, synchronous.
- `web/src/i18n/locales/cs/translation.json` and `en/translation.json`: errors.*, components.*, plus the existing demo keys.
- `web/src/features/dev-showcase/ComponentShowcase.tsx` and a lazy route `/dev/components` only under `import.meta.env.DEV` (`routes.ts`, `router.tsx`).
- `web/index.html`: `<meta name="color-scheme" content="light dark">` and a static inline canvas style per `prefers-color-scheme`, commented as boot shell.
- `web/src/main.tsx`: `import '@fontsource-variable/manrope'`.
- `web/eslint.config.mjs`: `no-restricted-syntax` error on the JSX attribute `dangerouslySetInnerHTML` (XC-19).
- `web/.dependency-cruiser.cjs`: rule `components-not-to-features`, from `^src/components/` to `^src/features/`.
- Dependencies: `@mui/x-date-pickers` (MIT), `dayjs`, `@fontsource-variable/manrope`.

Tests (`*.test.tsx` beside each component): keyboard navigation, disabled reason, popover versus sheet via a mocked media query, availability dots and past/today states, range selection, reduced motion, and that the theme with a brand resolves `--mui-palette-primary-main` to that brand.

Acceptance: verify is green, and the 8-item checklist against both anchors.

Real-runtime check: agent-browser on `http://localhost:5173/dev/components` before T4 (on `jih.localhost` after it), at desktop and at 375 px. Screenshots of every open state, a keyboard-only pass, and the computed styles of touch targets (44 px or more). The centre brandings are re-checked by QE (XC-24). This is a showcase with static availability data, and that is stated in the report.

**T4 — web-dev: centre bootstrap** (depends on T2's `openapi.json` and T3's theme)

Files:
- `web/index.html`: `<script src="/api/centre-context.js"></script>` after `/env.js` and before the module.
- `web/public/env.js`: `API_URL: '/api'`.
- `web/src/config/env.ts`: API_URL accepts an absolute URL or a path starting with `/`.
- `web/vite.config.ts`: `server` and `preview` get `allowedHosts: ['.localhost']` and `proxy: { '/api': { target: 'http://localhost:8080', changeOrigin: false, rewrite: strip /api } }`.
- `web/src/centre/centreContext.ts`: the only reader of `window.__CENTRE_CONTEXT__`. Parses with the generated Orval zod schema. `null` means the CentreNotFound view; anything invalid means ErrorView.
- `web/src/centre/CentreNotFoundView.tsx`.
- `web/src/main.tsx`, boot order: env → centre context → `initI18n(localStorage override ?? defaultLanguage)` → `createAppTheme(brand)` → render; set `<html lang>` and `document.title = name` (text only).
- `web/src/app/providers.tsx`: the theme and i18n instances are passed in.
- `web/src/app/AppLayout.tsx`: centre name as a text node.
- `web/src/test/setup.ts` and `web/src/test/fixtures/centre-context.ts`.
- Generated `web/src/api/**`.

Tests: parsing of valid, null and invalid context; language precedence; a name containing `<script>` renders as text; the jih and sever themes differ.

Acceptance: verify is green.

Real-runtime check: api and Vite running, agent-browser:
1. `http://jih.localhost:5173`: the computed `--mui-palette-primary-main` is `#0F7C6E`, and the network log shows `centre-context.js` before the bundle.
2. `http://sever.localhost:5173`: `#1D4ED8` and an English UI.
3. `http://skript.localhost:5173`: the title shows the literal `<script>…` text and no dialog fires.
4. Real Keycloak login as `test-products-admin` on jih returns to `jih.localhost`; `/demo` loads items through `/api` (this proves Host forwarding and auth).
5. `http://localhost:5173` shows CentreNotFound.

**Phase end (QE):** `e2e/web/specs/platform-foundation.spec.ts` covering two brandings at phone, tablet and desktop sizes (XC-24), escaping, centre-subdomain login and the component open states.

---

### (e) ADR drafts (land via `/wiki-sync`, date 2026-10-29)

**ADR-0009 — The centre is resolved from the request address, and the api is same-origin.**
- **Decision:**
  - The api sits under `/api` on every centre host: an ingress in prod, the Vite proxy with the Host header kept in dev.
  - It resolves the centre by, in order: the path prefix `/c/<slug>` (only when `CENTRE_PATH_PREFIX_ENABLED`, forbidden in production), a single label under `CENTRE_BASE_DOMAINS`, then `centre.custom_domain`.
  - `X-Forwarded-Host` is trusted only with `TRUST_PROXY`.
  - Dev serves the web on `<slug>.localhost:5173`, with explicit Keycloak redirect URIs per seeded centre.
  - Mobile (P7) calls `https://<slug>.<domain>/api` the same way.
- **Why:** XC-4 with no centre header to forge or forget. Keycloak has no host wildcards in redirect URIs, which rules out path-based web routing behind one login origin in dev. Same-origin removes CORS.
- **Consequence:** each production centre host needs its redirect URI registered (open question below).

**ADR-0010 — One tenant transaction per request; database roles.**
- **Decision:**
  - Every centre-scoped request runs inside one interactive transaction, opened by a global interceptor.
  - It runs `SET LOCAL ROLE bts_app` and `set_config('app.centre_id', $1, true)`, reads included. This deviates from the reference rule "no transaction on reads"; RLS needs it.
  - Guards and jobs that touch tenant tables use `TenantDb.run(centreId, fn)`, because guards run before interceptors.
  - Roles: `bts_app` is the runtime login (or a member of it), with data read/write only and read-only on platform tables. `bts_platform` has BYPASSRLS and is used by the platform module only.
  - Both roles are provisioned per environment (dev: `docker/postgres/init/01-roles.sql`) and granted by migrations. Migrations and seed run as the owner via `MIGRATION_DATABASE_URL`.
  - Every tenant table calls `app_enable_tenant_rls()` in its creating migration.
  - `test/tenancy/tenancy-invariants.e2e-spec.ts` enforces RLS, `(centre_id, id)` uniqueness and composite FKs from the catalog.
  - The XC-7 concurrency guarantee is proven on real PostgreSQL only, since PGlite has a single connection.
- **Why:** this implements ADR-0004. The forced role per transaction keeps tests under the PGlite superuser honest, and makes an owner-credential misconfiguration fail closed.
- **Dev-environment change:** a new init script, so `docker compose down -v` is needed once.

**ADR-0011 — Centre design values before first paint (ARC-4).**
- **Decision:**
  - `index.html` loads `/api/centre-context.js` synchronously after `/env.js`, the same pattern as the reference `env.js`.
  - The api serializes `CentreContextDto` as escaped JSON into `window.__CENTRE_CONTEXT__`.
  - The SPA builds the MUI theme (`cssVariables: true`) synchronously from it before its first render, so no wrong design ever paints.
  - The base canvas colours come from a static inline style in `index.html`.
  - Brand colours are CHECK-constrained to `#RRGGBB`.
- **Why:** an SPA with no server rendering. The script is ours with data only, so XC-19 (no centre JavaScript) holds.

**ADR-0012 — Per-centre rate limits (XC-5).**
- **Decision:**
  - `@nestjs/throttler` with two limiters: per centre+IP and per centre total. Env-configured, applied before authentication, health exempt, 429 `RATE_LIMITED`.
  - In-memory storage while the api runs as one replica. A shared store becomes mandatory with a second replica.
- **Why:** smallest correct noisy-neighbour guard, using a new dependency inside the Nest ecosystem.

**ADR-0013 — `HOSTNAME` renamed to `HOST`.**
- **Decision:** the api bind-address variable is `HOST`. This deviates from the backend reference.
- **Why:** Git Bash and Linux shells export `HOSTNAME`, which overrode `.env` and bound the api to the machine's IPv6 address. Resolves that open question.

**ADR-0014 — Error envelope with stable codes.**
- **Decision:**
  - Every error answers `ErrorDto { statusCode, code, message, details? }`, documented in OpenAPI.
  - `code` comes from a closed enum (domain cards add values).
  - `message` is English for developers only; clients translate `code`.
- **Why:** NFR-7 (cs/en) needs error copy through `t()`. This extends the reference filter shape `{statusCode, message}`.

**Card updates for `/wiki-sync` (platform-foundation)**
- **Open questions:**
  - Keycloak tenant model: resolved by ADR-0003.
  - `HOSTNAME`: resolved by ADR-0013.
  - Custom-domain mapping: done by ADR-0009. TLS stays open and is needed before the first custom-domain centre.
  - Hosting and secret store: stay open. The foundation guarantees env-only secrets validated by Joi.
- **Seed:** move the XC-7 and DST seeds to customer-booking, the ledger seed to the card that lands `Order`, and the per-record 404 to resources-opening-hours. Add the `skript` centre.
- **accounts-sign-in note:** remove demo and the placeholder roles. The staff authorisation guard (ADR-0003) reads `StaffMember` through `TenantDb.run`.

**New open questions for `open-questions.md`**
- **Production redirect URIs per centre host.** Keycloak has no wildcard hosts. PLT-1 must register them, either through the Keycloak admin API or by a deploy step. This is in tension with ADR-0003's "no admin-API sync". Owner: platform-administration.
- **Rate-limit store once the api runs more than one replica.** Depends on the hosting decision.

---

### (f) Risks

1. **The `/c/<slug>` rewrite must run before Nest routing.** It is a plain `app.use` in `configureApp`, called before `app.init()` in both `main.ts` and `createTestApp`. Never register it through the Nest MiddlewareConsumer.
2. **Global guard and interceptor order.** Keep the guards in one ordered list in `AuthModule`. Assert "404 before 401" and that LoggingInterceptor is outermost in e2e.
3. **Long transactions.** Every centre-scoped request holds a pool connection for its whole duration. External HTTP calls (payments) must run outside it (manual `TenantDb.run` per step). Timeout is 10 s.
4. **Prisma and hand-SQL.** Prisma does not model policies, CHECK or EXCLUDE constraints. Verify `migrate dev --create-only` reports no drift after T1. Overlapping composite FKs force `Unchecked*` scalar writes and `Restrict` (ADR-0004).
5. **`*.localhost` resolution.** Chromium resolves it; if Vite binds only `::1`, set `server.host: '127.0.0.1'`. Realm and init-script changes need `docker compose down -v`, which wipes the dev DB (only demo data today).
6. **PGlite (PostgreSQL 18) versus dev (PostgreSQL 17).** No feature used here differs. Concurrency guarantees (XC-7, ledger version) need the real-Postgres gate.
7. **`deriveBrand` dark step is an approximation.** It is exact for the base accent only; centre-look owns the final contrast tooling (TEN-3).
8. **The path `@Get('centre-context.js')` under path-to-regexp v8.** If the dot misbehaves, fall back to `/centre-context/boot.js` and update `index.html` to match.
