import { Injectable } from '@nestjs/common'

import { OrderLineKind, Prisma } from '../../../generated/prisma'
import type { PricingTraceV1 } from '../../pricing/engine/pricing.types'
import { BookingLineDto } from '../availability/booking-availability.dto'
import { BookingLineKindEnum } from '../availability/booking-availability.enum'
import { BookingStatusValue, effectiveStatus } from '../bookings/booking-status'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { MyBookingDto } from './my-bookings.dto'

/** What `MyBookingDto` reads of a booking: its place, status, QR, trace, participants and order lines. */
export const MY_BOOKING_SELECT = {
  ...BOOKING_WHEN_SELECT,
  status: true,
  holdExpiresAt: true,
  payLater: true,
  qrToken: true,
  pricingTrace: true,
  orderId: true,
  participants: { select: { person: { select: { firstName: true, lastName: true } } }, orderBy: { id: 'asc' } },
  orderLines: {
    select: {
      kind: true,
      label: true,
      addOnId: true,
      quantity: true,
      unitPriceMinor: true,
      amountMinor: true,
      vatRateBp: true,
    },
    orderBy: { id: 'asc' },
  },
} satisfies Prisma.BookingSelect

export type MyBookingRow = Prisma.BookingGetPayload<{ select: typeof MY_BOOKING_SELECT }>

export interface MyBookingExtra {
  timezone: string
  /** `SETTLEMENT.settled` of the booking's order. */
  settledMinor: number
  /** What is still owed of the booking's fees; 0 without fees. */
  feeOutstandingMinor: number
  emailQueued: boolean
  now: Date
}

const STATUSES: Record<BookingStatusValue, BookingStatusEnum> = {
  held: BookingStatusEnum.HELD,
  confirmed_unpaid: BookingStatusEnum.CONFIRMED_UNPAID,
  confirmed_paid: BookingStatusEnum.CONFIRMED_PAID,
  checked_in: BookingStatusEnum.CHECKED_IN,
  completed: BookingStatusEnum.COMPLETED,
  cancelled: BookingStatusEnum.CANCELLED,
  no_show: BookingStatusEnum.NO_SHOW,
  expired: BookingStatusEnum.EXPIRED,
}
const LINE_KINDS: Partial<Record<OrderLineKind, BookingLineKindEnum>> = {
  court_time: BookingLineKindEnum.COURT_TIME,
  surcharge: BookingLineKindEnum.SURCHARGE,
  add_on: BookingLineKindEnum.ADD_ON,
  cancellation_fee: BookingLineKindEnum.CANCELLATION_FEE,
  no_show_fee: BookingLineKindEnum.NO_SHOW_FEE,
}
const PRICE_KINDS: readonly OrderLineKind[] = [OrderLineKind.court_time, OrderLineKind.surcharge, OrderLineKind.add_on]
const FEE_KINDS: readonly OrderLineKind[] = [OrderLineKind.cancellation_fee, OrderLineKind.no_show_fee]
/** The statuses whose booking still takes place: the QR code is shown for them while upcoming (CHK-1). */
const QR_STATUSES: readonly BookingStatusEnum[] = [
  BookingStatusEnum.CONFIRMED_UNPAID,
  BookingStatusEnum.CONFIRMED_PAID,
  BookingStatusEnum.CHECKED_IN,
]

const sum = (lines: readonly { amountMinor: number }[]): number => lines.reduce((total, l) => total + l.amountMinor, 0)

@Injectable()
export class MyBookingsMapper {
  constructor(private readonly bookings: BookingsMapper) {}

  mapMyBookingToDto(row: MyBookingRow, extra: MyBookingExtra): MyBookingDto {
    const status = STATUSES[effectiveStatus(row, extra.now)]
    const totalMinor = sum(row.orderLines.filter((line) => PRICE_KINDS.includes(line.kind)))
    const fees = row.orderLines.filter((line) => FEE_KINDS.includes(line.kind))
    const settledMinor = Math.min(extra.settledMinor, totalMinor)
    return {
      ...this.bookings.mapBookingWhen(row, extra.timezone),
      status,
      participants: row.participants.map(({ person }) => ({ firstName: person.firstName, lastName: person.lastName })),
      lines: this.mapLines(row),
      totalMinor,
      payment: {
        // A total of 0 is `paid`: nothing is owed (settled 0 ≥ total 0).
        state:
          settledMinor >= totalMinor
            ? PaymentStateEnum.PAID
            : settledMinor > 0
              ? PaymentStateEnum.PARTLY_PAID
              : PaymentStateEnum.UNPAID,
        payLater: row.payLater,
        settledMinor,
        outstandingMinor: totalMinor - settledMinor,
      },
      fee: fees.length === 0 ? null : { amountMinor: sum(fees), outstandingMinor: extra.feeOutstandingMinor },
      qrToken: QR_STATUSES.includes(status) && row.endsAt > extra.now ? row.qrToken : null,
      emailQueued: extra.emailQueued,
    }
  }

  /**
   * The stored lines (PRC-7) in their order; a court-time line gets its window from the booking's pricing trace,
   * whose lines are the confirmed quote's in the same order. A row priced outside the engine (seeded, no trace) has
   * the booking's window when it has one court-time line, else none.
   */
  private mapLines(row: MyBookingRow): BookingLineDto[] {
    const trace = row.pricingTrace as PricingTraceV1 | null
    const windows = (trace?.lines ?? []).flatMap((line) =>
      line.kind === 'court_time' ? [{ startsAt: line.startsAt, endsAt: line.endsAt }] : [],
    )
    const courtLines = row.orderLines.filter((line) => line.kind === OrderLineKind.court_time).length
    if (!trace && courtLines === 1)
      windows.push({ startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString() })
    let court = 0
    return row.orderLines.map((line): BookingLineDto => {
      const kind = LINE_KINDS[line.kind]
      if (!kind) throw new Error(`A booking line of kind ${line.kind} has no customer view yet.`)
      const window = line.kind === OrderLineKind.court_time ? windows[court++] : undefined
      return {
        kind,
        label: line.label,
        addOnId: line.addOnId,
        quantity: line.quantity,
        unitPriceMinor: line.unitPriceMinor,
        amountMinor: line.amountMinor,
        vatRateBp: line.vatRateBp,
        startsAt: window ? new Date(window.startsAt) : null,
        endsAt: window ? new Date(window.endsAt) : null,
      }
    })
  }
}
