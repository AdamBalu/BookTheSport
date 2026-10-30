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

A setting the user changes with one tap (language, marketing consent) shows the new value at once, saves in a serialized mutation scope so the last tap is the last write, writes the server's answer into the query cache, and rolls back only when the last tap fails (`web/src/features/account/useImmediateSetting.ts`). Never `isPending ? variables : server`, and never an effect triggered only by react-i18next's `i18n` object, which changes on every language switch.

## Centre text is data

Every centre-provided string renders as a React text child or `textContent`; long texts split into paragraphs on blank lines; links built from centre data go through `web/src/utils/contactLinks.ts` (encoded `mailto:`, digits-only `tel:`). No HTML or markdown from centres in v1 (XC-19).

## Unique violations

Map a P2002 to a specific code with `uniqueViolationFields` (`api/src/common/exceptions/unique-violation.ts`), never by reading `meta.target` directly: the pg driver adapter reports only the index name, which the helper resolves through a catalog loaded at boot. A spec on PGlite alone does not prove the mapping.

## Cron tasks

A scheduled task is a provider in `src/platform/cron/` run by an entry in `src/cron/` through `runTask(PlatformCronModule, token)`. It boots its own module, never `AppModule`, and does each database step in its own `PlatformDb.run` with external calls between steps. See ADR-0031.
