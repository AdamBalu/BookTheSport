import { BookingOrigin, BookingStatus } from '../../../generated/prisma'
import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../../customer-data/personal-data.port'
import { exportBookingData } from './booking-personal-data.export'

/** A booking still to come holds an erasure back: the customer cancels it under the centre's rules (design §2.3.1). */
export const UPCOMING_STATUSES: BookingStatus[] = [
  BookingStatus.held,
  BookingStatus.confirmed_unpaid,
  BookingStatus.confirmed_paid,
  BookingStatus.checked_in,
]

/**
 * The booking step of an erasure (customer-data-gdpr design §7.1): watches go; history and money stay, now anonymous, and
 * lose only the customer's own account id. Only rows of the erased profiles (§13.15): a person who is also staff keeps
 * their staff work. No status, amount or `version` changes. A booking of imported history is never written: its trigger
 * refuses it, and it never carries an account.
 *
 * It injects nothing (depcruise `personal-data-steps-inject-nothing`): `personal-data-steps.module.ts` instantiates it.
 */
export class BookingPersonalData implements PersonalDataStep {
  readonly name = 'booking'

  async blockers(tx: TenantTx, input: PersonalDataInput): Promise<StepBlocker[]> {
    const count = await tx.booking.count({
      where: {
        bookerProfileId: { in: [...input.profileIds] },
        status: { in: UPCOMING_STATUSES },
        endsAt: { gt: input.now },
      },
    })
    return count === 0 ? [] : [{ blocker: 'upcoming_booking', count }]
  }

  export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
    return exportBookingData(tx, input)
  }

  async erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>> {
    const profileIds = [...input.profileIds]
    const personIds = [...input.personIds]
    // deleteMany is not filtered by the soft-delete extension: soft-deleted watches go too.
    const watches = await tx.bookingWatch.deleteMany({ where: { customerProfileId: { in: profileIds } } })
    const [{ detached }] = await tx.$queryRaw<[{ detached: number }]>`
      SELECT app_detach_customer_booking_events(${profileIds}::uuid[]) AS detached`
    if (input.accountId !== null) await this.clearUpdatedBy(tx, input.accountId, profileIds, personIds)
    return { watches: watches.count, bookingEvents: detached }
  }

  private async clearUpdatedBy(
    tx: TenantTx,
    updatedBy: string,
    profileIds: string[],
    personIds: string[],
  ): Promise<void> {
    const data = { updatedBy: null }
    const ownBooking = { bookerProfileId: { in: profileIds } }
    const ownOrder = { customerProfileId: { in: profileIds } }
    await tx.booking.updateMany({
      where: { ...ownBooking, updatedBy, origin: { not: BookingOrigin.imported_history } },
      data,
    })
    await tx.bookingParticipant.updateMany({
      where: { updatedBy, OR: [{ personId: { in: personIds } }, { booking: ownBooking }] },
      data,
    })
    await tx.order.updateMany({ where: { ...ownOrder, updatedBy }, data })
    await tx.orderLine.updateMany({ where: { updatedBy, order: ownOrder }, data })
    await tx.orderDuePart.updateMany({ where: { updatedBy, order: ownOrder }, data })
    // updateMany is not filtered either: an undone attendance loses it too.
    await tx.attendance.updateMany({
      where: { updatedBy, OR: [{ personId: { in: personIds } }, { booking: ownBooking }] },
      data,
    })
    await tx.benefitCardUse.updateMany({ where: { updatedBy, booking: ownBooking }, data })
  }
}
