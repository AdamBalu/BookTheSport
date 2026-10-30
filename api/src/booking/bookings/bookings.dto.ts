import { applyDecorators } from '@nestjs/common'
import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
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
import { COURT_LIMIT_MAX } from './court-limit'

/** Design §11.1 (abuse): ≤ 30 add-ons and ≤ 480 minutes bound the work of one hold or confirmation. */
const ADD_ONS_MAX = 30
const MINUTES_MAX = 480
const FINGERPRINT = /^[0-9a-f]{64}$/
const lowerCase = (value: unknown): unknown => (typeof value === 'string' ? value.toLowerCase() : value)

/** An add-on of one booking of the order (design §18.3): each court's lines stay its own. */
export class OrderAddOnReqDto extends BookingAddOnReqDto {
  /** A booking of this order (another id → 404). */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  bookingId: string
}

/** The add-ons of a confirmation: distinct per (booking, add-on), of the activity, offered online. */
const AddOnsProperty = () =>
  applyDecorators(
    ApiProperty({ type: [OrderAddOnReqDto], maxItems: ADD_ONS_MAX }),
    IsArray(),
    ArrayMaxSize(ADD_ONS_MAX),
    ArrayUnique((addOn: OrderAddOnReqDto | null) =>
      addOn ? [lowerCase(addOn.bookingId), lowerCase(addOn.addOnId)].join(':') : addOn,
    ),
    ValidateNested({ each: true }),
    Type(() => OrderAddOnReqDto),
  )

/**
 * `POST /bookings`: the time to hold on 1–8 distinct courts (design §18.1; the caller's court limit bounds it further,
 * 409 HOLD_LIMIT_REACHED). No price, no status, no profile: the server decides them (XC-8).
 */
export class CreateHoldDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** Distinct courts that serve the activity; the order lists them in display order. */
  @ApiProperty({ type: [String], format: 'uuid', minItems: 1, maxItems: COURT_LIMIT_MAX, uniqueItems: true })
  @Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map(lowerCase) : value))
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURT_LIMIT_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  resourceIds: string[]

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
 * `POST /bookings/orders/:orderId/confirm`: how the remainder is settled (once for the order), the chosen add-ons per
 * booking, the order fingerprint of the price the customer saw (PRC-7: a different re-quote is 409 PRICE_CHANGED) and
 * the terms version accepted when asked.
 */
export class ConfirmOrderDto {
  @AddOnsProperty()
  addOns: OrderAddOnReqDto[]

  @ApiProperty({ enum: RemainderMethodEnum, enumName: 'RemainderMethod' })
  @IsEnum(RemainderMethodEnum)
  remainder: RemainderMethodEnum

  @ApiProperty({ pattern: FINGERPRINT.source })
  @Matches(FINGERPRINT, { message: 'expectedFingerprint must be 64 lower-case hex digits.' })
  expectedFingerprint: string

  /** `HeldOrderDto.termsConsent.version` when it was set; null otherwise. */
  @ApiProperty({ type: 'integer', nullable: true, minimum: 1 })
  @ValidateIf((_dto: ConfirmOrderDto, value: unknown) => value !== null)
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

/** When a booking or an order takes place in the centre's calendar (ADR-0037): its local date and minutes, its instants. */
export class BookingSpanDto {
  @ApiProperty({ type: BookingActivityRefDto })
  activity: BookingActivityRefDto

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

/** Where a booking lies: its court and its span. */
export class BookingWhenDto extends BookingSpanDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ type: BookingResourceRefDto })
  resource: BookingResourceRefDto
}

/** One held court of an order. */
export class HeldOrderBookingDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ type: BookingResourceRefDto })
  resource: BookingResourceRefDto
}

/** `POST /bookings`, `GET /bookings/orders/:orderId`: the held order and what the checkout needs (design §18.3). */
export class HeldOrderDto extends BookingSpanDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  @ApiProperty({ enum: [BookingStatusEnum.HELD] })
  status: BookingStatusEnum.HELD

  /** In court display order. */
  @ApiProperty({ type: [HeldOrderBookingDto] })
  bookings: HeldOrderBookingDto[]

  @ApiProperty({ type: Date })
  holdExpiresAt: Date

  /** The server's clock when answering: the countdown runs on the offset to it. */
  @ApiProperty({ type: Date })
  serverNow: Date

  /** The order quote without add-ons; `courts` per booking in display order. */
  @ApiProperty({ type: BookingPriceDto })
  price: BookingPriceDto

  @ApiProperty({ type: [HeldAddOnDto] })
  addOns: HeldAddOnDto[]

  /** Set when the caller's latest terms consent is older than the centre's terms; null otherwise. */
  @ApiProperty({ type: TermsConsentDto, nullable: true })
  termsConsent: TermsConsentDto | null
}
