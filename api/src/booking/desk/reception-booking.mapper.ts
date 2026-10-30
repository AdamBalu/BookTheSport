import { Injectable } from '@nestjs/common'

import { PersonRelation, Prisma } from '../../../generated/prisma'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { effectiveStatus } from '../bookings/booking-status'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { MyBookingsMapper, paymentOf, STATUSES } from '../me/my-bookings.mapper'
import { ReceptionBookingDto } from './reception-booking.dto'

/** What the panel reads of a booking: its place, status and version, the booker, the creator and every order line. */
export const RECEPTION_BOOKING_SELECT = {
  ...BOOKING_WHEN_SELECT,
  version: true,
  status: true,
  holdExpiresAt: true,
  payLater: true,
  orderId: true,
  pricingTrace: true,
  orderLines: {
    select: {
      kind: true,
      revision: true,
      label: true,
      addOnId: true,
      quantity: true,
      unitPriceMinor: true,
      amountMinor: true,
      vatRateBp: true,
    },
    orderBy: { id: 'asc' },
  },
  bookerProfile: {
    select: {
      id: true,
      phoneE164: true,
      userAccountId: true,
      people: { where: { relation: PersonRelation.self }, select: { firstName: true, lastName: true }, take: 1 },
    },
  },
  createdByStaff: { select: { activatedAt: true, userAccount: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.BookingSelect

export type ReceptionBookingRow = Prisma.BookingGetPayload<{ select: typeof RECEPTION_BOOKING_SELECT }>

export interface ReceptionBookingExtra {
  timezone: string
  /** `SETTLEMENT.settled` of the booking's order. */
  settledMinor: number
  now: Date
}

/** A staff member as the desk names them (design §4.2): first name and last initial; null until activated (ADR-0023). */
function shortStaffName(staff: ReceptionBookingRow['createdByStaff']): string | null {
  if (!staff?.activatedAt) return null
  const { firstName, lastName } = staff.userAccount
  const name = [firstName, lastName ? `${lastName.charAt(0)}.` : null].filter((part) => part).join(' ')
  return name === '' ? null : name
}

@Injectable()
export class ReceptionBookingMapper {
  constructor(
    private readonly bookings: BookingsMapper,
    private readonly myBookings: MyBookingsMapper,
  ) {}

  mapReceptionBookingToDto(row: ReceptionBookingRow, extra: ReceptionBookingExtra): ReceptionBookingDto {
    const self = row.bookerProfile.people[0]
    if (!self) throw new Error(`The booker of booking ${row.id} has no self person.`)
    // Σ every revision's price lines and their reversals = the current revision's (design §2.4).
    const totalMinor = row.orderLines
      .filter((line) => TOTAL_LINE_KINDS.includes(line.kind))
      .reduce((total, line) => total + line.amountMinor, 0)
    const { state, settledMinor, outstandingMinor } = paymentOf(totalMinor, extra.settledMinor, row.payLater)
    return {
      ...this.bookings.mapBookingWhen(row, extra.timezone),
      version: row.version,
      status: STATUSES[effectiveStatus(row, extra.now)],
      customer: {
        id: row.bookerProfile.id,
        name: `${self.firstName} ${self.lastName}`,
        phoneE164: row.bookerProfile.phoneE164,
        hasAccount: row.bookerProfile.userAccountId !== null,
      },
      createdByName: shortStaffName(row.createdByStaff),
      payLater: row.payLater,
      lines: this.myBookings.mapLines(row),
      totalMinor,
      payment: { state, settledMinor, outstandingMinor },
    }
  }
}
