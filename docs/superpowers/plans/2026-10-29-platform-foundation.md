# Platform foundation Implementation Plan

**Status:** LOCKED (2026-10-29)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every request is resolved to a centre and runs under forced row-level security, and the web app boots in that centre's design with the shared base components every later card uses.

**Architecture:** The api resolves the centre from the request address (dev path prefix `/c/<slug>`, subdomain, custom domain). A global interceptor opens one transaction per centre-scoped request that runs as the non-owner role `bts_app` with `app.centre_id` set. The web loads `/api/centre-context.js` before its bundle and builds the MUI theme (`cssVariables`) from it synchronously, so no wrong design ever paints.

**Tech Stack:** NestJS 11, Prisma 7, PostgreSQL 17 (PGlite 0.5 / PG 18 in e2e), `@nestjs/throttler`, React 19, Vite 8, MUI 9, `@mui/x-date-pickers` (MIT), dayjs, i18next.

**Spec:** [`docs/superpowers/specs/2026-10-29-platform-foundation-design.md`](../specs/2026-10-29-platform-foundation-design.md) (architect design, binding: file lists, contract, SQL), card [`.wiki/features/platform-foundation.md`](../../../.wiki/features/platform-foundation.md), `docs/spec.md` §3, §5, §6, `docs/erd.md` (approved).

## Global Constraints

- Effective fidelity: **strict**. Canonical visual: `docs/html/files/mockups.html#screen-component-dropdown`, `#screen-component-date-picker`; tokens from `docs/design-language.md` §7 verbatim.
- ADR-0004: every tenant table gets `SELECT app_enable_tenant_rls('<table>')` in its creating migration, `@@unique([centreId, id])`, composite FKs `(centre_id, x_id) → (centre_id, id)`.
- No raw `#hex`/px in components; all user-visible copy through `t('key')`; touch targets ≥ 44 px.
- `npm run verify` green in every touched workspace; no new suppressions, no raised jscpd threshold, no widened ignore without a same-line reason (CLAUDE.md "Static analysis doctrine").
- `docs/erd.md`: only line 4 changes (`Last updated: <date> — platform-foundation: Centre, CentreSite (brand colours) implemented`), same commit as the schema; never line 3.
- Conventional Commits (`feat(api): …`, `feat(web): …`); never `--no-verify`.
- Real-runtime evidence per task (CLAUDE.md QA doctrine pt 5): psql transcript (T1), exact curl + response (T2), agent-browser through real Keycloak login (T4; T3 on the dev showcase).
- Out of scope (moved by the design, §a): XC-7 constraint and its seeds, ledger core, AuditLogEntry, NotificationOutbox, per-centre secrets, per-record 404 helper, demo-module removal.

## Review Focus

1. **Host header spoofing** — `jih.bookthesport.test.evil.com`, `a.b.bookthesport.test`, uppercase hosts, a trailing dot: only a single label under a configured base domain resolves; everything else is `CENTRE_NOT_FOUND`. Test owner: T2 (`centre-context.e2e-spec.ts`, add the trailing-dot case `jih.bookthesport.test.`).
2. **Owner credentials in the runtime** — if `DATABASE_URL` points at the owner by mistake, RLS must still apply because every transaction does `SET LOCAL ROLE bts_app`. Test owner: T2 (`tenant-transaction.e2e-spec.ts`: inside a request, `select current_user` = `bts_app`).
3. **Centre name or colours as an injection vector** — a name with `</script>` or U+2028 inside the boot script; a colour like `red;}body{…`. Test owner: T2 (`.js` body contains no raw `</script`, ` ` escaped), T1 (CHECK rejects a non-`#RRGGBB` colour).
4. **Suspended centre** — `status = suspended` still resolves (context answers 200 with `status: 'suspended'`) so the web can show it; it is not a 404. Test owner: T2 (seed a suspended row in the test, assert 200 + status).
5. **Language and colour-scheme switch after boot** — a stored language override wins over the centre default; dark mode via system preference uses the dark scheme with the brand. Test owner: T4 (language precedence test), T3 (theme dark-scheme brand test).

---

### Task 1 (api-dev): database roles, tenancy schema, PGlite harness, seed

**Files:** exactly the T1 list in the design §(d) — `docker-compose.yml`, `docker/postgres/init/01-roles.sql`, `keycloak/realm-export.json`, `api/prisma/schema.prisma`, `api/prisma/migrations/<ts>_tenancy_foundation/migration.sql`, `api/prisma.config.ts`, `api/.example.env`, `api/test/pglite-db.ts`, `api/prisma/seed/centres.seed.ts`, `api/prisma/seed/index.ts`, `api/package.json`, `api/knip.json`, `api/.dependency-cruiser.cjs`, `api/tsconfig*.json`, `api/test/tenancy/tenancy-invariants.e2e-spec.ts`, `docs/erd.md`.

**Interfaces:**
- Produces: Prisma models `Centre`, `CentreSite`; enums `CentreStatus`, `Currency`, `Language` (design §c verbatim); SQL `app_current_centre_id()`, `app_enable_tenant_rls(regclass)`; roles `bts_app`, `bts_platform`; `seedCentres(client: PrismaClient): Promise<void>` with fixed ids `a1b2c3d4-0000-4000-8000-00000000000{1,2,3}` for `jih`, `sever`, `skript`.

- [ ] **Step 1: Write the failing test** `test/tenancy/tenancy-invariants.e2e-spec.ts` with the six assertions of design §d T1 (RLS + FORCE + `tenant_isolation` on every `centre_id` table; unique `(centre_id, id)`; composite FKs; `bts_app` cannot write `centre`; `btree_gist` installed; RLS behaviour 0 / 1 / WITH CHECK failure under `SET LOCAL ROLE bts_app`). Add: inserting `centre_site` with `accent_color = 'red'` fails the CHECK.
- [ ] **Step 2: Run** `npm run test:e2e -- tenancy-invariants` → FAIL (tables absent).
- [ ] **Step 3: Schema + migration** per design §c (generate with `npx prisma migrate dev --create-only --name tenancy_foundation`, append the hand-SQL block); roles init script; PGlite harness with `btree_gist` and the two NOLOGIN roles; `MIGRATION_DATABASE_URL` in `prisma.config.ts`.
- [ ] **Step 4: Seed** `seedCentres` (upsert by fixed id, tenant rows inside `set_config('app.centre_id', …, true)`, refuses `ENV=production`); `npm run seed` script; knip/depcruise/tsconfig entries.
- [ ] **Step 5: Run** `npm run verify` in `api/` → green; `npx prisma migrate dev --create-only --name drift_check` reports no changes (delete the empty folder if created).
- [ ] **Step 6: Real runtime** — `docker compose down -v && docker compose up -d`, `npm run migrations:run`, `npm run seed` twice (same counts), then the psql transcript from design §d T1 as `bts_app`.
- [ ] **Step 7: Update** `docs/erd.md` line 4 and append notes to `## Implementation notes (running)` below.
- [ ] **Step 8: Commit** `feat(api): add tenancy roles, rls helpers and centre schema`

### Task 2 (api-dev): tenancy pipeline, centre context, cross-cutting

Depends on Task 1.

**Files:** exactly the T2 list in the design §(d) (`api/src/app.setup.ts`, `api/src/tenancy/*`, `api/src/centre/*`, `api/src/throttling/*`, `api/src/common/{dto/error.dto.ts,exceptions/app.exception.ts,filters/all-exceptions.filter.ts}`, `api/src/auth/auth.module.ts`, `api/src/health/health.controller.ts`, `api/src/logging/logging.interceptor.ts`, `api/src/main.ts`, `api/src/config/{schema.ts,app-config.service.ts}`, `api/src/app.module.ts`, `api/src/openapi.ts`, `api/.dependency-cruiser.cjs`, `api/.example.env`, `api/test/config/.env.test`, `api/test/create-app.ts`, `api/openapi.json`, tests listed there), plus every `HOSTNAME` reference in `api/`, `Dockerfile`s and `.github/workflows/`.

**Interfaces:**
- Consumes: Task 1 models, roles, `seedCentres`.
- Produces:
  - `GET /centre-context` → `CentreContextDto { id, slug, name, status: 'active'|'suspended', currency: 'CZK'|'EUR', defaultLanguage: 'cs'|'en', timezone, brand: CentreBrandDto | null }`, `CentreBrandDto { accent, secondary, tertiary: string | null }`.
  - `GET /centre-context.js` → `window.__CENTRE_CONTEXT__=<escaped json|null>;`.
  - `ErrorDto { statusCode, code: ErrorCode, message, details?: string[] }`, `ErrorCode = NOT_FOUND | CENTRE_NOT_FOUND | CONFLICT | VALIDATION_FAILED | UNAUTHORIZED | FORBIDDEN | RATE_LIMITED | INTERNAL`.
  - `@CentreScope('required'|'optional'|'none')` (default required); `TenantDb.run<T>(centreId: string, fn: (tx) => Promise<T>): Promise<T>`; CLS key `centre: { id, slug, timezone, currency }`.
  - Guard order `CentreGuard → CentreThrottlerGuard → JwtAuthGuard → RolesGuard`; env `HOST`, `CENTRE_BASE_DOMAINS`, `CENTRE_PATH_PREFIX_ENABLED`, `TRUST_PROXY`, `RATE_LIMIT_CLIENT_PER_MINUTE` (600), `RATE_LIMIT_CENTRE_PER_MINUTE` (6000), `LOG_BODY_ENABLED`.

- [ ] **Step 1: Write the failing tests** listed in design §d T2 (`centre-context`, `tenant-transaction`, `rate-limit`, `logging-pii`, updated `demo`), plus the Review Focus cases 1–4: trailing-dot host → 404; `current_user` inside a request = `bts_app`; `.js` body has no raw `</script` and escapes U+2028; a suspended centre answers 200 with `status: 'suspended'`.
- [ ] **Step 2: Run** `npm run test:e2e` → new tests FAIL.
- [ ] **Step 3: Implement** the tenancy module, centre context, error envelope, throttling, logging changes, config (`HOST` rename, Joi rules: prefix and body logging forbidden in production), `configureApp` shared by `main.ts` and `createTestApp`. If `@Get('centre-context.js')` misroutes under path-to-regexp v8, use `/centre-context/boot.js` and note it below.
- [ ] **Step 4: Regenerate** `npm run openapi:dump`; commit `api/openapi.json`.
- [ ] **Step 5: Run** `npm run verify` in `api/` → green.
- [ ] **Step 6: Real runtime** — `HOST=0.0.0.0 npm run start:dev` is no longer needed (`HOST` in `.env`); run the curl list from design §d T2 (jih via prefix, sever via Host, custom domain, 404, skript `.js`, demo items with and without a `test-products-admin` token, 601 requests → 429) and quote one REQUEST_START log line.
- [ ] **Step 7: Append** notes to `## Implementation notes (running)`.
- [ ] **Step 8: Commit** `feat(api): resolve the centre per request and run it under rls`

### Task 3 (web-dev): base design system and shared components

No dependency; runs in parallel with Tasks 1–2. Effective fidelity: strict.

**Files:** exactly the T3 list in the design §(d) (`web/src/app/{tokens,theme,brand,motion}.ts`, `web/src/components/{motion,surface,select,date}/*`, `web/src/components/FullPageSpinner.tsx`, `web/src/i18n/*`, `web/src/features/dev-showcase/ComponentShowcase.tsx`, `web/src/routes.ts`, `web/src/router.tsx`, `web/index.html`, `web/src/main.tsx`, `web/eslint.config.mjs`, `web/.dependency-cruiser.cjs`, `web/package.json`), tests beside each component.

**Interfaces:**
- Produces: `createAppTheme(brand?: CentreBrand | null): Theme`; `deriveBrand(accent: string): BrandPalette` (base accent `#0F7C6E` → token values verbatim); `<Enter>`, `<StaggerGroup>`; `<ResponsiveSurface>`; `<AppSelect options={{value, label, disabledReason?, adornment?, tooltip?}[]} …>`; `<AvailabilityDatePicker availability={Record<isoDate, 'free'|'soldOut'>} timezone onMonthChange …>`; `<DateRangeCalendar value={[start,end]} onChange …>`; `<FullPageSpinner>`; `initI18n(language: 'cs'|'en'): i18n`.

- [ ] **Step 1: Write the failing tests** from design §d T3 (keyboard navigation, disabled reason, popover vs sheet via mocked media query, availability dots and past/today, range selection, reduced motion, branded theme resolves `--mui-palette-primary-main`) plus Review Focus 5: the dark scheme with a brand keeps the brand accent's dark step.
- [ ] **Step 2: Run** `npm run test` → FAIL.
- [ ] **Step 3: Implement** tokens (verbatim §7), theme, brand derivation, motion, surfaces, components, i18n, the DEV-only `/dev/components` showcase, the `dangerouslySetInnerHTML` lint ban and the `components-not-to-features` depcruise rule.
- [ ] **Step 4: Run** `npm run verify` in `web/` → green.
- [ ] **Step 5: Real runtime** — agent-browser on `http://localhost:5173/dev/components` at desktop and 375 px: screenshot every open state, keyboard-only pass, computed touch targets ≥ 44 px; the 8-item fidelity checklist against both anchors in the report. State that availability is static showcase data.
- [ ] **Step 6: Append** notes to `## Implementation notes (running)`.
- [ ] **Step 7: Commit** `feat(web): add the base theme, motion and shared pickers`

### Task 4 (web-dev): centre bootstrap

Depends on Task 2 (`api/openapi.json`) and Task 3 (theme).

**Files:** exactly the T4 list in the design §(d) (`web/index.html`, `web/public/env.js`, `web/src/config/env.ts`, `web/vite.config.ts`, `web/src/centre/{centreContext.ts,CentreNotFoundView.tsx}`, `web/src/main.tsx`, `web/src/app/{providers.tsx,AppLayout.tsx}`, `web/src/test/{setup.ts,fixtures/centre-context.ts}`, generated `web/src/api/**`).

**Interfaces:**
- Consumes: `CentreContextDto` zod schema from Orval; `createAppTheme`, `initI18n`.
- Produces: `readCentreContext(): { kind: 'ok', centre: CentreContextDto } | { kind: 'notFound' } | { kind: 'invalid' }`.

- [ ] **Step 1: Write the failing tests** — valid / null / invalid context; language precedence (stored override > centre default); a `<script>` name renders as text; jih and sever themes differ.
- [ ] **Step 2: Run** `npm run test` → FAIL.
- [ ] **Step 3: Implement** the boot order env → centre context → i18n → theme → render, the `/api` proxy keeping the Host header, `allowedHosts: ['.localhost']`.
- [ ] **Step 4: Run** `npm run verify` in `web/` → green.
- [ ] **Step 5: Real runtime** — the five agent-browser checks in design §d T4 (jih accent `#0F7C6E` with `centre-context.js` before the bundle; sever `#1D4ED8` and English; skript literal title, no dialog; real Keycloak login as `test-products-admin` returns to `jih.localhost` and `/demo` loads; bare localhost shows CentreNotFound).
- [ ] **Step 6: Append** notes to `## Implementation notes (running)`.
- [ ] **Step 7: Commit** `feat(web): boot in the resolved centre's design`

### Task 5 (quality-engineer): phase-end verification

Depends on Tasks 1–4.

- [ ] **Step 1:** Stack up per `.wiki/dev-environment.md` (fresh `docker compose down -v && up -d`, migrations, seed, api, web).
- [ ] **Step 2:** Verify XC-2, XC-3 (centre level), XC-4, XC-5, XC-19, XC-24, ARC-2, ARC-4, ARC-6, NFR-7, NFR-11 on the real stack as `test-products-admin` and as a guest.
- [ ] **Step 3:** Commit `e2e/web/specs/platform-foundation.spec.ts`: two brandings at phone, tablet and desktop sizes; escaping; login on a centre subdomain; dropdown and date-picker open states.
- [ ] **Step 4:** Report per spec ID with evidence; regressions go back to the owning task.

## Implementation notes (running)

_Implementers append Design decisions / Deviations / Tradeoffs / Open questions here as they work._

### Design decisions

- ADR drafts 0009–0014 are in the design doc §(e); landed by `/wiki-sync` at the end of the card.
- T1: Centre and CentreSite are not in `SOFT_DELETE_MODELS` — ERD Choice 7 limits soft delete to CustomerNote, OpeningException and BookingWatch; configuration is archived, never soft-deleted.
- T1: the seed upserts CentreSite by its unique `centreId` (sites get generated uuid7 ids); only the centres have fixed ids. `CENTRE_IDS` is exported from `prisma/seed/centres.seed.ts` for tests and T2's `test/utils/centre.utils.ts`.
- T1: the `skript` centre's secondary colour is `#14202B` (the design gave only its accent `#6D28D9`); its timezone is the default `Europe/Prague`, no custom domain.
- T1: `Centre.updatedBy` is deferred to platform-administration, the first Centre write path (PLT-1); today only the seed writes `centre`, as the owner. CentreSite's `updatedBy` likewise arrives with centre-look.
- T1: the drift check `npx prisma migrate dev --create-only --name drift_check` ran empty ("This is an empty migration.") after the hand-SQL; the folder was deleted.
- T1 review follow-up: hardening goes into the new hand-SQL-only migration `20261029162315_tenancy_hardening` (the applied `tenancy_foundation` is never edited): both helpers `SET search_path = pg_catalog, public`, `REVOKE EXECUTE ON FUNCTION app_enable_tenant_rls(regclass) FROM PUBLIC`, `REVOKE CREATE ON SCHEMA public FROM PUBLIC`.
- T1 review follow-up: the invariants spec now also asserts, from the catalog, exactly one PERMISSIVE / ALL / `{public}` policy per tenant table whose qual and with_check equal centre_site's; a positional `centre_id → centre_id` pair in every tenant-to-tenant FK; an FK `(centre_id) → centre(id)` on every tenant table; non-partial `(centre_id, id)` indexes; no bts_app writes on platform tables except an explicit allowlist (`demo_item`, sample module); bts_app SELECT on every public table but `_prisma_migrations`; `security_invoker=true` on every public view. Tenant tables are relkind `r`/`p` only.
- T1 review follow-up: the seed runs only with `ENV` in `development`, `test`, `local` (allowlist, so an unset or mistyped ENV refuses); `prisma/seed/index.ts` fails with exit code 1 and names a missing `MIGRATION_DATABASE_URL`.
- T2: centre-context enums are `CentreStatusEnum`/`CurrencyEnum`/`LanguageEnum` (`src/centre/centre-context.enum.ts`) published under the OpenAPI names `CentreStatus`/`Currency`/`Language`; `ErrorCodeEnum` is published as `ErrorCode`. `CurrencyEnum` values stay upper case (ISO 4217, contract `'CZK'|'EUR'`), the one exception to lower-case enum values.
- T2: the `.js` body is built by `CentreContextMapper.mapCentreContextToScript`; the ETag comes from Express (weak, automatic for string bodies), so a matching `If-None-Match` answers 304.
- T2: the per-request tenant transaction is only opened when a centre resolved; `@CentreScope('optional')` without a centre and `'none'` run without a transaction.
- T3: `tokens.ts` holds §7 verbatim as `tokens`; values the canonical mockup uses beyond §7 sit in a separate `mockupTokens` (accent-strong `#0B5E54`/`#7FD6C8`, scrim, popover shadow, 12/11 px group/weekday labels, control radius 14, option radius 10, day radius 12, 1.5 px ring, …). Theme: `cssVariables: { colorSchemeSelector: 'class' }`, `spacing: 2`, `layout` = {gap 5, section 10, card 8, chipY 5, chipX 6.5}; custom palette keys `accentTint`, `accentStrong`, `successTint`, `scrim`, `shadow.{card,popover}` → `--mui-palette-*`; typography variants `figure`, `groupLabel`, `weekday`, `legend`; ripple disabled globally (design §1.2 "nothing flashes") with a 2 px accent `:focus-visible` outline instead.
- T3: `deriveBrand` derives every non-base step by the OKLCH offset the base pair has (light→dark accent ΔL +0.167, chroma ×1.21; accent→accent-strong likewise), gamut-mapped by lowering chroma; `onAccent` is white or a near-black ink of the accent's hue (the base ink's L/C), whichever contrasts more; tints mix 7 % / 18 % into the surface. Exact for the base accent only (design risk 7).
- T3: motion — surfaces (popover paper, sheet, inline range card) enter by a CSS animation (8 px rise, 470 ms, design ease) and leave by a 160 ms fade; lists in sheets and the legend stagger 45 ms, capped at 8, only until they settle (`useSettled`), so options added later by search do not animate; `prefers-reduced-motion` keeps opacity only at half duration; press = scale .985 / 140 ms; hover = accent tint, track 60/120 ms on options and days. Popover lists are not staggered (the mockup excludes `.pop` from its load-in map).
- T3: a popover list picks immediately; a phone sheet holds a pending choice and commits on its confirm button ("Potvrdit Kurt 3", "Zobrazit pátek 30. 10."), as the mockup draws. The keyboard-active option shows the hover tint; hover and keyboard share one active index.
- T3: `AvailabilityDatePicker` hides the dot on past (disabled) days but keeps its slot, so numbers line up as in the mockup; past days are `disablePast` (faded, not selectable); today is computed in the centre `timezone` by MUI's adapter (test: 23:30 UTC on 29 Oct is 30 Oct in Prague).
- T3 review follow-up: `deriveBrand` accepts only `#RRGGBB` (anything else falls back to the base palette and is reported to Sentry); `onAccent` is guaranteed ≥ 4.5:1 — white or the accent-hued ink, darkening to black when neither passes (tested with mid-tones `#808080`, `#7A7A7A`, `#FF0000`, `#E0457B`, `#2E86C1`).
- T3 review follow-up: the month arrows disable per `disablePast`/`disableFuture`/`minDate`/`maxDate`/`disabled` through MUI's exported `usePreviousMonthDisabled`/`useNextMonthDisabled` (timezone-aware; from `@mui/x-date-pickers/internals`, re-check on MUI X upgrades). `DateRangeCalendar` takes `timezone`. Under reduced motion colour transitions and the sheet backdrop/exit fades run at half duration; the input focus ring switches instantly (box-shadow is not animated). The showcase copy lives in `features/dev-showcase/locales/*` and is added to i18n by the lazy showcase chunk only. The date trigger is named "<field>: <value>"; the sheet carries `aria-modal`.
- T4: `readCentreContext()` (`web/src/centre/centreContext.ts`) has four outcomes: `ok`, `notFound` (explicit `null`), `invalid` (fails the generated `CentreContextGetResponse` zod schema; reported to Sentry) and `unavailable` (`window.__CENTRE_CONTEXT__` undefined: the script failed, 429, 5xx). `notFound` renders `CentreNotFoundView`, `unavailable` an ErrorView with its own load-error copy and a reload button, `invalid` the generic ErrorView — all inside `ShellProviders` (theme + i18n only: no auth, no query client).
- T4: boot (`web/src/centre/boot.ts`, called by `main.tsx`): context → `resolveLanguage` (stored `bts-language` override > centre default > browser language when there is no centre) → `initI18n` → `createAppTheme(brand)`; `main.tsx` sets `<html lang>` and `document.title` (text only). The centre reaches components through `useCentre()` (`CurrentCentreContext` in `AppProviders`); the `theme`/`i18n` singletons are gone, tests build a theme per render from the jih fixture and `setup.ts` initialises the global English i18n instance.
- T4: Vite `server`/`preview`: `allowedHosts: ['.localhost']`, `/api` proxied with `changeOrigin: false` (Host kept) and the prefix stripped; target `VITE_API_PROXY_TARGET`, default `http://localhost:8080`. `env.js` `API_URL: '/api'`; `EnvSchema.API_URL` accepts an absolute URL or a `/path`.
- T4 review follow-up: the boot fallbacks follow `screen-centre-not-found` through one shared `components/StateView.tsx`: 64 px badge (accent tint + search icon for not found, warning tint + alert icon for errors), `h1` page-title scale, caption body, optional action; block centred on the canvas, max 320 px on phones and 420 px from `sm`. `ErrorView` (boundaries, invalid context, load failure with its own title) uses it with "Načíst znovu"; `warningTint` (`#FBF3E4`/`#33291A`, mockup) joins `mockupTokens` and the palette. `ErrorView`, `ForbiddenView` and the app bar no longer use the untokenised `h5`/`h6`.
- T4 review follow-up: the dev proxy reads the non-VITE variable `API_PROXY_TARGET` (empty counts as unset), matches `^/api(/|$)` only and strips just that segment; `API_URL` paths reject protocol-relative `//` and `/\` forms.
- T4 (QE follow-up): the English UI uses `en-gb` calendar conventions (`dateLocale()` in `components/date/dayjs.ts`, for the MUI X adapter and every `Intl` format): Monday-first weeks and day/month/year dates (`03/11/2026`), because centres are European. Console noise removed: the stagger selectors use `:nth-of-type` (emotion's SSR warning about `:nth-child`), and the lazy `/dev/components` route has a `hydrateFallbackElement`.

### Deviations

- T1: `seedCentres(client: ExtendedPrismaClient)` instead of `PrismaClient` — the app and the PGlite harness both hand out the soft-delete-extended client, which is not assignable to the bare generated type.
- T1: `depcruise` now also cruises `prisma/seed` (`depcruise src test prisma/seed`), so the `^prisma/seed/index\.ts$` orphan exception is load-bearing; knip needs only the `project` glob — the `seed` package script already makes `prisma/seed/index.ts` an entry (an explicit `entry` pattern was reported as a redundant config hint).
- T1: the realm also lists the six `<slug>.localhost:{5173,4173}` URIs under `post.logout.redirect.uris`, so logout returns to the centre host (design named redirectUris only).
- T1: `npm run test:e2e -- tenancy-invariants` (plan Step 2) does not filter: the script's trailing `--setupFiles=dotenv/config` swallows the positional arg. Use `npm run test:e2e -- --testPathPatterns tenancy-invariants` or call jest directly.
- T2: the boot script stays at `GET /centre-context.js`: path-to-regexp v8 routes the dot literally (e2e + real runtime), so the `/centre-context/boot.js` fallback was not needed.
- T2: `CentreResolver` resolves a host under a base domain only as a slug, never as a custom domain (`a.b.<base>` is CENTRE_NOT_FOUND without a custom-domain lookup); a host failing the slug/domain format never reaches the database. Results are cached 60 s: hits in their own map (bounded by the number of centres, never evicted for misses), misses in a separate LRU of 1000 entries that drops expired and then oldest entries; `CentreResolver.invalidate(slugOrDomain)` drops both (review fix).
- T2: `TenantDb.run` refuses to nest inside an active transaction (throws) rather than join it: joining would switch `app.centre_id` half-way through the outer transaction. Services' `@Transactional()` still joins the request transaction as before.
- T2: CLS store is the injectable `CentreContextStore` (get/set over the typed `centre` key) instead of a bare key constant, so guards, the throttler factory, the interceptor and logging share one typed accessor.
- T2: the throttlers use their own `getTracker` per limiter and a route-independent `generateKey` (`<limiter>:<tracker>`); the library default keys per handler, which would have made the limit per route, not per centre. The `centre` limiter is skipped when no centre resolved (bare-host `.js`); the `client` limiter then keys `none:<ip>`.
- T2: rate-limit skip for health is `CentreThrottlerGuard.shouldSkip` on `@CentreScope('none')` instead of `@SkipThrottle()` — with named throttlers a bare `@SkipThrottle()` skips only the `default` throttler, i.e. nothing.
- T2: `LoggingInterceptor` also redacts `x-forwarded-for`, `x-real-ip`, `forwarded` and `referer` (client IPs and query strings are personal data, NFR-11); Sentry `beforeSend` additionally strips the query from `request.url` and drops `request.cookies`.
- T2: unlisted 4xx statuses (400, 413, 415, …) map to `VALIDATION_FAILED`; a `BadRequestException` business-rule violation therefore also answers VALIDATION_FAILED until its card adds a specific code via `AppException`. Validation messages move from `message` to `details`; `message` becomes "The request is invalid.".
- T2: `createTestApp(options?)` takes `{ rateLimits?, imports? }`; `imports` lets a spec mount a probe controller inside the real pipeline (`test/tenancy/tenant-transaction.e2e-spec.ts`).
- T2: real-runtime evidence ran on `PORT=8090`: port 8080 was held by a `node dist/main` (PID 36648) child of older `nest start --watch` processes not started by this task; it was left running.
- T2: the per-request transaction runs with `defaultTxOptions { timeout: 10_000, maxWait: 2_000 }` globally, per design §d, overriding the reference's "raise per call, never globally" rule (ADR-0010 / design risk 3).
- T3: `routes.ts` and `router.tsx` live in `web/src/app/` (the scaffold's location), not `web/src/` as the design listed; `DEV_COMPONENTS_ROUTE = '/dev/components'` is a top-level route outside `AppLayout` (no auth), lazy and only under `import.meta.env.DEV` — the production bundle contains none of the showcase.
- T3: beyond the design's file list, inside `web/`: `src/utils/color.ts` (OKLCH / WCAG maths for `deriveBrand`), `src/components/icons/*` (outline icons at 1.5 px stroke as drawn in the mockup; MUI's icon set is filled), `src/components/useLoaderVisibility.ts`, `src/components/surface/{SurfaceTrigger.tsx,useSheetLayout.ts}` (the trigger is shared by AppSelect and the date picker), `src/test/viewport.ts` (media-query mock + emotion CSS reader for three suites).
- T3: the calendar is 360 px wide instead of the mockup's 340 px: seven 44 px day targets + 4 px gaps + 14 px padding (`calendarLayout.ts`); at 340 px the days were 41 px wide (checklist item 8 wins). Below `sm` the range card uses 8 px padding and 2 px gaps for the same reason (no phone drawing of the range picker exists).
- T3: `AppSelectOption` has `icon` (leading, the activity icons) next to the design's `adornment` (trailing, e.g. court attributes) and `tooltip`; `OptionAttributes` renders attribute icons as `role="img"` with an i18n'd name and a hover tooltip, not as focusable elements (the mockup's `tabindex=0` inside an option would nest interactive content in a listbox).
- T3: `DateRangeCalendar` includes the two read-only "valid from / to" fields the mockup draws above the calendar; the field of the end to be picked next carries the 1.5 px accent ring (the mockup's focused field).
- T3: `i18n.ts` still exports a module-level `i18n = initI18n('en')` and `theme.ts` a `theme = createAppTheme()`, because `providers.tsx` and `src/test/{setup,render}` (Task 4 files) import them; Task 4 replaces both with the boot-time instances.
- T3: `FullPageSpinner` gained optional `loading`/`children` props: the 300 ms delay works for the existing `<FullPageSpinner />` callers, the 400 ms minimum needs the caller to hand over the loading state.
- T2 review fix: `TRUST_PROXY` is a hop count (integer ≥ 0) or a list of proxy IPs/CIDRs/named subnets, passed as-is to Express `trust proxy`; a bare `true` (or `false`) is rejected by Joi; default 0. **The ingress must overwrite, never append to, X-Forwarded-Host and X-Forwarded-For**: Express takes the first X-Forwarded-Host value and, with a hop count, the X-Forwarded-For entry that hop appended.
- T2 review fix (contract amendment approved by team-lead): `/centre-context` and `/centre-context.js` both answer `Vary: Host, X-Forwarded-Host` and `Cache-Control: private, no-cache` (design §b said `no-cache` on the `.js` only).
- T2 review fix: `ENV` is `Joi.valid('development', 'test', 'local', 'stage', 'production')`; `CENTRE_BASE_DOMAINS` is checked label by label; the longest matching base domain wins.
- T2 review fix: errors from `http-errors` with `expose === true` and a 4xx status (body-parser 413/415) map through the same status → code table (413 → VALIDATION_FAILED) and are not captured. A deliberate 5xx `HttpException` (Terminus' 503) keeps its own body only on the health route; every other 5xx HttpException answers the envelope with a generic message (its body never reaches the client) and is logged and captured, except a deliberate 503 (logged, not captured) — follow-up fix.
- T2 review fix: Prisma errors are logged (`RESPONSE_ERROR`) and captured by name, code and `meta.modelName` only (`src/common/exceptions/error-description.ts`); the captured error keeps the stack frames but not the query-quoting message. Sentry `beforeSend` also drops `request.headers`; `beforeSendTransaction` strips the query from the transaction name, `request.url` and the URL span attributes, and drops `http.query`/`url.query`.
- T2 review fix: the `/c/<slug>` prefix also strips in front of a query string (`/c/jih?x=1` → `/?x=1`). The api has no root route, so that exact URL is not observable over HTTP; `/c/jih/centre-context?x=1` is covered by e2e.
- T2 review fix: `RATE_LIMIT_OPTIONS` and its module moved to `src/throttling/rate-limit.options.ts`, so `CentreGuard` (tenancy) reads the miss limit without a file cycle through `throttling.module.ts`.
- T2 review fix: runtime evidence for the fix ran as a bounded `PORT=8091 timeout 150 node dist/main` after `npm run build`; port 8090 was still held by the orphaned instance of the first run.
- T2 follow-up fix: once a client IP is blocked by the `miss` limiter, `CentreGuard` answers 429 before any uncached centre lookup (a `beforeLookup` hook on `CentreResolver.resolve`); centres already in the resolver cache still answer. `TRUST_PROXY` is required for `ENV` stage and production. Sentry `beforeSend` also strips query strings from breadcrumb URL data.
- T4: beyond the design's file list (web/ only): `src/centre/{boot.ts,useCentre.ts,BootFallbackView.tsx}`, `src/i18n/language.ts`, `src/app/{App.tsx,IndexRedirect.tsx}`, `src/components/ErrorView.tsx` (optional `message`), `src/test/render.tsx` (optional `centre`, jih by default). `app.title` is gone from the translations: the app bar shows the centre name.
- T4: the index route redirect now keeps `?code&state`: the OIDC callback lands on `/`, and the old `<Navigate to="/demo">` dropped the query before `AuthProvider` read it, so a real login looped back to Keycloak (seen in the runtime check). `IndexRedirect` forwards search and hash.
- T4: the real-runtime check ran on `jih|sever|skript.localhost:4173` (also in the realm's redirect URIs) with the api on `PORT=8092`: 5173 was still held by the bounded T3 server and 8080/8090 by stray api processes. agent-browser hung after the login redirect (daemon unresponsive on every command), so checks ran in the built-in browser pane.
- T2 (T4 review follow-up): `app.enableCors()` is gone from `main.ts` — the web reaches the api same-origin through `/api` (Vite proxy in dev, the ingress in prod, ADR-0009), so a cross-origin preflight gets no `Access-Control-Allow-Origin` (e2e in `centre-context.e2e-spec.ts`). `CentreBrandDto` colours publish `pattern: '^#[0-9A-F]{6}$'` in OpenAPI so the generated zod schema validates them; no `@Matches` on the response DTO (Swagger decorators only on response DTOs; the `centre_site_colours_hex` CHECK enforces the format).
- T2 (QE follow-up): every 429 carries the standard `Retry-After` (seconds) besides the library's `Retry-After-<limiter>` — set by `CentreThrottlerGuard.throwThrottlingException` and by `CentreGuard`'s miss limiter. `CENTRE_PATH_PREFIX_ENABLED` is an allowlist: it may be true only for `ENV` development, test or local, so stage is covered as well as production.

### Tradeoffs

- T1: the seed's printed `centre_site` count is taken per seeded centre inside `set_config` with an explicit `centreId` filter — correct whether the owner is a superuser (bypasses RLS, dev) or a plain owner (FORCE RLS applies).
- T1: RLS behaviour is asserted through `SET LOCAL ROLE bts_app` under the PGlite superuser; the same transcript was run on real PostgreSQL 17 as the `bts_app` login (task report).
- T2: route `params` stay in REQUEST_START/END logs (resource ids are needed for debugging); a route must therefore never carry personal data in a path parameter. Query values and the URL are gone (route template + `queryKeys` only).
- T2: unknown centres are answered by `CentreGuard` before the per-centre throttlers (there is no centre to key on); instead a per-IP `miss:<ip>` limiter (`RATE_LIMIT_MISS_PER_MINUTE`, default 60) in `CentreGuard` answers 429 once a client keeps probing, and the bounded miss cache keeps them off the database (review fix).
- T2: "LoggingInterceptor is outermost" is asserted behaviourally (REQUEST_START is logged before `TenantDb.run` is called, `logging-pii.e2e-spec.ts`), since Nest does not expose the global interceptor order; it holds because `LoggingModule` is imported before `TenancyModule`.
- T3: the keyboard-only pass found focus lands on the popover paper when the date picker opens; one Tab reaches the month arrows and the day grid (roving tabindex). Auto-focusing the selected day would need `autoFocus`, which `jsx-a11y/no-autofocus` forbids.
- T3: `AppSelect` search is above lists longer than 10 (`SEARCH_THRESHOLD`); it filters ignoring case and diacritics on the client. Server-side search for very long lists (customers) is the consuming card's call.
- T4: `ProtectedRoute` remains as it was; it still calls `signinRedirect()` during render (React warns "Cannot update a component while rendering"); left for accounts-sign-in, which replaces the demo auth flow.

### Open questions

- T1: `.wiki/dev-environment.md` still documents the database as user `bookthesport` only; it needs the `bts_app` / `bts_platform` roles, `MIGRATION_DATABASE_URL`, `npm run seed`, and the one-off `docker compose down -v` (for `/wiki-sync`).
- T2: `main.ts` still calls `app.enableCors()` (allow-all origins, bearer auth only). ADR-0009 makes the api same-origin; removing CORS waits for T4's Vite `/api` proxy so the web keeps working in between. Owner: T4 / platform-foundation close. **Resolved (T4 review):** `app.enableCors()` removed.
- T2: `.wiki/dev-environment.md` still says `HOSTNAME=0.0.0.0 npm run start:dev`; with ADR-0013 it is plain `npm run start:dev` (`HOST` in `.env`), plus the new env keys `CENTRE_BASE_DOMAINS`, `CENTRE_PATH_PREFIX_ENABLED`, `TRUST_PROXY`, `RATE_LIMIT_*` (for `/wiki-sync`).
- T3: the mockup's activity / court popovers have no `min-width` beyond 260 px except the court one (320 px inline); the shared component sizes to content (≥ 260 px). If 320 px is meant as a rule for attribute lists, the consuming card decides.
- T2 review LOW 8 (for Task 4): an undefined `window.__CENTRE_CONTEXT__` (the boot script failed to load) is a load error (ErrorView), never "no centre"; only an explicit `null` means CentreNotFound.
- T3 review: brand colours used as non-text marks (availability dot, selected-option ring, focus outline) are not checked for 3:1 non-text contrast against the canvas/surface (WCAG 1.4.11); only text on the accent is guaranteed. Owner: centre-look (TEN-3 contrast tooling).
- T2 review: custom domains must never equal or sit under one of `CENTRE_BASE_DOMAINS` (the resolver would treat them as a slug host); the write path that sets `custom_domain` must reject them. Owner: platform-administration (PLT-1).
- T2 review: a streaming / SSE response would hold the per-request tenant transaction (and its pool connection) up to the 10 s timeout, and pool exhaustion surfaces as 500. A future card with streams must keep the route out of the request transaction (`@CentreScope('none')`) and run each step through `TenantDb.run`.
- T2 review: a few client IPs at the per-client limit can exhaust a centre's total budget (ADR-0012); revisit the limiter split together with the rate-limit store question once the api runs more than one replica.
- T4: production must serve `/api/centre-context.js` same-origin: `web/nginx.conf` has no `/api` location yet (the ingress is expected to route `/api` to the api, ADR-0009); hosting decides. A `suspended` centre boots like an active one — what the web shows for it belongs to platform-administration.
