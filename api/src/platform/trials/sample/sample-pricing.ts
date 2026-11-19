import {
  ChargeUnit,
  CourtSurface,
  GroupJoinRule,
  Language,
  PriceListStatus,
  PriceUnit,
} from '../../../../generated/prisma'
import { fromLocalDate, LocalDate } from '../../../catalogue/availability/local-time'
import { defaultGroupRow } from '../../../pricing/customer-groups/default-group'
import { SampleTx as Tx } from './sample-tx'

/** The default group's column in a row's prices. */
export const DEFAULT = 'default'

export interface RowSeed {
  weekdays: number[]
  publicHoliday: boolean
  startMinute: number
  endMinute: number
  /** Group id (or `DEFAULT`) → amount in minor units; a missing group pays the default price. */
  prices: Record<string, number>
}

export interface PriceListSeed {
  id: string
  activityId: string
  name: string
  validFrom: LocalDate
  validTo: LocalDate | null
  vatRateBp: number
  surfaceFilter: CourtSurface | null
  indoorFilter: boolean | null
  rows: RowSeed[]
  surcharges: {
    name: string
    amountMinor: number
    weekdays: number[]
    fromMinute: number
    toMinute: number
    appliesIndoor: boolean | null
    appliesFloodlit: boolean | null
    appliesSurface: CourtSurface | null
  }[]
}

/** The centre's default group, created through `defaultGroupRow` when it is missing (a centre seeded after the backfill). */
export async function seedDefaultGroup(tx: Tx, centreId: string, language: Language): Promise<string> {
  const found = await tx.customerGroup.findFirst({
    where: { centreId, joinRule: GroupJoinRule.automatic },
    select: { id: true },
  })
  if (found) return found.id
  const created = await tx.customerGroup.create({ data: defaultGroupRow(centreId, language), select: { id: true } })
  return created.id
}

/** Rows a list can seed: a seed row's id carries its list's number times ten plus its index. */
const MAX_ROWS_PER_LIST = 9

/** The fixed id of a list's row by its index: the seed's scheme, or a trial's centre-derived one. */
export type PriceRowIds = (priceListId: string, index: number) => string

/**
 * What a person published over a seeded list (a replacement ends or archives it, and the seed brings it back) is archived,
 * never deleted: the same activity, filter and dates would refuse the seeded list by `pricing_price_list_no_overlap`.
 */
async function archiveOverlapping(tx: Tx, centreId: string, seed: PriceListSeed): Promise<void> {
  const validFrom = fromLocalDate(seed.validFrom)
  await tx.priceList.updateMany({
    where: {
      centreId,
      id: { not: seed.id },
      activityId: seed.activityId,
      status: PriceListStatus.published,
      surfaceFilter: seed.surfaceFilter,
      indoorFilter: seed.indoorFilter,
      OR: [{ validTo: null }, { validTo: { gte: validFrom } }],
      ...(seed.validTo === null ? {} : { validFrom: { lte: fromLocalDate(seed.validTo) } }),
    },
    data: { status: PriceListStatus.archived },
  })
}

/**
 * Upserts a published list by fixed id and keeps its rows by fixed ids (`rowIdOf`), so order lines can reference a seeded
 * row (`sales_order_line.price_row_id` restricts deletes) and a re-run still succeeds. Cells are upserted by their row
 * and group, surcharges by their list and name (both have serial ids). Only rows, cells and surcharges the seed no
 * longer has are deleted, and a row an order line references is kept as it is.
 */
export async function seedPriceList(
  tx: Tx,
  centreId: string,
  defaultGroupId: string,
  seed: PriceListSeed,
  rowIdOf: PriceRowIds,
): Promise<void> {
  const { rows, surcharges, ...header } = seed
  if (rows.length > MAX_ROWS_PER_LIST)
    throw new Error(`Seeded list ${seed.id} has more than ${String(MAX_ROWS_PER_LIST)} rows.`)
  const values = {
    ...header,
    validFrom: fromLocalDate(seed.validFrom),
    validTo: seed.validTo === null ? null : fromLocalDate(seed.validTo),
    status: PriceListStatus.published,
    unit: PriceUnit.per_hour,
    supersedesId: null,
  }
  await archiveOverlapping(tx, centreId, seed)
  await tx.priceList.upsert({ where: { id: seed.id }, create: { centreId, ...values }, update: values })
  const seededRows = rows.map((r, index) => ({ ...r, id: rowIdOf(seed.id, index) }))
  const rowIds = seededRows.map((r) => r.id)
  const stale = await tx.priceRow.findMany({
    where: { centreId, priceListId: seed.id, id: { notIn: rowIds }, orderLines: { none: {} } },
    select: { id: true },
  })
  const staleIds = stale.map((r) => r.id)
  await tx.priceCell.deleteMany({ where: { centreId, priceRowId: { in: staleIds } } })
  await tx.priceRow.deleteMany({ where: { centreId, id: { in: staleIds } } })
  for (const { id: priceRowId, prices, ...band } of seededRows) {
    await tx.priceRow.upsert({
      where: { id: priceRowId },
      create: { id: priceRowId, centreId, priceListId: seed.id, ...band },
      update: band,
    })
    const cells = Object.entries(prices).map(([groupKey, amountMinor]) => ({
      groupId: groupKey === DEFAULT ? defaultGroupId : groupKey,
      amountMinor,
    }))
    await tx.priceCell.deleteMany({ where: { centreId, priceRowId, groupId: { notIn: cells.map((c) => c.groupId) } } })
    for (const { groupId, amountMinor } of cells) {
      await tx.priceCell.upsert({
        where: { centreId_priceRowId_groupId: { centreId, priceRowId, groupId } },
        create: { centreId, priceRowId, groupId, amountMinor },
        update: { amountMinor },
      })
    }
  }
  await tx.surcharge.deleteMany({
    where: { centreId, priceListId: seed.id, name: { notIn: surcharges.map((s) => s.name) } },
  })
  for (const surcharge of surcharges) {
    const data = { unit: ChargeUnit.per_hour, publicHoliday: false, ...surcharge }
    const found = await tx.surcharge.findFirst({
      where: { centreId, priceListId: seed.id, name: surcharge.name },
      select: { id: true },
      orderBy: { id: 'asc' },
    })
    if (found) await tx.surcharge.update({ where: { id: found.id }, data })
    else await tx.surcharge.create({ data: { centreId, priceListId: seed.id, ...data } })
  }
}
