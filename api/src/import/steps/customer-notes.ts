import { ImportStep } from './step.types'
import { addCounts, cell, inChunk, instantCell, resolvedJoin, resolvedTarget, STAGING, verifyByCount } from './step-sql'

const FILE = 'customer_notes'
/** Design §3.4: imported notes say so, and the `customer_note_text` CHECK holds a note to 500 characters. */
export const NOTE_PREFIX = 'Import: '
const NOTE_MAX = 500
export const NOTE_PART_MAX = NOTE_MAX - NOTE_PREFIX.length

/** The note's source time, or the cutover: the same on every run, which is what makes a re-run find it. */
const NOTE_AT = `coalesce(${instantCell('created_at')}, $5::timestamptz)`

/**
 * Design §3.4: by the acting staff member, split into parts in order, a millisecond apart so they sort. There is no
 * `ImportEntityType` for a note, since it needs no ref to be found again: a part already there, by profile, time and text,
 * isn't written twice.
 */
export const customerNotesStep: ImportStep = {
  entityType: 'customer_note',
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO customer_note (id, centre_id, customer_profile_id, author_staff_id, text, created_at, updated_at)
       SELECT gen_random_uuid(), r.centre_id, c.profile, $4::uuid, c.part, c.at, now()
       FROM ${STAGING} r
       CROSS JOIN LATERAL (
         SELECT ${resolvedTarget('customer_profile', 'customer_id', '$6')} AS profile,
                '${NOTE_PREFIX}' || substr(${cell('text')}, i * ${String(NOTE_PART_MAX)} + 1, ${String(NOTE_PART_MAX)}) AS part,
                ${NOTE_AT} + i * interval '1 millisecond' AS at
         FROM generate_series(0, (char_length(${cell('text')}) - 1) / ${String(NOTE_PART_MAX)}) AS i) c
       WHERE ${inChunk(FILE, ['create'])}
         AND NOT EXISTS (SELECT 1 FROM customer_note o
                         WHERE o.customer_profile_id = c.profile AND o.created_at = c.at AND o.text = c.part)`,
      ctx.batchId,
      from,
      to,
      ctx.manifest.actingStaffMemberId,
      ctx.cutoverAt,
      ctx.sourceId,
    )
    return addCounts({ inserted })
  },
  // A note has no ref: its first part, by profile, time and text, is what says it is here. No text leaves this statement.
  verify: verifyByCount(
    FILE,
    `SELECT count(*)::int AS found FROM ${STAGING} r
     ${resolvedJoin('profile', 'customer_profile', 'customer_id', '$2')}
     WHERE r.batch_id = $1::uuid AND r.file = '${FILE}' AND r.plan IN ('create', 'unchanged') AND EXISTS (
       SELECT 1 FROM customer_note o
       WHERE o.customer_profile_id = profile.id
         AND o.created_at = coalesce(${instantCell('created_at')}, $3::timestamptz)
         AND o.text = '${NOTE_PREFIX}' || substr(${cell('text')}, 1, ${String(NOTE_PART_MAX)}))`,
    (ctx) => [ctx.sourceId, ctx.cutoverAt],
  ),
}
