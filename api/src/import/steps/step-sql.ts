import { resolvedTarget, STAGING } from '../check/cross-row.sql'
import { TenantTx } from '../db/import-db.service'
import { ImportStep, ReconciliationLine, StepContext, StepCounts } from './step.types'

export { resolvedTarget, STAGING }

/**
 * G1: a row's target as a column `<alias>.id`, to join a live table on. Under RLS a condition holding a subquery isn't
 * leakproof, so `b.id = ${resolvedTarget(...)}` read the centre's whole table once per row: 36 ms a row at 500 000 bookings.
 * `OFFSET 0` keeps the subquery from being folded back into that condition.
 */
export const resolvedJoin = (alias: string, entityType: string, column: string, sourceParam: string): string =>
  `LEFT JOIN LATERAL (SELECT ${resolvedTarget(entityType, column, sourceParam)} AS id OFFSET 0) ${alias} ON true`

/** `$1` the batch, `$2`, `$3` the chunk's first and last `seq`. Every statement of a step starts its parameters here. */
export const inChunk = (file: string, plans: readonly string[]): string =>
  `r.batch_id = $1::uuid AND r.file = '${file}' AND r.seq BETWEEN $2 AND $3
   AND r.plan IN (${plans.map((plan) => `'${plan}'`).join(', ')})`

/** A cell as text. Only ever called with a column name from this code. */
export const cell = (column: string): string => `r.normalized->>'${column}'`
export const intCell = (column: string): string => `(${cell(column)})::int`
export const boolCell = (column: string): string => `(${cell(column)})::boolean`
export const dateCell = (column: string): string => `(${cell(column)})::date`
export const instantCell = (column: string): string => `(${cell(column)})::timestamptz`
export const intArrayCell = (column: string): string =>
  `ARRAY(SELECT jsonb_array_elements_text(r.normalized->'${column}')::int)`

const NOTHING: StepCounts = { inserted: 0, updated: 0, refs: 0 }

export const addCounts = (...parts: readonly Partial<StepCounts>[]): StepCounts =>
  parts.reduce<StepCounts>(
    (sum, part) => ({
      inserted: sum.inserted + (part.inserted ?? 0),
      updated: sum.updated + (part.updated ?? 0),
      refs: sum.refs + (part.refs ?? 0),
    }),
    NOTHING,
  )

/**
 * Design §5.3: one ref per source id, in the chunk's transaction. A file whose id spans rows writes one, and a repeat
 * writes nothing.
 */
export const insertRefs = (
  tx: TenantTx,
  ctx: StepContext,
  file: string,
  entityType: string,
  from: number,
  to: number,
  also = '',
): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO import_external_ref (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
     SELECT DISTINCT ON (r.external_id) r.centre_id, $4::uuid, r.batch_id, '${entityType}'::import_entity_type,
            r.external_id, r.target_id::text, r.checksum, now()
     FROM ${STAGING} r
     WHERE ${inChunk(file, ['create', 'adopt'])} AND r.external_id IS NOT NULL ${also}
     ORDER BY r.external_id, r.seq
     ON CONFLICT (source_id, entity_type, external_id) DO NOTHING`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )

/**
 * A changed row's ref now says this batch and this checksum, so the next run reads it as unchanged. G1: the chunk's rows first,
 * once. Joined directly, the chunk's own new refs went outer and the chunk was read again per ref: 5 min a chunk of 10 000.
 */
export const refreshRefs = (
  tx: TenantTx,
  ctx: StepContext,
  file: string,
  entityType: string,
  from: number,
  to: number,
): Promise<number> =>
  tx.$executeRawUnsafe(
    `WITH changed AS MATERIALIZED (SELECT r.external_id, r.checksum, r.batch_id FROM ${STAGING} r WHERE ${inChunk(file, ['update'])})
     UPDATE import_external_ref x SET checksum = r.checksum, last_batch_id = r.batch_id, updated_at = now()
     FROM changed r
     WHERE x.source_id = $4::uuid AND x.entity_type = '${entityType}'::import_entity_type
       AND x.external_id = r.external_id AND x.checksum IS DISTINCT FROM r.checksum`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )

interface PlanTotals {
  source: number
  skipped: number
  expected: number
}

const planTotals = async (tx: TenantTx, ctx: StepContext, file: string): Promise<PlanTotals> => {
  const [row] = await tx.$queryRawUnsafe<PlanTotals[]>(
    `SELECT count(*)::int AS source,
            count(*) FILTER (WHERE r.plan IN ('skip', 'tombstoned'))::int AS skipped,
            count(*) FILTER (WHERE r.plan IN ('create', 'adopt', 'update', 'unchanged'))::int AS expected
     FROM ${STAGING} r WHERE r.batch_id = $1::uuid AND r.file = '${file}'`,
    ctx.batchId,
  )
  return row ?? { source: 0, skipped: 0, expected: 0 }
}

const line = (file: string, totals: PlanTotals, found: number): ReconciliationLine => ({
  file,
  ...totals,
  found,
  difference: totals.expected - found,
})

/** Rows that should have a ref against the rows that have one whose target exists in `table`. Distinct ids on both sides. */
export const verifyByRefs =
  (file: string, entityType: string, table: string): ImportStep['verify'] =>
  async (tx, ctx) => {
    const [row] = await tx.$queryRawUnsafe<{ expected: number; found: number }[]>(
      `WITH ids AS (SELECT DISTINCT r.external_id FROM ${STAGING} r
                    WHERE r.batch_id = $1::uuid AND r.file = '${file}'
                      AND r.plan IN ('create', 'adopt', 'update', 'unchanged') AND r.external_id IS NOT NULL)
       SELECT (SELECT count(*)::int FROM ids) AS expected,
              (SELECT count(*)::int FROM ids i
               JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = '${entityType}'::import_entity_type
                 AND x.external_id = i.external_id
               JOIN ${table} t ON t.id::text = x.entity_id) AS found`,
      ctx.batchId,
      ctx.sourceId,
    )
    const totals = await planTotals(tx, ctx, file)
    const expected = row?.expected ?? 0
    return [line(file, { ...totals, expected }, row?.found ?? 0)]
  }

/** A file with no ref of its own: the count of a query against what the plan says. */
export const verifyByCount =
  (file: string, foundSql: string, params: (ctx: StepContext) => readonly unknown[] = () => []): ImportStep['verify'] =>
  async (tx, ctx) => {
    const [row] = await tx.$queryRawUnsafe<{ found: number }[]>(foundSql, ctx.batchId, ...params(ctx))
    return [line(file, await planTotals(tx, ctx, file), row?.found ?? 0)]
  }
