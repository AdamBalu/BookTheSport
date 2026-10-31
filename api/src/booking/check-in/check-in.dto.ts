import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsString,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { NotRequired } from '../../common/validation/not-required.decorator'
import { BookingPassUseDto } from '../bookings/bookings.dto'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import { CheckInModeEnum } from '../rules/booking-rules.enum'
import {
  CheckInConfirmationKindEnum,
  CheckInMethodEnum,
  CheckInReasonKindEnum,
  CheckInRefusalEnum,
  CheckInUndoRefusalEnum,
  CheckInViaEnum,
} from './check-in.enum'

/** The booking token's shape (customer-booking: 32 random bytes, base64url). */
export const QR_TOKEN = /^[A-Za-z0-9_-]{43}$/

/** `qr` and `bookingId` exclude each other: one of them opens the view, never both. */
const WithoutQr = () =>
  ValidateBy({
    name: 'withoutQr',
    validator: {
      validate: (_value: unknown, args) => (args?.object as CheckInLookupDto | undefined)?.qr === undefined,
      defaultMessage: () => 'bookingId must be sent without qr.',
    },
  })

/**
 * `POST /reception/check-ins/lookup`: exactly one of a scanned code (only ever in this body, never in a URL) and a
 * booking picked at the desk; neither or both is 400 VALIDATION_FAILED.
 */
export class CheckInLookupDto {
  @ApiProperty({ required: false, pattern: QR_TOKEN.source })
  @ValidateIf((dto: CheckInLookupDto) => dto.bookingId === undefined || dto.qr !== undefined)
  @IsString()
  @Matches(QR_TOKEN)
  qr?: string

  @ApiProperty({ required: false, format: 'uuid' })
  @ValidateIf((dto: CheckInLookupDto) => dto.qr === undefined || dto.bookingId !== undefined)
  @IsUUID()
  @WithoutQr()
  bookingId?: string
}

/** The most sibling courts one check-in takes (the order's other courts at one start). */
const SIBLINGS_MAX = 7
/** One entry per booking in the action: the scanned one and its ticked siblings. */
const BENEFIT_CARDS_MAX = SIBLINGS_MAX + 1
/** The most cards a booking can use: a card covers at least a minute, and coverage stops at 480. */
const CARDS_MAX = 480

/** An id in one case; runs before the nested validation, so the element may be anything. */
const siblingKey = (sibling: unknown): unknown => {
  const id = (sibling as { bookingId?: unknown } | null)?.bookingId
  return typeof id === 'string' ? id.toLowerCase() : id
}

/** A ticked court of the order at the same start, at the version the view showed. */
export class CheckInSiblingRefDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  bookingId: string

  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  expectedVersion: number
}

/** The cards reception verified for one booking of the action; only ever a count, the server works out the money (XC-8). */
export class CheckInBenefitCardDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  bookingId: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  providerId: string

  @ApiProperty({ type: 'integer', minimum: 0, maximum: CARDS_MAX })
  @IsInt()
  @Min(0)
  @Max(CARDS_MAX)
  cardsUsed: number
}

/** `POST /reception/bookings/:bookingId/check-in/undo`: the version the view showed. */
export class UndoCheckInDto {
  @ApiProperty({ type: 'integer', minimum: 0 })
  @IsInt()
  @Min(0)
  expectedVersion: number
}

/** `POST /reception/bookings/:bookingId/check-in`: `via` decides the attendance's method; a stale version is 409. */
export class CheckInDto extends UndoCheckInDto {
  @ApiProperty({ enum: CheckInViaEnum, enumName: 'CheckInVia' })
  @IsEnum(CheckInViaEnum)
  via: CheckInViaEnum

  @ApiProperty({ type: [CheckInSiblingRefDto], maxItems: SIBLINGS_MAX })
  @IsArray()
  @ArrayMaxSize(SIBLINGS_MAX)
  @ArrayUnique(siblingKey, {
    message: 'siblings must not repeat a booking',
  })
  @ValidateNested({ each: true })
  @Type(() => CheckInSiblingRefDto)
  siblings: CheckInSiblingRefDto[]

  /**
   * One entry per booking in the action with cards (benefit-cards design §2.5): a booking with an unconfirmed use and no
   * entry is 409 BENEFIT_CARDS_UNCONFIRMED [bookingId].
   */
  @ApiProperty({ type: [CheckInBenefitCardDto], required: false, maxItems: BENEFIT_CARDS_MAX })
  @NotRequired()
  @IsArray()
  @ArrayMaxSize(BENEFIT_CARDS_MAX)
  @ArrayUnique(siblingKey, {
    message: 'benefitCards must not repeat a booking',
  })
  @ValidateNested({ each: true })
  @Type(() => CheckInBenefitCardDto)
  benefitCards?: CheckInBenefitCardDto[]
}

/** `GET /reception/check-ins/arrivals`: with a profile, its bookings of the centre's today instead of the window. */
export class ArrivalsQuery {
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  customerProfileId?: string
}

/** Why the booking needs the desk (design §2.2). Flat; a kind fills only its own fields. */
export class CheckInReasonDto {
  @ApiProperty({ enum: CheckInReasonKindEnum, enumName: 'CheckInReasonKind' })
  kind: CheckInReasonKindEnum

  /** `unpaid`: the booking's outstanding; `debt`: what the booker owes past due elsewhere. */
  @ApiProperty({ type: 'integer', nullable: true })
  amountMinor: number | null

  /** `unpaid`: the booking was confirmed to pay later. */
  @ApiProperty({ type: Boolean, nullable: true })
  payLater: boolean | null

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  groupId: string | null

  /** Raw text (XC-19). */
  @ApiProperty({ type: String, nullable: true })
  groupName: string | null

  /** `document_expired`: the expiry; `document_unverified`: the validity's end. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  date: string | null

  /** A document reason: the membership "Status už neplatí" revokes; null when a membership product manages it. */
  @ApiProperty({ type: 'integer', nullable: true })
  membershipId: number | null

  /** `verify_benefit`: the scheme to verify (raw text, XC-19). */
  @ApiProperty({ type: String, nullable: true })
  providerName: string | null

  /** `verify_benefit`: the declared cards. */
  @ApiProperty({ type: 'integer', nullable: true })
  cards: number | null
}

/** Shown on the result, needs nothing (STU-1 "no card needed"). */
export class CheckInConfirmationDto {
  @ApiProperty({ enum: CheckInConfirmationKindEnum, enumName: 'CheckInConfirmationKind' })
  kind: CheckInConfirmationKindEnum

  @ApiProperty({ format: 'uuid' })
  groupId: string

  /** Raw text (XC-19). */
  @ApiProperty()
  groupName: string

  /** Null for an open-ended membership. */
  @ApiProperty({ type: String, format: 'date', nullable: true })
  validUntil: string | null
}

export class CheckInCustomerDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** First and last name of the profile's self person (raw text, XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty()
  hasAccount: boolean
}

/** Where and when (centre-local), by name. */
export class CheckInBookingDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  activityName: string

  /** Raw text (XC-19). */
  @ApiProperty()
  resourceName: string

  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  /** 1440 for an end at midnight. */
  @ApiProperty({ type: 'integer' })
  endMinute: number

  @ApiProperty({ type: 'integer' })
  minutes: number

  @ApiProperty({ type: Date })
  startsAt: Date

  @ApiProperty({ type: Date })
  endsAt: Date
}

export class CheckInParticipantDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  firstName: string

  /** Raw text (XC-19). */
  @ApiProperty()
  lastName: string
}

export class CheckInStateDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: CheckInRefusalEnum, enumName: 'CheckInRefusal', nullable: true })
  reason: CheckInRefusalEnum | null

  /** When a `too_early` booking opens; null otherwise. */
  @ApiProperty({ type: Date, nullable: true })
  opensAt: Date | null
}

/** Who checked in, how and when; null until then. */
export class CheckedInDto {
  @ApiProperty({ type: Date })
  at: Date

  @ApiProperty({ enum: CheckInMethodEnum, enumName: 'CheckInMethod' })
  method: CheckInMethodEnum

  /** The staff member's short name; null at the kiosk or until activated (ADR-0023). */
  @ApiProperty({ type: String, nullable: true })
  byName: string | null
}

export class CheckInUndoDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: CheckInUndoRefusalEnum, enumName: 'CheckInUndoRefusal', nullable: true })
  reason: CheckInUndoRefusalEnum | null
}

/** Another court of the order at the same start (design §2.3); `allowed` ones are offered in the same action. */
export class CheckInSiblingDto {
  @ApiProperty({ format: 'uuid' })
  bookingId: string

  @ApiProperty({ type: 'integer' })
  version: number

  /** Raw text (XC-19). */
  @ApiProperty()
  resourceName: string

  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  @ApiProperty()
  allowed: boolean
}

/** What one possible number of cards does, so tapping the stepper needs no request and the client computes nothing. */
export class BenefitOptionDto {
  @ApiProperty({ type: 'integer' })
  cards: number

  @ApiProperty({ type: 'integer' })
  coveredMinutes: number

  @ApiProperty({ type: 'integer' })
  coveredMinor: number

  @ApiProperty({ type: 'integer' })
  remainderMinor: number
}

/** A scheme the desk can confirm for a booking: a use's own, with its snapshot, or one on offer now. */
export class CheckInBenefitOfferDto {
  @ApiProperty({ format: 'uuid' })
  providerId: string

  /** Raw text (XC-19). */
  @ApiProperty()
  providerName: string

  @ApiProperty({ type: 'integer' })
  minutesPerCard: number

  @ApiProperty({ type: 'integer' })
  maxCards: number

  /** One row per possible count, 0 to `maxCards`. */
  @ApiProperty({ type: [BenefitOptionDto] })
  options: BenefitOptionDto[]
}

export class CheckInBenefitProviderDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** Raw text (XC-19). */
  @ApiProperty()
  name: string
}

/** A booking of the view or a sibling that has a use, or can add one at the desk ("Přidat kartu"). */
export class CheckInBenefitCardsDto {
  @ApiProperty({ format: 'uuid' })
  bookingId: string

  /** Raw text (XC-19). */
  @ApiProperty()
  resourceName: string

  /** The use's scheme; null until a card is added. */
  @ApiProperty({ type: CheckInBenefitProviderDto, nullable: true })
  provider: CheckInBenefitProviderDto | null

  /** 0 when no card was declared. */
  @ApiProperty({ type: 'integer' })
  cardsDeclared: number

  /** null until check-in. */
  @ApiProperty({ type: 'integer', nullable: true })
  cardsUsed: number | null

  /**
   * What `SETTLEMENT` leaves of the booking's total. `reasons` belong to the scanned booking alone, so this is the unpaid
   * row of a sibling with no cards, and what "Přidat kartu" replaces.
   */
  @ApiProperty({ type: 'integer' })
  outstandingMinor: number

  /** An existing use: its own scheme only. Without a use: the schemes on offer now, by name. */
  @ApiProperty({ type: [CheckInBenefitOfferDto] })
  offers: CheckInBenefitOfferDto[]
}

/** A booking as the desk checks it in (design §4.2): a logged personal-data view when opened (`booking_view`). */
export class CheckInViewDto {
  @ApiProperty({ format: 'uuid' })
  bookingId: string

  @ApiProperty({ type: 'integer' })
  version: number

  /** The effective status (a stale hold reads `expired`). */
  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  /** What a pass drew for it and has not given back; null without one (passes design §4.3). */
  @ApiProperty({ type: BookingPassUseDto, nullable: true })
  passUse: BookingPassUseDto | null

  /** An echo of how the view was opened. */
  @ApiProperty({ enum: CheckInViaEnum, enumName: 'CheckInVia' })
  via: CheckInViaEnum

  @ApiProperty({ enum: CheckInModeEnum, enumName: 'CheckInMode' })
  mode: CheckInModeEnum

  @ApiProperty({ type: CheckInCustomerDto })
  customer: CheckInCustomerDto

  @ApiProperty({ type: CheckInBookingDto })
  booking: CheckInBookingDto

  @ApiProperty({ type: [CheckInParticipantDto] })
  participants: CheckInParticipantDto[]

  @ApiProperty()
  needsCheckIn: boolean

  @ApiProperty({ type: CheckInStateDto })
  state: CheckInStateDto

  /** Never block a desk check-in; they stay on the result. */
  @ApiProperty({ type: [CheckInReasonDto] })
  reasons: CheckInReasonDto[]

  @ApiProperty({ type: [CheckInConfirmationDto] })
  confirmations: CheckInConfirmationDto[]

  @ApiProperty({ type: CheckedInDto, nullable: true })
  checkedIn: CheckedInDto | null

  @ApiProperty({ type: CheckInUndoDto })
  undo: CheckInUndoDto

  @ApiProperty({ type: [CheckInSiblingDto] })
  siblings: CheckInSiblingDto[]

  /** In the order's display order (benefit-cards design §2.5). */
  @ApiProperty({ type: [CheckInBenefitCardsDto] })
  benefitCards: CheckInBenefitCardsDto[]

  @ApiProperty({ type: Date })
  serverNow: Date
}

/** What `SETTLEMENT` says of the booking's own total. */
export class ArrivalPaymentDto {
  @ApiProperty({ enum: PaymentStateEnum, enumName: 'PaymentState' })
  state: PaymentStateEnum

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number
}

/** Cards that wait for the desk: what the row of a list says instead of the full price (G-B12). */
export class ArrivalBenefitDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  providerName: string

  @ApiProperty({ type: 'integer' })
  cards: number
}

/** A row of the arrivals list: names only, as the calendar grid shows them (not a logged view). */
export class ArrivalDto {
  @ApiProperty({ format: 'uuid' })
  bookingId: string

  @ApiProperty({ format: 'uuid' })
  orderId: string

  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  /** 1440 for an end at midnight. */
  @ApiProperty({ type: 'integer' })
  endMinute: number

  @ApiProperty({ type: Date })
  startsAt: Date

  /** Raw text (XC-19). */
  @ApiProperty()
  resourceName: string

  /** Raw text (XC-19). */
  @ApiProperty()
  activityName: string

  /** Raw text (XC-19). */
  @ApiProperty()
  customerName: string

  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  @ApiProperty({ type: ArrivalPaymentDto })
  payment: ArrivalPaymentDto

  /** Null unless its cards wait for the desk. */
  @ApiProperty({ type: ArrivalBenefitDto, nullable: true })
  benefit: ArrivalBenefitDto | null

  @ApiProperty()
  needsCheckIn: boolean

  @ApiProperty()
  checkedIn: boolean
}

export class ArrivalsDto {
  @ApiProperty({ enum: CheckInModeEnum, enumName: 'CheckInMode' })
  mode: CheckInModeEnum

  @ApiProperty({ type: Date })
  serverNow: Date

  /** By start, then name. */
  @ApiProperty({ type: [ArrivalDto] })
  items: ArrivalDto[]
}
