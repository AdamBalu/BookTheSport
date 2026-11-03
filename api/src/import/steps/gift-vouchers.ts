import { openingHoldingPosting, postOpening } from '../../sales/ledger/opening-postings'
import { TenantTx } from '../db/import-db.service'
import { ImportStep, StepContext } from './step.types'
import {
  addCounts,
  cell,
  dateCell,
  inChunk,
  insertRefs,
  intCell,
  refreshRefs,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'gift_vouchers'
const ENTITY = 'gift_voucher'
const REMAINING = intCell('remaining_value')

interface ChangedVoucher {
  voucherId: string
  remainingMinor: number
  opened: bigint
  other: boolean
}

/** The hash and the last four from `check`, no purchaser and no PDF: the customer holds the old paper (passes design §9.5). */
const writeCreated = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const inserted = await tx.$executeRawUnsafe(
    `INSERT INTO product_gift_voucher (id, centre_id, product_id, code_hash, code_last4, face_value_minor, currency, valid_until, updated_at)
     SELECT r.target_id, r.centre_id, ${resolvedTarget('product', 'product_id', '$4')}, ${cell('code_hash')}, ${cell('code_last4')},
            ${intCell('face_value')}, $5::currency, ${dateCell('valid_until')}, now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['create'])}`,
    ctx.batchId,
    from,
    to,
    ctx.sourceId,
    ctx.currency,
  )
  const rows = await tx.$queryRawUnsafe<{ voucherId: string; minor: number }[]>(
    `SELECT r.target_id::text AS "voucherId", ${REMAINING} AS minor FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['create'])} AND ${REMAINING} > 0
     ORDER BY r.seq`,
    ctx.batchId,
    from,
    to,
  )
  for (const { voucherId, minor } of rows) {
    await postOpening(tx, openingHoldingPosting({ kind: ENTITY, voucherId }, minor, ctx.cutoverAt))
  }
  return inserted + rows.length
}

/**
 * Design §5.3, §7.2: the difference, as a second `opening_balance`, read from the ledger, so a repeat and a resume post nothing. `check`
 * blocked what may not move; a spend since then fails the run, and the next `check` says so by row. Dates and the face follow: they
 * say nothing about what was spent.
 */
const writeChanged = async (tx: TenantTx, ctx: StepContext, from: number, to: number): Promise<number> => {
  const rows = await tx.$queryRawUnsafe<ChangedVoucher[]>(
    `SELECT v.id::text AS "voucherId", ${REMAINING} AS "remainingMinor",
            (SELECT coalesce(0 - sum(e.amount_minor), 0)::bigint FROM ledger_entry e
             JOIN ledger_transaction t ON t.id = e.transaction_id JOIN ledger_account a ON a.id = e.account_id
             WHERE a.kind = 'gift_voucher' AND a.gift_voucher_id = v.id AND t.kind = 'opening_balance') AS opened,
            EXISTS (SELECT 1 FROM ledger_entry e
                    JOIN ledger_transaction t ON t.id = e.transaction_id JOIN ledger_account a ON a.id = e.account_id
                    WHERE a.kind = 'gift_voucher' AND a.gift_voucher_id = v.id AND t.kind <> 'opening_balance') AS other
     FROM ${STAGING} r JOIN product_gift_voucher v ON v.id = r.target_id
     WHERE ${inChunk(FILE, ['update'])}
     ORDER BY r.seq`,
    ctx.batchId,
    from,
    to,
  )
  let posted = 0
  for (const { voucherId, remainingMinor, opened, other } of rows) {
    const delta = remainingMinor - Number(opened)
    if (delta === 0) continue
    if (other) throw new Error('A voucher changed in the old system holds more than opening entries.')
    await postOpening(tx, openingHoldingPosting({ kind: ENTITY, voucherId }, delta, ctx.cutoverAt))
    posted += 1
  }
  const terms = await tx.$executeRawUnsafe(
    `UPDATE product_gift_voucher v
     SET face_value_minor = ${intCell('face_value')}, valid_until = ${dateCell('valid_until')}, updated_at = now()
     FROM ${STAGING} r
     WHERE ${inChunk(FILE, ['update'])} AND v.id = r.target_id
       AND (v.face_value_minor <> ${intCell('face_value')} OR v.valid_until IS DISTINCT FROM ${dateCell('valid_until')})`,
    ctx.batchId,
    from,
    to,
  )
  return posted + terms
}

/**
 * Design §7.2, passes design §9.5: a bearer instrument, so it names nobody and an erasure never reaches it: whoever holds the old
 * paper can spend it. The code is matched through the same `voucherCodeHash` as the gate.
 */
export const giftVouchersStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await writeCreated(tx, ctx, from, to)
    const updated = await writeChanged(tx, ctx, from, to)
    const refs =
      (await insertRefs(tx, ctx, FILE, ENTITY, from, to)) + (await refreshRefs(tx, ctx, FILE, ENTITY, from, to))
    return addCounts({ inserted, updated, refs })
  },
  verify: verifyByRefs(FILE, ENTITY, 'product_gift_voucher'),
}
