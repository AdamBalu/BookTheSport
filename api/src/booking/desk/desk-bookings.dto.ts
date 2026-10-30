import { ApiProperty } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  ValidateBy,
  ValidateNested,
} from 'class-validator'

import { CourtsOnly, InSingleCourtForm } from '../../common/validation/courts-form.decorator'
import { IsBookingStart } from '../../common/validation/is-booking-start.decorator'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { CustomerNameReqDto, PHONE_MAX } from '../../customer/customer.dto'
import { AddOnsProperty, BookingAddOnReqDto, CourtAddOnsReqDto } from '../availability/booking-availability.dto'
import { COURT_LIMIT_MAX } from '../bookings/court-limit'
import { PayLaterReasonEnum } from '../bookings/pay-later'
import { DeskPaymentEnum } from './desk-bookings.enum'

/** The longest desk booking the api accepts at all (as a hold, design §11.1); the activity's `maxMinutes` bounds it. */
const MINUTES_MAX = 480
const FINGERPRINT = /^[0-9a-f]{64}$/
const lowerCase = (value: unknown): unknown => (typeof value === 'string' ? value.toLowerCase() : value)

/** A walk-in booked at the desk (AUTH-5): a name and a phone, no e-mail; the profile is created with the booking. */
export class DeskWalkInReqDto extends CustomerNameReqDto {
  /** As entered; normalised to E.164 with the centre's default region (400 INVALID_PHONE). */
  @ApiProperty({ minLength: 1, maxLength: PHONE_MAX })
  @IsString()
  @Length(1, PHONE_MAX)
  phone: string
}

/**
 * Exactly one of `customerProfileId` and `walkIn` (design §4.2). class-validator has no class-level rule, so it rides
 * on `payment`, which every body is validated for.
 */
const OneCustomer = () =>
  ValidateBy({
    name: 'oneCustomer',
    validator: {
      validate: (_value: unknown, args) => {
        const dto = args?.object as CreateDeskBookingDto | undefined
        return (dto?.customerProfileId === undefined) !== (dto?.walkIn === undefined)
      },
      defaultMessage: () => 'Send exactly one of customerProfileId and walkIn.',
    },
  })

/**
 * `POST /reception/bookings` (design §2.3, §8.2; CAL-3, BKG-8, AUTH-5): one court (`resourceId` + `addOns`) or several
 * at the same start and length (`courts`, G-R12: one order, one booking per court) for a found customer or a walk-in,
 * any length on the activity's slot grid in its desk range, the desk price the dialog showed (its fingerprint). No
 * status, price, source or staff member: the server decides them (XC-8).
 */
export class CreateDeskBookingDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** The single form; required without `courts`. */
  @ApiProperty({ format: 'uuid', required: false })
  @InSingleCourtForm()
  @Transform(({ value }: { value: unknown }) => lowerCase(value))
  @IsUUID()
  resourceId?: string

  /** Taken from the calendar's `grid`, never built by the client (ADR-0037). */
  @ApiProperty({ format: 'date-time' })
  @IsBookingStart()
  startsAt: string

  /** A multiple of the slot in `[minMinutes, maxMinutes]` (else 400 INVALID_BOOKING_LENGTHS). */
  @ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MINUTES_MAX)
  minutes: number

  /** The single form's distinct add-ons of the activity; the desk may add those not offered online. */
  @InSingleCourtForm()
  @AddOnsProperty(false)
  addOns?: BookingAddOnReqDto[]

  /**
   * 1–8 distinct courts, each with its add-ons, instead of `resourceId` and `addOns`. Staff are not bound by the
   * customer's online court limit (design §2.3, architect's call 5); only the range of the setting bounds the work.
   */
  @ApiProperty({ type: [CourtAddOnsReqDto], required: false, minItems: 1, maxItems: COURT_LIMIT_MAX })
  @CourtsOnly()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURT_LIMIT_MAX)
  @ArrayUnique((court: CourtAddOnsReqDto | null) => court?.resourceId)
  @ValidateNested({ each: true })
  @Type(() => CourtAddOnsReqDto)
  courts?: CourtAddOnsReqDto[]

  /** A live profile of this centre (merged → 409 CUSTOMER_MERGED); instead of `walkIn`. */
  @ApiProperty({ format: 'uuid', required: false })
  @NotRequired()
  @Transform(({ value }: { value: unknown }) => lowerCase(value))
  @IsUUID()
  customerProfileId?: string

  /** A new desk profile, created in the booking's transaction; instead of `customerProfileId`. */
  @ApiProperty({ type: DeskWalkInReqDto, required: false })
  @NotRequired()
  @ValidateNested()
  @Type(() => DeskWalkInReqDto)
  walkIn?: DeskWalkInReqDto

  @ApiProperty({ enum: DeskPaymentEnum, enumName: 'DeskPayment' })
  @OneCustomer()
  @IsEnum(DeskPaymentEnum)
  payment: DeskPaymentEnum

  /** The desk quote's (order) fingerprint (`POST /pricing/desk-quotes`); a different price → 409 PRICE_CHANGED. */
  @ApiProperty({ pattern: FINGERPRINT.source })
  @Matches(FINGERPRINT, { message: 'expectedFingerprint must be 64 lower-case hex digits.' })
  expectedFingerprint: string
}

/** `GET /reception/bookings/pay-later`: may this customer (none: a walk-in) pay later for the activity on the date? */
export class DeskPayLaterQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** The centre-local date of play. */
  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  date: string

  /** Omitted: a walk-in, for whom only the activity's own rule counts. */
  @ApiProperty({ format: 'uuid', required: false })
  @NotRequired()
  @IsUUID()
  customerProfileId?: string
}

/** BKG-5 at the desk (design §4.2): whether "Zaplatit později" is offered, and why. */
export class DeskPayLaterDto {
  @ApiProperty()
  allowed: boolean

  @ApiProperty({ enum: PayLaterReasonEnum, enumName: 'PayLaterReason', nullable: true })
  reason: PayLaterReasonEnum | null

  /** The group that allows it, for `reason: group` (raw text, XC-19); null otherwise. */
  @ApiProperty({ type: String, nullable: true })
  groupName: string | null
}
