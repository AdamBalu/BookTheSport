import { ApiProperty } from '@nestjs/swagger'
import { IsUUID } from 'class-validator'

import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { CustomerMembershipDto } from '../card/customer-card.dto'

/**
 * CUS-3, STU-1 (customers design §2.4): grant a manual or desk-verified group. `validUntil` only for a `document` group
 * (the document's expiry, today to today + 10 years); every other rule computes its own.
 */
export class GrantMembershipDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  groupId: string

  @ApiProperty({ required: false, format: 'date' })
  @NotRequired()
  @IsLocalDate()
  validUntil?: string
}

/** The membership as granted; `renewed` when the customer already held the group and it was prolonged instead. */
export class GrantedMembershipDto extends CustomerMembershipDto {
  @ApiProperty()
  renewed: boolean
}
