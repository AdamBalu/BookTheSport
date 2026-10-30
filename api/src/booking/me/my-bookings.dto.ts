import { ApiProperty } from '@nestjs/swagger'

import { BookingLineDto } from '../availability/booking-availability.dto'
import { BookingWhenDto } from '../bookings/bookings.dto'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'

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
}

/** The booker's view of one booking (design §4): the confirmation's answer and the detail. */
export class MyBookingDto extends BookingWhenDto {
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

  /** The check-in code (CHK-1): only while the booking is upcoming and active; never logged, never in a URL. */
  @ApiProperty({ type: String, nullable: true })
  qrToken: string | null

  /** A `booking_confirmed` e-mail row was written ("Potvrzení jsme poslali na …"; sent by notifications). */
  @ApiProperty()
  emailQueued: boolean
}
