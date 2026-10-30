import { Injectable } from '@nestjs/common'

import { CustomerMembershipDto } from '../card/customer-card.dto'
import { GrantedMembershipDto } from './customer-memberships.dto'

@Injectable()
export class CustomerMembershipsMapper {
  /** The card's membership line (freshly mapped, so extended in place) plus whether the grant renewed one. */
  mapGrantedMembershipToDto(membership: CustomerMembershipDto, extra: { renewed: boolean }): GrantedMembershipDto {
    return Object.assign(membership, { renewed: extra.renewed })
  }
}
