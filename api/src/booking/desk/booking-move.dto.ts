import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsUUID, Matches, Max, Min, ValidateNested } from 'class-validator'

import { RefundChoiceDto } from '../../common/dto/refund-choice.dto'
import { IsBookingStart } from '../../common/validation/is-booking-start.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { BookingLineDto } from '../availability/booking-availability.dto'
import { RefundTargetEnum } from '../rules/booking-rules.enum'
import { BookingMoveBlockEnum } from './reception-booking.enum'
import { RefundSplitDto } from './refund-split.dto'

/** The longest window the api accepts at all (as the desk create); the activity's `maxMinutes` bounds it. */
const MOVE_MINUTES_MAX = 480
const FINGERPRINT = /^[0-9a-f]{64}$/

/**
 * `POST /reception/bookings/:bookingId/move-preview` (reception-calendar design §2.4, §4.2; BKG-8): where to. A court
 * serving the booking's activity, any date, a start on the slot grid and a desk length; no activity (a move never
 * changes it, §17), no price (the server re-prices, XC-8).
 */
export class MoveTargetDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string

  /** Taken from a calendar view's `grid`, never built by the client (ADR-0037). */
  @ApiProperty({ format: 'date-time' })
  @IsBookingStart()
  startsAt: string

  /** A desk length of the activity (400 INVALID_BOOKING_LENGTHS otherwise); absent = the booking's current length. */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: MOVE_MINUTES_MAX, required: false })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(MOVE_MINUTES_MAX)
  minutes?: number
}

/**
 * `POST /reception/bookings/:bookingId/move`: the target, the preview's fingerprint (a different price → 409
 * `PRICE_CHANGED [totalMinor, fingerprint]`) and the panel's version (409 `BOOKING_CHANGED [version]`).
 */
export class MoveBookingDto extends MoveTargetDto {
  @ApiProperty({ pattern: FINGERPRINT.source })
  @Matches(FINGERPRINT, { message: 'expectedFingerprint must be 64 lower-case hex digits.' })
  expectedFingerprint: string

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

/** Where the booking would go, in the centre's calendar (minutes of the local date; 1440 = the next midnight). */
export class MoveTargetSummaryDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string

  /** The court's name (raw text, XC-19). */
  @ApiProperty()
  resourceName: string

  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number

  @ApiProperty({ type: 'integer' })
  minutes: number
}

/** The uses drawn again at the target (passes design §5). */
export class MovePassDto {
  @ApiProperty({ type: 'integer', minimum: 1 })
  uses: number
}

/**
 * The move as it would happen now (design §4.2, G-R20 "+100 Kč k doplacení"): the re-priced lines and the difference
 * against what `SETTLEMENT` says was settled. Read-only; the free slot is a courtesy (the move still answers 409
 * `SLOT_TAKEN` when it is gone).
 */
export class MovePreviewDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: BookingMoveBlockEnum, enumName: 'BookingMoveBlock', nullable: true })
  reason: BookingMoveBlockEnum | null

  @ApiProperty({ type: MoveTargetSummaryDto })
  target: MoveTargetSummaryDto

  /** The booking's total now (its current revision). */
  @ApiProperty({ type: 'integer' })
  fromTotalMinor: number

  /** The target's price now: the booker's groups, the booking's add-ons, the desk price lists. */
  @ApiProperty({ type: 'integer' })
  toTotalMinor: number

  /** `toTotalMinor − fromTotalMinor`; negative when the target is cheaper. */
  @ApiProperty({ type: 'integer' })
  differenceMinor: number

  @ApiProperty({ type: 'integer' })
  settledMinor: number

  /** What stays to be paid after the move. */
  @ApiProperty({ type: 'integer' })
  outstandingAfterMinor: number

  /** The pass the booking stands on, if it still fits the target; null means no pass, or its uses come back. */
  @ApiProperty({ type: MovePassDto, nullable: true })
  passAfterMove: MovePassDto | null

  /** What was settled above the new price: a refund. */
  @ApiProperty({ type: 'integer' })
  refundMinor: number

  /** `refundMinor` by the tender of the money behind it. */
  @ApiProperty({ type: RefundSplitDto })
  refundSplit: RefundSplitDto

  /** The policy's target, the dialog's default. */
  @ApiProperty({ enum: RefundTargetEnum, enumName: 'RefundTarget' })
  refundTarget: RefundTargetEnum

  /** The refund may go to credit: false for an anonymised customer, a balance nobody could use. */
  @ApiProperty()
  refundCreditAllowed: boolean

  /** The viewer may refund (centre admin or the Refund permission), whatever the amount. */
  @ApiProperty()
  refundAllowed: boolean

  /** The target's lines, as the panel shows the current ones. */
  @ApiProperty({ type: [BookingLineDto] })
  lines: BookingLineDto[]

  /** The target quote's fingerprint, sent back as `expectedFingerprint`. */
  @ApiProperty()
  fingerprint: string

  /** No other active booking (a stale hold aside) overlaps the target now. */
  @ApiProperty()
  slotFree: boolean
}
