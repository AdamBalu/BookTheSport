import { ApiProperty } from '@nestjs/swagger'

import { BookingLineDto } from '../availability/booking-availability.dto'
import { BookingWhenDto } from '../bookings/bookings.dto'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'

/** The booker as reception sees them (design §4.2): the self person's name, the phone, whether they have an account. */
export class ReceptionCustomerDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** First and last name of the profile's self person (raw text, XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ type: String, nullable: true })
  phoneE164: string | null

  @ApiProperty()
  hasAccount: boolean
}

/** What `SETTLEMENT` says was settled of the booking's total (v1: nothing at the desk, design §1.1). */
export class ReceptionPaymentDto {
  @ApiProperty({ enum: PaymentStateEnum, enumName: 'PaymentState' })
  state: PaymentStateEnum

  @ApiProperty({ type: 'integer' })
  settledMinor: number

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number
}

/**
 * A booking as reception's panel shows it (design §4.2). The desk create (T3) answers these fields; the panel (T4) adds
 * the attention, the flags, the debt, the action previews and the history.
 */
export class ReceptionBookingDto extends BookingWhenDto {
  /** The optimistic version every panel action sends back as `expectedVersion`. */
  @ApiProperty({ type: 'integer' })
  version: number

  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  @ApiProperty({ type: ReceptionCustomerDto })
  customer: ReceptionCustomerDto

  /** The staff member who made a desk booking (first name and last initial); null online or before activation. */
  @ApiProperty({ type: String, nullable: true })
  createdByName: string | null

  @ApiProperty()
  payLater: boolean

  /** The current revision's price lines, then any fee. */
  @ApiProperty({ type: [BookingLineDto] })
  lines: BookingLineDto[]

  /** Σ the booking's price and reversal lines (= Σ the current lines). */
  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty({ type: ReceptionPaymentDto })
  payment: ReceptionPaymentDto
}
