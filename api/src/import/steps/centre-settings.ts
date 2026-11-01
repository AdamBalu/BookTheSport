import { notSavedByStaff, STAGING } from '../check/cross-row.sql'
import { ImportStep } from './step.types'
import { cell, inChunk, intCell, verifyByCount } from './step-sql'

const FILE = 'centre_settings'

const COLUMNS: readonly (readonly [string, string])[] = [
  ['hold_minutes', intCell('hold_minutes')],
  ['late_cancel_limit_count', intCell('late_cancel_limit_count')],
  ['late_cancel_period_days', intCell('late_cancel_period_days')],
  ['late_cancel_deposit_minor', intCell('late_cancel_deposit')],
  ['max_courts_at_once', intCell('max_courts_at_once')],
  ['check_in_mode', `(${cell('check_in_mode')})::check_in_mode`],
  ['reminder_lead_hours', intCell('reminder_lead_hours')],
  ['anonymise_after_months', intCell('anonymise_after_months')],
]

const assignments = COLUMNS.map(([column, value]) => `${column} = coalesce(${value}, s.${column})`).join(', ')
const anyDifferent = COLUMNS.map(
  ([column, value]) => `coalesce(${value}, s.${column}) IS DISTINCT FROM s.${column}`,
).join(' OR ')

/**
 * Design §3.4: the row always exists, so it is always adopted. While no staff member has saved the rules (`notSavedByStaff`) the
 * file's values are written, and a later load can still change them. After an admin's save `check` plans it `unchanged`
 * (§5.3, ours wins). Only a real difference writes, so a re-run writes nothing. Self check-in can't stay on with the mode off.
 */
export const centreSettingsStep: ImportStep = {
  entityType: FILE,
  file: FILE,
  commit: async (tx, ctx, from, to) => ({
    inserted: 0,
    refs: 0,
    updated: await tx.$executeRawUnsafe(
      `UPDATE centre_settings s
       SET ${assignments},
           self_check_in_enabled = s.self_check_in_enabled AND coalesce(${cell('check_in_mode')}, s.check_in_mode::text) <> 'off',
           updated_at = now()
       FROM ${STAGING} r
       WHERE ${inChunk(FILE, ['adopt'])} AND s.centre_id = r.centre_id AND ${notSavedByStaff('s')} AND (${anyDifferent})`,
      ctx.batchId,
      from,
      to,
    ),
  }),
  verify: verifyByCount(
    FILE,
    `SELECT count(*)::int AS found FROM ${STAGING} r
     JOIN centre_settings s ON s.centre_id = r.centre_id
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND r.plan IN ('adopt', 'unchanged')`,
  ),
}
