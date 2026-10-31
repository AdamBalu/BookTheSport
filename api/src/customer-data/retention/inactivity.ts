import { Prisma } from '../../../generated/prisma'
import { instantAt, subtractMonths, todayIn } from '../../catalogue/availability/local-time'
import { TenantTx } from '../personal-data.port'

/** The start of the centre-local day N calendar months back (design §2.6, §13.13): activity before it is old. */
export const inactivityCutoff = (timezone: string, months: number, now: Date): Date =>
  instantAt(subtractMonths(todayIn(timezone, now), months), 0, timezone)

/**
 * GDPR-2 (design §2.6): the one definition of an inactive profile, so the number shown is the number processed. `p` is a
 * live survivor, and nothing about it is at or after the cutoff: not its creation or its last sign-in, nor those of a
 * profile merged into it, nor a booking that was not an expired hold (a merge moves bookings to the survivor, imported
 * history too), nor a check-in of a person of either (a duplicate's self person stays on the duplicate).
 *
 * `created_at` is the audit block's `timestamp` without a zone, holding UTC, so the cutoff is converted for it and the
 * session's zone never matters.
 */
const inactiveProfilesWhere = (centreId: string, cutoff: Date): Prisma.Sql => Prisma.sql`
  p.centre_id = ${centreId}::uuid
  AND p.merged_into_id IS NULL
  AND p.anonymised_at IS NULL
  AND p.deleted_at IS NULL
  AND p.created_at < (${cutoff}::timestamptz AT TIME ZONE 'UTC')
  AND (p.last_activity_at IS NULL OR p.last_activity_at < ${cutoff}::timestamptz)
  AND NOT EXISTS (
    SELECT 1 FROM customer_profile d
    WHERE d.centre_id = p.centre_id AND d.merged_into_id = p.id
      AND (d.created_at >= (${cutoff}::timestamptz AT TIME ZONE 'UTC') OR d.last_activity_at >= ${cutoff}::timestamptz))
  AND NOT EXISTS (
    SELECT 1 FROM booking b
    WHERE b.centre_id = p.centre_id AND b.booker_profile_id = p.id
      AND b.status <> 'expired' AND b.ends_at >= ${cutoff}::timestamptz)
  AND NOT EXISTS (
    SELECT 1 FROM checkin_attendance a
    JOIN customer_person person ON person.centre_id = a.centre_id AND person.id = a.person_id
    JOIN customer_profile owner ON owner.centre_id = person.centre_id AND owner.id = person.customer_profile_id
    WHERE a.centre_id = p.centre_id AND COALESCE(owner.merged_into_id, owner.id) = p.id
      AND a.checked_in_at >= ${cutoff}::timestamptz)`

export async function countInactiveProfiles(tx: TenantTx, centreId: string, cutoff: Date): Promise<number> {
  const [row] = await tx.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM customer_profile p WHERE ${inactiveProfilesWhere(centreId, cutoff)}`
  return row?.count ?? 0
}

/** The next inactive survivors after `afterId`, by id: a run walks forward, so a profile it skipped never stops it. */
export async function nextInactiveProfiles(
  tx: TenantTx,
  centreId: string,
  cutoff: Date,
  afterId: string | null,
  limit: number,
): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM customer_profile p
    WHERE ${inactiveProfilesWhere(centreId, cutoff)}
      ${afterId === null ? Prisma.empty : Prisma.sql`AND p.id > ${afterId}::uuid`}
    ORDER BY p.id
    LIMIT ${limit}`
  return rows.map((row) => row.id)
}

export async function isInactiveProfile(
  tx: TenantTx,
  centreId: string,
  profileId: string,
  cutoff: Date,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT p.id FROM customer_profile p
    WHERE p.id = ${profileId}::uuid AND ${inactiveProfilesWhere(centreId, cutoff)}`
  return rows.length > 0
}
