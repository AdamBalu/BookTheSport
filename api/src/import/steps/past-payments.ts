import { ImportStep } from './step.types'
import {
  addCounts,
  cell,
  inChunk,
  insertRefs,
  instantCell,
  intCell,
  resolvedJoin,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'past_payments'
const ENTITY = 'past_payment'
const PROFILE = resolvedTarget('customer_profile', 'customer_id', '$4')
/** The source's order id through its ref, else the order of the booking the row names. An unknown order id links to nothing. */
const ORDER = `coalesce(
  (SELECT x.entity_id::uuid FROM import_external_ref x
   WHERE x.source_id = $4::uuid AND x.entity_type = 'order'::import_entity_type AND x.external_id = ${cell('order_id')}),
  b.order_id)`

/**
 * Design §7.5: a read-only record, never a `Payment`, no ledger link, not refundable. `bts_import` may only insert these, so a
 * changed row stays as it was loaded (`check` reports it).
 */
export const pastPaymentsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO imported_payment (id, centre_id, customer_profile_id, order_id, import_batch_id, paid_at, amount_minor, currency,
                                     method_label, reference, updated_at)
       SELECT r.target_id, r.centre_id, ${PROFILE}, ${ORDER}, r.batch_id, ${instantCell('paid_at')}, ${intCell('amount')},
              $5::currency, ${cell('method_label')}, ${cell('reference')}, now()
       FROM ${STAGING} r
       ${resolvedJoin('named', 'booking', 'booking_id', '$4')}
       LEFT JOIN booking b ON b.id = named.id
       WHERE ${inChunk(FILE, ['create'])}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
      ctx.currency,
    )
    return addCounts({ inserted, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'imported_payment'),
}
