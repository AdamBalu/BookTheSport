import { Prisma } from '../../../generated/prisma'
import type { ExtendedPrismaClient } from '../../prisma/prisma.client'

interface UniqueConstraint {
  fields?: unknown
  index?: unknown
}

/** Unique index name → its columns, read once from the catalog at boot (`loadUniqueIndexColumns`). */
const uniqueIndexColumns = new Map<string, string[]>()

/**
 * The columns of the unique constraint a Prisma write violated (`P2002`), or null for any other error. The PGlite
 * adapter reports them as `meta.driverAdapterError.cause.constraint.fields`; `@prisma/adapter-pg` reports only the
 * index name (`constraint.index`, e.g. `centre_slug_key`), resolved through the catalog map; `meta.target` is the
 * classic engine's. Unknown index → `[]`.
 */
export function uniqueViolationFields(error: unknown): string[] | null {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') return null
  const adapter = error.meta?.driverAdapterError as { cause?: { constraint?: UniqueConstraint } } | undefined
  const constraint = adapter?.cause?.constraint
  const fields = constraint?.fields ?? error.meta?.target
  if (Array.isArray(fields)) return fields.map(String)
  return typeof constraint?.index === 'string' ? (uniqueIndexColumns.get(constraint.index) ?? []) : []
}

/**
 * Fills the index → columns map from `pg_index` for every unique index on the search path, the hand-SQL partial
 * uniques included (they follow no naming convention). Column order is the index's own.
 */
export async function loadUniqueIndexColumns(client: Pick<ExtendedPrismaClient, '$queryRaw'>): Promise<void> {
  const rows = await client.$queryRaw<{ index: string; columns: string[] }[]>`
    SELECT i.relname AS index, array_agg(a.attname::text ORDER BY k.ord) AS columns
    FROM pg_index x
    JOIN pg_class i ON i.oid = x.indexrelid
    JOIN pg_namespace n ON n.oid = i.relnamespace
    CROSS JOIN LATERAL unnest(x.indkey) WITH ORDINALITY AS k(attnum, ord)
    JOIN pg_attribute a ON a.attrelid = x.indrelid AND a.attnum = k.attnum
    WHERE x.indisunique AND n.nspname = ANY (current_schemas(false))
    GROUP BY i.relname`
  uniqueIndexColumns.clear()
  for (const row of rows) uniqueIndexColumns.set(row.index, row.columns)
}
