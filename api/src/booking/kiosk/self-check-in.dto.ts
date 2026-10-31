import { ApiProperty } from '@nestjs/swagger'
import { IsString, Matches } from 'class-validator'

import { QR_TOKEN } from '../check-in/check-in.dto'
import { SelfCheckInOutcomeEnum } from './self-check-in.enum'

/** `POST /self-check-in`: the scanned code, only ever in this body. */
export class SelfCheckInDto {
  @ApiProperty({ pattern: QR_TOKEN.source })
  @IsString()
  @Matches(QR_TOKEN)
  qr: string
}

/** What an unattended tablet may show (check-in design §2.7): a first name, the activity, the courts and the time. */
export class SelfCheckInResultDto {
  @ApiProperty({ enum: SelfCheckInOutcomeEnum, enumName: 'SelfCheckInOutcome' })
  outcome: SelfCheckInOutcomeEnum

  @ApiProperty()
  firstName: string

  @ApiProperty()
  activityName: string

  /** The scanned court first, then the others this answer covers. */
  @ApiProperty({ type: [String] })
  resourceNames: string[]

  /** Minutes of the centre-local day. */
  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number
}
