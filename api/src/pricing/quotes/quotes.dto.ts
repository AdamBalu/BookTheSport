import { Type as ClassType } from '@nestjs/common'
import { ApiProperty, ApiPropertyOptions, getSchemaPath } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsInt,
  IsISO8601,
  IsUUID,
  Matches,
  Max,
  Min,
  registerDecorator,
  ValidateIf,
  ValidateNested,
  ValidationArguments,
} from 'class-validator'

import { CurrencyEnum } from '../../centre/centre-context.enum'
import { YEAR_MAX, YEAR_MIN } from '../../common/validation/local-date'
import { MINUTES_MAX } from '../config'
import { QuoteChargeUnitEnum, QuoteLineKindEnum, QuotePriceUnitEnum } from './quotes.enum'

/** Design §9.1 (abuse): ≤ 30 add-ons bound the work of one quote (with `MINUTES_MAX`). */
const ADD_ONS_MAX = 30
const QUANTITY_MAX = 20
/** An instant names its offset: a bare local time would be read in the server's zone. */
const EXPLICIT_OFFSET = /T.*(Z|[+-]\d{2}:?\d{2})$/

const MINUTE_MS = 60_000

/** The id of an unsaved price list in the engine and in a price preview's lines (PRC-9): it has none yet. */
export const UNSAVED_PRICE_LIST_ID = '00000000-0000-0000-0000-000000000000'
const PREVIEW_LIST_ID = `In a price preview (PRC-9) always the nil uuid ${UNSAVED_PRICE_LIST_ID}: the previewed list is not saved.`

/** The UTC years of the start and of the end (`startsAt + minutes`) lie in the years every local date may name. */
const isInYearWindow = (value: unknown, minutes: unknown): boolean => {
  if (typeof value !== 'string') return false
  const start = Date.parse(value)
  if (Number.isNaN(start)) return false
  const end = start + (typeof minutes === 'number' && Number.isFinite(minutes) ? minutes : 0) * MINUTE_MS
  return [start, end].every((ms) => {
    const year = new Date(ms).getUTCFullYear()
    return year >= YEAR_MIN && year <= YEAR_MAX
  })
}

/**
 * The booking's start and end in 2000–2100, as `IsLocalDate` bounds dates: a far-future instant would otherwise reach
 * a local year the conversions cannot write (a 500, not a 400).
 */
function IsBookingInstant() {
  return function (object: object, propertyName: string) {
    registerDecorator({
      name: 'isBookingInstant',
      target: object.constructor,
      propertyName,
      validator: {
        validate: (value: unknown, args: ValidationArguments) =>
          isInYearWindow(value, (args.object as { minutes?: unknown }).minutes),
        defaultMessage: (args: ValidationArguments) =>
          `${args.property} and its end must lie in the years ${String(YEAR_MIN)}-${String(YEAR_MAX)}.`,
      },
    })
  }
}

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

/**
 * `POST /pricing/quotes`: what a booking would cost. The server prices it (XC-8): the body carries no amount. Pricing
 * never checks availability.
 */
export class QuoteRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** Must serve the activity (else 400 RESOURCE_NOT_FOR_ACTIVITY). */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string

  /** ISO 8601 with `Z` or an offset, on a whole minute. */
  @ApiProperty({ format: 'date-time' })
  @IsISO8601({ strict: true })
  @Matches(EXPLICIT_OFFSET, { message: 'startsAt must name its offset (Z or ±hh:mm).' })
  @IsBookingInstant()
  startsAt: string

  /** A multiple of the activity's slot, at least one slot (else 400 INVALID_BOOKING_LENGTHS). */
  @ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MINUTES_MAX)
  minutes: number

  /** Distinct add-ons of the activity; the customer route accepts only those offered online. */
  @ApiProperty({ type: [QuoteAddOnReqDto], maxItems: ADD_ONS_MAX })
  @IsArray()
  @ArrayMaxSize(ADD_ONS_MAX)
  @ArrayUnique((addOn: QuoteAddOnReqDto | null) => addOn?.addOnId)
  @ValidateNested({ each: true })
  @Type(() => QuoteAddOnReqDto)
  addOns: QuoteAddOnReqDto[]
}

/** `POST /pricing/desk-quotes`: reception prices for a customer profile, or for a walk-in (`null`, the default group). */
export class DeskQuoteRequestDto extends QuoteRequestDto {
  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @ValidateIf((_dto: DeskQuoteRequestDto, value: unknown) => value !== null)
  @IsUUID()
  customerProfileId: string | null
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
