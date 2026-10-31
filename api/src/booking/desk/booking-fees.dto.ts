import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsBoolean, IsInt, Min, ValidateNested } from 'class-validator'

import { RefundChoiceDto } from '../../common/dto/refund-choice.dto'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { CancelBookingDto } from '../me/my-bookings.dto'

/**
 * `POST /reception/bookings/:bookingId/no-show` (reception-calendar design §4.2): the fee the panel showed (409
 * `FEE_CHANGED [feeMinor]` when it moved) and the panel's version (409 `BOOKING_CHANGED [version]` when the booking
 * changed meanwhile). Only the fee is compared, never trusted (XC-8).
 */
export class NoShowBookingDto extends CancelBookingDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  expectedVersion: number

  /** Required when the preview's `refundMinor` is above 0 (400 `REFUND_REASON_REQUIRED`). */
  @ApiProperty({ type: RefundChoiceDto, required: false })
  @NotRequired()
  @ValidateNested()
  @Type(() => RefundChoiceDto)
  refund?: RefundChoiceDto
}

/** `POST /reception/bookings/:bookingId/cancel`: as the no-show, and the centre admin may waive the fee (spec §2.2). */
export class StaffCancelDto extends NoShowBookingDto {
  /** Centre admin only (403 `FORBIDDEN` for reception); absent = false. */
  @ApiProperty({ required: false, default: false })
  @NotRequired()
  @IsBoolean()
  waiveFee?: boolean
}
