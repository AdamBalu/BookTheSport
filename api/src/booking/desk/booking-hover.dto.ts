import { ApiProperty } from '@nestjs/swagger'
import { ArrayMaxSize, ArrayMinSize, IsArray, IsUUID } from 'class-validator'

import { BookingBenefitDto, BookingPassUseDto } from '../bookings/bookings.dto'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import { SUMMARIES_MAX } from '../config'
import { ReceptionCustomerDto } from './reception-booking.dto'
import { HoverJoinRuleEnum, HoverStandingEnum } from './reception-booking.enum'

/** A group the booker belongs to on the booking's date (pricing memberships). */
export class HoverGroupDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ enum: HoverJoinRuleEnum, enumName: 'GroupJoinRule' })
  joinRule: HoverJoinRuleEnum

  /** The latest end of the valid memberships; null for an open-ended one. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  validUntil: string | null
}

/** Where and when (centre-local), by name. */
export class HoverBookingDto {
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  /** 1440 for an end at midnight. */
  @ApiProperty({ type: 'integer' })
  endMinute: number

  /** Raw text (XC-19). */
  @ApiProperty()
  resourceName: string

  /** Raw text (XC-19). */
  @ApiProperty()
  activityName: string
}

/** What `SETTLEMENT` says of the booking's own total. */
export class HoverPaymentDto {
  @ApiProperty({ enum: PaymentStateEnum, enumName: 'PaymentState' })
  state: PaymentStateEnum

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty({ type: 'integer' })
  settledMinor: number

  /** `settledMinor` without what confirmed benefit cards cover: the card shows those on their own row (G-B13). */
  @ApiProperty({ type: 'integer' })
  paidMinor: number

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number

  @ApiProperty()
  payLater: boolean
}

/** A live customer note, newest first. */
export class HoverNoteDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  text: string

  /** The author: first name and last initial, null until activated (ADR-0023). */
  @ApiProperty({ type: String, nullable: true })
  authorName: string | null

  @ApiProperty({ type: Date })
  createdAt: Date
}

/** The card's "Check-in" button (check-in design §7.4). */
export class HoverCheckInDto {
  @ApiProperty()
  allowed: boolean
}

/**
 * `GET /reception/bookings/:bookingId/summary` (reception-calendar design §4.2, CAL-2): the hover card. A logged
 * personal-data view (`hover_view`, coalesced per 5 minutes).
 */
export class BookingHoverDto {
  @ApiProperty({ format: 'uuid' })
  bookingId: string

  @ApiProperty({ type: ReceptionCustomerDto })
  customer: ReceptionCustomerDto

  /** Valid on the booking's date, by the groups' sort order, at most 3. */
  @ApiProperty({ type: [HoverGroupDto] })
  groups: HoverGroupDto[]

  @ApiProperty({ type: HoverBookingDto })
  booking: HoverBookingDto

  /** Effective: a stale hold reads `expired`. */
  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  @ApiProperty({ type: Date, nullable: true })
  holdExpiresAt: Date | null

  @ApiProperty({ type: HoverPaymentDto })
  payment: HoverPaymentDto

  /** The booking's benefit cards; null without a use (benefit-cards design §4.2). */
  @ApiProperty({ type: BookingBenefitDto, nullable: true })
  benefit: BookingBenefitDto | null

  /** What a pass drew for it and has not given back; null without one (passes design §4.3). */
  @ApiProperty({ type: BookingPassUseDto, nullable: true })
  passUse: BookingPassUseDto | null

  /** The booker's debt: `SETTLEMENT.owedPastDue` (BKG-13). */
  @ApiProperty({ type: 'integer' })
  debtMinor: number

  /** A staff block (CUS-7) wins over the online booking limit (BKG-7); null when neither applies. */
  @ApiProperty({ enum: HoverStandingEnum, enumName: 'CustomerStanding', nullable: true })
  standing: HoverStandingEnum | null

  /** The newest 2 live notes. */
  @ApiProperty({ type: [HoverNoteDto] })
  notes: HoverNoteDto[]

  /** All live notes of the customer. */
  @ApiProperty({ type: 'integer' })
  noteCount: number

  @ApiProperty({ type: HoverCheckInDto })
  checkIn: HoverCheckInDto
}

/** The blocks on screen whose hover cards the web caches while idle. */
export class BookingSummariesDto {
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: SUMMARIES_MAX })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SUMMARIES_MAX)
  @IsUUID(undefined, { each: true })
  ids: string[]
}
