# Decisions (ADRs)

Architecture decision records for BookTheSport. **Append-only**: an existing ADR is never edited — it is superseded by a new ADR that references the old one by ID. Entries land only via `/wiki-sync`.

ADR-0001–ADR-0023 (stack lock, base design, staff authorisation, tenant isolation, money ledger, XC-26 mechanics, import readiness, profile claims, centre from the request address, tenant transactions and roles, design values before first paint, rate limits; `HOST`, error envelope, the `e2e/` workspace, declarative access, staff 2FA and invitations, identity rows through a SECURITY DEFINER function, two-step sign-up, the sign-in dev stack, manual tenant transactions, per-resource page names, invitations across centres) are in force and live verbatim in [decisions-archive.md](decisions-archive.md).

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

## ADR-0043 — One pure pricing engine

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `quote(config, request, now)` (`api/src/pricing/engine/pricing.engine.ts`) is the only price computation; `PricingConfigLoader` reads its input and `PricingQuoteService` is the module's public entry. Per slot (cut by real minutes from `startsAt`, localised through `local-time.ts`): the most specific published list of the booked activity, its holiday rows on a public holiday when it has them, the band of the slot's start, and the lowest price over the default group and the groups valid on the date of play (an empty cell = the default price; a tie goes to the default; no default price → unpriced). Equal consecutive slots form a line; then surcharges, add-ons, the reserved discount stage (refuses input until VOU-2), totals, VAT and trace. Tenders never change a price. The result is the PRC-7 snapshot: lines → `OrderLine`, trace → `Booking.pricingTrace`, a sha256 fingerprint of the canonical lines and total. At confirmation the server re-quotes and compares with the fingerprint it stored itself; a client-sent price or fingerprint is never trusted, and the resource and times are checked separately (the fingerprint does not cover them). Depcruise `pricing-engine-pure` and `pricing-public-surface`.
- **Implements:** XC-8, ARC-1, PRC-4, PRC-5, PRC-7; reserves XC-25's discount stage.
- **Why:** booking, the desk, the preview and later payments must show one price, and a pure function tests bands, groups, holidays and DST without a database.

## ADR-0044 — Price lists are drafts, then immutable; a successor covers the rest

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** A draft is edited, previewed and deleted; publish freezes it. A change to a published list is a superseding draft published from `validFrom ≥ today`. The successor keeps the predecessor's surface and indoor filters and ends no earlier than it (an open end counts as infinity), else 409 `PRICE_LIST_SUPERSEDED` with the reason in `details[0]` (`filter_changed`, `ends_early`); a temporary price is a separate list. At publish, in one transaction, the predecessor is closed to `validFrom − 1`, or archived when it had not started by then, only when the two overlap. Published lists of one activity and filter never overlap (`pricing_price_list_no_overlap`, the race mapped by the model written per ADR-0042). Lists are archived, never deleted; a published list with an open draft cannot be archived (409 `PRICE_LIST_DRAFT_EXISTS`); imports land as drafts. The web shows an archived, ended or superseded published list read-only, with a link to its successor or draft.
- **Implements:** ADR-0006 and XC-26 for PRC-1; ERD Choices 6, 18, 39. The rule is pure in `api/src/pricing/price-lists/price-list.rules.ts` (`supersedeProblem`).
- **Why:** a quoted or booked price must stay explainable from an unchanged list, and a successor that left a gap or narrowed the courts would silently leave days or courts without a price.

## ADR-0045 — Customer groups: one way in, a validity rule, copied validity

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Join rule `automatic` (the default group: locked, created with every centre, re-created by a safety net under the config lock), `manual` or `desk_verified` (`membership` with P3). A membership copies `validUntil` at grant through `defaultValidUntil` (`api/src/pricing/customer-groups/group-validity.ts`, the one implementation every granting card calls) and counts on the date of play. `months` ends on the target month's last day when the grant day is clamped to it (31 Jan + 1 → 28 or 29 Feb), otherwise on grant + N months − 1 day (15 Jan + 1 → 14 Feb). Rule changes apply to new members at once; existing ones change only by the explicit recompute after `/impact`, applied today. A revoke is written as now, never a future instant.
- **Implements:** PRC-3, XC-26; ERD Choices 36, 37.
- **Why:** a membership's end must not move under a booked price, and one validity function keeps customers, student status, passes and the importer agreeing.

## ADR-0046 — Rounding and VAT

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Integer minor units, one half-up rounding per line, no whole-crown rounding (cash rounding belongs to payments). Prices include VAT; VAT per rate comes from the summed gross, and net = gross − VAT of the `vatBreakdown` row, never rounded on its own (shared with receipts). Curated rates per currency in `api/src/pricing/vat-rates.ts` (CZK 21/12/0 %, EUR 23/19/5/0 %), chosen per list, none preselected; an add-on takes its list's rate until payments adds `AddOn.vatRateBp`. A centre's currency never changes.
- **Implements:** PRC-8, NFR-9.
- **Why:** gross = net + VAT must hold to the minor unit on every receipt, and which rate applies is the centre's (accountant's) choice.

## ADR-0047 — One configuration write lock; local time on the catalogue surface

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Catalogue and pricing writes share `ConfigScope.lock()` (`api/src/tenancy/config-scope.ts`, `pg_advisory_xact_lock` on `config:<centreId>`), taken before the first lookup; `CatalogueScope` and `PricingScope` delegate to it. `api/src/catalogue/availability/local-time.ts` joins the `catalogue-public-surface` allowlist, so other modules convert through that one file (ADR-0037) instead of copying it.
- **Supersedes:** ADR-0040's lock key `catalogue:<centreId>`; its lock rule stands. Old and new instances do not serialise against each other during a rolling deploy that crosses the change.
- **Why:** a price list's activity checks and a catalogue archive must not interleave, and one lock per centre costs nothing for rare admin writes.

## ADR-0048 — A surcharge's holiday flag adds, it never excludes

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `Surcharge.publicHoliday` (default false). A surcharge applies when the slot's weekday is listed OR (the date is a public holiday AND the flag is set), and its window and resource conditions match. Weekdays may be empty only with the flag (else 400 `INVALID_TIME_WINDOW`). Price rows replace on a holiday; surcharges only add, so an unticked "Svátky" does not mean "not on holidays", and the web never writes "bez svátků". Surcharge windows are whole quarter-hours like the bands.
- **Supersedes:** the pricing design's §2.4, §3 and §6.2 "surcharge weekdays are non-empty"; recorded as ERD Choice 42.
- **Why:** the drawn G5 "Svátky" chip needed a meaning, and an additive one never removes a charge a centre set for a weekday. A surcharge cannot express "weekdays but not holidays" (open question).

## ADR-0049 — A stale mirror held by a deleted Keycloak user is tombstoned

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** When the holder's Keycloak user answers 404 with Keycloak's own `{"error":"User not found"}` body, the repair re-syncs the holder with the tombstone e-mail `deleted+<userAccountId>@invalid` (unique per account; `.invalid` is reserved, RFC 2606) and retries the caller's sync once; the old mirror keeps its names, profiles and memberships. Any other 404 → 503 `IDENTITY_UNAVAILABLE` and nothing changes. One repair per request, logged `ACCOUNT_MIRROR_RELEASED` with the account id only (`api/src/identity/user-account.service.ts`). `app_sync_user_account` is PL/pgSQL: on an e-mail-index 23505 for its own row it re-reads with a fresh snapshot and retries once, which requires READ COMMITTED.
- **Extends:** ADR-0035 and ADR-0018.
- **Why:** a deleted user's mirror would otherwise block the e-mail forever, a looser 404 check would tombstone live holders, and two concurrent first sign-ins answered 500.

## ADR-0050 — Platform routes have their own rate limit

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `Access.platformAdmin()` routes count against a third limiter, `platform`, per client IP (`TRUST_PROXY` applies), and against no other: `RATE_LIMIT_PLATFORM_PER_MINUTE` (default 120 per 60 s), checked before authentication, 429 `RATE_LIMITED` with `Retry-After`. Health stays unlimited; the centre limits are unchanged; in memory, one replica.
- **Extends:** ADR-0012.
- **Why:** platform routes have no centre scope, so the per-centre limiters never counted them.

## ADR-0051 — The Keycloak theme relies on Keycloak's redirect check

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** The realm's CSP is `script-src 'self'`; the theme's script lives in `keycloak/themes/bookthesport/login/resources/js/page.js` and `centre-look.js`, with no inline handlers (one expected `script-src-elem` report after form POSTs, from Keycloak's injected `history.replaceState`, which `page.js` replaces). The centre is taken from `redirect_uri` only on `/protocol/openid-connect/auth` for `bookthesport-web`, so the allow-list of centre hosts is Keycloak's own redirect-URI check (ADR-0032). The Keycloak account console is not used.
- **Supplements:** ADR-0027.
- **Why:** a second host list in the theme would drift from the client's redirect URIs, and a strict script CSP needs no inline script.

## ADR-0052 — Bookings: one constraint, lazy and swept hold expiry, a court limit

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** The XC-7 exclusion `booking_no_overlap` over `tstzrange(starts_at, ends_at, '[)')` (rows not cancelled or expired, not `imported_history`, not deleted) is the only overlap guarantee; services pre-check as a courtesy and map 23P01 by the model written to 409 `SLOT_TAKEN` (ADR-0042). A held row past `holdExpiresAt` is expired for every reader; every insert path expires the overlapping stale holds in its own transaction; `BookingHoldsExpireTask` (every minute) writes the statuses, events and outbox rows. A customer may hold several courts at once up to the effective court limit (`effectiveCourtLimit` in `api/src/booking/bookings/court-limit.ts`): `CentreSettings.maxCourtsAtOnce` (default 4, range 1–8) raised by the most permissive `CustomerGroup.maxCourtsAtOnce` of the memberships valid on the date of play; above it 409 `HOLD_LIMIT_REACHED`; a new hold never releases another. Each court of an order may have its own start and length on one day (`items`). Lines and due parts are a draft while held and immutable from confirmation, which re-quotes and compares the fingerprint (409 `PRICE_CHANGED`).
- **Implements:** XC-7, XC-12, BKG-4, PRC-7; ERD Choices 43, 44. Design §5, §18 (owner 2026-10-30: groups book several courts; the limit is an abuse cap, never one per customer).
- **Why:** a constraint cannot be bypassed by a forgotten code path; lazy expiry keeps reads correct between sweeps; one number bounds both the selection and the live holds, because a selection becomes N holds.

## ADR-0053 — Settlement behind a port until the ledger

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** Orders, lines and due parts live in `src/sales/`; whether money was settled, owed, held as credit or refunded is answered only by `SETTLEMENT` (`api/src/sales/settlement/settlement.port.ts`). The interim binding settles only bookings that reached `confirmed_paid`, counts only fee parts as debt, reports credit 0 and refuses refunds. The ledger core (ADR-0005) lands with the first card that posts money and swaps the binding, honouring the posting contract in the customer-booking design §7.1.
- **Supersedes:** the platform-foundation assignment of the ledger core to "the first card that creates `Order`".
- **Why:** no money moves before P2, and a ledger with only charge postings would be built twice.

## ADR-0054 — Optional sign-in on public reads

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `Access.optionalSignIn()`: no `Authorization` header → a guest; a valid token → the actor; an invalid or expired one → 401, never a silent downgrade. Used by the public booking reads, which price for the caller's groups (BKG-1). The route inventory knows the kind.
- **Extends:** ADR-0016.
- **Why:** guests must see prices, members must see theirs, and a broken token must not quietly show the guest price.

## ADR-0055 — Cancellation policies are versions; fees are fixed when shown

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** One current policy per centre; any change inserts a superseding version and archives the previous one; a booking keeps the version it was held under. Tiers take any unit and a percent or fixed fee (XC-25); the applicable tier is the smallest threshold above the time left; the fee base is the booking's lines; the customer's cancel must quote the previewed fee (409 `FEE_CHANGED`). A late cancellation or no-show is a limit strike on its event, counted by BKG-7. The refund target lives on the policy; `original_method` waits for Payments.
- **Implements:** ADR-0006 for BKG-6/7; ERD Choices 46, 47, 50.
- **Why:** a fee must never change between the preview and the charge, and history must stay explainable after the rules change.

## ADR-0056 — One definition of free time

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `api/src/booking/availability/free-time.ts` (pure, depcruise `booking-free-time-pure`) turns the availability resolver's bookable time minus active bookings into slot states, free start times per length, the day's free count (shortest offered length) and the day state. The calendar, the time-slot grid, the sold-out alternatives, the public home's sport tiles and the watch rule all use it.
- **Extends:** ADR-0039.
- **Why:** two screens disagreeing about whether a court is free is the bug customers notice first.

## ADR-0057 — Tenant cron tasks in their domain

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** A scheduled task over tenant data lives in `src/<domain>/cron/`, boots its own root module (never `AppModule`), lists centres, skips suspended ones and does each step in `TenantDb.run(centreId, …)`; `BookingHoldsExpireTask`, run by `api/src/cron/booking-holds-expire.ts`, is the first.
- **Extends:** ADR-0031 (whose platform tasks use `PlatformDb`).
- **Why:** RLS stays the guard for cron work too, and a task never boots the whole HTTP app.

## ADR-0058 — Dev realm: four booking test customers

- **Date:** 2026-10-30
- **Status:** Accepted
- **Decision:** `test-customer-trusted`, `test-customer-limited`, `test-customer-debt`, `test-customer-watch` (password = username, fixed subjects …103–…106) with seeded jih profiles; `.wiki/dev-environment.md` lists them.
- **Extends:** ADR-0020.
- **Why:** each blocking rule (pay later, late-cancel limit, debt, watch) needs a real identity for real-runtime checks.
