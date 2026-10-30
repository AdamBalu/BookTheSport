import { Injectable } from '@nestjs/common'

import { CustomerContactDto } from './customer-contact.dto'

/** The contact as the service resolved it: the profile's phone and e-mail, the self person's name. */
export interface CustomerContact {
  id: string
  firstName: string
  lastName: string
  phoneE164: string | null
  emailNormalized: string | null
}

@Injectable()
export class CustomerContactMapper {
  mapCustomerContactToDto(contact: CustomerContact): CustomerContactDto {
    return {
      id: contact.id,
      firstName: contact.firstName,
      lastName: contact.lastName,
      phoneE164: contact.phoneE164,
      email: contact.emailNormalized,
    }
  }
}
