import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsIn, IsString, Length, Matches, ValidateIf } from 'class-validator'

import { RefundReason, RefundTarget } from '../../../generated/prisma'

/** What staff may choose (payments design §2.7); the other codes are the system's. */
export const STAFF_REFUND_REASONS = [
  RefundReason.closure,
  RefundReason.customer_request,
  RefundReason.service_problem,
  RefundReason.price_change,
  RefundReason.recording_error,
  RefundReason.other,
] as const

const REFUND_NOTE_MAX = 200

/**
 * What staff say about a refund (payments design §2.7): where it goes and why. The reason is a code; a note is required
 * with `other` and lives only on the mutable `Refund.note`, so a person's name never reaches an append-only row.
 */
export class RefundChoiceDto {
  @ApiProperty({ enum: RefundTarget, enumName: 'RefundTarget' })
  @IsEnum(RefundTarget)
  target: RefundTarget

  @ApiProperty({ enum: STAFF_REFUND_REASONS, enumName: 'StaffRefundReason' })
  @IsIn(STAFF_REFUND_REASONS)
  reason: (typeof STAFF_REFUND_REASONS)[number]

  /** Required with `other`. */
  @ApiProperty({ required: false, maxLength: REFUND_NOTE_MAX })
  @ValidateIf((body: RefundChoiceDto) => body.reason === RefundReason.other || body.note !== undefined)
  @IsString()
  @Length(1, REFUND_NOTE_MAX)
  @Matches(/\S/, { message: 'note must not be blank' })
  note?: string
}
