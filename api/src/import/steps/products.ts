import { ImportStep } from './step.types'
import {
  addCounts,
  cell,
  dateCell,
  inChunk,
  insertRefs,
  intCell,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'products'
const ENTITY = 'product'
const IS_VOUCHER = `${cell('kind')} = 'gift_voucher'`
const ITEM_ACTIVITY = resolvedTarget('activity', 'activity_id', '$4')

/**
 * Passes design §9.5, data migration design §3.3: a product per id, a service per row, every kind's columns as `product_kind_columns`
 * has them, which `check` holds a row against. **It lands archived,** as a created activity or group does (design §3.4): a holding
 * needs only that it exists, and a product goes on sale when the admin says so, not because the old system once sold it. A changed
 * row is the admin's (`CONFIG_OURS_WINS`).
 */
export const productsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  wholeFile: true,
  commit: async (tx, ctx, from, to) => {
    const products = await tx.$executeRawUnsafe(
      `INSERT INTO product (id, centre_id, kind, status, name, price_minor, vat_rate_bp, validity_months, valid_until_date,
                            period_months, grants_group_id, horizon_days, free_time_activity_id, free_minutes_per_period,
                            voucher_value_minor, updated_at)
       SELECT DISTINCT ON (r.target_id) r.target_id, r.centre_id, (${cell('kind')})::product_kind, 'archived', ${cell('name')},
              ${intCell('price')}, CASE WHEN ${IS_VOUCHER} THEN 0 ELSE coalesce(${intCell('vat_bp')}, $5::int) END,
              ${intCell('validity_months')}, ${dateCell('valid_until_date')}, ${intCell('period_months')},
              ${resolvedTarget('customer_group', 'group_id', '$4')}, ${intCell('horizon_days')},
              ${resolvedTarget('activity', 'free_activity_id', '$4')}, ${intCell('free_minutes_per_period')},
              CASE WHEN ${IS_VOUCHER} THEN ${intCell('price')} END, now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])}
       ORDER BY r.target_id, r.seq`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
      ctx.manifest.defaultVatBp,
    )
    const items = await tx.$executeRawUnsafe(
      `INSERT INTO product_pass_item (centre_id, product_id, activity_id, uses, minutes_per_use, updated_at)
       SELECT r.centre_id, r.target_id, ${ITEM_ACTIVITY}, ${intCell('uses')},
              coalesce(${intCell('minutes_per_use')}, (SELECT a.min_minutes FROM catalogue_activity a WHERE a.id = ${ITEM_ACTIVITY})), now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['create'])} AND ${cell('kind')} = 'pass'
       ON CONFLICT (centre_id, product_id, activity_id) DO NOTHING`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted: products + items, refs: await insertRefs(tx, ctx, FILE, ENTITY, from, to) })
  },
  verify: verifyByRefs(FILE, ENTITY, 'product'),
}
