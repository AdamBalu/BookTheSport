# Patterns

Recurring implementation patterns for BookTheSport. Landed only via `/wiki-sync`.

## Composite tenant keys

Every tenant-scoped Prisma model declares `@@unique([centreId, id])`, and every reference to another tenant model is a composite relation `fields: [centreId, xId], references: [centreId, id]`. Optional composite relations use `onDelete: Restrict`, because `SetNull` would null `centreId` too. See ADR-0004.

## Balances are computed, never stored

Credit, order outstanding, due-part outstanding, voucher remaining and pass uses left are sums over ledger entries or pass uses, read through a view or a service query. No table gets a balance column; concurrency is guarded by the optimistic `version` on the ledger account. See ADR-0005.

## Tenant tables in migrations

A migration that creates a tenant table also runs `SELECT app_enable_tenant_rls('<table>');` and declares `@@unique([centreId, id])` plus the FK `(centre_id) → centre(id)`. The catalog spec `api/test/tenancy/tenancy-invariants.e2e-spec.ts` fails otherwise; never edit it to let a table through. See ADR-0010.

## Errors the web shows

The api answers `ErrorDto` with a `code`; the web shows `t('errors.<CODE>')` and never the `message`. A new failure case adds an `ErrorCode` value and its cs + en copy. See ADR-0014.

## Long work outside the request transaction

A route that streams, calls an external service or runs longer than a moment uses `@CentreScope('none')` and does each database step in its own `TenantDb.run(centreId, fn)`, so it never holds the request transaction and its connection. See ADR-0010.

## Access on every route

Every controller method has `@Public()`, `Access.signedIn()` or `Access.staff(minRole)`; the inventory spec fails otherwise. Staff routes answer 404 for anyone without an active membership at the resolved centre. See ADR-0016.

## Error codes the web maps

A new api failure case adds an `ErrorCode` value, documents it on the route, and adds `errors.<CODE>` in cs and en; field-level codes (e.g. `INVALID_PHONE`) are set on the form field. See ADR-0014.

## Settings that apply on tap

A setting the user changes with one tap (language, marketing consent) shows the new value at once, saves in a serialized mutation scope so the last tap is the last write, writes the server's answer into the query cache, and rolls back only when the last tap fails (`web/src/common/useImmediateSetting.ts`). Never `isPending ? variables : server`, and never an effect triggered only by react-i18next's `i18n` object, which changes on every language switch.

## Centre text is data

Every centre-provided string renders as a React text child or `textContent`; long texts split into paragraphs on blank lines; links built from centre data go through `web/src/utils/contactLinks.ts` (encoded `mailto:`, digits-only `tel:`). No HTML or markdown from centres in v1 (XC-19).

## Unique violations

Map a P2002 to a specific code with `uniqueViolationFields` (`api/src/common/exceptions/unique-violation.ts`), never by reading `meta.target` directly: the pg driver adapter reports only the index name, which the helper resolves through a catalog loaded at boot. A spec on PGlite alone does not prove the mapping. When a model has one business unique or one exclusion constraint, map its P2002 / P2039 by the model written, not by the reported columns or constraint name (ADR-0042).

## Cron tasks

A scheduled task is a provider in `src/platform/cron/` run by an entry in `src/cron/` through `runTask(PlatformCronModule, token)`. It boots its own module, never `AppModule`, and does each database step in its own `PlatformDb.run` with external calls between steps. See ADR-0031.

## Times of day and centre-local dates

Times of day are minutes 0–1440, days `YYYY-MM-DD` strings, seasons MMDD, in the api and on the wire. Only `api/src/catalogue/availability/local-time.ts` turns them into instants, and `@db.Date` values pass only through its `toLocalDate` / `fromLocalDate`; other modules take the availability types. The web formats and parses with `web/src/utils/localTime.ts` (`formatMinute`, `parseMinute`, `parseLocalDateTime`, `centreToday`, `minuteOfDay`) in `useCentre().timezone`, never the browser's zone, and sends parts, never instants. See ADR-0037.

## Catalogue writes take the centre lock

A new write under `src/catalogue` calls `CatalogueScope.lock()` before its first read, deletes included, and gets a case in `api/test/catalogue/catalogue-write-lock.e2e-spec.ts`. A rule that compares rows (limits, names, archived parents) is then checked without a concurrent write. See ADR-0040.

## Soft-deleted models

Query a model in `SOFT_DELETE_MODELS` directly with an explicit `deletedAt: null`, never through an `include`; a by-id write reads the active row first, repeats `deletedAt: null` in its `update` / `softDelete`, and then uses the row's id, not the path parameter. See ADR-0041.

## Web tests in a far timezone

`web/vite.config.ts` pins `test.env` `TZ=America/Los_Angeles`, far from the fixtures' `Europe/Prague`, so a component that reads the browser's zone instead of the centre's fails. Suite-wide MSW baselines answer fixed data (`noOpeningHours`) where faker data would make a date assertion flaky.

## Paste, don't type, in heavy dialogs

In RTL suites, a dialog that re-renders or debounces on every keystroke gets its text with `user.click` + `user.paste` (`enter` / `retype` in `web/src/test/renderOpeningHours.tsx`), not `user.type`; typing per key made the closure suites time out under the full run.

## Configuration writes take the centre lock

A new write under `src/pricing` calls `PricingScope.lock()` (the shared `ConfigScope` lock, ADR-0047) before its first lookup, as catalogue writes call `CatalogueScope.lock()`. Children of a saved aggregate (rows, cells, surcharges) are replaced in the same transaction, and a save that changes nothing audits nothing.

## Shared helpers move on their second use

A helper copied a second time moves to the shared folder in that change (`api/src/common`, `web/src/components`, `web/src/common`, `web/src/utils`) instead of a second copy; jscpd and knip would refuse the copy or a premature export anyway.

## Test helpers never load the app module

Helpers imported at a spec's top (`api/test/utils/*`, `api/test/test-db.ts`) never import `api/test/create-app.ts`: it loads `AppModule`, whose config is read at import time. A spec that sets an env variable (e.g. `TRUST_PROXY`) imports `createTestApp` only after setting it.

## Migrations are never edited once applied

A change to an applied migration, comments included, is a new migration; never patch a database's checksum to make an edited one pass.

## Deferred guards on PGlite

`pglite-prisma-adapter` drops a failed COMMIT's error: the promise resolves while the transaction rolls back, so a test that breaks a deferred guard sees missing rows, not a throw. Test those guards with `SET CONSTRAINTS ALL IMMEDIATE` or on the pg suite; `expectRefusedAtCommit` in `api/test/sales/ledger-guards.e2e-spec.ts` is the pattern.

## A restore's trigger bypass

A guard that a restore must pass tests `current_user = 'bts_platform'` **and** `app.platform_restore = on`, never the role alone, as `booking_imported_history_guard` does. No other platform path can then rewrite the row.

## The test owner bypasses RLS

The test and seed owner is a superuser in dev, so RLS does not filter it: a helper or a seed reader states `centreId` itself. Sever's quote once saw other centres' default groups this way, and `postLedger` found another centre's system account.

## A new audited route declares itself

A staff or kiosk write adds its one line to `AUDITED_WRITES` in `api/test/audit/audit-coverage.e2e-spec.ts` in the task that adds the route. A new audited entity extends `AuditedEntity`, `AUDIT_CATEGORIES`, `AuditActionEnum` and `auditLog.action.*` in cs and en. See ADR-0079.

## Migration timestamps

The machine clock trails landed migrations, so a migration's timestamp is hand-set after the latest on main at landing, and the drift check reruns after the last rebase. `prisma migrate diff --from-config-datasource --to-schema --script` generates SQL without touching a shared database.

## Workers and erasures on a throwaway database

Anything that runs `notifications-send`, `payments-work`, `products-work`, `credit-expiry`, `customer-anonymise` or `account-erasure-finish`, or that shifts a process clock, uses a database migrated and seeded for the purpose and dropped afterwards. These walk every centre, and what they do to other agents' rows does not come back.

## Money locks

Orders first, then credit, then the pass, then the voucher (`test/pg/product-locks`). A route whose `write` creates an order for a payer takes `PaymentsService.lockPayer` before it: the order's foreign key share-locks the profile, and two starts then deadlock asking for `FOR UPDATE`.

## A lost write race answers 409

`isWriteConflict` (`common/exceptions/write-conflict.ts`) sits beside `exclusionViolation`: a deadlock or serialization failure at a booking write is 409 `SLOT_TAKEN`, the same lost race as 23P01, and on any other route 409 `CONFLICT` from `AllExceptionsFilter`, with a `WRITE_CONFLICT` warn so a lock order worth fixing still shows. No retry.

## Buttons and waiting

Import `src/components/Button`, never MUI's. A control that isn't a Button uses `useBusyControl` with `BusyLoader`. `useLoaderVariant` is the one place that picks rally or dots (ADR-0135).

## Links to a centre

`centreLinkHost` is the single rule for a link to a centre, in mail and in support's `centreUrl`: the custom domain in stage and production, `slug.base` elsewhere.

## RLS loops in a test

The harness session is a superuser on PGlite and the dev PostgreSQL, so FORCE RLS binds nothing. A migration's RLS loop is tested through a bound role with `ownerScript` in `api/test/create-app.ts`, with a control run that fails if the loop goes.

## Length of a checked text column

A text column with a `char_length` CHECK validates with `CharLength`, not `Length`, which skips U+FE0E and U+FE0F and lets a raw 23514 through.

## Indexes under RLS

An enum comparison is never an index condition under RLS, so a tenant table's index key leaves out enum columns a query filters by (ADR-0141). PGlite's superuser can't show this: measure on PostgreSQL as `bts_app`.

## Reading `/me` from a child

A child of a component that branches on `me.isError` must not call `useMe` again: its refetch on mount puts the parent back on its loader, and the two loop. Pass the answer down.

## Shared layout pieces

`AdminNoteLine` is the one-line note above a page. `CustomerLayout` is only the prelive gate; additions go in `CustomerShell`. `activityOption` is the shared row of a sport dropdown. `AppSelect`'s `uncapped` is for a short list read whole.

## A restore's later steps

A restore's post-commit steps share one gate: a failed step fails the job and keeps the centre suspended (ADR-0142).

## A module tag on every route

Every controller method carries `Needs.core`, `Needs.all(…)` or `Needs.any(…)` beside its access decorator, and the route inventory sweep fails without one (ADR-0145). On the web a gate (`RequireModule`) sits inside `RequireStaff` and outside `RequireProfile`, so a role too low reads "no access" and a missing route doesn't ask for onboarding first.

## Effective value, never a rewrite

A module that is off changes what a setting means, not what is stored: read `effectiveCheckInMode`, `effectivePaymentMethods` and the effective `bookable`, and leave the row as it is (ADR-0146). A screen of an off module picks another whole page rather than disabling queries, since a disabled query reads as pending.

## Under RLS, join the resolved target

An import statement never compares against a resolved target as a subquery in a condition (`s.customer_profile_id = <subquery>`): under RLS it reads the whole table per row. Join `resolvedJoin`, or `resolvedFrom` inside an EXISTS. On PGlite's superuser it looks fine; measure on PostgreSQL as `bts_import`.

## A reversal of an opening

A reversal of an imported opening is never posted as `opening_balance`, because Σ those entries is the figure every repeat load compares (ADR-0153, ADR-0154).

## One success language

A success moment is `web/src/components/success-moment` with `useSuccessMoment(id, at)`: it plays once, only when fresh (15 min), and a count-up only from a balance it can prove. Timings live in `mockupTokens`, not in `tokens.motion`.

## A value that springs back

An autosave row whose value the server can refuse uses `same: neverSame` with its pending state, so a value that sprang back saves again. Each save ends in a re-read of the set when two switches can save at once.

## Light QR on a dark page

`QrCode` with `scanLight` draws its frame and modules from `tokens.color.light`, since the theme's selector is the root's class and can't be nested. Every QR code, the booking's too, is dark modules on a light quiet zone in both themes, and the desk's camera scanner still reads both inversions (`setInversionMode('both')`).

## Booking fixtures take a free slot

An api test books through `freeSlot` (`api/test/utils/booking.utils.ts`) and an e2e spec picks a day by its properties (`eveningDay` in `credit-checkout.spec.ts`), never a fixed time or offset (ADR-0159). A count test compares with the count the api gave just before, never a fixed number. A browser check that depends on today's availability pins the state with `page.route` plus `route.fetch` aimed at `hostApi(...)`; `route.fetch` alone fails with ENOTFOUND on `*.localhost`.

## A new seeded centre

A commit that seeds a new centre updates the centre-count expectations in `api/test/booking/hold-expiry.e2e-spec.ts` and `api/test/notifications/notifications-send.e2e-spec.ts` in the same commit (missed twice). `api/test/auth/route-access-inventory.e2e-spec.ts` pins routes by exact list.

## Keeping part of a staged row the app can't read

When `bts_app` must keep part of a staged import row it cannot read, an owner SECURITY DEFINER function keeps it, with a mark in `raw` that every later pass preserves (`app_import_keep_erased_numbers`, `_erased`; ADR-0161).

## Old-system rows after the native ones

A list that shows imported rows beside native ones pages the native rows first and the old system's after the last native page ("Načíst další" pages the payments, then the imported documents; `importedAfterPayments`, ADR-0162).

## Docked at the bottom of a phone

Anything docked at the bottom of a phone screen, dialog and sheet actions included, registers with `toastFloor`, so a toast rises above it and never covers a confirm button.

## Icons

One icon, one meaning: a new meaning gets its own drawing (ADR-0163, `docs/design-language.md` §6). The icon in a closed field dropdown (Sport, Povrch) is muted like every field's icon; a page-level select's icon keeps the accent.

## A save status inside a button

`FieldSaveStatus` inside a control that is itself a button takes `insideButton`, used only where the error X can't show, so no button nests in a button.
