import { OutboxStatus } from '../../../generated/prisma'
import { ProfileMergeInput, ProfileMergeStep, TenantTx } from '../../customer-desk/merge/profile-merge.port'

/** A live watch's identity: one live watch per profile, activity and day (`booking_watch_one_live`). */
const watchKey = (watch: { activityId: string; date: Date }): string =>
  `${watch.activityId}:${watch.date.toISOString()}`

/** A live attendance's identity for one person: one per booking and day (`checkin_attendance_one_live`). */
const attendanceKey = (row: { bookingId: string | null; day: Date }): string =>
  `${row.bookingId ?? ''}:${row.day.toISOString()}`

/**
 * The booking step of a customer merge (customers design §2.9 step 6, §7.3): the duplicate's bookings (imported history
 * included, through the trigger exemption that needs the duplicate merged first), its `self` person's participations,
 * its orders, its live watches, its live attendance and its pending e-mails move to the survivor. A multi-court order (customer-booking
 * §18) and its bookings share one booker, so both move together and stay consistent. It never bumps a booking's
 * `version` (a racing confirm or cancel is unaffected) and writes no outbox row.
 *
 * It injects nothing (depcruise `merge-steps-inject-nothing`): `profile-merge.module.ts` instantiates it.
 */
export class BookingProfileMerge implements ProfileMergeStep {
  readonly name = 'booking'

  async preview(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>> {
    const bookings = await tx.booking.count({ where: { bookerProfileId: input.duplicateId } })
    const orders = await tx.order.count({ where: { customerProfileId: input.duplicateId } })
    const { moved } = await this.watchesOf(tx, input)
    return { bookings, orders, watches: moved.length, attendance: (await this.attendanceOf(tx, input)).length }
  }

  async merge(tx: TenantTx, input: ProfileMergeInput): Promise<Record<string, number>> {
    const { survivorId, duplicateId, actorAccountId: updatedBy } = input
    const bookings = await tx.booking.updateMany({
      where: { bookerProfileId: duplicateId },
      data: { bookerProfileId: survivorId, updatedBy },
    })
    // A booking that already has the survivor's self person keeps the duplicate's participation as it is (the pair is
    // unique per booking): the duplicate's self person stays on the merged profile anyway.
    await tx.bookingParticipant.updateMany({
      where: {
        personId: input.duplicatePersonId,
        booking: { participants: { none: { personId: input.survivorPersonId } } },
      },
      data: { personId: input.survivorPersonId, updatedBy },
    })
    const orders = await tx.order.updateMany({
      where: { customerProfileId: duplicateId },
      data: { customerProfileId: survivorId, updatedBy },
    })
    const { moved, superseded } = await this.watchesOf(tx, input)
    for (const id of superseded) await tx.bookingWatch.softDelete({ id })
    const watches = await tx.bookingWatch.updateMany({
      where: { id: { in: moved }, deletedAt: null },
      data: { customerProfileId: survivorId, updatedBy },
    })
    const attendance = await tx.attendance.updateMany({
      where: { id: { in: await this.attendanceOf(tx, input) } },
      data: { personId: input.survivorPersonId, updatedBy },
    })
    // Notifications design §7.4: a pending e-mail is written in the language of the profile that now receives it.
    const { language } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: survivorId },
      select: { language: true },
    })
    await tx.notificationOutbox.updateMany({
      where: { recipientProfileId: duplicateId, status: OutboxStatus.pending },
      data: { recipientProfileId: survivorId, language },
    })
    return { bookings: bookings.count, orders: orders.count, watches: watches.count, attendance: attendance.count }
  }

  /**
   * The duplicate's live attendance (check-in design §6). A booking and day the survivor's self person already has keeps
   * the duplicate's row, as a participation does (`checkin_attendance_one_live`): that person stays on the merged
   * profile. An undone row stays too: it no longer says anyone came.
   */
  private async attendanceOf(tx: TenantTx, input: ProfileMergeInput): Promise<string[]> {
    const select = { id: true, bookingId: true, day: true }
    const duplicate = await tx.attendance.findMany({
      where: { personId: input.duplicatePersonId },
      select,
      orderBy: { id: 'asc' },
    })
    if (duplicate.length === 0) return []
    const survivor = await tx.attendance.findMany({ where: { personId: input.survivorPersonId }, select })
    const taken = new Set(survivor.map(attendanceKey))
    return duplicate.filter((row) => row.bookingId === null || !taken.has(attendanceKey(row))).map((row) => row.id)
  }

  /** The duplicate's live watches: those the survivor already watches (same activity and day) are superseded. */
  private async watchesOf(tx: TenantTx, input: ProfileMergeInput): Promise<{ moved: string[]; superseded: string[] }> {
    const select = { id: true, activityId: true, date: true }
    const survivor = await tx.bookingWatch.findMany({ where: { customerProfileId: input.survivorId }, select })
    const duplicate = await tx.bookingWatch.findMany({
      where: { customerProfileId: input.duplicateId },
      select,
      orderBy: { id: 'asc' },
    })
    const watched = new Set(survivor.map(watchKey))
    return {
      moved: duplicate.filter((watch) => !watched.has(watchKey(watch))).map((watch) => watch.id),
      superseded: duplicate.filter((watch) => watched.has(watchKey(watch))).map((watch) => watch.id),
    }
  }
}
