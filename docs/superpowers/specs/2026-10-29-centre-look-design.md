# centre-look: design (software-architect)

Effective fidelity is **strict**. Anchors: `screen-admin-look` and `screen-public-home`. Spec refs: TEN-1, TEN-2, TEN-3, TEN-4, TEN-6, ADM-3, XC-19, XC-24, XC-26, ARC-4, NFR-7. TEN-5 is out of scope.

## 1. Scope decisions

- **ADM-3 stays here.** It covers the look editor with live preview and the public-details editor. Card draft for `centre-administration`: "ADM-3 delivered by [[centre-look]]".
- **The public home (`/`) shows only data that exists today.** That is the hero (photos, logo, name, tagline, description), the address card with a map image and a "Navigovat" link, the contacts, and links to the terms, operating rules and privacy texts.
  - The activity cards and the opening-hours card are left out completely, with no placeholders. Their owner cards (resources-opening-hours, customer-booking) add those sections later.
  - The card's seed line "opening hours Po–Pá 7–22, So–Ne 8–22" moves to resources-opening-hours.
- **Two screens have no canonical visual.** These are the admin public-details editor (reached from the "Veřejné údaje centra" item on `screen-admin-look`) and the text page for terms, rules and privacy. Under strict fidelity, team-lead must run `/generate-mockups-from-spec` in gap mode before W3's text pages and W5. Proposed new anchors: `screen-admin-centre-details` and `screen-public-text`.
- **`GET /fonts` is dropped.** The curated list is the api enum `FontPair`, which reaches web through the generated client. The web keeps an exhaustive `Record<FontPair, …>`, so drift fails `ts:check`.
- **Tertiary colour: not editable in v1.** The mockup shows only an accent and one secondary colour. The `tertiary_color` column stays in the schema (approved ERD) and stays null, and no DTO accepts it. Running implementation note: "TEN-2 'two or three': v1 = two, per strict mockup".
- **"Zveřejnit vzhled" means publish = `PUT /site/look`.** Unsaved edits live only in form state. A logo upload creates a Document that is not live; it becomes live only when publish links it, which matches the mockup caption "zákazníci po zveřejnění". The public-details editor saves directly.

## 2. Contrast (TEN-3): one algorithm, on the api

- **The api is the only implementation.**
  - `web/src/utils/color.ts` and `web/src/app/brand.ts` (`deriveBrand`, and `brand.test.ts`) move to `api/src/site/look/colour.ts` and `palette.ts`; the web copies are deleted.
  - The api computes the full palette and serves it in centre-context.
  - The web applies it and never derives anything.
  - The live preview calls `POST /site/look/check`, debounced at 250 ms.
  - The palette is computed on every read and never stored (ERD Choice 24).
- **Rule R1 (blocking, light scheme, the colour as entered; applies to accent and secondary).**
  - `onColour` is whichever of white `#FFFFFF` or the hue ink contrasts more. The hue ink has the L and C of `tokens.dark.onAccent` `#06201C`, at the colour's own hue.
  - The colour is readable when that contrast is at least 4.5:1, measured unrounded.
  - Darkening to black is **removed**. With black as a candidate every colour passes, so nothing could ever be rejected, which contradicts both the mockup and TEN-3.
  - When the colour fails: 400 `BRAND_COLOUR_UNREADABLE`, with `details` naming the failing fields (`['accent']`).
  - The check endpoint returns `suggestion`: the nearest OKLCH lightness (same hue, chroma clamped to gamut, step 0.005, rechecked after rounding to hex) that passes R1.
- **Rule R2 (derived, never rejected; this resolves the WCAG 1.4.11 open question).** The accent is used as a fill only, with `onAccent` text on it. Every mark and every piece of accent-coloured text uses derived colours:
  - `accentInk` (new token): the accent's lightness moved until it is at least 4.5:1 against both `canvas` and `surface` of that scheme. 4.5 rather than 3 because tertiary text buttons and links are accent-coloured text. It is used for the focus ring, the selection ring, availability dots, links and text buttons.
  - `accentStrong`: the existing OKLCH step, then adjusted to at least 4.5:1 against `accentTint` (active navigation text).
  - Dark scheme: `accent` = `darkStep` (as today), then lightened until its `onAccent` passes R1. `accentInk` and `accentStrong` are adjusted the same way against the dark `surface`, `canvas` and tint. `accentTint` is mixed 7 % (light) and 18 % (dark), as today.
  - Secondary: `onSecondary` follows R1; the same fill is used in both schemes.
  - Invariant: accent `#0F7C6E` returns the base tokens verbatim, light and dark (`#0F7C6E` reaches 4.82:1 on `canvas`, so ink = accent).
- **Base values on the api** live in `api/src/site/look/base-design.ts`. An api e2e test parses the JSON block of `docs/design-language.md` §7 and asserts equality, so the duplicate cannot drift silently.
- **Reading never fails.** If a stored colour fails R1 (for example after the algorithm changes or data is imported), the read path uses its suggestion.
- **Seed reconciliation.**
  - `#FFFF66` is **accepted**: dark ink reaches 15.5:1, and the 1.0:1 against `canvas` no longer matters because marks use `accentInk`. A 3:1 accent-versus-canvas rule would also reject the card's own Sever yellow `#F5D547` (1.38:1), so it is not used.
  - The rejection example becomes the mockup's `#D9534F`: 3.96:1 with white, 4.17:1 with the base ink.

## 3. Documents, logo and photos

- **Storage.**
  - New `DocumentStore` port in `api/src/documents/store/` with a `filesystem` driver.
  - Env `DOCUMENT_STORE_DIR`: dev `./.data/documents` (add `.data/` to `api/.gitignore`); the e2e harness uses an `mkdtemp` directory per run.
  - Keys are `<centreId>/<documentId>.<ext>`, the driver asserts them against a regex, and writes go to a temp file then rename.
  - The object-storage driver belongs to the hosting decision (XC-18, open question). There are no secrets in this card.
  - Write order: file first, then the database step; if the database step fails, the file is deleted. Replaced files are deleted after commit, best effort, with a log line.
- **Image pipeline** (`api/src/documents/image-pipeline.ts`, new dependency `sharp`; `limitInputPixels` 50 MP; type detected from magic bytes or sharp metadata, never from the declared mime type):
  - **Logo:** SVG, PNG, JPEG or WebP, at most 2 MB. A raster must be at least 512 px on its longer side (mockup).
    - SVG is **rasterised** to PNG. Before rasterising, it is rejected if it contains `<!DOCTYPE`, `<!ENTITY`, or any `href` / `xlink:href` that is not `#…` or `data:image/…`. The original SVG is not kept.
    - Output: PNG, at most 1024 px on the longer side, metadata stripped.
  - **Photo:** PNG, JPEG or WebP, at most 10 MB, at least 800 px on the longer side.
    - Rotated by EXIF orientation, then all metadata stripped (GPS), output WebP q80 within 2400×2400.
  - Multer runs with memory storage and `limits.fileSize`; an oversized upload answers 413 `FILE_TOO_LARGE`.
- **Serving: `GET /files/:documentId`.**
  - `@Public()`, centre required, `@ManualTenantTransaction()`: the row is looked up in `TenantDb.run` and the bytes are streamed outside it.
  - Only `sensitivity = public` is served; anything else, or another centre's id, answers 404.
  - Headers: the stored `Content-Type` (only `image/png` or `image/webp` ever), `Cache-Control: public, max-age=31536000, immutable` (Documents are immutable; a new upload gets a new id), `ETag` = sha256, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cross-Origin-Resource-Policy: cross-origin` (the Keycloak page uses the logo).
  - DTO URLs are browser-facing `/api/files/<id>` (constant `BROWSER_API_PREFIX`, per ADR-0009).
- **Logo in the boot script.** centre-context carries `logo: { url, width, height }`. Every `<img>` gets `width` and `height`, so there is no layout shift. The image loads after paint, which is fine: it is content, not design values.
- **Header logo.** An uploaded logo replaces the initials mark; the name stays as text (mockup composition).
- **Photos.** At most 12 per centre (400 `PHOTO_LIMIT_REACHED`), shown in `sortOrder`. The hero is a scroll-snap strip inside the mockup's single photo box. That is a running note that needs a brainstorming record under strict fidelity.

## 4. Font pairs (TEN-2, ARC-4)

- **The four pairs** (all SIL OFL 1.1, self-hosted via `@fontsource-variable/*`), API key → heading / body:
  - `manrope` → Manrope / Manrope (the default)
  - `outfit_inter` → Outfit / Inter
  - `sora_source_sans_3` → Sora / Source Sans 3
  - `fraunces_inter` → Fraunces / Inter
- **Diacritics.** W1 acceptance must verify that each pair's woff2 covers ěščřžýáíéůúťďňľĺŕôä. Outfit's latin-ext coverage is the one I am not sure of. A pair that fails is removed from the enum and recorded in the running notes; it is not silently swapped.
- **Typography rule.** Headings (`h1`, `h2`) use the heading family; everything else uses the body family. Figures and prices stay on the body font, which carries tabular numbers.
- **Column.** `font_pair_key text NOT NULL DEFAULT 'manrope'`, with **no CHECK** (ERD: "curated list in code"). The api validates writes, and an unknown key reads as `manrope`, so removing a pair later needs no migration.
- **Loading.**
  - `web/src/app/fonts.ts` imports the CSS of all families. These are `@font-face` declarations only; files are fetched only when used.
  - Before `createRoot().render`, `main.tsx` awaits `waitForFonts(pair)`: `document.fonts.load()` for the heading at 700 and the body at 400, with Czech sample text so the latin-ext subset loads too, raced against a 1200 ms timeout.
  - Meanwhile the inline boot shell paints the base canvas, which is the same for every centre. So there is no flash of the wrong look and no shift on a cached visit; a timeout falls back to swap.
- **Keycloak** gets the same files through the generator (§6).

## 5. Public details (TEN-6, XC-19, XC-26)

- **Fields.** All plain text, React-escaped, never HTML or markdown, no autolinking. Empty strings are trimmed to null.
  - `tagline` ≤120 and `description` ≤600.
  - Address: `addressStreet` ≤120, `addressPostalCode` ≤12, `addressCity` ≤80, `addressNote` ≤120 (for example "parkování zdarma").
  - Location: `latitude` and `longitude` as double precision, both or neither (400 `MAP_LOCATION_INCOMPLETE`; CHECK on ranges and on both-or-neither).
  - Contact: `contactPhone`, stored as E.164 through the existing phone util (400 `INVALID_PHONE`), and `contactEmail`, lower-cased (CHECK).
  - Texts: `termsText`, `rulesText` and `privacyText`, ≤50 000 each. They render as paragraphs split on blank lines, with `white-space: pre-line`.
- **Map.**
  - No third-party embed on public pages.
  - When the location changes, the api renders a **static map image server-side** from OSM tiles: z16, 3×2 tiles stitched, cropped to 768×320, a pin composited, WebP. It is stored as a public Document of new kind `centre_map`. Viewers' IPs never reach a third party.
  - The caption shows "© OpenStreetMap contributors".
  - Env: `MAP_TILE_URL_TEMPLATE` (default `https://tile.openstreetmap.org/{z}/{x}/{y}.png`), `MAP_TILE_USER_AGENT` (the OSM policy requires an identifying user agent), `MAP_TILE_TIMEOUT_MS`.
  - If the tile fetch fails, the details still save, the map image stays as it was (null on first save), and a warning is logged.
  - "Navigovat" links to the Mapy.com URL API route. web-dev confirms the parameter order from the public developer.mapy.com docs.
- **Terms version.** Any change of the normalised `termsText` (trimmed, `\r\n` → `\n`, null → text included) increments `termsVersion` and sets `termsUpdatedAt` in the same transaction.
  - The seed sets the text on version 1 (seed only), which closes "termsVersion 1 has no text".
  - Onboarding still records the current `termsVersion` (existing `me.service`).
  - The onboarding terms consent card gets a "Zobrazit podmínky" link that opens a dialog with the text. That is a small addition to the `screen-sign-in` flow and a running note under strict fidelity.

## 6. Keycloak branding (closes open question Q1)

**Recommendation:** the theme takes the look client-side from the `redirect_uri` origin. A realm or client per centre is rejected: it needs admin-API sync (ADR-0003, ADR-0009).

- **Script.** `keycloak/themes/bookthesport/login/resources/js/centre-look.js` is a static, hand-written theme resource, loaded synchronously in the `<head>` of `template.ftl`.
  1. On the first page it reads `redirect_uri` from `location.search`. Keycloak has already validated it against the registered URIs, or the page would not render.
  2. It accepts only `https:`, or `http:` on `*.localhost`, and stores the origin in `sessionStorage['bts-centre-origin']`. Later pages (`login-actions/*`) read it from there.
  3. It fetches `GET <origin>/api/centre-context` (**JSON only — never the `.js` route, never centre script**).
- **Validation before applying.**
  - Every colour must match `^#[0-9A-F]{6}$`.
  - `fontPair` must be in the allow-list.
  - The logo URL must match `^/api/files/[0-9a-f-]{36}$` and is prefixed with the origin.
  - The name is set with `textContent` only.
- **Applying.**
  - Colours are set as `style.setProperty('--bts-brand-<scheme>-<token>', v)`. The generated `tokens.css` resolves `--bts-accent: var(--bts-brand-light-accent, #0F7C6E)` and so on, so no CSS text is ever built from data.
  - The font pair is applied with `data-bts-font-pair` on `<html>`.
- **No flash.**
  - Cached context in `sessionStorage['bts-centre-look:<origin>']` is applied synchronously.
  - Otherwise `<html class="bts-look-pending">` hides the body until the fetch resolves, for at most 1500 ms, then falls back to the base design.
  - A failure or any invalid field also gives the base design.
- **api.** CORS on `GET /centre-context` (JSON) only: `Access-Control-Allow-Origin: <KEYCLOAK_PUBLIC_ORIGIN>` (new env), with no credentials and `Vary: Origin` added. Any other origin gets no ACAO header. The `.js` route stays without CORS.
- **Generator.** `web/scripts/keycloak-theme-assets.ts` adds the woff2 files (latin and latin-ext) of every pair family, `@font-face` rules, and per-pair `--bts-font-heading` / `--bts-font-body` under `[data-bts-font-pair=…]`. It also emits the brand fallback variables, including the new `--bts-accent-ink`.
- **Templates.** `template.ftl` marks the name and logo slots (`data-bts-centre-name`, `data-bts-centre-logo`); "BookTheSport" and the initials remain the fallback.

## 7. API contract

Tag constants `SITE_TAG='site'` and `FILES_TAG='files'`. Admin routes sit on class-level `Access.staff(StaffRoleEnum.CENTRE_ADMIN)`. Public routes are `@Public()` with the centre required.

| Verb, route | Access | Body → response | Errors |
|---|---|---|---|
| GET `/site` | centre_admin | → `SiteAdminDto { look: SiteLookDto, details: SiteDetailsDto, photos: CentrePhotoDto[] }` | 401, 403, 404 |
| POST `/site/look/check` (no write) | centre_admin | `LookColoursDto { accent, secondary }` → 200 `LookCheckDto` | 400 format |
| PUT `/site/look` | centre_admin | `UpdateSiteLookDto { accent, secondary, fontPair: FontPair, logoDocumentId: uuid \| null }` → 200 `SiteLookDto` | 400 `BRAND_COLOUR_UNREADABLE`, `INVALID_LOGO` (not an unlinked or current `centre_logo` Document of this centre) |
| POST `/site/logo-uploads` (multipart `file`, ManualTenantTransaction) | centre_admin | → 201 `UploadedImageDto { documentId, url, width, height }` | 400 `FILE_TYPE_NOT_ALLOWED`, `IMAGE_TOO_SMALL`, `IMAGE_UNREADABLE`; 413 `FILE_TOO_LARGE` |
| PUT `/site/details` (ManualTenantTransaction: save, tiles outside the transaction, map Document) | centre_admin | `UpdateSiteDetailsDto` (every §5 field required as `T \| null`) → 200 `SiteDetailsDto` (+ `termsVersion`, `termsUpdatedAt`, `mapImage`) | 400 `INVALID_PHONE`, `MAP_LOCATION_INCOMPLETE`, validation |
| POST `/site/photos` (multipart, Manual) | centre_admin | → 201 `CentrePhotoDto { id: int, url, width, height, sortOrder }` | 400 as for the logo, plus `PHOTO_LIMIT_REACHED`; 413 |
| PUT `/site/photos/order` | centre_admin | `{ photoIds: int[] }` (an exact permutation) → 204 | 400 `PHOTO_ORDER_MISMATCH` |
| DELETE `/site/photos/:photoId` | centre_admin | → 204 | 404 |
| GET `/site/public` | Public | → `PublicSiteDto { tagline, description, address: {street, postalCode, city, note} \| null, location: {latitude, longitude} \| null, mapImage, contactPhone, contactEmail, photos: ImageDto[], terms: {text, version, updatedAt} \| null, rulesText, privacyText }`; `private, no-cache` | 404 `CENTRE_NOT_FOUND` |
| GET `/files/:documentId` | Public | bytes | 404 |
| GET `/centre-context` and `.js` | Public (unchanged) | `brand` is **replaced** by `look: CentreLookDto { fontPair, logo: ImageDto \| null, palette: { light: SchemePaletteDto, dark: SchemePaletteDto } }` | — |

- **`SchemePaletteDto`** = `{ accent, onAccent, accentTint, accentStrong, accentInk, secondary, onSecondary }`, every one a hex string with pattern `^#[0-9A-F]{6}$`.
- **`LookCheckDto`** = `{ accent: ColourCheckDto, secondary: ColourCheckDto, palette: SchemePalettes | null }`. `palette` is null when either colour is unreadable.
- **`ColourCheckDto`** = `{ value, readable, onColour, contrastWithWhite, contrastWithInk, darkValue: string | null, suggestion: { value, contrast } | null }`. Ratios have 2 decimals. The web floors to 1 decimal, so "4,5" is never shown next to a rejection.
- **`SiteLookDto`** = `{ accent, secondary, fontPair, logo, check: LookCheckDto }`.
- **Hex input** accepts either case and is upper-cased by a `Transform`; the database CHECK stays upper case.
- **New `ErrorCode` values, all added in A1:** `BRAND_COLOUR_UNREADABLE`, `INVALID_LOGO`, `FILE_TYPE_NOT_ALLOWED`, `FILE_TOO_LARGE`, `IMAGE_TOO_SMALL`, `IMAGE_UNREADABLE`, `PHOTO_LIMIT_REACHED`, `PHOTO_ORDER_MISMATCH`, `MAP_LOCATION_INCOMPLETE`. Each needs cs and en `errors.*` copy.
- **Concurrency:** last write wins (admin-only, rare). Noted, no version column.
- **Client impact:** web regenerates. The `brand` → `look` change breaks web, so W1 lands right after A2.
- **Audit (XC-26).** This card implements `AuditLogEntry` and `AuditService` (`api/src/audit/`).
  - `record({ entityType: 'CentreSite' | 'CentrePhoto', entityId, oldValues, newValues })` writes inside the current tenant transaction, or inside the `TenantDb.run` step on manual routes, so the change and its audit row are atomic.
  - It records only the changed fields.
  - Actor: the staff member's `UserAccount` id and `ActorKind.staff`. If `StaffAccess` lacks the account id, it is added.
  - Old and new null mean create or delete.

## 8. Schema delta (one migration: `npx prisma migrate dev --create-only --name centre_look`)

- **`CentreSite`, new columns:**
  - `logoDocumentId?`, `mapDocumentId?`: composite FK `(centre_id, x) → document(centre_id, id)`, Restrict, two named relations.
  - `fontPairKey String @default("manrope")`.
  - `tagline?`, `description?`, `addressStreet?`, `addressPostalCode?`, `addressCity?`, `addressNote?`.
  - `latitude Float?`, `longitude Float?`.
  - `contactPhoneE164?`, `contactEmail?`.
  - `termsText?`, `rulesText?`, `privacyText?`, `termsUpdatedAt DateTime? @db.Timestamptz(3)`.
  - `updatedBy String?`.
  - Hand-SQL CHECKs: latitude/longitude ranges and both-or-neither; E.164; lower-case e-mail.
- **`Document` (new, `document`):**
  - Columns: `id uuid(7)`, `centreId`, `subjectProfileId?` (composite FK to `customer_profile`, Restrict, unused yet but approved), `kind DocumentKind`, `sensitivity DocumentSensitivity`, `storageKey @unique`, `encryptionKeyRef?`, `retainUntil? @db.Date`, `contentType`, `byteSize Int`, `sha256`, `imageWidth Int?`, `imageHeight Int?`, plus the audit block.
  - `@@unique([centreId, id])`.
  - Grants: bts_app SELECT, INSERT, DELETE; **REVOKE UPDATE** (immutable).
- **`CentrePhoto` (new, `centre_photo`):** `id Int autoincrement`, `centreId`, `documentId` (composite FK, Restrict), `sortOrder Int`, audit block + `updatedBy`; `@@unique([centreId, id])`, `@@unique([centreId, documentId])`.
- **`AuditLogEntry` (new, `audit_log_entry`):**
  - Columns: `id BigInt autoincrement`, `centreId?` (null = platform action, invisible to bts_app through RLS; WITH CHECK blocks bts_app from inserting null), `actorAccountId?` (plain FK to `identity_user_account`, **SetNull**: UserAccount is hard-deleted under GDPR and RI actions run as the table owner), `actorKind ActorKind`, `entityType`, `entityId`, `oldValues Json?`, `newValues Json?`, audit block.
  - `@@unique([centreId, id])`, `@@index([centreId, entityType, entityId, createdAt])`.
  - REVOKE UPDATE and DELETE from bts_app (append-only, as for `customer_consent`).
- **Enums:** `ActorKind`, `DocumentKind` (+ `centre_map`), `DocumentSensitivity`, as in the ERD.
- **RLS:** `SELECT app_enable_tenant_rls('document' | 'centre_photo' | 'audit_log_entry')`. `tenancy-invariants.e2e-spec.ts` then covers the new tables automatically.
- **ERD delta** (`docs/erd.md`, same commit; line 4 = `Last updated: <date> — centre-look`).
  - Diagram 1, CentreSite:
    ```
    CentreSite {
      uuid id PK
      uuid centreId FK, UK
      uuid logoDocumentId FK "nullable"
      uuid mapDocumentId FK "nullable, static map image"
      string accentColor
      string secondaryColor
      string tertiaryColor "nullable, not editable in v1"
      string fontPairKey "curated list in code, default manrope"
      int termsVersion "bumped on every terms text change"
    }
    ```
  - Enums: `DocumentKind` gains `centre_map`.
  - Entities rows:
    - CentreSite: "…look (logo, accent + secondary, font pair key; contrast checked on write, palette derived on read) and public details (tagline, description, address, map point and its static map image, phone, e-mail, terms / rules / privacy texts as plain text, terms version and date)".
    - Document: "…bytes in the document store (filesystem driver in v1); images re-encoded on upload, with pixel size; immutable".
  - New Design choices:
    - **24.** Derived palette is computed on read, never stored.
    - **25.** `fontPairKey` is text without a CHECK; unknown reads as the default.
    - **26.** The map is a server-rendered OSM image stored as a Document, never a third-party embed.
    - **27.** Document width, height, type, size and sha256 columns (for no-shift images and ETags).
- **Seed (final; supersedes the card's values).** Images are produced by the seed through the same pipeline and store driver: original SVG marks we author, and generated abstract gradient photos. No third-party images.
  - **jih:**
    - Look: accent `#0F7C6E` (platform-foundation's value, which is the base, so jih also proves the verbatim-base invariant), secondary `#F2C14E` (dark `onSecondary`), `manrope`, logo SVG → PNG.
    - Details: the mockup's tagline and description; address `Jižní 1234/5`, `639 00 Brno`, "parkování zdarma" (the mockup wins over the card's "Jižní 12"); a point in Brno-jih; `+420 500 100 200`; `recepce@sportcentrum-jih.cz`.
    - Content: 3 photos; terms, rules and privacy sample texts; `termsVersion` 1.
  - **sever:** accent `#F5D547` (resolves to dark `onAccent` and an olive `accentInk`), secondary `#1D4ED8`, `outfit_inter`, no logo (initials fallback), address and phone only, no photos or texts (empty states).
  - **skript:** unchanged, plus a tagline containing `</script><img src=x onerror=alert(1)>` (XC-19).
  - **New realm user `test-sever-admin`:** seeded TOTP per ADR-0020, sever `centre_admin`. Needed for the cross-centre 404 and the sever look.
  - Rejection fixture: `#D9534F`.

## 9. Web

- **Theme.**
  - `createAppTheme(look: CentreLook | null, opts?: { cssVarPrefix?, rootSelector?, schemes? })`.
  - Palette: `primary` = {accent, onAccent, dark: accentStrong}; new `accentInk`; `secondary` = {main, contrastText}. `basePalette.ts` comes from tokens, for no centre.
  - `focusRing` and every non-fill use of `primary.main` switch to `accentInk`: SelectableCard ring, date-picker dots, text buttons, links. web-dev greps for them.
  - The app holds the theme in state, so after publish the admin's shell updates from the `PUT` response.
- **Look editor** (`/admin/look`; StaffLayout "Nastavení › Vzhled" for centre_admin only; `web/src/features/site-look/`):
  - `LookView`: the mockup's two-column grid `minmax(0,1fr) 548px`, stacked below `md`.
  - `LogoUploadCard`: drop zone and file input; the upload previews immediately and goes live on publish.
  - `ColourField`: swatch with a native colour input, hex field, verdict badge "Kontrast OK x : 1" or "Nelze použít", explanation line, and a suggestion row with "Použít".
  - `FontPairSelect`: AppSelect with label and caption options (dropdown, per the owner's preference).
  - `LookPreview`: two mini phones, light and dark, built from the existing customer components under scoped preview themes (`cssVarPrefix` `pv-light` / `pv-dark`, `rootSelector` on the preview node), with palette and fonts from the check response. If the check returns no palette, the last valid one is kept.
  - `useLookCheck` (debounced mutation) and `look.schema.ts`.
  - "Zveřejnit vzhled" is disabled while unchanged, pending or unreadable.
- **Public pages.**
  - `/` → `PublicHomeView` in `CustomerLayout`, which gains a guest mode with a "Přihlásit se" button.
  - `IndexRedirect` moves to `/start`, which becomes the default sign-in return target.
  - `/terms`, `/rules`, `/privacy` → `CentreTextView`, with a version line on terms. These pages need their mockup first.
  - Onboarding gets `TermsDialog`.
  - Admin details editor `/admin/look/details` (W5, after its mockup): fields per §5, photo grid with upload, reorder and delete.
- **Boot.** `main.tsx` awaits `waitForFonts`. `CentreLogo` shows the logo `<img width height alt="">` or the initials.
- **i18n.** Namespaces `look.*`, `siteDetails.*`, `publicHome.*`, `centreText.*`, plus the `errors.*` codes, all in cs and en via `t()`.
- **Dependency-cruiser.** New api rule `documents-store-private`: from `^src/(?!documents/)` to `^src/documents/store/` (only `DocumentService` touches the store). The web feature boundaries are covered by the existing rules.

## 10. Tasks (at most 3 in parallel)

| # | Owner | Depends on | Contents (paths) |
|---|---|---|---|
| A1 | api-dev | — | Schema, migration and ERD (§8); `src/audit/*`; `src/documents/{documents.module,document.service,image-pipeline}.ts` + `store/{document-store,filesystem.driver}.ts`; `src/files/files.controller.ts`; config `DOCUMENT_STORE_DIR` (Joi, `AppConfigService`, `.example.env`, `test/config/.env.test`); all new `ErrorCode` values; `src/site/site.module.ts` skeleton; seed (`prisma/seed/site.seed.ts`, `prisma/seed/assets/*`); realm user `test-sever-admin`; depcruise rule. Tests: `test/files/files.e2e-spec.ts`, `test/audit/audit-log.e2e-spec.ts` (append-only privileges). |
| A2 | api-dev | A1 | `src/site/look/{colour,palette,base-design,site-look.controller,site-look.service,site-look.dto,site-look.mapper}.ts`; logo uploads; centre-context `look` (+ `CentreLookDto`); CORS for `KEYCLOAK_PUBLIC_ORIGIN`. Tests: `test/site/site-look.e2e-spec.ts` (colour table: base verbatim, `#F5D547`, `#FFFF66` accepted, `#D9534F` rejected + suggestion, dark derivations pass; §7 JSON parity), `test/centre/centre-context.e2e-spec.ts` extended. |
| A3 | api-dev | A1 (parallel with A2) | `src/site/details/*`, `src/site/photos/*`, `src/site/public/*`, `src/apis/map-tiles/*` (env `MAP_TILE_*`, MSW handler asserting the User-Agent); terms bump. Tests: `test/site/site-details.e2e-spec.ts`, `site-photos.e2e-spec.ts`, `public-site.e2e-spec.ts`. |
| W1 | web-dev | A2 | Regenerate the client; theme from palette, `accentInk` migration, delete `brand.ts` and `utils/color.ts`; `app/{fontPairs,fonts,basePalette}.ts`, `centre/waitForFonts.ts`, `CentreLogo`; diacritics verification. |
| W2 | web-dev | W1 | Look editor, nav item, route `ADMIN_LOOK_ROUTE`. |
| W3 | web-dev | W1, A3, `screen-public-text` mockup | Public home, guest `CustomerLayout`, `/start`, text pages, `TermsDialog`. |
| W4 | web-dev | W1 (A2 CORS) | Keycloak: generator, `js/centre-look.js`, `template.ftl`, `bts.css` (`accentInk`, font variables). |
| W5 | web-dev | A3, `screen-admin-centre-details` mockup | Details editor and photo management. |

Order: A1 → (A2 ∥ A3) → W1 → (W2 ∥ W3 ∥ W4) → W5 → QE. Run the gap mockups during A1.

**Security test plan** (api e2e, every admin route):
- 401 without a token.
- 403 `TWO_FACTOR_REQUIRED` for a token without OTP.
- 403 `FORBIDDEN` for `test-reception`.
- 404 for `test-sever-admin` on the jih host, and for `test-customer`.
- Whitelist 400s: `tertiary`, `palette`, `termsVersion` in a body.
- Pattern 400s: `#12345`, `red`.
- An SVG with `<script>` / `onload` is stored and served as `image/png` with the sandbox CSP.
- An SVG with `<!ENTITY` or an external `href` → `IMAGE_UNREADABLE`.
- A text file renamed `.png` → `FILE_TYPE_NOT_ALLOWED`.
- `/files` with a jih id on the sever host → 404; a non-public kind → 404.
- CORS: the Keycloak origin gets ACAO; `Origin: https://evil.example` gets none; the `.js` route never has CORS.
- Every write leaves one `AuditLogEntry` with the actor and the changed fields.

**Real-runtime evidence per task** (token: `CODE=$(cd e2e && npm run -s totp -- test-centre-admin)`, then the direct-grant curl from `.wiki/dev-environment.md`; api at `localhost:8080/c/<slug>/…`):
- **A1:** `curl -i localhost:8080/c/jih/files/<seeded logo id>` → 200, `image/png`, immutable cache, CSP sandbox; the same id via `/c/sever/` → 404.
- **A2:** `POST /c/jih/site/look/check {"accent":"#D9534F","secondary":"#F2C14E"}` → `readable:false` + suggestion. `PUT /site/look` with it → 400 `BRAND_COLOUR_UNREADABLE`; with the suggestion → 200. `GET /c/jih/centre-context` shows the palette. `curl -F file=@logo.svg …/site/logo-uploads` → 201. `-H 'Origin: http://localhost:8180'` → ACAO. The seed look is restored afterwards.
- **A3:** `PUT /site/details` changing `termsText` → `termsVersion` +1; `GET /c/jih/site/public` reflects it; the map image is served from `/files`; `test-reception` → 403.
- **W1, W2, W3, W4, W5:** an agent-browser pass through real login (`test-centre-admin` + TOTP) on `jih.localhost:5173` and `sever.localhost:5173`, asserting the `--mui-palette-primary-main` and `accentInk` variables and the font family.
  - W2: reject `#D9534F` → "Použít" → publish → customer reload shows the new accent.
  - W3: `/` as a guest on jih and sever; skript shows the escaped tagline.
  - W4: Keycloak sign-in from sever shows a yellow button with dark text and Outfit headings; from jih it shows the logo.

**QE.** `e2e/web/specs/centre-look.spec.ts`:
- Editor flow; logo upload (PNG + hostile SVG fixtures).
- Public home for jih, sever and skript.
- XC-24 matrix: 2 brandings (jih, sever) × 375 / 768 / 1280 on the public home, the admin look editor and the Keycloak sign-in.
- TEN-4: hard reload of jih after sever, with an init-script recorder of the first-paint colours and font.
- Keycloak branding with a cleared `sessionStorage`.
- `afterAll` restores the seed look through the api.
- Update the specs from earlier cards that assume `/` redirects to sign-in or that sever's accent is `#1D4ED8`.

## 11. ADR drafts (for `/wiki-sync`)

- **ADR-0024 — Centre palette derived on the api.**
  - R1 as blocking: text on a fill reaches 4.5:1 with white or the hue ink, without darkening to black; rejected with the nearest compliant lightness.
  - R2: `accentInk` and `accentStrong` are derived to 4.5:1 for every mark and every accent-coloured text, which resolves WCAG 1.4.11.
  - The palette is served in centre-context; the web only applies it, and `deriveBrand` is removed.
  - Extends ADR-0011.
- **ADR-0025 — Documents.**
  - Files sit behind a `DocumentStore` port (filesystem driver in v1, `DOCUMENT_STORE_DIR`; object storage decided with hosting).
  - Uploads are re-encoded server-side: SVG rasterised, metadata stripped.
  - Public files are served at `/api/files/:id`, immutable, with `nosniff` and a sandbox CSP.
  - This is a dev-environment change.
- **ADR-0026 — Curated font pairs.** Four OFL pairs, self-hosted via `@fontsource-variable`; the key list is the api enum; the first render waits up to 1.2 s for the pair.
- **ADR-0027 — Centre look on the Keycloak pages.**
  - The theme script reads the `redirect_uri` origin, fetches the centre-context JSON, validates every value and applies it as CSS variables only; there is no centre script.
  - `GET /centre-context` allows CORS for the Keycloak origin only.
  - Supersedes the "no centre branding" clause of ADR-0019; a scoped exception to ADR-0009's "no CORS".
- **ADR-0028 — The audit log lands with the first configuration write.** `AuditService` writes in the same transaction as the change; the table is append-only for bts_app; `actorAccountId` is SetNull on account deletion. Implements ADR-0006.
- **ADR-0029 — Map without third-party embeds.** A static OSM image is rendered at save, cached as a Document and attributed; `MAP_TILE_*` env; Mapy.com navigation link.

## 12. Open questions (new)

- **Re-consent after a terms version bump.** A customer whose latest terms consent is older than `termsVersion` is not asked again yet. Owner: customer-booking (checkout).
- **Object-storage driver and XC-6.** The document store must be included in the per-centre export and restore snapshot. Owner: hosting / platform-administration.
- **OSM tiles in production.** Volume policy, or a commercial `MAP_TILE_URL_TEMPLATE`. Owner: hosting.
- **First Keycloak page per tab** can stay hidden for up to 1.5 s on a slow centre-context fetch. Accepted residual.
- **Logo with a wordmark.** The header shows the logo and the name text, which can repeat the name. The owner may want a "logo includes name" option later.

Existing questions closed by this card:
- "Brand colours as non-text marks": resolved by ADR-0024 R2.
- "Centre branding on Keycloak pages; terms text at onboarding": resolved by ADR-0027 and §5.

## 13. Risks

- `sharp` is a native binary; it needs verification in CI (linux) and on dev Windows.
- MUI `rootSelector` and `cssVarPrefix` scoping for two simultaneous preview schemes needs W2 verification. Fallback: each preview phone in an `iframe` rendering the preview route.
- Outfit may lack latin-ext.
- The `brand` → `look` contract break and the `/` route change break earlier e2e specs and must land in lockstep.
- e2e runs leave dev look changes behind unless `afterAll` restores them.

Relevant files read:
- `C:/Users/Ady/Projects/BookTheSport/.wiki/features/centre-look.md`
- `C:/Users/Ady/Projects/BookTheSport/docs/erd.md`
- `C:/Users/Ady/Projects/BookTheSport/api/prisma/schema.prisma`
- `C:/Users/Ady/Projects/BookTheSport/api/src/centre/centre-context.mapper.ts`
- `C:/Users/Ady/Projects/BookTheSport/web/src/app/brand.ts`
- `C:/Users/Ady/Projects/BookTheSport/web/src/app/theme.ts`
- `C:/Users/Ady/Projects/BookTheSport/web/src/main.tsx`
- `C:/Users/Ady/Projects/BookTheSport/keycloak/themes/bookthesport/login/template.ftl`
- `C:/Users/Ady/Projects/BookTheSport/web/scripts/keycloak-theme-assets.ts`
- `C:/Users/Ady/Projects/BookTheSport/api/prisma/seed/centres.seed.ts`
- `C:/Users/Ady/Projects/BookTheSport/docs/html/files/mockups.html` (`#screen-admin-look`, `#screen-public-home`)
