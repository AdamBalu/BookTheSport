import { Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { effectiveStatus } from '../bookings/booking-status'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { paymentOf, PaymentState } from '../calendar/attention'
import { bookerName, SELF_PERSON_SELECT } from '../desk/reception-booking.mapper'
import { STATUSES } from '../me/my-bookings.mapper'
import { ArrivalDto, ArrivalsDto } from './check-in.dto'
import { CheckInFindings } from './check-in-reasons.port'
import { CHECK_IN_SUBJECT_SELECT } from './check-in-reasons.service'
import { CheckInModeValue, needsCheckIn } from './check-in-rules'
import { CHECK_IN_MODES } from './check-in-view.mapper'

/** What a row of the list reads: the place, the booker's self person and the price lines (no contact data). */
export const ARRIVAL_SELECT = {
  ...CHECK_IN_SUBJECT_SELECT,
  ...BOOKING_WHEN_SELECT,
  status: true,
  holdExpiresAt: true,
  bookerProfile: { select: { people: SELF_PERSON_SELECT } },
  orderLines: { where: { kind: { in: [...TOTAL_LINE_KINDS] } }, select: { amountMinor: true } },
  benefitCardUse: { select: { cardsDeclared: true, cardsUsed: true, provider: { select: { name: true } } } },
} satisfies Prisma.BookingSelect

export type ArrivalRow = Prisma.BookingGetPayload<{ select: typeof ARRIVAL_SELECT }>

export interface ArrivalsExtra {
  reasons: ReadonlyMap<string, CheckInFindings>
  /** `SETTLEMENT.settledByBooking` of the rows. */
  settled: ReadonlyMap<string, number>
  mode: CheckInModeValue
  now: Date
  timezone: string
}

const PAYMENT_STATES: Record<PaymentState, PaymentStateEnum> = {
  paid: PaymentStateEnum.PAID,
  partly_paid: PaymentStateEnum.PARTLY_PAID,
  unpaid: PaymentStateEnum.UNPAID,
}

/** By start, then name (check-in design §4.2); the database cannot order by the booker's self person. */
const byStartThenName = (a: ArrivalDto, b: ArrivalDto): number =>
  a.startsAt.getTime() - b.startsAt.getTime() || a.customerName.localeCompare(b.customerName, 'cs')

/** The arrivals list (check-in design §4.2): no database here. */
@Injectable()
export class ArrivalsMapper {
  constructor(private readonly bookings: BookingsMapper) {}

  toDto(rows: readonly ArrivalRow[], extra: ArrivalsExtra): ArrivalsDto {
    return {
      mode: CHECK_IN_MODES[extra.mode],
      serverNow: extra.now,
      items: rows.map((row) => this.mapArrivalToDto(row, extra)).sort(byStartThenName),
    }
  }

  private mapArrivalToDto(row: ArrivalRow, extra: ArrivalsExtra): ArrivalDto {
    const when = this.bookings.mapBookingWhen(row, extra.timezone)
    const totalMinor = row.orderLines.reduce((total, line) => total + line.amountMinor, 0)
    const payment = paymentOf(totalMinor, extra.settled.get(row.id) ?? 0)
    const status = STATUSES[effectiveStatus(row, extra.now)]
    const use = row.benefitCardUse
    return {
      bookingId: row.id,
      orderId: row.orderId,
      date: when.date,
      startMinute: when.startMinute,
      endMinute: when.endMinute,
      startsAt: when.startsAt,
      resourceName: when.resource.name,
      activityName: when.activity.name,
      customerName: bookerName(row),
      status,
      payment: { state: PAYMENT_STATES[payment.state], outstandingMinor: payment.outstandingMinor },
      benefit: use?.cardsUsed === null ? { providerName: use.provider.name, cards: use.cardsDeclared } : null,
      needsCheckIn: needsCheckIn(extra.mode, extra.reasons.get(row.id)?.reasons ?? []),
      checkedIn: status === BookingStatusEnum.CHECKED_IN,
    }
  }
}
