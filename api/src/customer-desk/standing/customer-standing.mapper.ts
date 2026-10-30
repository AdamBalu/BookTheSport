import { Injectable } from '@nestjs/common'

import type { CustomerLimit } from '../../booking/customer-summary/customer-bookings.reader'
import { CustomerLimitDto } from '../card/customer-card.dto'
import { PayLaterDto } from './customer-standing.dto'

@Injectable()
export class CustomerStandingMapper {
  mapCustomerLimitToDto(limit: CustomerLimit): CustomerLimitDto {
    return { ...limit }
  }

  mapPayLaterToDto(profile: { trustedPayLater: boolean }): PayLaterDto {
    return { trusted: profile.trustedPayLater }
  }
}
