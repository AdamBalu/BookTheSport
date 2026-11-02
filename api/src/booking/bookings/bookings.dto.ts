import { applyDecorators } from '@nestjs/common'
import { ApiProperty, OmitType } from '@nestjs/swagger'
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
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { CODE_MAX } from '../../common/validation/code-max'
import { IsBookingStart } from '../../common/validation/is-booking-start.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { BenefitCardsReqDto, BookingAddOnReqDto, BookingPriceDto } from '../availability/booking-availability.dto'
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

/** A start on the activity's slot grid from local midnight, taken from the api's slot data. */
const StartProperty = (required: boolean) =>
  applyDecorators(ApiProperty({ format: 'date-time', required }), IsBookingStart())
/** One of the activity's `offeredMinutes` (else 400 INVALID_BOOKING_LENGTHS). */
const MinutesProperty = (required: boolean) =>
  applyDecorators(
    ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer', required }),
    IsInt(),
    Min(1),
    Max(MINUTES_MAX),
  )

/** One court of a hold with its own start and length (owner 2026-10-30: free blocks per court in the calendar). */
export class HoldItemDto {
  @ApiProperty({ format: 'uuid' })
  @Transform(({ value }: { value: unknown }) => lowerCase(value))
  @IsUUID()
  resourceId: string

  @StartProperty(true)
  startsAt: string

  @MinutesProperty(true)
  minutes: number
}

/** `items` replaces the one-time shorthand: it goes without `resourceIds`, `startsAt` and `minutes`. */
const WithoutShorthand = () =>
  ValidateBy({
    name: 'withoutShorthand',
    validator: {
      validate: (_value: unknown, args) => {
        const dto = args?.object as CreateHoldDto | undefined
        return dto?.resourceIds === undefined && dto?.startsAt === undefined && dto?.minutes === undefined
      },
      defaultMessage: () => 'items must be sent without resourceIds, startsAt and minutes.',
    },
  })

/** The shorthand's fields are validated unless `items` alone is sent. */
const inShorthand = (dto: CreateHoldDto, value: unknown) => dto.items === undefined || value !== undefined

/**
 * `POST /bookings`: the courts to hold, 1–8 distinct ones on one day (design §18.1; the caller's court limit bounds
 * them further, 409 HOLD_LIMIT_REACHED). Either `items`, each court with its own start and length, or the shorthand
 * `resourceIds` + `startsAt` + `minutes` for one time on every court. No price, no status, no profile: the server decides
 * them (XC-8).
 */
export class CreateHoldDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** The shorthand: distinct courts that serve the activity, all at `startsAt` for `minutes`. */
  @ApiProperty({
    type: [String],
    format: 'uuid',
    minItems: 1,
    maxItems: COURT_LIMIT_MAX,
    uniqueItems: true,
    required: false,
  })
  @ValidateIf(inShorthand)
  @Transform(({ value }: { value: unknown }) => (Array.isArray(value) ? value.map(lowerCase) : value))
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURT_LIMIT_MAX)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  resourceIds?: string[]

  /** The shorthand's start. */
  @ValidateIf(inShorthand)
  @StartProperty(false)
  startsAt?: string

  /** The shorthand's length. */
  @ValidateIf(inShorthand)
  @MinutesProperty(false)
  minutes?: number

  /** Distinct courts, each with its own start and length on the same day; instead of the shorthand. */
  @ApiProperty({ type: [HoldItemDto], required: false, minItems: 1, maxItems: COURT_LIMIT_MAX })
  @ValidateIf((dto: CreateHoldDto) => dto.items !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURT_LIMIT_MAX)
  @ArrayUnique((item: HoldItemDto | null) => item?.resourceId)
  @ValidateNested({ each: true })
  @Type(() => HoldItemDto)
  @WithoutShorthand()
  items?: HoldItemDto[]
}

/** The cards declared at confirmation; the figure the customer saw only ever refuses (XC-8, benefit-cards design §2.4). */
export class ConfirmBenefitCardsReqDto extends BenefitCardsReqDto {
  /** `BookingPriceDto.benefit.remainderMinor`: a different figure now is 409 BENEFIT_COVERAGE_CHANGED. */
  @ApiProperty({ minimum: 0, type: 'integer' })
  @IsInt()
  @Min(0)
  expectedRemainderMinor: number
}

/** The pass of a confirmation; the figure the customer saw only ever refuses (XC-8). */
export class ConfirmPassReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  passId: string

  /** `BookingPriceDto.pass.usesNeeded`: a different figure now is 409 TENDERS_CHANGED. */
  @ApiProperty({ minimum: 1, type: 'integer' })
  @IsInt()
  @Min(1)
  expectedUses: number
}

/** A confirmation names what the tenders leave as soon as it has anything that changes it (passes design §7). */
const withTenderChoices = (dto: ConfirmOrderDto): boolean =>
  dto.discountCode !== undefined || dto.voucherCode !== undefined || dto.pass !== undefined

/** The draw the customer saw (credit design §2.4); a different one now is 409 CREDIT_CHANGED [drawMinor]. */
export class CreditDrawReqDto {
  @ApiProperty({ minimum: 1, type: 'integer' })
  @IsInt()
  @Min(1)
  expectedMinor: number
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

  /** One number of cards for the order, allocated once in court display order (benefit-cards design §2.3). */
  @ApiProperty({ type: ConfirmBenefitCardsReqDto, required: false })
  @NotRequired()
  @ValidateNested()
  @Type(() => ConfirmBenefitCardsReqDto)
  benefitCards?: ConfirmBenefitCardsReqDto

  /** Credit drawn first, the tile on (credit design §2.4): the figure the client was shown, never an amount of its own. */
  @ApiProperty({ type: CreditDrawReqDto, required: false })
  @NotRequired()
  @ValidateNested()
  @Type(() => CreditDrawReqDto)
  credit?: CreditDrawReqDto

  /** The code the price was shown with; the fingerprint covers what it takes off (passes design §4.1). */
  @ApiProperty({ required: false, minLength: 1, maxLength: CODE_MAX })
  @NotRequired()
  @IsString()
  @Length(1, CODE_MAX)
  discountCode?: string

  /** A voucher's code; what it pays comes from the plan (passes design §4.1). */
  @ApiProperty({ required: false, minLength: 1, maxLength: CODE_MAX })
  @NotRequired()
  @IsString()
  @Length(1, CODE_MAX)
  voucherCode?: string

  /** The pass the price was shown with; refused beside a discount code or cards. */
  @ApiProperty({ type: ConfirmPassReqDto, required: false })
  @NotRequired()
  @ValidateNested()
  @Type(() => ConfirmPassReqDto)
  pass?: ConfirmPassReqDto

  /** `BookingPriceDto.remainderMinor`, required with a code or a pass: a different figure now is 409 TENDERS_CHANGED. */
  @ApiProperty({ required: false, minimum: 0, type: 'integer' })
  @ValidateIf((dto: ConfirmOrderDto, value: unknown) => withTenderChoices(dto) || value !== undefined)
  @IsInt()
  @Min(0)
  expectedRemainderMinor?: number
}

/** Which of the gateway's tiles the customer chose (payments design §2.5). */
export enum PaymentChannelEnum {
  ALL = 'all',
  APPLE_PAY = 'apple_pay',
  GOOGLE_PAY = 'google_pay',
}

/** `POST /bookings/orders/:orderId/pay` (payments design §4): what a confirmation sends, the method being this route. */
export class PayOrderDto extends OmitType(ConfirmOrderDto, ['remainder'] as const) {
  @ApiProperty({ enum: PaymentChannelEnum, enumName: 'PaymentChannel' })
  @IsEnum(PaymentChannelEnum)
  channel: PaymentChannelEnum
}

/** What a pass drew for a booking and has not given back (passes design §4.3). */
export class BookingPassUseDto {
  /** Raw text (XC-19): the name as sold. */
  @ApiProperty()
  passName: string

  @ApiProperty({ type: 'integer' })
  uses: number

  /** What the pass settled of this booking, not what its uses are worth: "Zaplaceno" is what is settled less this. */
  @ApiProperty({ type: 'integer' })
  coveredMinor: number
}

/** A booking's cards (benefit-cards design §4.2); `coveredMinor` is the confirmed amount, else that of the declared cards. */
export class BookingBenefitDto {
  /** Raw text (XC-19). */
  @ApiProperty()
  providerName: string

  @ApiProperty({ type: 'integer' })
  cardsDeclared: number

  /** null until check-in. */
  @ApiProperty({ type: 'integer', nullable: true })
  cardsUsed: number | null

  @ApiProperty({ type: 'integer' })
  coveredMinor: number

  @ApiProperty({ type: 'integer' })
  remainderMinor: number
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

  /** RES-10: what an `other` surface is called. Raw text (XC-19). */
  @ApiProperty({ type: String, nullable: true })
  surfaceName: string | null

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

/** A payment of this order still on its way: a reload resumes it (payments design §2.5). */
export class PendingPaymentDto {
  @ApiProperty({ format: 'uuid' })
  paymentId: string

  /** null only in the moment before the gateway answered. */
  @ApiProperty({ type: String, nullable: true })
  redirectUrl: string | null

  /** What this payment draws from credit once paid; 0 without a draw. */
  @ApiProperty({ type: 'integer' })
  creditDrawMinor: number
}

/**
 * `POST /bookings`, `GET /bookings/orders/:orderId`: the held order and what the checkout needs (design §18.3). The span
 * fields are the first court's (display order); with times per court, read each booking's own.
 */
export class HeldOrderDto extends BookingSpanDto {
  @ApiProperty({ format: 'uuid' })
  orderId: string

  @ApiProperty({ enum: [BookingStatusEnum.HELD] })
  status: BookingStatusEnum.HELD

  /** In court display order, each with its own court and time (the order's span is its first court's). */
  @ApiProperty({ type: [BookingWhenDto] })
  bookings: BookingWhenDto[]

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

  /** Set while a payment is live: `price` is then the stored draft, not a new quote. */
  @ApiProperty({ type: PendingPaymentDto, nullable: true })
  pendingPayment: PendingPaymentDto | null
}
