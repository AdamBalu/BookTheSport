import { ImportStep } from './step.types'
import {
  addCounts,
  cell,
  dateCell,
  inChunk,
  insertRefs,
  instantCell,
  intCell,
  resolvedTarget,
  STAGING,
  verifyByRefs,
} from './step-sql'

const RESOURCE = resolvedTarget('resource', 'resource_id', '$4')

/** Design §3.3: a schedule per id, its hours per row. An adopted schedule keeps the hours the admin set. */
export const openingHoursStep: ImportStep = {
  entityType: 'opening_schedule',
  file: 'opening_hours',
  wholeFile: true,
  commit: async (tx, ctx, from, to) => {
    const schedules = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_opening_schedule (id, centre_id, resource_id, valid_from, updated_at)
       SELECT DISTINCT ON (r.target_id) r.target_id, r.centre_id, ${RESOURCE}, ${dateCell('valid_from')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk('opening_hours', ['create'])}
       ORDER BY r.target_id, r.seq`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    const hours = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_opening_hours (centre_id, schedule_id, weekday, opens_minute, closes_minute, updated_at)
       SELECT r.centre_id, r.target_id, ${intCell('weekday')}, ${intCell('opens_at')}, ${intCell('closes_at')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk('opening_hours', ['create'])}`,
      ctx.batchId,
      from,
      to,
    )
    return addCounts({
      inserted: schedules + hours,
      refs: await insertRefs(tx, ctx, 'opening_hours', 'opening_schedule', from, to),
    })
  },
  verify: verifyByRefs('opening_hours', 'opening_schedule', 'catalogue_opening_schedule'),
}

export const openingExceptionsStep: ImportStep = {
  entityType: 'opening_exception',
  file: 'opening_exceptions',
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_opening_exception (id, centre_id, resource_id, kind, date_from, date_to, opens_minute, closes_minute,
                                                reason, updated_at)
       SELECT r.target_id, r.centre_id, ${RESOURCE}, (${cell('kind')})::opening_exception_kind, ${dateCell('date_from')},
              ${dateCell('date_to')}, ${intCell('opens_at')}, ${intCell('closes_at')}, ${cell('reason')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk('opening_exceptions', ['create'])}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({
      inserted,
      refs: await insertRefs(tx, ctx, 'opening_exceptions', 'opening_exception', from, to),
    })
  },
  verify: verifyByRefs('opening_exceptions', 'opening_exception', 'catalogue_opening_exception'),
}

export const closuresStep: ImportStep = {
  entityType: 'resource_closure',
  file: 'closures',
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO catalogue_resource_closure (id, centre_id, resource_id, starts_at, ends_at, reason_kind, reason, updated_at)
       SELECT r.target_id, r.centre_id, ${RESOURCE}, ${instantCell('starts_at')}, ${instantCell('ends_at')},
              (${cell('reason_kind')})::closure_reason_kind, ${cell('reason')}, now()
       FROM ${STAGING} r
       WHERE ${inChunk('closures', ['create'])}`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted, refs: await insertRefs(tx, ctx, 'closures', 'resource_closure', from, to) })
  },
  verify: verifyByRefs('closures', 'resource_closure', 'catalogue_resource_closure'),
}
