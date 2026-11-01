import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsUUID, Min } from 'class-validator'

import { RefundChoiceDto } from '../../common/dto/refund-choice.dto'
import { NotRequired } from '../../common/validation/not-required.decorator'

/** `POST /reception/passes/:id/void`, `/vouchers/:id/void` (passes design §7): the amount is what the holding still has. */
export class VoidHoldingDto extends RefundChoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string
}

/** `POST /reception/memberships/:id/void`: staff enter the amount, up to what was paid and not refunded. */
export class VoidMembershipDto extends VoidHoldingDto {
  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  amountMinor: number
}

/** A membership's preview takes the amount entered; without one it reads the whole of what can go back. */
export class VoidPreviewQuery {
  @ApiProperty({ type: 'integer', minimum: 1, required: false })
  @NotRequired()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor?: number
}

/** The dialog's split line by tender. What these leave of the amount goes to credit: credit money, which only returns there. */
export class VoidSplitDto {
  @ApiProperty({ type: 'integer' })
  gatewayMinor: number

  @ApiProperty({ type: 'integer' })
  cashMinor: number

  @ApiProperty({ type: 'integer' })
  terminalMinor: number

  /** Goes to credit whatever the target says: credit money. */
  @ApiProperty({ type: 'integer' })
  creditMinor: number
}

/** What the void dialog shows (G-V9): the figures come from the server, and a refusal answers as the void would. */
export class VoidPreviewDto {
  /** What a pass or a voucher gives back; a membership's cap. */
  @ApiProperty({ type: 'integer' })
  refundableMinor: number

  @ApiProperty({ type: VoidSplitDto })
  refundSplit: VoidSplitDto
}
