import { Inject, Injectable } from '@nestjs/common'

import { Prisma } from '../../../generated/prisma'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CHECK_IN_REASON_SOURCES, CheckInBooking, CheckInFindings, CheckInReasonSource } from './check-in-reasons.port'

/** What a reason source needs of a booking; every reader of the evaluation selects at least this. */
export const CHECK_IN_SUBJECT_SELECT = {
  id: true,
  orderId: true,
  bookerProfileId: true,
  activityId: true,
  startsAt: true,
  endsAt: true,
  payLater: true,
} satisfies Prisma.BookingSelect

type CheckInSubjectRow = Prisma.BookingGetPayload<{ select: typeof CHECK_IN_SUBJECT_SELECT }>

/** A booking as the sources read it: `date` is the centre-local date of its start. */
export const checkInSubjectOf = (row: CheckInSubjectRow, timezone: string): CheckInBooking => ({
  bookingId: row.id,
  orderId: row.orderId,
  bookerProfileId: row.bookerProfileId,
  activityId: row.activityId,
  date: localPartsOf(row.startsAt, timezone).date,
  startsAt: row.startsAt,
  endsAt: row.endsAt,
  payLater: row.payLater,
})

/**
 * One evaluation of what needs the desk (check-in design §2.2) for the scanner, the arrivals list, the kiosk and the
 * completion sweep, so they never disagree. Every subject is a key of the answer; findings follow the source order of
 * `CHECK_IN_REASON_SOURCES`. `verify_benefit` replaces `unpaid` here and nowhere else (benefit-cards design §2.5): the
 * payment source reports the full price, which is false while cards are pending. `debt` stays.
 */
@Injectable()
export class CheckInReasonsService {
  constructor(
    @Inject(CHECK_IN_REASON_SOURCES) private readonly sources: readonly CheckInReasonSource[],
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
  ) {}

  async evaluate(tx: TenantTx, bookings: readonly CheckInBooking[], now: Date): Promise<Map<string, CheckInFindings>> {
    const merged = new Map<string, CheckInFindings>(
      bookings.map((booking) => [booking.bookingId, { reasons: [], confirmations: [] }]),
    )
    if (bookings.length === 0) return merged
    const settled = await this.settlement.settledByBooking(
      tx,
      bookings.map((booking) => booking.bookingId),
    )
    const subjects = bookings.map((booking) => ({
      ...booking,
      settledMinor: settled.get(booking.bookingId) ?? 0,
    }))
    for (const source of this.sources) {
      const found = await source.evaluate(tx, subjects, now)
      for (const [bookingId, findings] of found) {
        const into = merged.get(bookingId)
        if (!into) continue
        into.reasons.push(...findings.reasons)
        into.confirmations.push(...findings.confirmations)
      }
    }
    for (const findings of merged.values())
      if (findings.reasons.some((reason) => reason.kind === 'verify_benefit'))
        findings.reasons = findings.reasons.filter((reason) => reason.kind !== 'unpaid')
    return merged
  }
}
