import { ApiProperty } from '@nestjs/swagger'
import { IsEnum, IsInt, Max, Min } from 'class-validator'

import { PaginatedQuery } from '../../common/dto/paginator.dto'
import { BookingLineDto } from '../availability/booking-availability.dto'
import { BookingBenefitDto, BookingPassUseDto, BookingWhenDto } from '../bookings/bookings.dto'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import { CancellationBlockEnum } from '../cancellation/cancellation.enum'
import { RefundSplitDto } from '../desk/refund-split.dto'
import { NoShowFeeDto } from '../rules/booking-rules.dto'
import { FeeKindEnum, RefundTargetEnum } from '../rules/booking-rules.enum'
import { MyBookingsScopeEnum } from './my-bookings.enum'

/** The largest fee a cancellation can carry: the order line bound (`sales_order_line_amounts`). */
const FEE_MAX = 100_000_000

export class BookingParticipantDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  firstName: string

  @ApiProperty()
  lastName: string
}

/** What the settlement port says of the booking's own price (court time, surcharges, add-ons). */
export class BookingPaymentDto {
  @ApiProperty({ enum: PaymentStateEnum, enumName: 'PaymentState' })
  state: PaymentStateEnum

  @ApiProperty()
  payLater: boolean

  @ApiProperty({ type: 'integer' })
  settledMinor: number

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number
}

/** A cancellation or no-show fee on the booking. */
export class BookingFeeDto {
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number

  /** What staff wrote off: owed no more, though never paid. */
  @ApiProperty({ type: 'integer' })
  waivedMinor: number
}

/** A fee tier of the booking's own policy version, its threshold in minutes before the start. */
export class CancellationTierPreviewDto {
  @ApiProperty({ type: 'integer' })
  beforeStartMinutes: number

  @ApiProperty({ enum: FeeKindEnum, enumName: 'FeeKind' })
  feeKind: FeeKindEnum

  /** Basis points for `percent`, minor units for `fixed`. */
  @ApiProperty({ type: 'integer' })
  feeValue: number

  /** The tier a cancellation now falls into. */
  @ApiProperty()
  current: boolean
}

/** BKG-6: what cancelling now costs, under the booking's own policy version (design §2.4, §4). */
export class CancellationPreviewDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: CancellationBlockEnum, enumName: 'CancellationBlock', nullable: true })
  reason: CancellationBlockEnum | null

  /** Largest threshold first. */
  @ApiProperty({ type: [CancellationTierPreviewDto] })
  tiers: CancellationTierPreviewDto[]

  @ApiProperty({ type: NoShowFeeDto })
  noShow: NoShowFeeDto

  /** The fee of cancelling now: `POST …/cancel` must quote it as `expectedFeeMinor`. */
  @ApiProperty({ type: 'integer' })
  feeMinor: number

  /** The money that goes back: what was settled beyond the fee and beyond a pass's kept or returned uses. */
  @ApiProperty({ type: 'integer' })
  refundMinor: number

  /** `refundMinor` by the tender of the money behind it. */
  @ApiProperty({ type: RefundSplitDto })
  refundSplit: RefundSplitDto

  /** Passes design §5: fee 0, the uses come back. */
  @ApiProperty({ type: 'integer' })
  passUsesReturned: number

  /** Any fee above 0: they stay drawn and meet it. */
  @ApiProperty({ type: 'integer' })
  passUsesKept: number

  @ApiProperty({ enum: RefundTargetEnum, enumName: 'RefundTarget' })
  refundTarget: RefundTargetEnum

  /** The fee is above what was settled: the rest becomes a debt that blocks online booking (BKG-13). */
  @ApiProperty()
  becomesDebt: boolean

  /** The start less the largest threshold: cancelling is free until then; null without tiers. */
  @ApiProperty({ type: Date, nullable: true })
  freeUntil: Date | null
}

/** Another court of the same order still taking place (design §18.3): "spolu s Kurt 3". */
export class BookingSiblingDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** Raw text (XC-19). */
  @ApiProperty()
  resourceName: string
}

/** The booker's view of one booking (design §4): the confirmation's answer and the detail. */
export class MyBookingDto extends BookingWhenDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  /** The order's other active courts in display order; empty for one court. */
  @ApiProperty({ type: [BookingSiblingDto] })
  siblings: BookingSiblingDto[]

  /** The effective status: a hold whose time ran out is `expired`. */
  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  @ApiProperty({ type: [BookingParticipantDto] })
  participants: BookingParticipantDto[]

  @ApiProperty({ type: [BookingLineDto] })
  lines: BookingLineDto[]

  /** Σ the booking's own price lines (fees are in `fee`). */
  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty({ type: BookingPaymentDto })
  payment: BookingPaymentDto

  @ApiProperty({ type: BookingFeeDto, nullable: true })
  fee: BookingFeeDto | null

  /** What this booking owes past due, by the ledger: its share of the customer's debt, whatever it is made of. */
  @ApiProperty({ type: 'integer' })
  owedMinor: number

  /** This booking's cards; null without a use (benefit-cards design §4.2). */
  @ApiProperty({ type: BookingBenefitDto, nullable: true })
  benefit: BookingBenefitDto | null

  /** What a pass drew for it and has not given back; null without one (passes design §4.3). */
  @ApiProperty({ type: BookingPassUseDto, nullable: true })
  passUse: BookingPassUseDto | null

  /** What voucher money settled on it, net of refunds (passes design §4.3). */
  @ApiProperty({ type: 'integer' })
  voucherMinor: number

  /** What credit settled on it, net of refunds (credit design §11). */
  @ApiProperty({ type: 'integer' })
  creditMinor: number

  /** What the gateway settled on it, net of refunds (credit design §11). */
  @ApiProperty({ type: 'integer' })
  gatewayMinor: number

  /** What paying this booking online charges: all that its order owes, its other courts' too (BKG-5). */
  @ApiProperty({ type: 'integer' })
  orderPayableMinor: number

  /**
   * What paying the order from credit draws: what the server will take, the deposit left behind (credit design §2.4 as
   * corrected in the Credit plan). 0 where it is not on offer: credit off for the activity, the customer blocked, nothing
   * to spend.
   */
  @ApiProperty({ type: 'integer' })
  orderCreditDrawMinor: number

  /** The check-in code (CHK-1): only while the booking is upcoming and active; never logged, never in a URL. */
  @ApiProperty({ type: String, nullable: true })
  qrToken: string | null

  /** For a booking that is not cancelled or expired; null otherwise. */
  @ApiProperty({ type: CancellationPreviewDto, nullable: true })
  cancellation: CancellationPreviewDto | null

  /** The order's `booking_confirmed` e-mail row was written ("Potvrzení jsme poslali na …"; sent by notifications). */
  @ApiProperty()
  emailQueued: boolean
}

/** `POST /bookings/orders/:orderId/confirm`, `GET /me/orders/:orderId`: one order of N courts (design §18.3). */
export class MyOrderDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  /** In court display order; each has its own status, QR code and cancellation (design §18.6). */
  @ApiProperty({ type: [MyBookingDto] })
  bookings: MyBookingDto[]

  /** Σ the bookings' own price lines. */
  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty({ type: BookingPaymentDto })
  payment: BookingPaymentDto

  /** The cards over the bookings that still take place; `remainderMinor` = `totalMinor` − covered. null without a use. */
  @ApiProperty({ type: BookingBenefitDto, nullable: true })
  benefit: BookingBenefitDto | null

  /** The order's one `booking_confirmed` e-mail row was written. */
  @ApiProperty()
  emailQueued: boolean
}

/** A page item of `GET /me/bookings` (design §4): no QR token, no lines. */
export class MyBookingSummaryDto extends BookingWhenDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  /** What a pass drew for it and has not given back; null without one (passes design §4.3). */
  @ApiProperty({ type: BookingPassUseDto, nullable: true })
  passUse: BookingPassUseDto | null

  @ApiProperty({ type: [BookingSiblingDto] })
  siblings: BookingSiblingDto[]

  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty({ type: BookingPaymentDto })
  payment: BookingPaymentDto

  @ApiProperty({ type: BookingFeeDto, nullable: true })
  fee: BookingFeeDto | null

  /** What this booking owes past due, by the ledger: its share of the customer's debt, whatever it is made of. */
  @ApiProperty({ type: 'integer' })
  owedMinor: number

  /** This booking's cards; null without a use (benefit-cards design §4.2). */
  @ApiProperty({ type: BookingBenefitDto, nullable: true })
  benefit: BookingBenefitDto | null

  /** What paying this booking online charges: all that its order owes, its other courts' too (BKG-5). */
  @ApiProperty({ type: 'integer' })
  orderPayableMinor: number
}

/** A page item of `GET /me/orders`: what the customer ordered, as one (owner, 2026-11-02). */
export class MyOrderSummaryDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  /** The caller's own courts of the order by start, then court display order, in whatever state each now is. */
  @ApiProperty({ type: [MyBookingSummaryDto] })
  bookings: MyBookingSummaryDto[]

  /** Σ the price of the courts that still take place or took place. */
  @ApiProperty({ type: 'integer' })
  totalMinor: number

  /** What is settled and still due of those courts; their fees stay on each booking's `fee`. */
  @ApiProperty({ type: BookingPaymentDto })
  payment: BookingPaymentDto

  /** The cards over those courts; `remainderMinor` = `totalMinor` − covered. null without a use. */
  @ApiProperty({ type: BookingBenefitDto, nullable: true })
  benefit: BookingBenefitDto | null
}

export class MyBookingsQuery extends PaginatedQuery {
  @ApiProperty({ enum: MyBookingsScopeEnum, enumName: 'MyBookingsScope' })
  @IsEnum(MyBookingsScopeEnum)
  scope: MyBookingsScopeEnum
}

/** `POST /me/bookings/:bookingId/cancel`: the fee the customer was shown (409 FEE_CHANGED when it moved). */
export class CancelBookingDto {
  @ApiProperty({ type: 'integer', minimum: 0, maximum: FEE_MAX })
  @IsInt()
  @Min(0)
  @Max(FEE_MAX)
  expectedFeeMinor: number
}
