import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsEnum, IsInt, IsUUID, Min } from 'class-validator'

import { RefundReason, RefundStatus, RefundTarget, Tender } from '../../../generated/prisma'
import { RefundChoiceDto } from '../../common/dto/refund-choice.dto'
import { RefundOutcomeEnum } from './refunds.enum'

/**
 * `POST /payments/:paymentId/refunds` (payments design §2.7, §4): up to what is refundable, in the order's money (409
 * `REFUND_TOO_LARGE [refundableMinor]`). A repeat with the same `clientRequestId` answers the first time's rows.
 */
export class CreateRefundDto extends RefundChoiceDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  clientRequestId: string

  @ApiProperty({ type: 'integer', minimum: 1 })
  @IsInt()
  @Min(1)
  amountMinor: number
}

/** `GET /payments/:paymentId/refunds/preview`: what a refund of this much would hand over, before anyone asks for it. */
export class RefundPreviewQuery {
  @ApiProperty({ type: 'integer', minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  amountMinor: number

  @ApiProperty({ enum: RefundTarget, enumName: 'RefundTarget' })
  @IsEnum(RefundTarget)
  target: RefundTarget
}

export class RefundPreviewDto {
  /** In the order's money, as asked. */
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  roundingMinor: number

  /** What leaves the drawer: the amount with its rounding. */
  @ApiProperty({ type: 'integer' })
  handedOverMinor: number
}

/** `POST /refunds/:refundId/resolve` (payments design §2.7): what a person found in the gateway's portal. */
export class ResolveRefundDto {
  @ApiProperty({ enum: RefundOutcomeEnum, enumName: 'RefundOutcome' })
  @IsEnum(RefundOutcomeEnum)
  outcome: RefundOutcomeEnum
}

/** One `Refund`; the note is returned only on `DeskPaymentDto`, to staff who may refund. */
export class RefundDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  paymentId: string | null

  /** In the order's money (plan P13). */
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ enum: RefundTarget, enumName: 'RefundTarget' })
  target: RefundTarget

  @ApiProperty({ enum: Tender, enumName: 'Tender', nullable: true })
  tender: Tender | null

  @ApiProperty({ enum: RefundStatus, enumName: 'RefundStatus' })
  status: RefundStatus

  @ApiProperty({ enum: RefundReason, enumName: 'RefundReason' })
  reason: RefundReason

  @ApiProperty()
  hasNote: boolean

  @ApiProperty({ type: Date })
  at: Date

  @ApiProperty({ type: String, nullable: true })
  staffName: string | null
}
