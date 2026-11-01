import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import { addCounts, inChunk, insertRefs, resolvedTarget, STAGING, verifyByRefs } from './step-sql'

const FILE = 'price_lists'
const ENTITY = 'price_list'

interface PriceListRow {
  target_id: string
  seq: number
  activity_id: string
  group_target: string | null
  normalized: Record<string, unknown>
}

interface Band {
  weekdays: number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
  cells: { groupId: string; amountMinor: number }[]
}

const ALL_WEEK = [1, 2, 3, 4, 5, 6, 7]

/** No days named and not a holiday row: every day, which is how a source says "always" (the fixture's surcharge does). */
export const daysOf = (
  normalized: Readonly<Record<string, unknown>>,
): { weekdays: number[]; publicHoliday: boolean } => {
  const publicHoliday = normalized.public_holiday === true
  const listed = Array.isArray(normalized.weekdays) ? (normalized.weekdays as number[]) : []
  return { weekdays: listed.length === 0 && !publicHoliday ? ALL_WEEK : listed, publicHoliday }
}

const bandsOf = (rows: readonly PriceListRow[], defaultGroupId: string): Band[] => {
  const bands = new Map<string, Band>()
  for (const { normalized, group_target: group } of rows) {
    if (normalized.line_kind !== 'price') continue
    const { weekdays, publicHoliday } = daysOf(normalized)
    const startMinute = normalized.from_time as number
    const endMinute = normalized.to_time as number
    const key = JSON.stringify([weekdays, publicHoliday, startMinute, endMinute])
    const band = bands.get(key) ?? { weekdays, publicHoliday, startMinute, endMinute, cells: [] }
    band.cells.push({ groupId: group ?? defaultGroupId, amountMinor: normalized.amount as number })
    bands.set(key, band)
  }
  return [...bands.values()]
}

const createList = async (tx: TenantTx, ctx: StepContext, rows: readonly PriceListRow[], defaultGroupId: string) => {
  const first = rows[0]
  if (!first) return 0
  const { centreId } = ctx
  const bands = bandsOf(rows, defaultGroupId)
  const surcharges = rows.filter((row) => row.normalized.line_kind === 'surcharge')
  await tx.priceList.create({
    data: {
      id: first.target_id,
      centreId,
      activityId: first.activity_id,
      name: first.normalized.name as string,
      status: 'draft',
      validFrom: new Date(first.normalized.valid_from as string),
      validTo: first.normalized.valid_to ? new Date(first.normalized.valid_to as string) : null,
      unit: first.normalized.unit as 'per_hour' | 'per_slot',
      vatRateBp: first.normalized.vat_bp as number,
      rows: {
        create: bands.map(({ cells, ...band }) => ({
          ...band,
          cells: { create: cells },
        })),
      },
      surcharges: {
        create: surcharges.map(({ normalized }) => ({
          ...daysOf(normalized),
          name: normalized.surcharge_name as string,
          amountMinor: normalized.amount as number,
          unit: (normalized.surcharge_unit ?? 'per_booking') as 'per_booking' | 'per_hour',
          fromMinute: normalized.from_time as number,
          toMinute: normalized.to_time as number,
        })),
      },
    },
  })
  return 1
}

/**
 * Design §3.4: a list lands as a draft, for the admin to publish. `check` ran `validatePriceListBody` over each whole list
 * and a list that fails is skipped with every row. Prices of one band make one row with a cell per group.
 *
 * Plan: "one INSERT … SELECT per table". A list is a tree of three tables grouped per band, with a few rows at most, so this
 * step reads it in Node and writes through the typed client; the transaction and RLS are the chunk's.
 */
export const priceListsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  wholeFile: true,
  commit: async (tx, ctx, from, to) => {
    const rows = await tx.$queryRawUnsafe<PriceListRow[]>(
      `SELECT r.target_id, r.seq, r.normalized, ${resolvedTarget('activity', 'activity_id', '$4')} AS activity_id,
              ${resolvedTarget('customer_group', 'group_id', '$4')} AS group_target
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}
       ORDER BY r.seq`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    const lists = new Map<string, PriceListRow[]>()
    for (const row of rows) lists.set(row.target_id, [...(lists.get(row.target_id) ?? []), row])
    let inserted = 0
    if (lists.size > 0) {
      const { id: defaultGroupId } = await tx.customerGroup.findFirstOrThrow({
        where: { centreId: ctx.centreId, joinRule: 'automatic' },
        select: { id: true },
      })
      for (const list of lists.values()) inserted += await createList(tx, ctx, list, defaultGroupId)
    }
    return addCounts({ inserted, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'pricing_price_list'),
}
