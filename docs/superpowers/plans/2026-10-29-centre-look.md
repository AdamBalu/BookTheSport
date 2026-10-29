# Centre look Implementation Plan

**Status:** LOCKED (2026-10-29)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each centre sets its logo, two brand colours and a font pair (contrast-checked on the api) and its public details, and every surface — the web app, the public home page and the Keycloak sign-in pages — shows that look before first paint.

**Architecture:** The api is the single implementation of colour contrast: it validates writes (rule R1) and derives the full light/dark palette on every read (rule R2), served in centre-context. Images go through a server-side pipeline (SVG rasterised, metadata stripped) into a `DocumentStore` (filesystem driver) and are served immutable at `/api/files/:id`. The first configuration writes land the audit log. The Keycloak theme reads the `redirect_uri` origin and applies the centre-context JSON as CSS variables only.

**Tech Stack:** NestJS 11 + Prisma 7 + `sharp`, OSM static tiles (server-side), React 19 + MUI 9 (`cssVariables`, scoped preview themes), `@fontsource-variable/*` (OFL), Keycloak FreeMarker theme + a static theme script.

**Spec:** [`docs/superpowers/specs/2026-10-29-centre-look-design.md`](../specs/2026-10-29-centre-look-design.md) (binding: scope §1, contrast §2, documents §3, fonts §4, public details §5, Keycloak §6, contract §7, schema + seed §8, web §9, tasks + security test plan + runtime evidence §10, ADR drafts §11), card [`.wiki/features/centre-look.md`](../../../.wiki/features/centre-look.md), `docs/spec.md` §4.1, ADM-3.

## Global Constraints

- Effective fidelity: **strict**. Canonical visuals: `docs/html/files/mockups.html#screen-admin-look`, `#screen-public-home`, and the gap screens `#screen-admin-centre-details`, `#screen-public-text` (drawn by the orchestrator during A1; W3 text pages and W5 wait for them).
- Approved deviations (design §1, §3, §5): no tertiary colour in v1; activity and opening-hours sections omitted from the public home until their cards; hero photos as a scroll-snap strip in the single photo box; "Zobrazit podmínky" dialog on the onboarding terms card.
- XC-19: centre text is plain text, rendered as text only; no centre script or CSS anywhere (Keycloak applies values as CSS variables after validation).
- Every config write emits one `AuditLogEntry` with the actor and changed fields in the same transaction (ADR-0006 → design §7 Audit).
- Schema changes update `docs/erd.md` in the same commit (design §8 ERD delta, Design choices 24–27), never line 3.
- Staff tokens need TOTP (`cd e2e && npm run -s totp -- <user>`); new realm user `test-sever-admin` (A1).
- No raw `#hex`/px in components; copy via `t()` cs + en (incl. every new `errors.*` code); touch targets ≥ 44 px; `npm run verify` green per workspace; no suppressions.
- Dev servers bounded (`timeout`); agents cannot stop processes. Agents share one git index: `git commit -- <paths>`, never worktrees, never push.

## Review Focus

1. **A huge or decompression-bomb image** (100 MP PNG under 2 MB) must be rejected (`limitInputPixels`), not exhaust memory. Test owner: A1 (`files`/pipeline spec with a crafted high-dimension PNG → 400 `IMAGE_UNREADABLE`).
2. **Publishing a logo that belongs to another centre or was already replaced** must fail (`INVALID_LOGO`). Test owner: A2 (sever document id in jih `PUT /site/look` → 400).
3. **Terms text edits that only change whitespace or line endings** must not bump `termsVersion`. Test owner: A3 (`\r\n` vs `\n` and trailing spaces → same version).
4. **The OSM tile server down or slow** must not block saving details. Test owner: A3 (MSW tile handler 500/timeout → 200 save, `mapImage` unchanged, warning logged).
5. **Keycloak page reached without a `redirect_uri`** (direct bookmark of the login page, or an invalid origin) falls back to the base design without errors. Test owner: W4 (theme script unit test over a jsdom page: no param, `javascript:` origin, non-JSON response).

---

### Task A1 (api-dev): documents, audit log, schema, seed

**Files:** design §10 A1 row.

**Interfaces:**
- Produces: models `Document`, `CentrePhoto`, `AuditLogEntry`, new `CentreSite` columns, enums `ActorKind`, `DocumentKind` (+`centre_map`), `DocumentSensitivity` (design §8); `DocumentService.storeImage(tx-free input: { centreId: string; kind: DocumentKind; bytes: Buffer }): Promise<StoredImage>` with `StoredImage { documentId: string; url: string; width: number; height: number; contentType: 'image/png' | 'image/webp' }`; `AuditService.record(tx, { entityType: 'CentreSite' | 'CentrePhoto'; entityId: string; oldValues: Record<string, unknown> | null; newValues: Record<string, unknown> | null }): Promise<void>`; route `GET /files/:documentId`; `BROWSER_API_PREFIX = '/api'`; all new `ErrorCode` values (design §7 list); seed `site.seed.ts` (design §8 Seed); realm user `test-sever-admin` (fixed id, TOTP `bts-dev-totp-test-sever-admin`, sever centre_admin).

- [ ] **Step 1: Failing tests** — `test/files/files.e2e-spec.ts` (served headers, cross-centre 404, non-public 404), `test/audit/audit-log.e2e-spec.ts` (bts_app cannot UPDATE/DELETE), pipeline cases (SVG with `<script>` → served PNG; `<!ENTITY`/external href → `IMAGE_UNREADABLE`; renamed text → `FILE_TYPE_NOT_ALLOWED`; Review Focus 1). Invariants spec picks up the new tables automatically.
- [ ] **Step 2: Implement** schema + migration (`npx prisma migrate dev --create-only --name centre_look` + hand SQL), store port + filesystem driver, pipeline (`sharp`), files controller, audit module, config `DOCUMENT_STORE_DIR`, seed, realm user, depcruise `documents-store-private`.
- [ ] **Step 3: `npm run verify`** green; drift check empty; seed twice identical.
- [ ] **Step 4: Runtime** — design §10 "A1" evidence; psql as bts_app: UPDATE `audit_log_entry`/`document` denied.
- [ ] **Step 5: ERD + notes, commit** `feat(api): documents, audit log and the centre look schema`.

### Task A2 (api-dev): look, palette, logo uploads, centre-context

Depends on A1. Parallel with A3.

**Files:** design §10 A2 row.

**Interfaces:**
- Produces: `checkColour(hex: string): ColourCheck`, `derivePalette(accent: string, secondary: string): SchemePalettes` in `src/site/look/palette.ts`; routes `GET /site`, `POST /site/look/check`, `PUT /site/look`, `POST /site/logo-uploads`; centre-context `look: CentreLookDto` replacing `brand` (design §7 DTOs); CORS for `KEYCLOAK_PUBLIC_ORIGIN` on JSON `GET /centre-context` only.

- [ ] **Step 1: Failing tests** — `test/site/site-look.e2e-spec.ts`: colour table (`#0F7C6E` → base tokens verbatim light+dark; `#F5D547` readable with dark ink; `#FFFF66` accepted; `#D9534F` rejected with a suggestion that passes after hex rounding; every derived `accentInk` ≥ 4.5:1 on canvas and surface in both schemes); §7 JSON parity with `docs/design-language.md`; Review Focus 2; security plan rows for the look routes; CORS allow/deny; centre-context `look` shape.
- [ ] **Step 2: Implement** (move the algorithm from `web/src/app/brand.ts` / `web/src/utils/color.ts` semantics into the api per design §2 — the web copies are deleted in W1).
- [ ] **Step 3: `npm run verify`** green; regenerate `api/openapi.json`.
- [ ] **Step 4: Runtime** — design §10 "A2" evidence; restore the seed look after.
- [ ] **Step 5: Notes, commit** `feat(api): contrast-checked centre look with a derived palette`.

### Task A3 (api-dev): public details, photos, map, public site

Depends on A1. Parallel with A2.

**Files:** design §10 A3 row.

**Interfaces:**
- Produces: routes `PUT /site/details`, `POST /site/photos`, `PUT /site/photos/order`, `DELETE /site/photos/:photoId`, `GET /site/public` (design §7); `renderStaticMap(lat: number, lon: number): Promise<Buffer>` in `src/apis/map-tiles/`; env `MAP_TILE_URL_TEMPLATE`, `MAP_TILE_USER_AGENT`, `MAP_TILE_TIMEOUT_MS`.

- [ ] **Step 1: Failing tests** — `site-details`, `site-photos`, `public-site` e2e specs incl. Review Focus 3 and 4, photo limit 12, order permutation, MSW tile handler asserting the User-Agent, audit rows per write, security plan rows.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: `npm run verify`** green; regenerate `api/openapi.json` on top of whatever is committed.
- [ ] **Step 4: Runtime** — design §10 "A3" evidence.
- [ ] **Step 5: Notes, commit** `feat(api): centre public details, photos and a static map`.

### Task W1 (web-dev): theme from the served palette, fonts, logo

Depends on A2.

**Files:** design §10 W1 row.

**Interfaces:**
- Consumes: `CentreLookDto`, `FontPair`.
- Produces: `createAppTheme(look: CentreLook | null, opts?: { cssVarPrefix?: string; rootSelector?: string })`; `waitForFonts(pair: FontPair, timeoutMs = 1200): Promise<void>`; `FONT_PAIRS: Record<FontPair, { heading: string; body: string; labelKey: string }>`; palette key `accentInk`; `<CentreLogo>` with logo image.

- [ ] **Step 1: Failing tests** — theme maps each palette field to the MUI var; `accentInk` used for focus ring / selection ring / dots / text buttons; `waitForFonts` resolves on load and on timeout; diacritics coverage check for each pair (remove a failing pair from the enum per design §4 and note it).
- [ ] **Step 2: Implement**; delete `brand.ts`, `utils/color.ts` and their tests.
- [ ] **Step 3: `npm run verify`** green.
- [ ] **Step 4: Runtime** — jih and sever through real login: `--mui-palette-primary-main`, `accentInk` var, heading/body font families; no layout shift on reload.
- [ ] **Step 5: Notes, commit** `feat(web): apply the centre palette, font pair and logo`.

### Task W2 (web-dev): look editor

Depends on W1.

**Files:** design §9 Look editor, §10 W2.

- [ ] **Step 1: Failing component tests** — verdict badge copy (floored ratio), suggestion "Použít", publish disabled while unchanged/pending/unreadable, logo upload preview, preview keeps the last valid palette.
- [ ] **Step 2: Implement** (fallback to iframes per design risk if scoped preview themes conflict; note it).
- [ ] **Step 3: `npm run verify`** green.
- [ ] **Step 4: Runtime** — design §10 W2 evidence; 8-item checklist vs `screen-admin-look` at 1280 and 390; restore the seed look.
- [ ] **Step 5: Notes, commit** `feat(web): centre look editor with live preview`.

### Task W3 (web-dev): public home, text pages, terms dialog

Depends on W1, A3, and the `screen-public-text` mockup.

- [ ] **Step 1: Failing component tests** — empty states for sever (no photos/texts), escaped skript tagline, guest mode sign-in button, `/start` redirect, terms dialog in onboarding.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: `npm run verify`** green.
- [ ] **Step 4: Runtime** — guest `/` on jih and sever at 375/768/1280; skript escaped; 8-item checklist vs `screen-public-home` and `screen-public-text`.
- [ ] **Step 5: Notes, commit** `feat(web): centre public home and text pages`.

### Task W4 (web-dev): Keycloak pages in the centre's look

Depends on W1 and A2 (CORS).

- [ ] **Step 1: Failing tests** — generator output (font files + pair variables + brand fallbacks), theme script unit tests incl. Review Focus 5 and every validation rule of design §6.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: `npm run verify`** green.
- [ ] **Step 4: Runtime** — sign-in from sever: yellow button, dark text, Outfit headings; from jih: logo; cleared `sessionStorage`; bookmark without `redirect_uri` → base design.
- [ ] **Step 5: Notes, commit** `feat(keycloak): sign-in pages in the centre's look`.

### Task W5 (web-dev): public details editor and photos

Depends on A3 and the `screen-admin-centre-details` mockup.

- [ ] **Step 1: Failing component tests** — field validation (lengths, phone, both-or-neither location), terms version shown after save, photo upload/reorder/delete, limit message.
- [ ] **Step 2: Implement.**
- [ ] **Step 3: `npm run verify`** green.
- [ ] **Step 4: Runtime** — edit details as test-centre-admin with TOTP; public home reflects them; map image appears; 8-item checklist vs `screen-admin-centre-details`.
- [ ] **Step 5: Notes, commit** `feat(web): centre public details and photos editor`.

### Task QE (quality-engineer)

Depends on all tasks. Design §10 QE: `e2e/web/specs/centre-look.spec.ts`, the XC-24 matrix, TEN-4 first-paint recorder, Keycloak branding, seed restore in `afterAll`, earlier specs updated for `/` and sever's accent. Verify TEN-1..4, TEN-6, ADM-3, XC-19, XC-24, XC-26 on the real stack.

## Implementation notes (running)

_Implementers append Design decisions / Deviations / Tradeoffs / Open questions here as they work._

### Design decisions

- ADR drafts 0024–0029 are in the design doc §11; landed by `/wiki-sync` at the end of the card.
- Approved deviations listed under Global Constraints (team-lead, strict fidelity).

### Deviations

### Tradeoffs

### Open questions
