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
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { SportPresetEnum } from '../../catalogue/presets/sport-presets'
import { CurrencyEnum } from '../../centre/centre-context.enum'
import { CODE_MAX } from '../../common/validation/code-max'
import { CourtsOnly, InSingleCourtForm } from '../../common/validation/courts-form.decorator'
import { IsBookingStart } from '../../common/validation/is-booking-start.decorator'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { COURT_LIMIT_MAX } from '../bookings/court-limit'
import { BookingBlockReasonEnum } from '../bookings/eligibility.service'
import { PayLaterReasonEnum } from '../bookings/pay-later'
import { TopUpRuleModeEnum } from '../rules/booking-rules.enum'
import {
  BookingLineKindEnum,
  BookingSurfaceEnum,
  ChipStateEnum,
  DayStateEnum,
  PickModeEnum,
  RemainderMethodEnum,
  RunKindEnum,
  WatchPartEnum,
} from './booking-availability.enum'

/** `GET /booking/days`: `from`…`to` inclusive, at most 31 days (else 400 INVALID_TIME_WINDOW). */
export class BookingDaysQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  from: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  to: string
}

/** `GET /booking/day`: one local date; `surface` keeps only the courts of that surface (RES-8). */
export class BookingDayQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  date: string

  @ApiProperty({ required: false, enum: BookingSurfaceEnum, enumName: 'CourtSurface' })
  @NotRequired()
  @IsEnum(BookingSurfaceEnum)
  surface?: BookingSurfaceEnum
}

/** `GET /booking/slots`: the day's chip grid for one offered length (else 400 INVALID_BOOKING_LENGTHS). */
export class BookingSlotsQuery extends BookingDayQuery {
  @ApiProperty({ type: 'integer' })
  @Type(() => Number)
  @IsInt()
  minutes: number
}

export class DayCountDto {
  @ApiProperty({ enum: DayStateEnum, enumName: 'DayState' })
  state: DayStateEnum

  /** Free start times for the activity's shortest offered length (architect's call 7). */
  @ApiProperty({ type: 'integer' })
  freeCount: number
}

export class BookingActivityDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  name: string

  /** RES-9: which sport it is, for its icon. null: a custom sport. */
  @ApiProperty({ enum: SportPresetEnum, enumName: 'SportPreset', nullable: true })
  sportPreset: SportPresetEnum | null

  @ApiProperty({ type: 'integer' })
  slotMinutes: number

  @ApiProperty({ type: 'integer', isArray: true })
  offeredMinutes: number[]

  /** 60 when offered, else the shortest offered length. */
  @ApiProperty({ type: 'integer' })
  defaultMinutes: number

  @ApiProperty({ enum: PickModeEnum, enumName: 'BookingPickMode' })
  defaultPickMode: PickModeEnum

  @ApiProperty()
  calendarModeEnabled: boolean

  @ApiProperty()
  timeSlotsModeEnabled: boolean

  @ApiProperty({ type: 'integer' })
  horizonDays: number

  /** The live courts serving the activity that are in season today; all of them while none is. */
  @ApiProperty({ type: 'integer' })
  resourceCount: number

  /** The distinct stated surfaces of its courts, in display order; the surface filter shows only when > 1. */
  @ApiProperty({ enum: BookingSurfaceEnum, enumName: 'CourtSurface', isArray: true })
  surfaces: BookingSurfaceEnum[]

  @ApiProperty({ type: DayCountDto })
  today: DayCountDto
}

export class BookingDayCountDto extends DayCountDto {
  @ApiProperty({ format: 'date' })
  date: string
}

export class BookingDaysDto {
  @ApiProperty({ format: 'uuid' })
  activityId: string

  /** The length the free counts are for: the shortest offered one. */
  @ApiProperty({ type: 'integer' })
  minutes: number

  @ApiProperty({ type: [BookingDayCountDto] })
  days: BookingDayCountDto[]
}

/** Minutes of the local day the timeline spans: the earliest opening to the latest closing of the day's courts. */
export class DaySpanDto {
  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number
}

export class DayRunDto {
  @ApiProperty({ enum: RunKindEnum, enumName: 'BookingRunKind' })
  kind: RunKindEnum

  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number
}

export class FreeSlotDto {
  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: Date })
  startsAt: Date

  /** The quote of this one slot (court time plus matching surcharges) for the caller's groups; null: unpriced. */
  @ApiProperty({ type: 'integer', nullable: true })
  priceMinor: number | null
}

export class DayResourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  name: string

  @ApiProperty({ enum: BookingSurfaceEnum, enumName: 'CourtSurface', nullable: true })
  surface: BookingSurfaceEnum | null

  /** RES-10: what an `other` surface is called. Raw text (XC-19). */
  @ApiProperty({ type: String, nullable: true })
  surfaceName: string | null

  @ApiProperty()
  indoor: boolean

  @ApiProperty()
  floodlights: boolean

  /** Maximal stretches of one kind inside the day's span. */
  @ApiProperty({ type: [DayRunDto] })
  runs: DayRunDto[]

  @ApiProperty({ type: [FreeSlotDto] })
  freeSlots: FreeSlotDto[]
}

export class NearestTimeDto {
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: Date })
  startsAt: Date

  @ApiProperty({ type: 'integer' })
  minutes: number

  @ApiProperty({ format: 'uuid' })
  resourceId: string

  @ApiProperty()
  resourceName: string

  @ApiProperty({ type: 'integer', nullable: true })
  priceMinor: number | null
}

export class OtherActivityDto {
  @ApiProperty({ format: 'uuid' })
  activityId: string

  @ApiProperty()
  name: string

  @ApiProperty({ type: 'integer' })
  freeCount: number

  @ApiProperty({ type: 'integer', isArray: true })
  firstStartMinutes: number[]
}

/** BKG-15: only on a sold-out day. */
export class AlternativesDto {
  @ApiProperty({ type: [NearestTimeDto] })
  nearest: NearestTimeDto[]

  @ApiProperty({ type: [OtherActivityDto] })
  otherActivities: OtherActivityDto[]
}

/** BKG-16: a signed-in customer's watch on a sold-out day or part of it. */
export class WatchDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty({ format: 'uuid' })
  activityId: string

  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ enum: WatchPartEnum, enumName: 'WatchPart' })
  part: WatchPartEnum

  @ApiProperty({ type: Date, nullable: true })
  notifiedAt: Date | null
}

/** Why the caller may not book online now (design §2.7); the other fields of the reason, null for the rest. */
export class BookingBlockDto {
  @ApiProperty({ enum: BookingBlockReasonEnum, enumName: 'BookingBlockReason' })
  reason: BookingBlockReasonEnum

  @ApiProperty({ type: 'integer', nullable: true })
  owedMinor: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  strikes: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  depositMinor: number | null

  /** `top_up` (plan §1): which way the centre asks, what it asks for and what is still missing. */
  @ApiProperty({ enum: TopUpRuleModeEnum, enumName: 'TopUpRuleMode', nullable: true })
  topUpMode: TopUpRuleModeEnum | null

  @ApiProperty({ type: 'integer', nullable: true })
  requiredMinor: number | null

  @ApiProperty({ type: 'integer', nullable: true })
  missingMinor: number | null
}

export class DayMeDto {
  @ApiProperty({ type: WatchDto, nullable: true })
  watch: WatchDto | null

  @ApiProperty({ type: BookingBlockDto, nullable: true })
  blocked: BookingBlockDto | null
}

export class BookingDayDto {
  @ApiProperty({ format: 'uuid' })
  activityId: string

  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ enum: DayStateEnum, enumName: 'DayState' })
  state: DayStateEnum

  @ApiProperty({ type: 'integer' })
  slotMinutes: number

  /** null when no court is open that day. */
  @ApiProperty({ type: DaySpanDto, nullable: true })
  span: DaySpanDto | null

  /** The minute of the local day now; today only. */
  @ApiProperty({ type: 'integer', nullable: true })
  nowMinute: number | null

  @ApiProperty({ type: [DayResourceDto] })
  resources: DayResourceDto[]

  @ApiProperty({ type: AlternativesDto, nullable: true })
  alternatives: AlternativesDto | null

  /** null for guests and callers without a profile at this centre. */
  @ApiProperty({ type: DayMeDto, nullable: true })
  me: DayMeDto | null

  /** How many courts the caller may select and hold at once on this date (design §18.2; the centre's for guests). */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: COURT_LIMIT_MAX })
  courtLimit: number
}

export class SlotChipDto {
  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number

  @ApiProperty({ enum: ChipStateEnum, enumName: 'BookingChipState' })
  state: ChipStateEnum

  @ApiProperty({ type: Date, nullable: true })
  startsAt: Date | null

  /** The free courts in display order; the first is assigned ("změnit kurt" offers the rest). */
  @ApiProperty({ type: String, format: 'uuid', isArray: true })
  resourceIds: string[]
}

export class SlotRowDto {
  @ApiProperty({ type: [SlotChipDto] })
  chips: SlotChipDto[]
}

export class SlotResourceDto {
  @ApiProperty({ format: 'uuid' })
  id: string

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

export class BookingSlotsDto {
  @ApiProperty({ format: 'uuid' })
  activityId: string

  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ type: 'integer' })
  minutes: number

  @ApiProperty({ enum: DayStateEnum, enumName: 'DayState' })
  state: DayStateEnum

  @ApiProperty({ type: 'integer', enum: [4] })
  columns: number

  @ApiProperty({ type: [SlotRowDto] })
  rows: SlotRowDto[]

  @ApiProperty({ type: [SlotResourceDto] })
  resources: SlotResourceDto[]

  @ApiProperty({ type: AlternativesDto, nullable: true })
  alternatives: AlternativesDto | null

  @ApiProperty({ type: DayMeDto, nullable: true })
  me: DayMeDto | null

  /** How many courts the caller may select and hold at once on this date (design §18.2; the centre's for guests). */
  @ApiProperty({ type: 'integer', minimum: 1, maximum: COURT_LIMIT_MAX })
  courtLimit: number
}

/** Design §9.1 (abuse): the bounds of one price check, as the pricing quote's. */
const ADD_ONS_MAX = 30
const QUANTITY_MAX = 20
const MINUTES_MAX = 480
/** Benefit-cards design §4.2: the bound of one count of cards. */
const CARDS_MAX = 480

export class BookingAddOnReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  addOnId: string

  @ApiProperty({ minimum: 1, maximum: QUANTITY_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(QUANTITY_MAX)
  quantity: number
}

/** Distinct add-ons of the activity offered online. */
export const AddOnsProperty = (required: boolean) =>
  applyDecorators(
    ApiProperty({ type: [BookingAddOnReqDto], maxItems: ADD_ONS_MAX, required }),
    IsArray(),
    ArrayMaxSize(ADD_ONS_MAX),
    ArrayUnique((addOn: BookingAddOnReqDto | null) => addOn?.addOnId),
    ValidateNested({ each: true }),
    Type(() => BookingAddOnReqDto),
  )

/** One court of several with its own add-ons (design §18.3): a desk booking's court (reception-calendar). */
export class CourtAddOnsReqDto {
  @ApiProperty({ format: 'uuid' })
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.toLowerCase() : value))
  @IsUUID()
  resourceId: string

  /** Distinct add-ons of the activity for this court (online: only those offered online). */
  @AddOnsProperty(true)
  addOns: BookingAddOnReqDto[]
}

/** One court of a multi-court price check, with its own add-ons and optionally its own time (design §18.3). */
export class BookingCourtReqDto extends CourtAddOnsReqDto {
  /** This court's own start (owner 2026-10-30); the top-level `startsAt` when absent. */
  @ApiProperty({ format: 'date-time', required: false })
  @NotRequired()
  @IsBookingStart()
  startsAt?: string

  /** This court's own length; the top-level `minutes` when absent. */
  @ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer', required: false })
  @NotRequired()
  @IsInt()
  @Min(1)
  @Max(MINUTES_MAX)
  minutes?: number
}

/** The cards the customer would bring: one number for the order (benefit-cards design §2.3). */
export class BenefitCardsReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  providerId: string

  @ApiProperty({ minimum: 1, maximum: CARDS_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(CARDS_MAX)
  cards: number
}

/**
 * `POST /booking/price`: what a selection costs the caller, on one court (`resourceId` + optional `addOns`) or on
 * several (`courts`, design §18.3). The server prices it (XC-8); availability is not checked.
 */
export class BookingPriceRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** The single form; required without `courts`. */
  @ApiProperty({ format: 'uuid', required: false })
  @InSingleCourtForm()
  @IsUUID()
  resourceId?: string

  /** ISO 8601 with `Z` or an offset; the web posts the `startsAt` of the api's slot data. */
  @ApiProperty({ format: 'date-time' })
  @IsBookingStart()
  startsAt: string

  @ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MINUTES_MAX)
  minutes: number

  /** The single form's add-ons (none when absent). */
  @ValidateIf((dto: BookingPriceRequestDto) => dto.addOns !== undefined)
  @AddOnsProperty(false)
  addOns?: BookingAddOnReqDto[]

  /** 1–8 distinct courts, each with its add-ons; instead of `resourceId` and `addOns`. */
  @ApiProperty({ type: [BookingCourtReqDto], required: false, minItems: 1, maxItems: COURT_LIMIT_MAX })
  @CourtsOnly()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURT_LIMIT_MAX)
  @ArrayUnique((court: BookingCourtReqDto | null) => court?.resourceId)
  @ValidateNested({ each: true })
  @Type(() => BookingCourtReqDto)
  courts?: BookingCourtReqDto[]

  /** What these cards would cover; answered in `benefit` for a caller with a profile here. */
  @ApiProperty({ type: BenefitCardsReqDto, required: false })
  @NotRequired()
  @ValidateNested()
  @Type(() => BenefitCardsReqDto)
  benefitCards?: BenefitCardsReqDto

  /** Signed in only (a guest gets 401); goes through the code gate, and never reaches a log (passes design §2.6). */
  @ApiProperty({ required: false, minLength: 1, maxLength: CODE_MAX })
  @NotRequired()
  @IsString()
  @Length(1, CODE_MAX)
  discountCode?: string

  /** A voucher's code, signed in only; through the gate like the discount's. */
  @ApiProperty({ required: false, minLength: 1, maxLength: CODE_MAX })
  @NotRequired()
  @IsString()
  @Length(1, CODE_MAX)
  voucherCode?: string

  /** One of `checkout.passOffers`, signed in only. */
  @ApiProperty({ required: false, format: 'uuid' })
  @NotRequired()
  @IsUUID()
  passId?: string
}

/** A line of a booking's price: court time carries its window ("Kurt 2 · 60 min"), a surcharge or add-on its name. */
export class BookingLineDto {
  @ApiProperty({ enum: BookingLineKindEnum, enumName: 'BookingLineKind' })
  kind: BookingLineKindEnum

  /** The quoted name of a surcharge or an add-on; null for court time and fees. */
  @ApiProperty({ type: String, nullable: true })
  label: string | null

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  addOnId: string | null

  /** The court the line prices (court time, surcharges, add-ons); null for fees (design §18.3). */
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  resourceId: string | null

  /** Minutes of a per-hour line, slots of a per-slot one, 1 for a per-booking surcharge, the add-on quantity. */
  @ApiProperty({ type: 'integer' })
  quantity: number

  @ApiProperty({ type: 'integer' })
  unitPriceMinor: number

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  vatRateBp: number

  @ApiProperty({ type: Date, nullable: true })
  startsAt: Date | null

  @ApiProperty({ type: Date, nullable: true })
  endsAt: Date | null
}

export class BookingVatDto {
  @ApiProperty({ type: 'integer' })
  rateBp: number

  @ApiProperty({ type: 'integer' })
  grossMinor: number

  @ApiProperty({ type: 'integer' })
  vatMinor: number
}

/** A scheme the caller can use on the priced courts (benefit-cards design §4.2). */
export class BookingBenefitOfferDto {
  @ApiProperty({ format: 'uuid' })
  providerId: string

  /** Raw text (XC-19). */
  @ApiProperty()
  providerName: string

  @ApiProperty({ type: 'integer' })
  minutesPerCard: number

  /** How many cards the priced courts can use. */
  @ApiProperty({ type: 'integer' })
  maxCards: number
}

/** What a pass covers of one court: whole or not at all (passes design §2.2). */
export class CheckoutPassCourtDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string

  @ApiProperty({ type: 'integer' })
  uses: number

  @ApiProperty({ type: 'integer' })
  coveredMinor: number
}

/** A pass the caller can use on the priced courts, and what it would do (passes design §7). */
export class CheckoutPassDto {
  @ApiProperty({ format: 'uuid' })
  passId: string

  /** Raw text (XC-19). */
  @ApiProperty()
  name: string

  @ApiProperty({ type: 'string', format: 'date', nullable: true })
  validUntil: string | null

  @ApiProperty({ type: 'integer' })
  usesGranted: number

  /** What it can draw now, for the activity: less `reservedUses`. */
  @ApiProperty({ type: 'integer' })
  remaining: number

  /** Held by a payment on its way; above 0 the checkout says so. */
  @ApiProperty({ type: 'integer' })
  reservedUses: number

  @ApiProperty({ type: 'integer' })
  usesNeeded: number

  @ApiProperty({ type: 'integer' })
  coveredMinor: number

  @ApiProperty({ type: 'integer' })
  remainderMinor: number

  /** Only the courts it covers. */
  @ApiProperty({ type: [CheckoutPassCourtDto] })
  courts: CheckoutPassCourtDto[]
}

/** What a voucher pays of this price (passes design §7). Never its code. */
export class BookingVoucherPriceDto {
  @ApiProperty({ type: 'string', nullable: true })
  last4: string | null

  /** What it can pay now: less `reservedMinor`. */
  @ApiProperty({ type: 'integer' })
  availableMinor: number

  /** Held by a payment on its way; above 0 the checkout says so. */
  @ApiProperty({ type: 'integer' })
  reservedMinor: number

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  remainingAfterMinor: number
}

/** What credit can do for this price (credit design §4): the client shows `drawMinor` and never computes a `min`. */
export class BookingCheckoutCreditDto {
  @ApiProperty({ type: 'integer' })
  balanceMinor: number

  /** What may be drawn: the available credit, less the deposit while the limit applies (BKG-7). */
  @ApiProperty({ type: 'integer' })
  spendableMinor: number

  /** The deposit that stays on the credit while the limit applies; null otherwise. */
  @ApiProperty({ type: 'integer', nullable: true })
  depositMinor: number | null

  /** What this price would draw, after the cards or the pass and the voucher. */
  @ApiProperty({ type: 'integer' })
  drawMinor: number

  /** The methods with the credit tile off: `remainderMethods` answers with it on. */
  @ApiProperty({ enum: RemainderMethodEnum, enumName: 'RemainderMethod', isArray: true })
  remainderMethodsWithoutCredit: RemainderMethodEnum[]
}

/**
 * What the caller can finish the booking with (design §7.2): [] means prepayment, which v1 cannot take online. With
 * `benefit` on the price, the methods and the reason answer for its remainder (benefit-cards design §2.4).
 */
export class BookingCheckoutDto {
  @ApiProperty({ enum: RemainderMethodEnum, enumName: 'RemainderMethod', isArray: true })
  remainderMethods: RemainderMethodEnum[]

  @ApiProperty({ enum: PayLaterReasonEnum, enumName: 'PayLaterReason', nullable: true })
  payLaterReason: PayLaterReasonEnum | null

  @ApiProperty({ type: [BookingBenefitOfferDto] })
  benefitOffers: BookingBenefitOfferDto[]

  /** Whose `remaining` already leaves out what live payments reserve. */
  @ApiProperty({ type: [CheckoutPassDto] })
  passOffers: CheckoutPassDto[]

  /** A voucher's code can pay this booking. */
  @ApiProperty()
  voucherAccepted: boolean

  /** null when the activity takes no credit, the company gate fails or the balance is 0 (credit design §4). */
  @ApiProperty({ type: BookingCheckoutCreditDto, nullable: true })
  credit: BookingCheckoutCreditDto | null
}

/** One court's share of the order's cards (benefit-cards design §2.3). */
export class BookingBenefitCourtDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string

  @ApiProperty({ type: 'integer' })
  cards: number

  @ApiProperty({ type: 'integer' })
  coveredMinutes: number

  @ApiProperty({ type: 'integer' })
  coveredMinor: number

  @ApiProperty({ type: 'integer' })
  remainderMinor: number
}

/** What the asked cards cover of this price (XC-8: every figure from the server). */
export class BookingBenefitPriceDto {
  @ApiProperty({ format: 'uuid' })
  providerId: string

  /** Raw text (XC-19). */
  @ApiProperty()
  providerName: string

  @ApiProperty({ type: 'integer' })
  minutesPerCard: number

  @ApiProperty({ type: 'integer' })
  maxCards: number

  @ApiProperty({ type: 'integer' })
  cards: number

  @ApiProperty({ type: 'integer' })
  coveredMinor: number

  @ApiProperty({ type: 'integer' })
  remainderMinor: number

  @ApiProperty({ type: [BookingBenefitCourtDto] })
  courts: BookingBenefitCourtDto[]
}

/** One court's own quote within an order (design §18.3). */
export class BookingCourtPriceDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty()
  fingerprint: string

  @ApiProperty({ type: [BookingLineDto] })
  lines: BookingLineDto[]
}

/** What a code takes off the order (passes design §7). `label` is "20 %", or null for an amount; the web adds the word. */
export class BookingDiscountPriceDto {
  @ApiProperty({ type: 'string', nullable: true })
  label: string | null

  /** Positive; the `discount` lines carry the same sum, negative. */
  @ApiProperty({ type: 'integer' })
  amountMinor: number
}

/**
 * The price shown is the price charged (PRC-7): the confirmation compares `fingerprint`. `totalMinor`, `lines`, `vat`
 * and `fingerprint` are the order's (design §18.3; for one court the court's own).
 */
export class BookingPriceDto {
  @ApiProperty({ enum: CurrencyEnum, enumName: 'Currency' })
  currency: CurrencyEnum

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty({ type: [BookingLineDto] })
  lines: BookingLineDto[]

  @ApiProperty({ type: [BookingVatDto] })
  vat: BookingVatDto[]

  @ApiProperty()
  fingerprint: string

  /** Every court of the price, in display order; one entry for the single form. */
  @ApiProperty({ type: [BookingCourtPriceDto] })
  courts: BookingCourtPriceDto[]

  /** null for guests and callers without a profile here. */
  @ApiProperty({ type: BookingCheckoutDto, nullable: true })
  checkout: BookingCheckoutDto | null

  /** null without `benefitCards` and for guests and callers without a profile here. */
  @ApiProperty({ type: BookingBenefitPriceDto, nullable: true })
  benefit: BookingBenefitPriceDto | null

  /** null without `discountCode`. */
  @ApiProperty({ type: BookingDiscountPriceDto, nullable: true })
  discount: BookingDiscountPriceDto | null

  /** null without `passId`. */
  @ApiProperty({ type: CheckoutPassDto, nullable: true })
  pass: CheckoutPassDto | null

  /** null without `voucherCode`. */
  @ApiProperty({ type: BookingVoucherPriceDto, nullable: true })
  voucher: BookingVoucherPriceDto | null

  /** What is left to settle after what this answer applied (passes design §4.1). */
  @ApiProperty({ type: 'integer' })
  remainderMinor: number
}

/** `POST /booking/price` with a price; the hold's and the order's `price` is the plain `BookingPriceDto`. */
export class BookingPriceAnswerDto extends BookingPriceDto {
  /** Always true here: what tells this answer from the unpriced one (`UnpricedQuoteDto`). */
  @ApiProperty({ type: 'boolean', enum: [true] })
  priced: true
}
