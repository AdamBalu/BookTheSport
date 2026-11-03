import { DuePartPurpose, OrderLineKind, OrderStatus } from '../../../generated/prisma'
import { openingDebtPosting, postOpening } from '../../sales/ledger/opening-postings'
import { DEBT_SEQ_FROM } from '../../sales/orders/orders.service'
import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import {
  addCounts,
  cell,
  inChunk,
  insertRefs,
  instantCell,
  intCell,
  refreshRefs,
  resolvedJoin,
  resolvedTarget,
  STAGING,
  verifyByCount,
} from './step-sql'

const FILE = 'debts'
const ENTITY = 'debt'
const AMOUNT = intCell('amount')
const LOADS = `r.plan IN ('create', 'adopt', 'update', 'unchanged')`
const PROFILE = resolvedTarget('customer_profile', 'customer_id', '$4')

interface DebtValues {
  amountMinor: number
  kind: string
  label: string | null
  dueAt: Date
}

interface NewDebt extends DebtValues {
  partId: string
  profileId: string | null
  bookingId: string | null
  orderId: string | null
}

interface ChangedDebt extends DebtValues {
  partId: string
  orderId: string
  bookingId: string | null
  opened: bigint
  other: boolean
}

const purposeOf = (kind: string): DuePartPurpose => (kind === 'fee' ? DuePartPurpose.fee : DuePartPurpose.charge)

/** A debt with no booking owes on an order of its own, under the person it names (design §7.2). */
const newOrder = async (tx: TenantTx, ctx: StepContext, profileId: string): Promise<string> => {
  const { id } = await tx.order.create({
    data: {
      centreId: ctx.centreId,
      customerProfileId: profileId,
      status: OrderStatus.open,
      currency: ctx.currency,
      createdAt: ctx.cutoverAt,
    },
    select: { id: true },
  })
  return id
}

/**
 * Plan M30: a charge on a booking's order is a due part and a posting, and no second line, which would double that booking's
 * total. A fee has its own line, `cancellation_fee` with the source's label, never `imported`: its part reads by the line (I4).
 */
const insertLine = async (tx: TenantTx, ctx: StepContext, orderId: string, debt: NewDebt): Promise<void> => {
  if (debt.kind !== 'fee' && debt.bookingId !== null) return
  await tx.orderLine.create({
    data: {
      centreId: ctx.centreId,
      orderId,
      bookingId: debt.bookingId,
      kind: debt.kind === 'fee' ? OrderLineKind.cancellation_fee : OrderLineKind.imported,
      label: debt.label,
      quantity: 1,
      unitPriceMinor: debt.amountMinor,
      amountMinor: debt.amountMinor,
      vatRateBp: ctx.manifest.defaultVatBp,
    },
  })
}

const nextSeq = async (tx: TenantTx, orderId: string): Promise<number> => {
  const last = await tx.orderDuePart.aggregate({ where: { orderId }, _max: { seq: true } })
  return Math.max(last._max.seq ?? 0, DEBT_SEQ_FROM - 1) + 1
}

const writeNew = async (tx: TenantTx, ctx: StepContext, debt: NewDebt): Promise<void> => {
  if (debt.profileId === null) throw new Error('A debt resolves to a customer.')
  const orderId = debt.orderId ?? (await newOrder(tx, ctx, debt.profileId))
  await insertLine(tx, ctx, orderId, debt)
  await tx.orderDuePart.create({
    data: {
      id: debt.partId,
      centreId: ctx.centreId,
      orderId,
      seq: await nextSeq(tx, orderId),
      purpose: purposeOf(debt.kind),
      amountMinor: debt.amountMinor,
      dueAt: debt.dueAt,
    },
  })
  // The order of bookings that all ended read as `cancelled`. It owes now, so it is open (design §7.3).
  await tx.order.updateMany({
    where: { id: orderId, status: OrderStatus.cancelled },
    data: { status: OrderStatus.open },
  })
  await postOpening(
    tx,
    openingDebtPosting({ orderId, duePartId: debt.partId, bookingId: debt.bookingId }, debt.amountMinor, ctx.cutoverAt),
  )
}

const VALUES = `${AMOUNT} AS "amountMinor", ${cell('kind')} AS kind, ${cell('label')} AS label, ${instantCell('due_at')} AS "dueAt"`

const writeCreated = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const rows = await tx.$queryRawUnsafe<NewDebt[]>(
    `SELECT r.target_id::text AS "partId", ${PROFILE}::text AS "profileId", b.id::text AS "bookingId",
            b.order_id::text AS "orderId", ${VALUES}
     FROM ${STAGING} r
     ${resolvedJoin('named', 'booking', 'booking_id', '$4')}
     LEFT JOIN booking b ON b.id = named.id
     WHERE ${inChunk(FILE, ['create'])} AND ${AMOUNT} > 0
     ORDER BY r.seq`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )
  for (const row of rows) await writeNew(tx, ctx, row)
  return rows.length
}

/** The one line a debt's part has, if any: a charge on a booking has none; the n-th fee part reads the n-th fee line (ERD Choice 45). */
const lineIdOf = async (tx: TenantTx, debt: ChangedDebt): Promise<number | null> => {
  if (debt.kind !== 'fee') {
    const line =
      debt.bookingId === null
        ? await tx.orderLine.findFirst({
            where: { orderId: debt.orderId, kind: OrderLineKind.imported, bookingId: null },
            select: { id: true },
          })
        : null
    return line?.id ?? null
  }
  const parts = await tx.orderDuePart.findMany({
    where: { orderId: debt.orderId, purpose: DuePartPurpose.fee },
    select: { id: true },
    orderBy: { seq: 'asc' },
  })
  const lines = await tx.orderLine.findMany({
    where: { orderId: debt.orderId, kind: { in: [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee] } },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  return lines[parts.findIndex(({ id }) => id === debt.partId)]?.id ?? null
}

/**
 * Design §5.3, §7.2: the difference, as a second `opening_balance` on the same part, while it holds nothing else. Read from the
 * entries, so a repeat posts nothing. `check` blocked what may not move; a payment since then fails the run, and the next
 * `check` says so by row.
 */
const writeChanged = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const rows = await tx.$queryRawUnsafe<ChangedDebt[]>(
    `SELECT p.id::text AS "partId", p.order_id::text AS "orderId", ${VALUES},
            (SELECT e.booking_id::text FROM ledger_entry e WHERE e.order_due_part_id = p.id LIMIT 1) AS "bookingId",
            (SELECT coalesce(sum(e.amount_minor), 0)::bigint FROM ledger_entry e
             JOIN ledger_transaction t ON t.id = e.transaction_id
             WHERE e.order_due_part_id = p.id AND t.kind = 'opening_balance') AS opened,
            EXISTS (SELECT 1 FROM ledger_entry e JOIN ledger_transaction t ON t.id = e.transaction_id
                    WHERE e.order_due_part_id = p.id AND t.kind <> 'opening_balance') AS other
     FROM ${STAGING} r JOIN sales_order_due_part p ON p.id = r.target_id
     WHERE ${inChunk(FILE, ['update'])}
     ORDER BY r.seq`,
    ctx.batchId,
    from,
    to,
  )
  for (const row of rows) {
    const delta = row.amountMinor - Number(row.opened)
    if (delta !== 0 && row.other) throw new Error('A debt changed in the old system holds more than opening entries.')
    await tx.orderDuePart.update({
      where: { id: row.partId },
      data: { amountMinor: row.amountMinor, dueAt: row.dueAt },
    })
    const lineId = await lineIdOf(tx, row)
    if (lineId !== null) {
      await tx.orderLine.update({
        where: { id: lineId },
        data: { label: row.label, unitPriceMinor: row.amountMinor, amountMinor: row.amountMinor },
      })
    }
    if (delta !== 0) {
      await postOpening(
        tx,
        openingDebtPosting(
          { orderId: row.orderId, duePartId: row.partId, bookingId: row.bookingId },
          delta,
          ctx.cutoverAt,
        ),
      )
    }
  }
  return rows.length
}

/**
 * Design §7.2, §7.3: what a customer owes at the cutover, on the order of the booking it names, or on a new one. A zero writes
 * nothing and has no ref, like a zero credit. Payable, waivable and writable off like any other debt, and it blocks online
 * booking (BKG-13).
 */
export const debtsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await writeCreated(tx, ctx, from, to)
    const updated = await writeChanged(tx, ctx, from, to)
    const refs =
      (await insertRefs(tx, ctx, FILE, ENTITY, from, to, `AND ${AMOUNT} > 0`)) +
      (await refreshRefs(tx, ctx, FILE, ENTITY, from, to))
    return addCounts({ inserted, updated, refs })
  },
  verify: verifyByCount(
    FILE,
    `SELECT count(*)::int AS found FROM ${STAGING} r
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND ${LOADS} AND (${AMOUNT} = 0 OR EXISTS (
       SELECT 1 FROM import_external_ref x JOIN sales_order_due_part p ON p.id::text = x.entity_id
       WHERE x.source_id = $2::uuid AND x.entity_type = '${ENTITY}'::import_entity_type AND x.external_id = r.external_id))`,
    (ctx) => [ctx.sourceId],
  ),
}
