import { randomBytes } from 'node:crypto'

import { importedChargePosting, importedSettlementPosting, postOpening } from '../../sales/ledger/opening-postings'
import { TenantTx } from '../db/import-db.service'
import {
  applyChanges,
  applyPlaces,
  cancelDeletedBookings,
  chargePartsOf,
  settleOrderStatus,
  touchedOrders,
  writeChargeParts,
} from './booking-changes'
import {
  AMOUNT,
  ENDS_AT,
  HISTORY_POLICY_ID,
  IS_UPCOMING,
  ORDER_TARGET,
  ORIGIN,
  PAID,
  PAY_LATER,
  SOURCE,
  STARTS_AT,
  STORED_STATUS,
} from './booking-mapping'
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
  selfPersonJoin,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'bookings'
const ENTITY = 'booking'
const QR_TOKEN_BYTES = 32
const MINUTES_PER_CARD_MAX = 480
const PROFILE = resolvedTarget('customer_profile', 'customer_id', '$4')
const RESOURCE = resolvedTarget('resource', 'resource_id', '$4')
const ACTIVITY = resolvedTarget('activity', 'activity_id', '$4')
const PROVIDER = resolvedTarget('benefit_provider', 'benefit_provider_id', '$4')
const CREATED = inChunk(FILE, ['create'])
/** The source's, so the "just booked" skip doesn't swallow a reminder (design §9); `cutover` is the statement's parameter. */
const createdAt = (cutover: string): string => `coalesce(${instantCell('created_at')}, ${cutover}::timestamptz)`

/**
 * Design §5.3: a row of a source order takes that order's ref, else the first row of it in this batch. A row of no source order
 * has an order of its own, under the booking's id. Once per run and repeatable, so a chunk's order is known however the rows of
 * an order fall into chunks. A key starting `_` stays out of the checksum.
 */
const pointRowsAtOrders = (tx: TenantTx, ctx: StepContext): Promise<number> =>
  tx.$executeRawUnsafe(
    `WITH firsts AS (
       SELECT DISTINCT ON (t.normalized->>'order_id') t.normalized->>'order_id' AS source_order, t.target_id
       FROM ${STAGING} t
       WHERE t.batch_id = $1::uuid AND t.file = '${FILE}' AND t.normalized->>'order_id' IS NOT NULL
         AND t.plan IN ('create', 'update', 'unchanged')
       ORDER BY t.normalized->>'order_id', t.seq)
     UPDATE ${STAGING} r
     SET normalized = r.normalized || jsonb_build_object('_order_target', coalesce(x.entity_id::uuid, f.target_id, r.target_id))
     FROM ${STAGING} own
     LEFT JOIN firsts f ON f.source_order = own.normalized->>'order_id'
     LEFT JOIN import_external_ref x ON x.source_id = $2::uuid AND x.entity_type = 'order'::import_entity_type
       AND x.external_id = own.normalized->>'order_id'
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND r.plan = 'create'
       AND own.batch_id = r.batch_id AND own.entity_type = r.entity_type AND own.seq = r.seq`,
    ctx.batchId,
    ctx.sourceId,
  )

/** `cancellationPolicyId` is required (design §8.1). A repeat finds it by its id and writes nothing. */
const ensureHistoryPolicy = (tx: TenantTx, ctx: StepContext): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO booking_cancellation_policy (id, centre_id, archived_at, updated_at)
     SELECT ${HISTORY_POLICY_ID}, r.centre_id, $2::timestamptz, now() FROM (SELECT $1::uuid AS centre_id) r
     ON CONFLICT (id) DO NOTHING`,
    ctx.centreId,
    ctx.cutoverAt,
  )

const insertOrders = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO sales_order (id, centre_id, customer_profile_id, status, currency, created_at, updated_at)
     SELECT DISTINCT ON (${ORDER_TARGET}) ${ORDER_TARGET}, r.centre_id, ${PROFILE}, 'open'::order_status, $6::currency,
            ${createdAt('$5')}, now()
     FROM ${STAGING} r
     WHERE ${CREATED}
     ORDER BY ${ORDER_TARGET}, r.seq
     ON CONFLICT (id) DO NOTHING`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
    ctx.cutoverAt,
    ctx.currency,
  )

/** Plan P15: tokens made here and joined by ordinality, so none is ever the source's, or sits in staging. */
const insertBookings = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const [current] = await tx.$queryRawUnsafe<{ id: string }[]>(
    `SELECT id FROM booking_cancellation_policy WHERE centre_id = $1::uuid AND archived_at IS NULL LIMIT 1`,
    ctx.centreId,
  )
  const tokens = Array.from({ length: to - from + 1 }, () => randomBytes(QR_TOKEN_BYTES).toString('base64url'))
  return tx.$executeRawUnsafe(
    `INSERT INTO booking (id, centre_id, resource_id, activity_id, order_id, booker_profile_id, cancellation_policy_id, status,
                          source, origin, starts_at, ends_at, pay_later, qr_token, created_at, updated_at)
     SELECT r.target_id, r.centre_id, ${RESOURCE}, ${ACTIVITY}, ${ORDER_TARGET}, ${PROFILE},
            CASE WHEN ${IS_UPCOMING} THEN $6::uuid ELSE ${HISTORY_POLICY_ID} END, ${STORED_STATUS}, ${SOURCE}, ${ORIGIN},
            ${STARTS_AT}, ${ENDS_AT}, ${PAY_LATER}, t.token, ${createdAt('$5')}, now()
     FROM (SELECT r.*, row_number() OVER (ORDER BY r.seq) AS ord FROM ${STAGING} r WHERE ${CREATED}) r
     JOIN unnest($7::text[]) WITH ORDINALITY AS t(token, ord) ON t.ord = r.ord`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
    ctx.cutoverAt,
    current?.id ?? null,
    tokens,
  )
}

const insertLines = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO sales_order_line (centre_id, order_id, booking_id, kind, label, quantity, unit_price_minor, amount_minor,
                                   vat_rate_bp, updated_at)
     SELECT r.centre_id, ${ORDER_TARGET}, r.target_id, 'imported'::order_line_kind, ${cell('label')}, 1, ${AMOUNT}, ${AMOUNT},
            coalesce(${intCell('vat_bp')}, $4::int), now()
     FROM ${STAGING} r
     WHERE ${CREATED}`,
    ctx.batchId,
    from,
    to,
    ctx.manifest.defaultVatBp,
  )

/** Design §20 case 3: never a booking with no participant. A profile with no self person fails the chunk, loudly. */
const insertParticipants = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO booking_participant (centre_id, booking_id, person_id, updated_at)
     SELECT r.centre_id, r.target_id, person.id, now()
     FROM ${STAGING} r
     ${resolvedJoin('profile', 'customer_profile', 'customer_id', '$4')}
     ${selfPersonJoin('person', 'profile')}
     WHERE ${CREATED}`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )

/** Design §8.1: one `created` event, the source's time. `limit_strike` stays false: no strikes from history (§16.1 call 4). */
const insertEvents = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO booking_event (centre_id, booking_id, kind, to_status, actor_kind, details, created_at, updated_at)
     SELECT r.centre_id, r.target_id, 'created'::booking_event_kind, ${STORED_STATUS}, 'import'::actor_kind,
            jsonb_build_object('batchId', r.batch_id), ${createdAt('$4')}, now()
     FROM ${STAGING} r
     WHERE ${CREATED}`,
    ctx.batchId,
    from,
    to,
    ctx.cutoverAt,
  )

const WITH_CARDS = `${cell('benefit_provider_id')} IS NOT NULL AND ${cell('benefit_cards')} IS NOT NULL
  AND ${cell('status')} IN ('played', 'upcoming')`
const MINUTES = `greatest(1, (extract(epoch FROM ${ENDS_AT} - ${STARTS_AT}) / 60)::int)`
const CARDS_USED = `coalesce(${intCell('benefit_cards_used')}, ${intCell('benefit_cards')})`

/**
 * Design §14: past uses confirmed, future ones declared, and nothing posted for either: a confirmation at the desk posts a
 * future one natively, and history is outside the ledger (§7.1). A cancelled or no-show booking used no card, so it has none.
 * A provider with no coverage of the activity (retired since) reads as one card per booking.
 */
const insertBenefitUses = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO benefit_card_use (centre_id, booking_id, provider_id, cards_declared, minutes_per_card, cards_used,
                                   covered_minutes, covered_minor, confirmed_at, updated_at)
     SELECT r.centre_id, r.target_id, ${PROVIDER}, ${intCell('benefit_cards')}, per_card.minutes,
            CASE WHEN ${IS_UPCOMING} THEN NULL ELSE ${CARDS_USED} END,
            CASE WHEN ${IS_UPCOMING} THEN NULL ELSE covered.minutes END,
            CASE WHEN ${IS_UPCOMING} THEN NULL ELSE ${AMOUNT} * covered.minutes / ${MINUTES} END,
            CASE WHEN ${IS_UPCOMING} THEN NULL ELSE ${ENDS_AT} END, now()
     FROM ${STAGING} r
     CROSS JOIN LATERAL (
       SELECT coalesce((SELECT c.minutes_per_card FROM benefit_coverage c
                        WHERE c.provider_id = ${PROVIDER} AND c.activity_id = ${ACTIVITY} LIMIT 1),
                       least(${MINUTES}, ${String(MINUTES_PER_CARD_MAX)})) AS minutes) per_card
     CROSS JOIN LATERAL (SELECT least(${CARDS_USED} * per_card.minutes, ${MINUTES}) AS minutes) covered
     WHERE ${CREATED} AND ${WITH_CARDS}`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )

/** Design §5.3: an order has a ref only when the source gave it an id. It holds no row's values, only the first row's sum. */
const insertOrderRefs = (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> =>
  tx.$executeRawUnsafe(
    `INSERT INTO import_external_ref (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
     SELECT DISTINCT ON (${cell('order_id')}) r.centre_id, $4::uuid, r.batch_id, 'order'::import_entity_type, ${cell('order_id')},
            ${cell('_order_target')}, r.checksum, now()
     FROM ${STAGING} r
     WHERE ${CREATED} AND ${cell('order_id')} IS NOT NULL
     ORDER BY ${cell('order_id')}, r.seq
     ON CONFLICT (source_id, entity_type, external_id) DO NOTHING`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
  )

interface CreatedMoney {
  bookingId: string
  orderId: string
  amountMinor: number
  paidMinor: number
}

/**
 * Plan P1, P7, M2: a future booking's charge T, then what was paid S per part and booking, in the chunk's transaction, one of
 * each per order and chunk. History posts nothing (design §7.1), so a mixed order posts only its future lines.
 */
const postCreated = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<void> => {
  const rows = await tx.$queryRawUnsafe<CreatedMoney[]>(
    `SELECT r.target_id::text AS "bookingId", ${cell('_order_target')} AS "orderId", ${AMOUNT} AS "amountMinor",
            ${PAID} AS "paidMinor"
     FROM ${STAGING} r
     WHERE ${CREATED} AND ${IS_UPCOMING}
     ORDER BY r.seq`,
    ctx.batchId,
    from,
    to,
  )
  const byOrder = new Map<string, CreatedMoney[]>()
  for (const row of rows) byOrder.set(row.orderId, [...(byOrder.get(row.orderId) ?? []), row])
  const parts = await chargePartsOf(tx, [...byOrder.keys()])
  for (const [orderId, shares] of [...byOrder].sort(([a], [b]) => a.localeCompare(b))) {
    const part = parts.get(orderId)
    if (part === undefined) throw new Error('A future booking has a charge part.')
    await postOpening(
      tx,
      importedChargePosting(
        orderId,
        part,
        shares.map(({ bookingId, amountMinor }) => ({ bookingId, amountMinor })),
        ctx.cutoverAt,
      ),
    )
    await postOpening(
      tx,
      importedSettlementPosting(
        orderId,
        part,
        shares.map(({ bookingId, paidMinor }) => ({ bookingId, amountMinor: paidMinor })),
        ctx.cutoverAt,
      ),
    )
  }
}

/**
 * Design §8.1, §5.3, §7.1, plan P1, P7, P15. Everything of a booking in one chunk with its refs and postings. An order can span
 * chunks, so its row, its charge part and its status are written to tolerate that: each reads what the order holds by then. Never
 * a service of `src/booking/`, so nothing here can send a mail (§9).
 */
export const bookingsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  prepare: async (tx, ctx) => {
    await pointRowsAtOrders(tx, ctx)
    const policy = await ensureHistoryPolicy(tx, ctx)
    const deleted = await cancelDeletedBookings(tx, ctx)
    const places = await applyPlaces(tx, ctx)
    return addCounts({ inserted: policy }, deleted, places)
  },
  commit: async (tx, ctx, from, to) => {
    const orders = await insertOrders(tx, ctx, from, to)
    const bookings = await insertBookings(tx, ctx, from, to)
    const lines = await insertLines(tx, ctx, from, to)
    const participants = await insertParticipants(tx, ctx, from, to)
    const events = await insertEvents(tx, ctx, from, to)
    const uses = await insertBenefitUses(tx, ctx, from, to)
    const changes = await applyChanges(tx, ctx, from, to)
    const touched = await touchedOrders(tx, ctx, from, to)
    const parts = await writeChargeParts(tx, touched)
    await postCreated(tx, ctx, from, to)
    await changes.post()
    const statuses = await settleOrderStatus(tx, touched)
    const refs = await insertRefs(tx, ctx, FILE, ENTITY, from, to)
    const orderRefs = await insertOrderRefs(tx, ctx, from, to)
    const refreshed = await refreshRefs(tx, ctx, FILE, ENTITY, from, to)
    return addCounts(
      { inserted: orders + bookings + lines + participants + events + uses + parts, updated: statuses },
      changes.counts,
      { refs: refs + orderRefs + refreshed },
    )
  },
  verify: verifyByRefs(FILE, ENTITY, 'booking'),
}
