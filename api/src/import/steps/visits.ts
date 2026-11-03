import { ImportStep } from './step.types'
import {
  addCounts,
  cell,
  dateCell,
  inChunk,
  instantCell,
  resolvedJoin,
  selfPersonJoin,
  STAGING,
  verifyByRefs,
} from './step-sql'

const FILE = 'visits'
const ENTITY = 'visit'
/** G1: the row's profile, booking and self person as `profile.id`, `named.id`, `person.id`, never matched on a subquery. */
const RESOLVED = `${resolvedJoin('profile', 'customer_profile', 'customer_id', '$4')}
       ${resolvedJoin('named', 'booking', 'booking_id', '$4')}
       ${selfPersonJoin('person', 'profile')}`
/** A row with no time reads as the booking's start, else the morning of its day in the centre's time. */
const CHECKED_IN_AT = `coalesce(${instantCell('checked_in_at')},
  (SELECT b.starts_at FROM booking b WHERE b.id = named.id),
  ((${cell('day')})::timestamp AT TIME ZONE (SELECT c.timezone FROM centre c WHERE c.id = r.centre_id)))`
/** One live row per person, booking and day: the index a repeat within the file meets, and the row a ref then points at. */
const SAME_VISIT = `a.booking_id = named.id AND a.person_id = person.id AND a.day = ${dateCell('day')} AND a.deleted_at IS NULL`

/**
 * Design §3.3, §10.3: an `Attendance` with `method imported`, of the customer's self person, on a booking or on none. No staff
 * and no kiosk, which `checkin_attendance_actor` allows. Nothing of a booking changes: a visit is only what happened.
 */
export const visitsStep: ImportStep = {
  entityType: ENTITY,
  file: FILE,
  commit: async (tx, ctx, from, to) => {
    const inserted = await tx.$executeRawUnsafe(
      `INSERT INTO checkin_attendance (id, centre_id, person_id, booking_id, day, method, checked_in_at, updated_at)
       SELECT r.target_id, r.centre_id, person.id, named.id, ${dateCell('day')}, 'imported'::check_in_method, ${CHECKED_IN_AT}, now()
       FROM ${STAGING} r
       ${RESOLVED}
       WHERE ${inChunk(FILE, ['create'])}
       ON CONFLICT (centre_id, person_id, booking_id, day) WHERE deleted_at IS NULL AND booking_id IS NOT NULL DO NOTHING`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    const refs = await tx.$executeRawUnsafe(
      `INSERT INTO import_external_ref (centre_id, source_id, last_batch_id, entity_type, external_id, entity_id, checksum, updated_at)
       SELECT r.centre_id, $4::uuid, r.batch_id, '${ENTITY}'::import_entity_type, r.external_id, found.id::text, r.checksum, now()
       FROM ${STAGING} r
       ${RESOLVED}
       CROSS JOIN LATERAL (
         SELECT coalesce((SELECT a.id FROM checkin_attendance a WHERE a.id = r.target_id),
                         (SELECT a.id FROM checkin_attendance a WHERE ${SAME_VISIT} LIMIT 1)) AS id) found
       WHERE ${inChunk(FILE, ['create'])} AND found.id IS NOT NULL
       ON CONFLICT (source_id, entity_type, external_id) DO NOTHING`,
      ctx.batchId,
      from,
      to,
      ctx.sourceId,
    )
    return addCounts({ inserted, refs })
  },
  verify: verifyByRefs(FILE, ENTITY, 'checkin_attendance'),
}
