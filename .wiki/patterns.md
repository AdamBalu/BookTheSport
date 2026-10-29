# Patterns

Recurring implementation patterns for BookTheSport. Landed only via `/wiki-sync`.

## Composite tenant keys

Every tenant-scoped Prisma model declares `@@unique([centreId, id])`, and every reference to another tenant model is a composite relation `fields: [centreId, xId], references: [centreId, id]`. Optional composite relations use `onDelete: Restrict`, because `SetNull` would null `centreId` too. See ADR-0004.

## Balances are computed, never stored

Credit, order outstanding, due-part outstanding, voucher remaining and pass uses left are sums over ledger entries or pass uses, read through a view or a service query. No table gets a balance column; concurrency is guarded by the optimistic `version` on the ledger account. See ADR-0005.
