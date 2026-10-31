import { ApiProperty } from '@nestjs/swagger'
import { IsString, IsUUID, Length } from 'class-validator'

import { CODE_MAX } from '../../common/validation/code-max'
import { CodeKindEnum, CodeReasonEnum } from './codes.enum'

/** The desk's check: no activity, since it can only use a voucher. */
export class DeskCodeCheckReqDto {
  @ApiProperty({ minLength: 1, maxLength: CODE_MAX })
  @IsString()
  @Length(1, CODE_MAX)
  code: string
}

export class CodeCheckReqDto extends DeskCodeCheckReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string
}

/**
 * What a code in the shared field is, and why it can't be used (passes design §7). Amounts for a checkout come from
 * `/booking/price`. The last three are set only for a usable voucher at the desk.
 */
export class CodeCheckDto {
  @ApiProperty({ enum: CodeKindEnum, enumName: 'CodeKind', nullable: true })
  kind: CodeKindEnum | null

  @ApiProperty({ enum: CodeReasonEnum, enumName: 'CodeReason', nullable: true })
  reason: CodeReasonEnum | null

  @ApiProperty({ type: 'string', nullable: true })
  last4: string | null

  @ApiProperty({ type: 'integer', nullable: true })
  remainingMinor: number | null

  @ApiProperty({ type: 'string', format: 'date', nullable: true })
  validUntil: string | null
}
