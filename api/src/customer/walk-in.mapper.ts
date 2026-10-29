import { Injectable } from '@nestjs/common'

import { CustomerProfile, Person } from '../../generated/prisma'
import { WalkInCustomerDto } from './walk-in.dto'

@Injectable()
export class WalkInMapper {
  mapWalkInToDto(
    profile: Pick<CustomerProfile, 'id' | 'customerNumber' | 'emailNormalized'> & { phoneE164: string },
    person: Pick<Person, 'firstName' | 'lastName'>,
  ): WalkInCustomerDto {
    return {
      id: profile.id,
      customerNumber: profile.customerNumber,
      firstName: person.firstName,
      lastName: person.lastName,
      phone: profile.phoneE164,
      email: profile.emailNormalized,
    }
  }
}
