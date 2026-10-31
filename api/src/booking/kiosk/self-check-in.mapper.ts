import { Injectable } from '@nestjs/common'

import { PersonRelation, Prisma } from '../../../generated/prisma'
import { BOOKING_WHEN_SELECT, BookingsMapper } from '../bookings/bookings.mapper'
import { CHECK_IN_ROW_SELECT } from '../check-in/check-in.service'
import { SelfCheckInResultDto } from './self-check-in.dto'
import { SelfCheckInOutcomeEnum } from './self-check-in.enum'

/** What self check-in decides on, writes over and answers: of the booker, only the first name is ever read. */
export const SELF_CHECK_IN_ROW_SELECT = {
  ...CHECK_IN_ROW_SELECT,
  ...BOOKING_WHEN_SELECT,
  bookerProfile: {
    select: { people: { where: { relation: PersonRelation.self }, select: { firstName: true }, take: 1 } },
  },
} satisfies Prisma.BookingSelect

type SelfCheckInRow = Prisma.BookingGetPayload<{ select: typeof SELF_CHECK_IN_ROW_SELECT }>

/** The kiosk's answer (check-in design §4.2): no surname, phone, amount or reason kind; no database here. */
@Injectable()
export class SelfCheckInMapper {
  constructor(private readonly bookings: BookingsMapper) {}

  /** The first row is the scanned court: it gives the name and the time; all of them name the courts. */
  toResult(
    rows: readonly [SelfCheckInRow, ...SelfCheckInRow[]],
    outcome: SelfCheckInOutcomeEnum,
    timezone: string,
  ): SelfCheckInResultDto {
    const [scanned] = rows
    const self = scanned.bookerProfile.people[0]
    if (!self) throw new Error(`The booker of booking ${scanned.id} has no self person.`)
    const when = this.bookings.mapBookingWhen(scanned, timezone)
    return {
      outcome,
      firstName: self.firstName,
      activityName: when.activity.name,
      resourceNames: rows.map((row) => row.resource.name),
      startMinute: when.startMinute,
      endMinute: when.endMinute,
    }
  }
}
