import { Injectable } from '@nestjs/common'

import { CoverageCourt, coverageOf } from '../../benefit-cards/coverage/card-coverage'
import { BenefitUse } from '../../benefit-cards/uses/benefit-card-uses.service'
import { BookingBenefitDto } from './bookings.dto'

/** A booking's cards as its readers show them (benefit-cards design §4.2). Touches no database. */
@Injectable()
export class BenefitUseMapper {
  /** The confirmed amount once checked in, else what the declared cards would cover on the booking as it now is. */
  toSummary(use: BenefitUse, extra: { court: CoverageCourt }): BookingBenefitDto {
    const coveredMinor = use.coveredMinor ?? coverageOf(extra.court, use.cardsDeclared, use.minutesPerCard).coveredMinor
    return {
      providerName: use.providerName,
      cardsDeclared: use.cardsDeclared,
      cardsUsed: use.cardsUsed,
      coveredMinor,
      remainderMinor: extra.court.totalMinor - coveredMinor,
    }
  }
}
