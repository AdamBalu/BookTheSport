import { CheckInMethod, Prisma } from '../../../generated/prisma'
import { fromLocalDate, localPartsOf } from '../../catalogue/availability/local-time'

/**
 * Who records a check-in (check-in design §2.3): a desk method with the staff member behind it, or a kiosk, which has
 * no account (`ActorContextStore` stays empty on the kiosk route).
 */
export type CheckInActor =
  | {
      method: typeof CheckInMethod.desk_scan | typeof CheckInMethod.desk_manual
      staffId: string
      accountId: string
    }
  | { method: typeof CheckInMethod.self_service; kioskId: string }

/** The account behind a check-in, as `updatedBy` and the event's actor; null at the kiosk. */
export const accountIdOf = (actor: CheckInActor): string | null => ('accountId' in actor ? actor.accountId : null)

/**
 * One attendance per participant of a booking (XC-25): `day` is the booking's centre-local date, so a booking at 23:30
 * local counts on that day whatever the instant says in UTC. The actor columns satisfy CHECK `checkin_attendance_actor`.
 */
export function attendanceRows(
  booking: { id: string; centreId: string; startsAt: Date },
  personIds: readonly string[],
  actor: CheckInActor,
  timezone: string,
  now: Date,
): Prisma.AttendanceCreateManyInput[] {
  const day = fromLocalDate(localPartsOf(booking.startsAt, timezone).date)
  return personIds.map((personId) => ({
    centreId: booking.centreId,
    bookingId: booking.id,
    personId,
    day,
    method: actor.method,
    checkedInAt: now,
    updatedBy: accountIdOf(actor),
    staffId: 'staffId' in actor ? actor.staffId : null,
    kioskId: 'kioskId' in actor ? actor.kioskId : null,
  }))
}
