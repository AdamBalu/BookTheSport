import { deltaPosting, postOpening } from '../../sales/ledger/opening-postings'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { TenantTx } from '../db/import-db.service'
import { AMOUNT, DEBT_SEQ_FROM, ENDED_STATUSES, ENDS_AT, PAY_LATER, STARTS_AT, STORED_STATUS } from './booking-mapping'
import { StepContext, StepCounts } from './step.types'
import { addCounts, cell, inChunk, intCell, resolvedTarget, STAGING } from './step-sql'

const FILE = 'bookings'
const CHANGED = inChunk(FILE, ['update'])
/** `inChunk`'s range, over the whole file: `applyPlaces` is one transaction ahead of every chunk. */
const FIRST_SEQ = 0
const LAST_SEQ = 2_147_483_647
/** Design §5.3: only an `imported` booking nobody touched follows the source. `check` said so too; this is what writes. */
const FOLLOWS_SOURCE = `b.origin = 'imported' AND b.version = 0`
const RESOURCE = resolvedTarget('resource', 'resource_id', '$4')
/** A booking the source no longer has: only under `fullExport`, and only one that can still take place (design §5.4). */
const STILL_OPEN = `b.status NOT IN ('cancelled', 'expired', 'completed', 'no_show')`

/** Where a booking's money should stand; `paidMinor` null keeps what is settled (a row the source deleted says nothing). */
interface WantedMoney {
  bookingId: string
  orderId: string
  status: string
  amountMinor: number
  paidMinor: number | null
}

const bySameOrder = (a: WantedMoney, b: WantedMoney): number => a.orderId.localeCompare(b.orderId)

/** The charge part of each order. A debt's part is another, from `DEBT_SEQ_FROM`. */
export const chargePartsOf = async (tx: TenantTx, orderIds: readonly string[]): Promise<Map<string, string>> => {
  const rows = await tx.$queryRawUnsafe<{ order_id: string; id: string }[]>(
    `SELECT DISTINCT ON (order_id) order_id::text, id::text FROM sales_order_due_part
     WHERE order_id = ANY($1::uuid[]) AND purpose = 'charge' AND seq < ${String(DEBT_SEQ_FROM)} ORDER BY order_id, seq`,
    orderIds,
  )
  return new Map(rows.map((row) => [row.order_id, row.id]))
}

/** The orders a chunk created or changed bookings of. */
export const touchedOrders = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<string[]> => {
  const rows = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT DISTINCT b.order_id::text AS id FROM ${STAGING} r JOIN booking b ON b.id = r.target_id
     WHERE ${inChunk(FILE, ['create', 'update'])}`,
    ctx.batchId,
    from,
    to,
  )
  return rows.map(({ id }) => id).sort()
}

/**
 * Design §8.1, §20 case 1: a charge part only for what is still `imported`, so history can never become a debt, by a mixed order
 * included (plan review focus 9). It always says the order's sum by now, so it tolerates an order spanning chunks, and a repeat
 * writes nothing. The sum is of every total line, so a sibling staff moved here counts at what it costs now. A part already there
 * keeps its place, and a new one takes the next `seq`, past anything else on the order.
 */
export const writeChargeParts = async (tx: TenantTx, orderIds: readonly string[]): Promise<number> => {
  const totals = `SELECT b.centre_id, b.order_id, sum(l.amount_minor)::int AS amount, max(b.ends_at) AS due_at
     FROM booking b JOIN sales_order_line l ON l.booking_id = b.id AND l.kind::text = ANY($2::text[])
     WHERE b.order_id = ANY($1::uuid[]) AND b.origin = 'imported'
     GROUP BY b.centre_id, b.order_id`
  const updated = await tx.$executeRawUnsafe(
    `UPDATE sales_order_due_part p SET amount_minor = t.amount, due_at = t.due_at, updated_at = now()
     FROM (${totals}) t
     WHERE p.id = (SELECT c.id FROM sales_order_due_part c
                   WHERE c.order_id = t.order_id AND c.purpose = 'charge' AND c.seq < ${String(DEBT_SEQ_FROM)}
                   ORDER BY c.seq LIMIT 1)
       AND (p.amount_minor <> t.amount OR p.due_at <> t.due_at)`,
    orderIds,
    TOTAL_LINE_KINDS,
  )
  const inserted = await tx.$executeRawUnsafe(
    `INSERT INTO sales_order_due_part (id, centre_id, order_id, seq, purpose, amount_minor, due_at, updated_at)
     SELECT gen_random_uuid(), t.centre_id, t.order_id,
            (SELECT coalesce(max(c.seq), 0) + 1 FROM sales_order_due_part c
             WHERE c.order_id = t.order_id AND c.seq < ${String(DEBT_SEQ_FROM)}),
            'charge'::due_part_purpose, t.amount, t.due_at, now()
     FROM (${totals}) t
     WHERE NOT EXISTS (SELECT 1 FROM sales_order_due_part c
                       WHERE c.order_id = t.order_id AND c.purpose = 'charge' AND c.seq < ${String(DEBT_SEQ_FROM)})`,
    orderIds,
    TOTAL_LINE_KINDS,
  )
  return updated + inserted
}

/**
 * Design §7.3, `endedOrderWhere`: `cancelled` once every booking has ended with no fee part, else `open`; never `settled`. An order
 * holding a debt stays `open`, whatever its bookings did.
 */
export const settleOrderStatus = (tx: TenantTx, orderIds: readonly string[]): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE sales_order o SET status = next.status, updated_at = now()
     FROM (
       SELECT i.id, (CASE WHEN NOT EXISTS (SELECT 1 FROM booking b WHERE b.order_id = i.id
                                           AND b.status NOT IN ('cancelled', 'expired', 'no_show'))
                           AND NOT EXISTS (SELECT 1 FROM sales_order_due_part p WHERE p.order_id = i.id
                                           AND (p.purpose = 'fee' OR p.seq >= ${String(DEBT_SEQ_FROM)}))
                          THEN 'cancelled' ELSE 'open' END)::order_status AS status
       FROM sales_order i WHERE i.id = ANY($1::uuid[])) next
     WHERE o.id = next.id AND o.status <> next.status`,
    orderIds,
  )

/**
 * Design §5.3: the difference from where the entries stand, never from what a row says it was. A booking that ended owes nothing
 * more: its charge share comes down to what is settled, as the native write-down does. Played and unpaid stays owed, a debt as for
 * a native booking. Read from the ledger, so a repeat finds nothing to post.
 */
const postDeltas = async (tx: TenantTx, ctx: StepContext, wanted: readonly WantedMoney[]): Promise<void> => {
  if (wanted.length === 0) return
  const rows = await tx.$queryRawUnsafe<{ booking_id: string; charged: number; settled: number }[]>(
    `SELECT e.booking_id::text,
            coalesce(sum(e.amount_minor) FILTER (WHERE t.kind IN ('order_charge', 'order_adjustment')), 0)::int AS charged,
            coalesce(0 - sum(e.amount_minor) FILTER (WHERE t.kind = 'imported_settlement'), 0)::int AS settled
     FROM ledger_entry e
     JOIN ledger_transaction t ON t.id = e.transaction_id
     JOIN ledger_account a ON a.id = e.account_id AND a.kind = 'order'
     WHERE e.booking_id = ANY($1::uuid[])
     GROUP BY e.booking_id`,
    wanted.map(({ bookingId }) => bookingId),
  )
  const standing = new Map(rows.map((row) => [row.booking_id, row]))
  const parts = await chargePartsOf(
    tx,
    wanted.map(({ orderId }) => orderId),
  )
  for (const row of [...wanted].sort(bySameOrder)) {
    const { charged = 0, settled = 0 } = standing.get(row.bookingId) ?? {}
    const nextSettled = row.paidMinor ?? settled
    const nextCharged = ENDED_STATUSES.includes(row.status) ? nextSettled : row.amountMinor
    const part = parts.get(row.orderId)
    if (part === undefined) throw new Error('A changed imported booking has a charge part.')
    const delta = { bookingId: row.bookingId, chargeMinor: nextCharged - charged, settledMinor: nextSettled - settled }
    for (const posting of deltaPosting(row.orderId, part, delta, ctx.cutoverAt)) await postOpening(tx, posting)
  }
}

const insertStatusEvents = (tx: TenantTx, ctx: StepContext): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO booking_event (centre_id, booking_id, kind, from_status, to_status, actor_kind, details, updated_at)
     SELECT r.centre_id, b.id, 'status_changed'::booking_event_kind, b.status, ${STORED_STATUS}, 'import'::actor_kind,
            jsonb_build_object('batchId', r.batch_id), now()
     FROM ${STAGING} r JOIN booking b ON b.id = r.target_id
     WHERE ${CHANGED} AND ${FOLLOWS_SOURCE} AND b.status <> ${STORED_STATUS}`,
    ctx.batchId,
    FIRST_SEQ,
    LAST_SEQ,
  )

const PLACE_DIFFERS = `(b.resource_id, b.starts_at, b.ends_at, b.status, b.pay_later)
  IS DISTINCT FROM (${RESOURCE}, ${STARTS_AT}, ${ENDS_AT}, ${STORED_STATUS}, ${PAY_LATER})`

/**
 * `booking_no_overlap` isn't deferrable, and it is checked row by row, so two bookings that swap courts would refuse each other
 * whatever the order. For the length of this transaction every booking about to change holds no court, as a cancelled one.
 */
const parkChanging = (tx: TenantTx, ctx: StepContext): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE booking b SET status = 'cancelled'::booking_status
     FROM ${STAGING} r
     WHERE ${CHANGED} AND b.id = r.target_id AND ${FOLLOWS_SOURCE} AND ${PLACE_DIFFERS}`,
    ctx.batchId,
    FIRST_SEQ,
    LAST_SEQ,
    ctx.sourceId,
  )

/** Time, court and status, with no mail (design §5.3). `version` stays 0, so the final load can still follow the source. */
const updateBookings = (tx: TenantTx, ctx: StepContext): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE booking b
     SET resource_id = ${RESOURCE}, starts_at = ${STARTS_AT}, ends_at = ${ENDS_AT}, status = ${STORED_STATUS},
         pay_later = ${PAY_LATER}, updated_at = now()
     FROM ${STAGING} r
     WHERE ${CHANGED} AND b.id = r.target_id AND ${FOLLOWS_SOURCE} AND ${PLACE_DIFFERS}`,
    ctx.batchId,
    FIRST_SEQ,
    LAST_SEQ,
    ctx.sourceId,
  )

/**
 * Before any chunk inserts, across the whole file, so a new booking in a place this load frees never meets the old one, wherever
 * their rows fall (`check` compares with the same state). One transaction: a dead run leaves all of it or none, and a repeat finds
 * nothing to do. What it costs stays in the chunks: the lines and the postings read the row, not the booking's old status.
 */
export const applyPlaces = async (tx: TenantTx, ctx: StepContext): Promise<StepCounts> => {
  const events = await insertStatusEvents(tx, ctx)
  await parkChanging(tx, ctx)
  const bookings = await updateBookings(tx, ctx)
  return addCounts({ inserted: events, updated: bookings })
}

const updateLines = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `UPDATE sales_order_line l
     SET unit_price_minor = ${AMOUNT}, amount_minor = ${AMOUNT}, vat_rate_bp = coalesce(${intCell('vat_bp')}, l.vat_rate_bp),
         label = ${cell('label')}, updated_at = now()
     FROM ${STAGING} r JOIN booking b ON b.id = r.target_id
     WHERE ${CHANGED} AND ${FOLLOWS_SOURCE} AND l.booking_id = b.id AND l.kind = 'imported' AND l.revision = 0
       AND (l.amount_minor, l.vat_rate_bp, l.label)
           IS DISTINCT FROM (${AMOUNT}, coalesce(${intCell('vat_bp')}, l.vat_rate_bp), ${cell('label')})`,
    ctx.batchId,
    from,
    to,
  )

/**
 * Design §5.3's row of a changed `imported` booking: its money, as `applyPlaces` already moved it. What it wants is read first,
 * then the line follows; the postings wait for the charge part, which reads the new amounts.
 */
export const applyChanges = async (
  tx: TenantTx,
  ctx: StepContext,
  from: number,
  to: number,
): Promise<{ counts: StepCounts; post: () => Promise<void> }> => {
  const wanted = await tx.$queryRawUnsafe<WantedMoney[]>(
    `SELECT b.id::text AS "bookingId", b.order_id::text AS "orderId", ${STORED_STATUS}::text AS status, ${AMOUNT} AS "amountMinor",
            ${intCell('paid_amount')} AS "paidMinor"
     FROM ${STAGING} r JOIN booking b ON b.id = r.target_id
     WHERE ${CHANGED} AND ${FOLLOWS_SOURCE}`,
    ctx.batchId,
    from,
    to,
  )
  const lines = await updateLines(tx, ctx, from, to)
  return {
    counts: addCounts({ updated: lines }),
    post: () => postDeltas(tx, ctx, wanted),
  }
}

/**
 * Design §5.4: under `fullExport`, a ref no longer in the export is a booking the source deleted. It becomes `cancelled`, with no
 * mail and one event, and owes nothing. Money paid stays where it is, and the report said so. A partial export infers nothing.
 */
export const cancelDeletedBookings = async (tx: TenantTx, ctx: StepContext): Promise<StepCounts> => {
  if (!ctx.manifest.fullExport) return addCounts()
  const wanted = await tx.$queryRawUnsafe<WantedMoney[]>(
    `SELECT b.id::text AS "bookingId", b.order_id::text AS "orderId", 'cancelled' AS status, 0 AS "amountMinor", NULL AS "paidMinor"
     FROM import_external_ref x
     JOIN booking b ON b.id::text = x.entity_id
     WHERE x.source_id = $2::uuid AND x.entity_type = 'booking'::import_entity_type AND ${FOLLOWS_SOURCE} AND ${STILL_OPEN}
       AND NOT EXISTS (SELECT 1 FROM ${STAGING} r
                       WHERE r.batch_id = $1::uuid AND r.entity_type = 'booking' AND r.external_id = x.external_id)`,
    ctx.batchId,
    ctx.sourceId,
  )
  if (wanted.length === 0) return addCounts()
  const ids = wanted.map(({ bookingId }) => bookingId)
  const events = await tx.$executeRawUnsafe(
    `INSERT INTO booking_event (centre_id, booking_id, kind, from_status, to_status, actor_kind, details, updated_at)
     SELECT b.centre_id, b.id, 'status_changed'::booking_event_kind, b.status, 'cancelled'::booking_status, 'import'::actor_kind,
            jsonb_build_object('batchId', $2::uuid), now()
     FROM booking b WHERE b.id = ANY($1::uuid[])`,
    ids,
    ctx.batchId,
  )
  const bookings = await tx.$executeRawUnsafe(
    `UPDATE booking SET status = 'cancelled'::booking_status, updated_at = now() WHERE id = ANY($1::uuid[])`,
    ids,
  )
  await postDeltas(tx, ctx, wanted)
  const statuses = await settleOrderStatus(tx, [...new Set(wanted.map(({ orderId }) => orderId))])
  return addCounts({ inserted: events, updated: bookings + statuses })
}
