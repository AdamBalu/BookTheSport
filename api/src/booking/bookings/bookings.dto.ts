import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsUUID,
  Matches,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { IsBookingStart } from '../../common/validation/is-booking-start.decorator'
import { BookingAddOnReqDto, BookingPriceDto } from '../availability/booking-availability.dto'
import { BookingSurfaceEnum, RemainderMethodEnum } from '../availability/booking-availability.enum'
import { BookingChargeUnitEnum, BookingStatusEnum } from './bookings.enum'

/** Design §11.1 (abuse): ≤ 30 add-ons and ≤ 480 minutes bound the work of one hold or confirmation. */
const ADD_ONS_MAX = 30
const MINUTES_MAX = 480
const FINGERPRINT = /^[0-9a-f]{64}$/
/** The add-ons of a confirmation, as the price check takes them: distinct, of the activity, offered online. */
const AddOnsProperty = () =>
  applyDecorators(
    ApiProperty({ type: [BookingAddOnReqDto], maxItems: ADD_ONS_MAX }),
    IsArray(),
    ArrayMaxSize(ADD_ONS_MAX),
    ArrayUnique((addOn: BookingAddOnReqDto | null) => addOn?.addOnId),
    ValidateNested({ each: true }),
    Type(() => BookingAddOnReqDto),
  )

/** `POST /bookings`: the time to hold. No price, no status, no profile: the server decides them (XC-8). */
export class CreateHoldDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string

  /** On the activity's slot grid from local midnight; taken from the api's slot data, never built by the client. */
  @ApiProperty({ format: 'date-time' })
  @IsBookingStart()
  startsAt: string

  /** One of the activity's `offeredMinutes` (else 400 INVALID_BOOKING_LENGTHS). */
  @ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MINUTES_MAX)
  minutes: number
}

/**
 * `POST /bookings/:bookingId/confirm`: how the remainder is settled, the chosen add-ons, the fingerprint of the price
 * the customer saw (PRC-7: a different re-quote is 409 PRICE_CHANGED) and the terms version accepted when asked.
 */
export class ConfirmBookingDto {
  @AddOnsProperty()
  addOns: BookingAddOnReqDto[]

  @ApiProperty({ enum: RemainderMethodEnum, enumName: 'RemainderMethod' })
  @IsEnum(RemainderMethodEnum)
  remainder: RemainderMethodEnum

  @ApiProperty({ pattern: FINGERPRINT.source })
  @Matches(FINGERPRINT, { message: 'expectedFingerprint must be 64 lower-case hex digits.' })
  expectedFingerprint: string

  /** `HeldBookingDto.termsConsent.version` when it was set; null otherwise. */
  @ApiProperty({ type: 'integer', nullable: true, minimum: 1 })
  @ValidateIf((_dto: ConfirmBookingDto, value: unknown) => value !== null)
  @IsInt()
  @Min(1)
  acceptTermsVersion: number | null
}

export class BookingActivityRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** Raw text (XC-19). */
  @ApiProperty()
  name: string
}

export class BookingResourceRefDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** Raw text (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ enum: BookingSurfaceEnum, enumName: 'CourtSurface', nullable: true })
  surface: BookingSurfaceEnum | null

  @ApiProperty()
  indoor: boolean
}

/** An add-on the checkout offers: online-enabled, live, of this activity. */
export class HeldAddOnDto {
  @ApiProperty({ format: 'uuid' })
  addOnId: string

  /** Raw text (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ enum: BookingChargeUnitEnum, enumName: 'ChargeUnit' })
  unit: BookingChargeUnitEnum

  @ApiProperty({ type: 'integer' })
  priceMinor: number
}

export class TermsConsentDto {
  /** The centre's current terms version, to be accepted at confirmation (`acceptTermsVersion`). */
  @ApiProperty({ type: 'integer' })
  version: number
}

/** Where a booking lies in the centre's calendar (ADR-0037): its local date and minutes, and its instants. */
export class BookingWhenDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ type: BookingActivityRefDto })
  activity: BookingActivityRefDto

  @ApiProperty({ type: BookingResourceRefDto })
  resource: BookingResourceRefDto

  /** The centre-local date of the start. */
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  /** 1440 for an end at midnight. */
  @ApiProperty({ type: 'integer' })
  endMinute: number

  @ApiProperty({ type: Date })
  startsAt: Date

  @ApiProperty({ type: Date })
  endsAt: Date

  @ApiProperty({ type: 'integer' })
  minutes: number
}

/** `POST /bookings`: the held time and what the checkout needs (design §4). */
export class HeldBookingDto extends BookingWhenDto {
  @ApiProperty({ enum: [BookingStatusEnum.HELD] })
  status: BookingStatusEnum.HELD

  @ApiProperty({ type: Date })
  holdExpiresAt: Date

  /** The server's clock when answering: the countdown runs on the offset to it. */
  @ApiProperty({ type: Date })
  serverNow: Date

  @ApiProperty({ type: BookingPriceDto })
  price: BookingPriceDto

  @ApiProperty({ type: [HeldAddOnDto] })
  addOns: HeldAddOnDto[]

  /** Set when the caller's latest terms consent is older than the centre's terms; null otherwise. */
  @ApiProperty({ type: TermsConsentDto, nullable: true })
  termsConsent: TermsConsentDto | null
}
