import { ApiProperty } from '@nestjs/swagger'
import { IsBoolean } from 'class-validator'

import { PlainName } from '../../common/validation/plain-name.decorator'

const BLOCK_REASON_MIN = 1
const BLOCK_REASON_MAX = 200

/** CUS-7: why staff block online booking; staff-internal, never shown to the customer nor written to the audit log. */
export class BlockCustomerReqDto {
  @ApiProperty({ minLength: BLOCK_REASON_MIN, maxLength: BLOCK_REASON_MAX })
  @PlainName(BLOCK_REASON_MIN, BLOCK_REASON_MAX)
  reason: string
}

/** BKG-5: the centre admin trusts the customer to pay later whatever the activity or group. */
export class PayLaterReqDto {
  @ApiProperty()
  @IsBoolean()
  trusted: boolean
}

export class PayLaterDto {
  @ApiProperty()
  trusted: boolean
}
