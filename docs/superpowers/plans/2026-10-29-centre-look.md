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
- A1: `DocumentService.storeImage(input, link?)` takes an optional `link(tx, image)` that runs in the same `TenantDb.run` as the Document insert; A3 links CentrePhoto + its audit entry there, so the row, the photo and the audit are atomic. A failed step deletes the file again (tested).
- A1: the Document id is generated in code (`randomUUID`, v4), because the storage key `<centreId>/<id>.<ext>` is written before the row (file first). A `document_storage_key_format` CHECK ties the key to its own row and centre.
- A1: `AuditService.record(tx, change)` needs a resolved centre and a staff actor (throws otherwise), records only the changed fields, and writes **no entry for an update that changes nothing** (A2/A3: an unchanged PUT leaves 0 entries). Values are JSON-normalised (Date → ISO string). `StaffAccess` gained `userAccountId` (the actor).
- A1: `GET /files/:documentId` answers 404 NOT_FOUND for a non-uuid id (`ParseUUIDPipe` with 404), another centre's id, an unknown id and any non-public Document, all with the same body. It is in `openapi.json` as binary `image/png` / `image/webp` (`Files_get`).
- A1: pipeline SVG rules also refuse CSS `url(...)` / `@import` to anything but `#…`, and nested `data:image/svg+xml`; embedded `data:image/(png|jpeg|webp|gif)` is kept. Over-size bytes answer 413 FILE_TOO_LARGE from the pipeline as well, so the Multer limit in A2/A3 and the pipeline agree. `centre_map`: PNG/WebP in, at most 2 MB, WebP out.
- A1: the seed (`prisma/seed/site.seed.ts`, run after identities) resets look, details and photos to the seed state on every run (CentrePhoto rows not in the seed are removed), writes images through `ImagePipeline` + `FilesystemDocumentStore`, rewrites its own Document rows as the owner, and leaves `mapDocumentId` null (A3 renders the map on save). Seeded ids: jih logo `d0c00000-0000-4000-8000-000000000001`, photos `…011`–`…013`.
- A1: e2e specs get their own document store per spec file (`test/config/document-store.setup.ts`, mkdtemp). The pipeline cases call `DocumentService` from the e2e app (A1 has no upload route); A2/A3 add the HTTP-level upload cases.
- A2: R1 picks white or the hue ink (L and C of the dark `onAccent`, the colour's hue), whichever contrasts more, measured unrounded; reported ratios are floored to 2 decimals. The suggestion searches OKLCH lightness both ways in 0.005 steps (darker wins a tie) and is rechecked on the rounded hex: `#D9534F` (3.96 white, 4.37 hue ink) → `#DD5652` (4.56).
- A2: R2 derivation: `accentInk` moves lightness (darker in light, lighter in dark) until 4.5:1 on both canvas and surface; `accentStrong` likewise against `accentTint`; the dark fill is the base light→dark step **capped at OKLCH L 0.85 unless the accent itself is lighter**, then lightened until R1 passes. Without the cap a light yellow (`#F5D547`, `#FFFF66`) stepped past L 1 and became white in dark mode; now sever's dark accent is `#FAD400`.
- A2: `PUT /site/look` is `@ManualTenantTransaction()`: the change, its audit entry (changed fields of accent / secondary / fontPairKey / logoDocumentId) and the replaced logo's Document row deletion are one `TenantDb.run`; the replaced file goes after the commit (`DocumentService.removeFiles`). A replaced logo therefore no longer exists, which is what makes a republish answer INVALID_LOGO (Review Focus 2). `BRAND_COLOUR_UNREADABLE` carries `details` = the failing fields (`AppException` gained optional `details`).
- A2: centre-context `look` is nullable like `brand` was (no CentreSite = base design). A stored colour that fails R1 reads as its suggestion; an unknown `fontPairKey` reads as `manrope`.
- A2: CORS: `GET /centre-context` sets `Access-Control-Allow-Origin` only when `Origin` equals `KEYCLOAK_PUBLIC_ORIGIN` (new env, default `http://localhost:8180`, required in stage/production), no credentials, `Vary: Host, X-Forwarded-Host, Origin`; the `.js` route and preflights get none.
- A2: `GET /site` (SiteAdminDto with look + A3's details + photos) is left to a follow-up once A3's DTOs and services are committed (coordinator).
- A2 + A3 shared files committed with A2 (A3 authored them): `documents/image.dto.ts` (+ `UploadedImageDto`), `image.mapper.ts`, `image-upload.ts` (typed `IMAGE_UPLOAD_BODY: ApiBodyOptions`, the `as const` did not type-check with `@ApiBody`), `DocumentService.deleteDocument` / `removeFiles`, `maxUploadBytes`.
- A3: `PUT /site/details` renders the map **before** the save, outside any transaction, then one step stores the map Document, saves the details, deletes the replaced map Document and writes one audit entry (via `storeImage(…, link)`); the old map file goes after the commit. So a location change is one atomic write with one audit entry. A map is rendered when the point is set and either changed or has no map yet (the seed's null map renders on the first save); clearing the point clears the map. Tile failure or timeout (`MAP_TILE_TIMEOUT_MS` per tile, the whole render within 2 × that) → saved without a new map, warn `MAP_RENDER_FAILED` (Review Focus 4). Review fix M1: when the point moved and the render failed, the old map is dropped (no map rather than the old place) and the next save of the same point renders again; an unchanged point keeps its map and fetches nothing.
- A3: map rendering: z16, the point's tile in the middle column of 3 and the row pair the point is nearer the middle of, stitched to 768 × 512, cropped to 768 × 320 around the point's row, pin tip on the true point (not always centred horizontally); PNG handed to the pipeline (`centre_map` → WebP). Tiles are fetched in parallel with the configured User-Agent, no proxy, no redirects, at most 1 MB each, decoded and normalised to 256 px.
- A3: terms normalisation (Review Focus 3): NFC, then CR LF and lone CR become LF, trailing whitespace of every line dropped, trimmed, empty → null; a change of that form bumps `termsVersion` and sets `termsUpdatedAt` (null → text and text → null included); an unchanged terms text keeps its stored form. Description, rules and privacy get the same normalisation; single-line fields are trimmed, empty → null; e-mail lower-cased; phone through `customer/phone.ts` with the centre's region.
- A3: writes to the site and its photos serialise on `SELECT … FOR UPDATE` of the `centre_site` row (`site/site-lock.ts`): concurrent terms bumps and the photo limit (re-checked under the lock in the upload's link step, after a cheap pre-check before the pipeline). Photo order audit = one `CentreSite` entry `{ photoOrder: [ids] }` before/after (unchanged order writes nothing); only moved photos are rewritten. Upload/delete audit = one `CentrePhoto` entry each. Delete removes the photo, its Document row (one step) and then the file.
- A3: `SiteDetailsService.getDetails()` and `SitePhotosService.getAll()` read in the current transaction, for A2's `GET /site`. `SiteScope` (`site/site-scope.ts`) gives the resolved centre and the acting admin's UserAccount id (`updatedBy`).
- A3: JSON body limit (review fix M4): 1 MB only for `/site/details` (an Express `json()` mounted on that path in `app.setup.ts`, before Nest's parsers), 100 kB everywhere else (tested: 300 kB details save → 200, 200 kB elsewhere → 413). The mounted parser is wrapped in a closure: Nest skips its default JSON parser when any layer is named `jsonParser`.
- A3 review fixes: tiles must decode as PNG, JPEG or WebP (`metadata().format`), `maxRedirects: 0` hard-coded, `MAP_TILE_URL_TEMPLATE` must be https in stage/production; text fields reject C0 controls and DEL (400, NUL included; tab/LF/CR allowed and folded or normalised), single-line fields fold line breaks and tabs into one space, all text is NFC-normalised before comparing and saving; `DELETE /site/photos/:photoId` takes a 32-bit integer (`ParseInt32Pipe`, 400 above) and the site lock.
- A1 review fix: SVG logos are parsed with `saxes` 6.0.0 (exact; strict, no DTD processing, an undefined entity is a parse error) and rebuilt from an allowlist (`documents/svg-sanitiser.ts`): `svg g defs symbol use path rect circle ellipse line polyline polygon linearGradient radialGradient stop clipPath mask style`. Refused: DTD, `image`/`feImage`/`foreignObject`, every filter primitive, `pattern`, `marker`, text (`text`/`tspan`/`textPath`: librsvg would use the server's fonts — convert text to outlines), animation, links, XInclude/XHTML, any `href` other than `#id`, any `url()` other than `url(#id)`, any CSS escape (`\`) or at-rule (`@`), any function but `url rgb rgba hsl hsla matrix translate scale rotate skewX skewY`; bounds 5 000 elements, 50 `<use>`, depth 32, a `<use>` target may hold no `<use>`, 10 000 rendered elements counting instances. Dropped silently: unknown attributes (event handlers, `filter`), foreign-namespace editor elements (Inkscape, Illustrator, RDF), `title`/`desc`/`metadata`/`script`, PIs (`xml-stylesheet`) and comments. librsvg only ever gets the rebuilt UTF-8 markup.
- A1 review fix: rasterisation runs in a child node process (`documents/svg-rasteriser.ts`, `-e` source + sharp's resolved path; minimal env, no secrets), killed after 5 s; at most 2 renders at a time, output capped at 16 MB. Timeout, crash or pixel limit → `IMAGE_UNREADABLE`. The SVG density is clamped to ≥ 1, so a huge declared size renders at 1024 px instead of failing (review LOW 13).
- A1 review fix: `REVOKE UPDATE ON document` and `REVOKE UPDATE, DELETE ON audit_log_entry` also from `bts_platform` (migration `20261029220354_revoke_platform_document_writes`, privileges asserted for both runtime roles in `test/documents/runtime-role-privileges.e2e-spec.ts`).
- A1 review fix: the filesystem driver fsyncs the temp file, the directory after the rename and the root after creating a centre directory (not on Windows: a directory cannot be opened there); modes 0750/0640. `DocumentService.storeImage`/`openPublic` throw when a centre is resolved and the id passed differs (outside a request the explicit id stands: seed, A2's direct-call spec). `GET /files/:id` answers 304 on a matching `If-None-Match` (Express `req.fresh`); the OpenAPI surface is unchanged.
- A1 review fix: `api/Dockerfile` is multi-stage, `npm ci` inside `node:24-alpine` (sharp linuxmusl verified in the built image: librsvg 2.63.2, a logo rendered, the slow-mask SVG killed at 5 s); `/var/lib/bookthesport/documents` is a `VOLUME` owned by uid 1000; `DOCUMENT_STORE_DIR` must be absolute in stage/production (Joi). Migrations are not in the runtime image (prisma CLI is a dev dependency): run them from CI or a build-stage target (hosting).
- W1: `createAppTheme(look, scope = {})` takes `Pick<CentreLookDto, 'fontPair' | 'palette'> | null`, so W2 can pass a check-response palette without a logo; `scope` (`cssVarPrefix`, `rootSelector`) is spread into `cssVariables` (tested with `pv-light` on `#preview`). No look = `app/basePalette.ts` from tokens (secondary = `text`, onSecondary white; only the boot fallback uses it). The palette is applied verbatim, nothing is derived on the web.
- W1: `accentInk` now draws every non-fill accent use: `focusRing`, the InputBase / FormTextField / AppSelect / DateRangeCalendar / SelectableCard rings, the CalendarDay / ListSurface / SurfaceTrigger / ToggleSwitch focus outlines, availability dots and legend, the AppSelect check, the StateView accent icon, the SurfaceTrigger lead icon, the active customer tab text, text buttons and `CircularProgress`. Fills stay `primary.main` with `contrastText`: CentreLogo mark, selected calendar day, checked SelectableCard box, ToggleSwitch track, contained buttons.
- W1: the typography rule is applied to the `h1` / `h2` theme variants (page and card titles); an element rendered as `<h2>` with another variant (the profile section labels) keeps the body family. Families: Manrope keeps the §7 stack; the others are `'<Name> Variable', system-ui, sans-serif`, Fraunces falls back to `Georgia, serif`. `FONT_PAIRS[pair].labelKey` → `look.fontPair.*` (cs/en, the mockup labels "Outfit · Inter"); the captions are W2's.
- W1: `waitForFonts` loads the heading at 700 and the body at 400 with `Aa` + ěščřžýáíéůúťďňľĺŕôä (so latin and latin-ext load), races 1200 ms and swallows a failed load; `main.tsx` awaits it (top-level await) before `createRoot`. Real runtime: CLS 0 on reload for jih and sever.
- W1: diacritics verified in a test, not by hand: `src/app/fontPairs.test.ts` resolves each family's `index.css`, picks the face whose `unicode-range` covers each letter (lower and upper case) and reads that woff2's cmap (`src/test/woff2.ts`, brotli via `node:zlib`). All four pairs pass (Outfit's latin-ext included), so the enum is unchanged.
- W1: `CentreLogo` shows `<img src width height alt="">` (32 px high, width from the intrinsic ratio, `optionRadius`, `object-fit: contain`) or the initials; its styled parts moved to `CentreLogo.styles.ts`. Holding the theme in state for the admin's publish (design §9) is left to W2, which owns the publish.
- A2 review: `PUT /site/look` takes `lockCentreSite` before reading the site (M2), and deletes every other `centre_logo` Document of the centre with the publish, the replaced one and all unpublished uploads, files after the commit (M3). An upload pending while another admin publishes is therefore gone (INVALID_LOGO on its publish): accepted, admin-only and rare.
- A2 review: at most 10 unpublished logo uploads per centre; the 11th answers 400 `LOGO_UPLOAD_LIMIT_REACHED`, checked under the centre_site lock in the insert step (`storeImage`'s `link`), so its file is removed again.
- A2 review: a grey (OKLCH chroma < 0.01) gets a neutral hue ink (L9); `accentStrong` is mockup-only (`--primary-strong`) and deliberately not parity-checked against design-language §7 (L10).
- A2 review (W1 runtime): the dark `accentStrong` step is capped at OKLCH L 0.92 unless the fill is lighter, like the dark fill; sever's dark strong is `#FFE477` instead of near-white `#FFFFFD`.
- A2 review: a readable SVG outside the allowlist answers 400 `SVG_NOT_SUPPORTED` with `details: [reason]`, reason one of `text`, `filter`, `image`, `external_reference` (also a DTD), `too_complex`, `unsupported_content`; `IMAGE_UNREADABLE` stays for malformed, non-UTF-8 or non-SVG markup and failed renders. The web maps the reason to advice (convert text to outlines, upload a PNG).
- W4: `resources/js/centre-look.js` (static, no dependencies, loaded synchronously in `<head>` via `theme.properties` `scripts=`): origin = `redirect_uri` (`https:`, or `http:` on `*.localhost`; `URL.origin`), stored in `sessionStorage['bts-centre-origin']` for the `login-actions/*` pages; fetches `<origin>/api/centre-context` with `credentials: 'omit'`, `redirect: 'error'`, `Accept: application/json` (no preflight) and accepts only an ok `application/json` answer. Validation is all-or-nothing: name a non-empty string, `look` null or { `fontPair` in the allow-list, `logo` null or `^/api/files/[0-9a-f-]{36}$` with integer sides 1..4096, all seven fields of both schemes `^#[0-9A-F]{6}$` }; anything off (or a non-JSON / non-2xx answer, a failed fetch) = base design, name included. `look: null` = name + initials on the base palette. Applied only through `style.setProperty('--bts-brand-<scheme>-<token>')` (accent, on-accent, accent-tint, accent-strong, accent-ink), `data-bts-font-pair` on `<html>`, `textContent` on `[data-bts-centre-name]` and an `<img>` built with `createElement` replacing `[data-bts-centre-logo]` (or the initials, same rule as `utils/initials.ts`).
- W4: `bts-look-pending` is set whenever an origin resolves, also on the cached path, and removed after the DOM slots are filled and `document.fonts.ready` (after a forced layout), capped at 1500 ms; so neither the base colours, "BookTheSport" nor a swap font flashes. The cached look applies synchronously; the fetch still runs and refreshes the cache for the next page only (an answer after the cap or on the cached path never repaints the current page). A network failure keeps the cache; any other unusable answer drops it.
- W4: generator: `tokens.css` declares the five brand colours as `--bts-<token>: var(--bts-brand-<scheme>-<token>, <base>)` (base = `basePalette`, incl. the new `--bts-accent-ink`), `--bts-font-heading` / `--bts-font-body` in `:root` (manrope) and under `:root[data-bts-font-pair='<pair>']`, and latin + latin-ext `@font-face` rules and files for all six families (12 woff2, weight range and unicode-range read from each package's `wght.css`). Face names are the `@fontsource-variable` names (`'Manrope Variable'`, was `'Manrope'`), so the stacks equal the app's `FONT_PAIRS` — `keycloakThemeAssets.test.ts` asserts that, the `basePalette` fallbacks and every file.
- W4: `bts.css`: body on `--bts-font-body`, `.bts-title` (h1) on `--bts-font-heading`; accent stays a fill only (primary button, logo tiles, checked box); text buttons, links, the input focus ring, the focus outline and the selected-option ring use `--bts-accent-ink` (ADR-0024 R2, as W1 did in the app). `template.ftl` marks the slots: the wordmark name and the centred caption (only when the page has no subtitle) carry `data-bts-centre-name`; the 32 px mark and the 56 px tile carry `data-bts-centre-logo="sm|lg"`.
- W4: tests: `src/app/keycloakCentreLook.test.ts` (39 cases) runs the real file as a classic `<script>` in the vitest jsdom page (a bridge script hands it the stubbed fetch and fakeable timers, and records `error` events); it lives in `tsconfig.node.json` (reads the file with `node:fs`; `/// <reference lib="dom" />`) because Vite denies a `?raw` import from outside `web/`.
- W2: the editor lives in `web/src/features/site-look/`. `LookView` reads `GET /site` (skeleton, error state) and remounts `LookEditor` keyed by the published look, so a publish restarts the draft from what is live. The form is react-hook-form with `lookSchema` = the generated `SiteLookUpdateBody`; `isDirty` is "unchanged". `useLookCheck`: 250 ms debounce, only the answer for the colours on screen is taken, `valid` keeps the last readable check, whose palette feeds the preview. "Zveřejnit vzhled" is disabled while unchanged, checking (draft ≠ last checked colours), unreadable, uploading or publishing.
- W2: a colour row shows the last readable value with "Kontrast OK x : 1" (the contrast of the chosen text colour, floored to one decimal, in the UI language, non-breaking spaces around the colon); the native colour input lies over the swatch. An unreadable draft adds the mockup's "Zkusili jste" block and the suggestion row ("Použít", accessible name "Použít #HEX").
- W2: preview = two `PreviewPhone`s, each a `ThemeProvider` with `disableNestedContext`, `colorSchemeNode={null}`, `storageManager={null}` and `createAppTheme(look, { scheme, cssVarPrefix: 'pv-<scheme>', rootSelector: '[data-look-preview="<scheme>"]' })` (new `scheme` option: one colour scheme, the default one). No iframe fallback was needed: on the real app the page's `html.dark`, `--mui-*` and `mui-mode` stay untouched and the light phone stays light inside a dark page. The phones are `inert`, built from `CentreLogo`, `StatusBadge` and `Button` with the mockup's sample copy through `t()`; below `sm` they stack.
- W2: the app holds the theme in state: `App` keeps `{ theme, centre }` and `ApplyCentreLookContext` / `useApplyCentreLook()` (`centre/useCentre.ts`) swaps both from the `PUT /site/look` answer, so the admin's sidebar logo, accent and fonts change without a reload.
- W2: shared additions: `StatusBadge` tones `danger` / `accent` / `secondary` (+ icon gap), `AppSelect` option `caption` and `field` (a full-width input-sized trigger whose popover is as wide as the field), `ListRowLink`, `PageHeader` (promoted from staff), `CentreLogo withName`, Palette / Download / Building icons, palette `dangerTint`, the preview's mockup tokens (`tokens.css` regenerated in the same commit). Staff nav: the "Nastavení" caption (desktop) and "Vzhled" before "Personál". `ADMIN_LOOK_DETAILS_ROUTE` is the link target only; the route is W5's.
- W2: upload tests: a jsdom `File` inside a jsdom `FormData` breaks MSW's interceptor ("reading '_buffer'"), so `src/test/formData.ts` swaps `FormData` for a recorder; the request still goes through axios and MSW and the parts are asserted.
- W4 review fix (corrects design §6 step 1): Keycloak renders `error.ftl` through `template.ftl` also for a `redirect_uri` or `client_id` it rejected, so an error page's query is attacker-controlled. `template.ftl` writes `data-bts-page="${pageId}"` on `<html>`; on `error` the script removes `bts-centre-origin` and stays on the base design (no fetch); on `info` (which can follow an error) it reads only the stored origin; every other page renders only after Keycloak matched `redirect_uri` against the client's registered URIs, so the origin it stores is trustworthy. A page without the attribute gets the base design.
- W4 review fix: the centre name is trimmed and must be at most 120 UTF-16 units with no C0/C1 control and no bidi mark, embedding, override or isolate (U+061C, U+200E/F, U+202A–202E, U+2066–2069); otherwise the whole page stays on the base design.
- W4 review fix: the 1500 ms cap aborts the fetch (`AbortController`); an already validated cached context is applied to the DOM even when `DOMContentLoaded` comes after the cap; a logo that fails to load gives its place back to the mark with the initials (theme script and web `CentreLogo`); `waitForFonts` also resolves without `document.fonts` or when a load throws, so the app always renders.
- W4 review fix: `keycloak/**/*.js` is linted by web's `lint:check` / `lint` (a second ESLint run from the repo root, `eslint --config web/eslint.config.mjs keycloak`, because ESLint ignores files outside the config's base path), as classic browser scripts with explicit globals and the web Prettier options.
- W3: `/` is public (`HomeRoute` → `PublicHomeView` inside `CustomerLayout`). A sign-in answer arriving at `/` (`code` or `error` with `state`, in the query or the fragment) is moved on to `/start` with its query and fragment, so the OIDC callback finishes there and a failed one shows the existing retry (`accounts-sign-in.spec` `/?error=…` keeps passing, checked live). `/start` is `IndexRedirect` in `RequireSignIn`; `START_ROUTE` is the default return target of `signIn` / `signUp` / `reauthenticate` and the `safeReturnTo` fallback. Sign-out still lands on `/`.
- W3: guest mode: `CustomerLayout` shows `SignInButton` (text, small) in the desktop top bar instead of the account avatar and hides the phone tab bar; each public page renders its own phone app bar (`components/PhoneAppBar`, promoted from the onboarding `AppBar`). A failed redirect start shows the `auth.signInUnavailable` toast.
- W3: the public home renders only data that exists (design §1): the photo strip only with photos (scroll-snap, `role=region`, alt "Fotografie centra n z N"); the address card when an address or a location exists; map image + "© OpenStreetMap contributors" (link to openstreetmap.org/copyright) only with `mapImage`; "Navigovat" only with a location; contacts only with a phone or e-mail; text links only to published texts (sever shows none). Phone order and desktop composition follow `screen-public-home` with the activity and hours blocks removed.
- W3: "Navigovat" = `https://mapy.com/fnc/v1/route?end=<lon>,<lat>` in a new tab (developer.mapy.com "Mapy.cz URL", function `/route`: `end` is `lon,lat`, `start` optional, the app asks for it).
- W3: `components/CentreText` splits on blank lines and renders each paragraph as text with `white-space: pre-line`; null → the empty note (`InfoNote tone=muted`). `components/TermsVersion`: "Verze N · platí od D" with the date on the centre's time zone calendar; version only when `updatedAt` is null. Onboarding's info card moved to the shared `components/InfoNote` (tone accent).
- W3: onboarding: a "Zobrazit podmínky" text button under the terms consent card opens `TermsDialog` (read-only; `GET /site/public` fetched when it opens); the consent stays as it was.
- W3: new `mockupTokens` (hero logo 56, hero photo 150 / 240, map image 120, reading column 720, hero-logo type 20/700) also regenerate the committed `keycloak/.../css/tokens.css` (`npm run keycloak-theme`; the web test enforces it).
- W3 review: centre e-mail and phone links go through `utils/contactLinks` (`mailto:` + percent-encoded local part and domain, `tel:` keeps only `+` and digits), so a stored `x?bcc=…&subject=…@evil.cz` cannot add mail headers (M1). Staff in the customer shell (signed in at `/`) get a "Správa" link to `/admin` in the top bar and the tab bar, and "Profil" only when they have a customer profile at the centre, so the shell never sends staff into customer onboarding (M2). The photo strip is focusable (`tabIndex=0`) when it holds more than one photo (M3); the OSM attribution link is a 44 px target; the loading skeletons are `role=status` with `aria-busy`.
- W5: `/admin/look/details` (`SiteDetailsView`, centre_admin): the page's fields (about, address, location, contacts) save together with "Uložit změny" (disabled while unchanged); each text saves from its own dialog with the saved values of every other field (`PUT /site/details` takes all fields), so a dialog never publishes an unsaved page draft and the page save never overwrites a text. Photos save one action at a time (upload, delete, order — the order optimistic, the server answer settles it). Every write invalidates `GET /site` and `GET /site/public`.
- W5: client checks mirror only the request schema (lengths from the generated zod constants, latitude/longitude ranges, both or neither, a loose phone shape, e-mail); "49,1712" is accepted as 49.1712. `INVALID_PHONE` and `MAP_LOCATION_INCOMPLETE` from the api also mark their field. Photo refusals say what the file must be (`siteDetails.photos.error.*`: type, 10 MB, 800 px; a body-less 413 reads as too large), other codes use `errors.*`. At 12 photos the add tile is replaced by the limit sentence.
- W5: shared additions: `FormTextField` `multiline` (`short` 132 px / `tall` 260 px, grows to 16 rows), `maxLength` counter (locale-formatted, "212 / 50 000") and `startIcon`; `AppDialog wide` (600 px); `components/StackCard` (the `.card.stack` card, `as typeof Card` for `component="section"`; W2's `StackCard` and W3's `PlaceCard` are the same and can switch); `components/form/HiddenFileInput` and `components/form/useFileDrop` (W2's `LogoUploadCard` copies can switch); `components/SectionColumn` (the `.stack-s` column, now also the profile page's); `test/mocks/respond.ts` (token check, 401, error body; the other mocks can switch); `utils/moveItem`, `utils/coordinate`; Plus / Home icons; palette `stripe` (mockup `--stripe`). The editor sizes live in `mockupTokens.editor` and the stripe in `mockupTokens.stripe`, outside `space` / `color`, so `tokens.css` of the Keycloak theme is unchanged.
- W2 review fix M1/LOW 5: the editor now uses the contract from 8272beb: the current logo's id is `SiteLookDto.logoDocumentId` (no URL parsing any more) and the SVG advice keys come from the generated `SvgRefusalReason`. A logo sent without its id fails closed: publish disabled and an alert under the drop zone asking for a new upload (a new upload carries its own id), so `logoDocumentId: null` is never sent by accident.
- W2 review fix M2/M3: the check's state is shown in the colours card: "Ověřujeme kontrast…" while the draft differs from the last answer, "Kontrast se nepodařilo ověřit" with "Zkusit znovu" after a failed check (the failed colours are kept and re-sent). Rejections and that state sit in an `aria-live="polite"` region; each verdict badge is a `role="status"`, and the colour input's `aria-describedby` names its caption and its verdict.
- W2 review fix LOW 1/2: the preview themes use `colorSchemeSelector: '[data-look-preview="%s"]'` as well as that root selector, so no `--pv-*` variable is ever declared on `<html>` (tested); each inert phone has a visually hidden sentence (scheme, accent, fonts).
- W2 review fix LOW 4/8: the client refuses a logo of another type or over 2 MB with the api's own copy before uploading; an upload error without a code says "Logo se nepodařilo nahrát". The form starts from the colours the api checked (`look.check.*.value`), so "checking" cannot stick on a stored colour the read path replaced.
- W5 review fixes: `utils/plainEmail` mirrors the api's `IsPlainEmail` (only `[A-Za-z0-9._+-]` before the last @, own message `validation.plainEmail`), used by the details e-mail and the staff invite (the web has no walk-in form yet). `utils/plainText` folds U+000B/U+000C into a line break and refuses every other C0 control and DEL except tab, LF, CR (`validation.controlCharacters`) in every details text. The page save and a text save wait for each other (`useIsMutating` on the details mutation key disables the other's submit and the text rows) and each builds its body from the cached `/site` at submit. A refused order (e.g. `PHOTO_ORDER_MISMATCH`, "Pořadí jsme načetli znovu.") rolls the cache back to its snapshot; upload and delete answers are written into the cache. Escape drops a picked photo from anywhere (document listener while a photo is picked). The add tile stays mounted (aria-busy, aria-disabled) during an upload; after a removal focus goes to the next photo, else the add tile, else the card title. Coordinates show as plain decimals (`formatCoordinate`, ≤7 places) with a range message; the counter is part of the field's accessible description; the loading skeleton is a busy status; a drag leaving for a child does not end the drop highlight.
- W5 review LOW 6, decided: no undo for a removed photo. `DELETE /site/photos/:id` deletes the Document and its file at once; an undo would need a deferred delete in the browser, which a closed tab or a navigation loses (the photo would silently stay public) or a soft delete on the api (a contract change for a rare action). The remove button stays one tap with its own label; revisit with a trash/soft-delete card if centres ask.
- W4 QE fix (TEN-4): transitions are off (`transition: none !important`) under `bts-look-pending` and under `bts-look-settling`, which `centre-look.js` sets at the reveal (after a forced style flush) and removes two animation frames later; before, the primary button animated from the base teal to the centre accent for about 230 ms after the reveal, on the cached and the fetched path. The e2e `no frame of the revealed sign-in page shows the base accent (TEN-4)` runs without `test.fail` (passed twice; fails with the previous `bts.css`).

### Deviations

- A1: `.data/` is ignored in the root `.gitignore` (there is no `api/.gitignore`).
- A1: hand-SQL CHECKs beyond design §8: Document storage key format, sha256 hex, positive size, image width/height both-or-neither; `centre_photo.sort_order >= 0`. `DocumentKind` lands with every ERD value (plus `centre_map`), not only the image kinds.
- A1: seed brand values changed per design §8 (jih secondary `#F2C14E`; sever accent `#F5D547`, secondary `#1D4ED8`). `e2e/web/specs/platform-foundation.spec.ts` still expects sever `#1D4ED8` and fails against the reseeded stack until QE updates it (design §10 QE).
- A2: the web still derives its own palette and reads `brand`; after `generate-api` its `ts:check` fails until W1 (expected, W1 lands next).
- A3: `GET /site/public` returns `terms.updatedAt` nullable (an imported text may have no date) and `address: null` only when all four address fields are null.
- A3: an e-mail with surrounding spaces is a 400 (`IsEmail` runs on the raw value); the client trims.
- W1: CssBaseline gained `button, input, select, textarea { font-family: inherit }` (the mockup's base CSS has it): ButtonBase segments rendered in the UA font (Arial) before, so a centre's body font would not have reached them.
- W1: the six `@fontsource-variable/*` packages are pinned exact (5.3.0; `source-sans-3` 5.3.1); manrope moved from `^5.3.0` to exact. The node-typed `fontPairs.test.ts` and `src/test/woff2.ts` run under `tsconfig.node.json` (like `keycloakThemeAssets.test.ts`), which gained the `src/*` path alias.
- W4 (strict): the mockup draws no uploaded-logo variant of `cu-logo-lg` / `.logo i`; the logo `<img>` replaces the tile at the tile's height (32 / 56 px, width from the ratio, `object-fit: contain`), like W1's `CentreLogo`.
- W2 (strict): the logo hint drops "· v e-mailech" from the mockup copy: no e-mail carries the logo yet (copy promises only what the system does).
- W2: design §9 lists a hex text field in `ColourField`; the mockup draws none, so the swatch opens the native picker (it takes hex) and the caption shows the value. Easy to add if the owner wants typing.
- W2: the font select shows "Manrope · Manrope" without the mockup trigger's "(výchozí)"; the option caption says it.
- W3: desktop text pages keep the customer top-bar nav (Profil): `screen-public-text`'s desktop draws none, `screen-public-home` and `screen-sign-in` draw it; one guest layout for every public page (open question below).
- W3: the terms' section heads ("1. Rezervace", bold in `screen-public-text`) render as the first line of their paragraph, not bold: the text is plain (design §5), nothing in it is interpreted.
- W3: the desktop details row keeps the mockup's three-column grid with the hours card omitted: address and contacts take two columns, the third stays empty.
- W5 (strict): photo reordering also works without dragging (WCAG 2.2 SC 2.5.7): tap a photo (pressed state, accent ring), then the photo whose place it takes; Esc cancels; a polite status says where it went. The hint copy says so ("…přetažením, nebo klepnutím na fotku a pak na její nové místo"). Dragging is HTML5 drag and drop on the tiles; a file dropped on "Přidat fotku" uploads.
- W5 (strict): the "Texty" rows for house rules and privacy show "Vyplněno" / "Zatím nevyplněno" instead of the mockup's "Upraveno 12. 10. 2026": the api keeps an edit date for the terms only (`termsUpdatedAt`).
- W5: the text dialog's "Zrušit" is the shared `AppDialog` secondary button (the mockup draws a text button), as in every other dialog of the app.
- W3 owner review (desktop): the details row is two columns (address card, contacts) until the opening-hours card exists, instead of the mockup's three with an empty one; the photo box shows one photo at a time without a native scrollbar, with previous/next buttons (44 px, disabled at the ends) and dots when there is more than one photo (approved strip, design §1).
- W2 review M6: the "Veřejné údaje centra" row links to `/admin/look/details`, which W5 (68e4bee) now serves. The look editor's file input now uses W5's promoted `components/form/HiddenFileInput`.
- Owner request (2026-10-31), no redraw of `screen-public-home`: from 1280 px one or two sports fill the height beside the photo with a larger icon, an odd count's last tile takes the whole row, and from about nine sports the photo stops at 660 px at the top of the band; 4 and 6 sports are unchanged.

### Tradeoffs

- A1: `sharp` 0.35.5 (exact). Installs with the win32-x64 prebuilt on dev Windows (verified: libvips 8.18.7, librsvg 2.63.2); the lockfile carries the linux-x64 and linuxmusl-x64 prebuilts for CI and the `node:24-alpine` image, not yet exercised there.
- A1: a Document row whose file is missing from the store answers 500 (captured), not 404: it is a storage fault, not a client error.
- A3: the seed resets `mapDocumentId` to null but leaves earlier map Documents (row + file) behind, unreferenced and unserved-by-link; harmless in dev, a seed clean-up candidate.
- A3: concurrent details saves with different points: last write wins, and the map linked is the one rendered by the last save (no re-check of the point inside the step).
- A1 review fix: one node process per SVG upload (~150 ms start, ~50 MB) — fine for logos; photos and maps never take the SVG path.
- A1 review fix: SVG refusals all answer `IMAGE_UNREADABLE`; a dedicated code ("SVG feature not supported", e.g. text) would read better in the admin UI but is a contract change (open question).
- W1: all six families' `@font-face` rules ship in the main CSS (about 1 kB each); woff2 files are fetched only for the pair in use.
- W4: `tokens.css` is generated from `tokens.ts`, so a commit that changes `tokens.ts` (W2 adds mockup tokens) must regenerate it (`npm run keycloak-theme`) in the same commit, or `keycloakThemeAssets.test.ts` fails. W4's commit carries `tokens.css` generated from the committed `tokens.ts`.
- W4: about 440 kB of woff2 in the theme (12 files); a page fetches only the faces its pair uses.

### Open questions

- A3 (review L6): no per-centre cap on map renders: each save with a moved point fetches 6 OSM tiles. Fine for admin-only, rare edits; a public or bulk path (data import, XC-27) needs a render cap or queue, decided with the production tile source. Owner: hosting / data-migration.
- A3: OSM tile User-Agent in stage/production must carry a real contact (env required there); dev default `BookTheSport-dev/0.1 (development; low volume)` has none. Owner: hosting (with the production tile-source question).
- A1 review LOW 11: the audit log stores old/new values of every changed field; there is no per-entity allowlist of fields that may enter it (PII such as contact e-mail/phone lands verbatim). Owner: architect (with XC-26).
- A1 review LOW 12: GDPR anonymisation must also reach `audit_log_entry.old_values`/`new_values`, which are append-only for both runtime roles (no UPDATE): the erasure path needs its own owner-level routine. Owner: architect + legal.
- A1 review LOW 14: files whose row insert failed after a crash between `put` and the row step, and files of rows removed while `removeFiles` failed, stay on disk unreferenced; an orphan sweeper (store listing vs `document.storage_key`) is not built. Owner: hosting/ops follow-up.
- A1 review: a dedicated error code for refused SVG features (text, filters) instead of `IMAGE_UNREADABLE`, so the admin UI can say "convert text to outlines". Owner: design/web.
- W1: sever's dark `accentStrong` derives to `#FFFFFD` (near white): readable, but the active nav pill loses the yellow hue in dark mode. Owner: architect (A2 derivation) — confirm or cap like the dark fill.
- W4: `register.ftl` still has the T6 inline `onsubmit` handler, so a strict `script-src` CSP on the Keycloak pages is not possible yet; `centre-look.js` itself needs no inline script, no eval, and only `connect-src` to the centre origins. Owner: hosting (realm CSP header) with a register.ftl follow-up.
- W4: first-paint residual (design §12) confirmed: a first Keycloak page per tab stays hidden until centre-context answers (325 ms observed on dev), at most 1.5 s.
- W2: `SiteLookDto` carries the logo only as an image, without its Document id; the editor takes the id from the URL (`/api/files/<id>`) to keep the current logo on publish. Owner: A2 — add `logoDocumentId` to `SiteLookDto`.
- W4 review (b), hardening not done: an allow-list of centre hosts in the theme (`CENTRE_BASE_DOMAINS` subdomains + custom domains) would also stop an origin coming from a mis-registered client redirect URI; today the client's registered redirect URIs are the only gate. Owner: hosting (with the production redirect-URI set).
- W4 review: the api has no maximum length for a centre name; the theme caps it at 120 (the tagline limit). Owner: platform-administration (centre create/edit DTO).
- W3: the map image was not seen on the real stack: the seed leaves `mapDocumentId` null and saving details on the shared dev DB (jih/sever) was not allowed during the run; covered by component tests and A3's api evidence. QE: save details once (or let the seed render the map) before the public-home checks. Owner: QE.
- W3: desktop top-bar nav on the public text pages (Deviations) — keep, or a nav-less guest bar as `screen-public-text` draws. Owner: design.
- W3: in dark mode a MUI `Card` (address card, text card) keeps Paper's elevation overlay and reads lighter than a `ListSurface` list next to it (app-wide, pre-existing; a `MuiCard` `backgroundImage: 'none'` override would align it with the mockup's single `--paper`). Owner: web/theme.
- W3: e2e expectations broken by the public `/`: `e2e/web/specs/staff.spec.ts` opens `centreUrl('jih', '/')` and expects the sign-in redirect (lines 35, 68, 142, 208, 239, 258, 287) → open `/start` instead. `accounts-sign-in.spec.ts` (`/?error=…`) and `platform-foundation.spec.ts` (no-centre `/`) are unaffected. Owner: QE.
- W5: the runtime check on jih bumped the terms twice (edit + restore): jih's terms are version 3 with the seed text, and jih now has a map image (restoring the seed point rendered one). The next seed run resets both. Owner: QE (expect version > 1 on a used dev DB).
- Deviation (owner, 2026-11-01): the Keycloak pages take the light or dark mode chosen in the app through `bts_color_mode` on the authorization URL, kept in sessionStorage by `centre-look.js`; no redraw, both modes already exist. Without a chosen mode they follow `prefers-color-scheme` as before.
