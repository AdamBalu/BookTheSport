import { applyDecorators, Type as ClassType } from '@nestjs/common'
import { ApiExtraModels, ApiOkResponse, ApiProperty, ApiPropertyOptions, getSchemaPath } from '@nestjs/swagger'
import { Transform, Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsUUID,
  Max,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator'

import { CurrencyEnum } from '../../centre/centre-context.enum'
import { CourtsOnly, InSingleCourtForm } from '../../common/validation/courts-form.decorator'
import { IsBookingStart } from '../../common/validation/is-booking-start.decorator'
import { MINUTES_MAX } from '../config'
import { UnpricedReasonEnum } from '../price-lists/price-lists.enum'
import { QuoteChargeUnitEnum, QuoteLineKindEnum, QuotePriceUnitEnum } from './quotes.enum'

/** Design §9.1 (abuse): ≤ 30 add-ons bound the work of one quote (with `MINUTES_MAX`). */
const ADD_ONS_MAX = 30
const QUANTITY_MAX = 20
/** The most courts one desk quote prices (customer-booking §18.2: the court limit's range is 1–8). */
const COURTS_MAX = 8
/** The id of an unsaved price list in the engine and in a price preview's lines (PRC-9): it has none yet. */
export const UNSAVED_PRICE_LIST_ID = '00000000-0000-0000-0000-000000000000'
const PREVIEW_LIST_ID = `In a price preview (PRC-9) always the nil uuid ${UNSAVED_PRICE_LIST_ID}: the previewed list is not saved.`

export class QuoteAddOnReqDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  addOnId: string

  @ApiProperty({ minimum: 1, maximum: QUANTITY_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(QUANTITY_MAX)
  quantity: number
}

/** Distinct add-ons of the activity; the customer route accepts only those offered online. */
const QuoteAddOnsProperty = (required: boolean) =>
  applyDecorators(
    ApiProperty({ type: [QuoteAddOnReqDto], maxItems: ADD_ONS_MAX, required }),
    Type(() => QuoteAddOnReqDto),
    ValidateNested({ each: true }),
    ArrayUnique((addOn: QuoteAddOnReqDto | null) => addOn?.addOnId),
    ArrayMaxSize(ADD_ONS_MAX),
    IsArray(),
  )
const UuidProperty = (required = true) => applyDecorators(ApiProperty({ format: 'uuid', required }), IsUUID())
/** ISO 8601 with `Z` or an offset, on a whole minute. */
const StartProperty = () => applyDecorators(ApiProperty({ format: 'date-time' }), IsBookingStart())
/** A multiple of the activity's slot, at least one slot (else 400 INVALID_BOOKING_LENGTHS). */
const MinutesProperty = () =>
  applyDecorators(ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer' }), Max(MINUTES_MAX), Min(1), IsInt())

/**
 * `POST /pricing/quotes`: what a booking would cost. The server prices it (XC-8): the body carries no amount. Pricing
 * never checks availability.
 */
export class QuoteRequestDto {
  @UuidProperty()
  activityId: string

  /** Must serve the activity (else 400 RESOURCE_NOT_FOR_ACTIVITY). */
  @UuidProperty()
  resourceId: string

  @StartProperty()
  startsAt: string

  @MinutesProperty()
  minutes: number

  @QuoteAddOnsProperty(true)
  addOns: QuoteAddOnReqDto[]
}

/** One court of a desk quote for several courts (reception-calendar G-R12): the court and its own add-ons. */
export class QuoteCourtReqDto {
  @UuidProperty()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.toLowerCase() : value))
  resourceId: string

  @QuoteAddOnsProperty(true)
  addOns: QuoteAddOnReqDto[]
}

/**
 * `POST /pricing/desk-quotes`: reception prices for a customer profile, or for a walk-in (`null`, the default group),
 * one court (`resourceId` + `addOns`) or several at the same start and length (`courts`; one order, one booking per
 * court). The courts are priced in display order; the answer's `fingerprint` is the order's (`order-fingerprint.ts`).
 */
export class DeskQuoteRequestDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_dto: DeskQuoteRequestDto, value: unknown) => value !== null)
  @IsUUID()
  customerProfileId: string | null

  @UuidProperty()
  activityId: string

  /** The single form; required without `courts`. */
  @InSingleCourtForm()
  @UuidProperty(false)
  resourceId?: string

  @StartProperty()
  startsAt: string

  @MinutesProperty()
  minutes: number

  /** The single form's add-ons; required without `courts`. */
  @InSingleCourtForm()
  @QuoteAddOnsProperty(false)
  addOns?: QuoteAddOnReqDto[]

  /** 1–8 distinct courts, each with its add-ons; instead of `resourceId` and `addOns`. */
  @ApiProperty({ type: [QuoteCourtReqDto], required: false, minItems: 1, maxItems: COURTS_MAX })
  @CourtsOnly()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(COURTS_MAX)
  @ArrayUnique((court: QuoteCourtReqDto | null) => court?.resourceId)
  @ValidateNested({ each: true })
  @Type(() => QuoteCourtReqDto)
  courts?: QuoteCourtReqDto[]
}

export class QuoteVatDto {
  @ApiProperty({ type: 'integer' })
  rateBp: number

  /** The VAT-inclusive total of the lines at this rate. */
  @ApiProperty({ type: 'integer' })
  grossMinor: number

  @ApiProperty({ type: 'integer' })
  vatMinor: number
}

/** One slot's share of its court-time line; the shares sum to the line exactly. */
export class QuoteSlotDto {
  @ApiProperty({ type: Date })
  startsAt: Date

  @ApiProperty({ type: Date })
  endsAt: Date

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ format: 'uuid' })
  groupId: string
}

/** A group whose price the quote uses (the desk's "nejnižší ze skupin …"). */
export class QuoteAppliedGroupDto {
  @ApiProperty({ format: 'uuid' })
  groupId: string

  /** Raw text: clients render it as text only (XC-19). */
  @ApiProperty()
  name: string
}

/** The price-grid row that priced a line: a day set × a band in minutes of the local day. */
export class QuoteBandDto {
  @ApiProperty({ type: [Number] })
  weekdays: number[]

  @ApiProperty()
  publicHoliday: boolean

  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number
}

/** Consecutive slots priced by one list row and group (design §6.1). */
export class CourtTimeLineDto {
  @ApiProperty({ enum: [QuoteLineKindEnum.COURT_TIME] })
  kind: QuoteLineKindEnum.COURT_TIME

  @ApiProperty({ format: 'uuid', description: PREVIEW_LIST_ID })
  priceListId: string

  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description: 'null only in a price preview (PRC-9), whose unsaved rows have no id yet; else the priced row.',
  })
  priceRowId: string | null

  @ApiProperty({ format: 'uuid' })
  groupId: string

  @ApiProperty({ type: QuoteBandDto })
  band: QuoteBandDto

  @ApiProperty({ type: Date })
  startsAt: Date

  @ApiProperty({ type: Date })
  endsAt: Date

  @ApiProperty({ type: 'integer' })
  minutes: number

  @ApiProperty({ enum: QuotePriceUnitEnum, enumName: 'PriceUnit' })
  unit: QuotePriceUnitEnum

  /** The cell: per hour or per slot. */
  @ApiProperty({ type: 'integer' })
  unitPriceMinor: number

  /** Authoritative: rounded half up once (design §6.3). */
  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  vatRateBp: number
}

/** A surcharge of the list (PRC-6), equal for every group. */
export class SurchargeLineDto {
  @ApiProperty({ enum: [QuoteLineKindEnum.SURCHARGE] })
  kind: QuoteLineKindEnum.SURCHARGE

  @ApiProperty({ format: 'uuid', description: PREVIEW_LIST_ID })
  priceListId: string

  @ApiProperty({
    type: 'integer',
    nullable: true,
    description: 'null only in a price preview (PRC-9), whose unsaved surcharges have no id yet; else the surcharge.',
  })
  surchargeId: number | null

  @ApiProperty()
  name: string

  @ApiProperty({ enum: QuoteChargeUnitEnum, enumName: 'ChargeUnit' })
  unit: QuoteChargeUnitEnum

  /** `per_hour`: the minutes it applied to; `per_booking`: null. */
  @ApiProperty({ type: 'integer', nullable: true })
  minutes: number | null

  @ApiProperty({ type: 'integer' })
  unitPriceMinor: number

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  vatRateBp: number
}

class AddOnLineDto {
  @ApiProperty({ enum: [QuoteLineKindEnum.ADD_ON] })
  kind: QuoteLineKindEnum.ADD_ON

  @ApiProperty({ format: 'uuid' })
  addOnId: string

  @ApiProperty()
  name: string

  @ApiProperty({ enum: QuoteChargeUnitEnum, enumName: 'ChargeUnit' })
  unit: QuoteChargeUnitEnum

  @ApiProperty({ type: 'integer' })
  quantity: number

  @ApiProperty({ type: 'integer' })
  unitPriceMinor: number

  @ApiProperty({ type: 'integer' })
  amountMinor: number

  @ApiProperty({ type: 'integer' })
  vatRateBp: number
}

export type QuoteLineDto = CourtTimeLineDto | SurchargeLineDto | AddOnLineDto

/** Every line kind of `QuoteDto.lines`, registered as extra models by the controller (oneOf by `kind`). */
export const QUOTE_LINE_DTOS = [CourtTimeLineDto, SurchargeLineDto, AddOnLineDto]

/**
 * An array of line DTOs as a `oneOf` discriminated by `kind`, the mapping naming each kind's schema, so a generated
 * client narrows a line by its `kind` value (`QuoteDto.lines`, the price preview's lines).
 */
export const linesOneOfByKind = (dtos: Partial<Record<QuoteLineKindEnum, ClassType>>): ApiPropertyOptions => ({
  type: 'array',
  items: {
    oneOf: Object.values(dtos).map((dto) => ({ $ref: getSchemaPath(dto) })),
    discriminator: {
      propertyName: 'kind',
      mapping: Object.fromEntries(Object.entries(dtos).map(([kind, dto]) => [kind, getSchemaPath(dto)])),
    },
  },
})

/**
 * A computed price (design §4, §6): VAT-inclusive integer minor units of the centre currency. `totalMinor` is what the
 * customer pays; `fingerprint` identifies the charge for the booking snapshot (PRC-7).
 */
export class QuoteDto {
  /** Always true here: what tells this answer from `UnpricedQuoteDto`. */
  @ApiProperty({ type: 'boolean', enum: [true] })
  priced: true

  @ApiProperty({ enum: CurrencyEnum, enumName: 'Currency' })
  currency: CurrencyEnum

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  /** The default group's price alone: the desk's "Běžná cena". */
  @ApiProperty({ type: 'integer' })
  regularTotalMinor: number

  @ApiProperty({ type: [QuoteAppliedGroupDto] })
  appliedGroups: QuoteAppliedGroupDto[]

  @ApiProperty(
    linesOneOfByKind({
      [QuoteLineKindEnum.COURT_TIME]: CourtTimeLineDto,
      [QuoteLineKindEnum.SURCHARGE]: SurchargeLineDto,
      [QuoteLineKindEnum.ADD_ON]: AddOnLineDto,
    }),
  )
  lines: QuoteLineDto[]

  @ApiProperty({ type: [QuoteVatDto] })
  vat: QuoteVatDto[]

  @ApiProperty({ type: [QuoteSlotDto] })
  slots: QuoteSlotDto[]

  /** sha256 (hex) of the canonical lines, currency and total: equal fingerprints, equal charge. */
  @ApiProperty()
  fingerprint: string

  @ApiProperty({ type: Date })
  quotedAt: Date
}

/** One court's price in a desk quote (display order): its total, its own fingerprint and its lines. */
export class DeskQuoteCourtDto {
  @ApiProperty({ format: 'uuid' })
  resourceId: string

  @ApiProperty({ type: 'integer' })
  totalMinor: number

  @ApiProperty()
  fingerprint: string

  @ApiProperty(
    linesOneOfByKind({
      [QuoteLineKindEnum.COURT_TIME]: CourtTimeLineDto,
      [QuoteLineKindEnum.SURCHARGE]: SurchargeLineDto,
      [QuoteLineKindEnum.ADD_ON]: AddOnLineDto,
    }),
  )
  lines: QuoteLineDto[]
}

/**
 * `POST /pricing/desk-quotes` (reception-calendar G-R12): the order's quote. For one court it is that court's quote;
 * for several the totals, groups, lines, VAT and slots are the courts' together and `fingerprint` is the order's, which
 * the desk create compares. `courts` always lists every court (one for the single form).
 */
export class DeskQuoteDto extends QuoteDto {
  @ApiProperty({ type: [DeskQuoteCourtDto] })
  courts: DeskQuoteCourtDto[]
}

/**
 * What a read that only asks for a price answers when the time has none ("Bez ceny"): an answer, not an error. Of an
 * order, the first court in display order without one. Whatever creates or changes a booking still refuses that time
 * with 409 PRICE_UNAVAILABLE `details [reason, date, minute]`.
 */
export class UnpricedQuoteDto {
  /** Always false here: what tells this answer from a priced one. */
  @ApiProperty({ type: 'boolean', enum: [false] })
  priced: false

  @ApiProperty({ enum: UnpricedReasonEnum, enumName: 'UnpricedReason' })
  reason: UnpricedReasonEnum

  /** The centre-local day of the first slot without a price. */
  @ApiProperty({ format: 'date' })
  date: string

  /** Its minute of that day (600 = 10:00). */
  @ApiProperty({ type: 'integer' })
  minute: number
}

/** The 200 of a price read: `dto`, or `UnpricedQuoteDto`, told apart by `priced`. */
export const pricedOrUnpriced = (dto: ClassType): MethodDecorator & ClassDecorator =>
  applyDecorators(
    ApiExtraModels(dto, UnpricedQuoteDto),
    ApiOkResponse({ schema: { oneOf: [{ $ref: getSchemaPath(dto) }, { $ref: getSchemaPath(UnpricedQuoteDto) }] } }),
  )
