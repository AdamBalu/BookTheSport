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
