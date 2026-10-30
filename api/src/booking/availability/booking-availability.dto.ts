import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { ArrayMaxSize, ArrayUnique, IsArray, IsEnum, IsInt, IsUUID, Max, Min, ValidateNested } from 'class-validator'

import { CurrencyEnum } from '../../centre/centre-context.enum'
import { IsBookingStart } from '../../common/validation/is-booking-start.decorator'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { NotRequired } from '../../common/validation/not-required.decorator'
import { BookingBlockReasonEnum } from '../bookings/eligibility.service'
import { PayLaterReasonEnum } from '../bookings/pay-later'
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

  /** The live courts serving the activity. */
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
}

/** Design §9.1 (abuse): the bounds of one price check, as the pricing quote's. */
const ADD_ONS_MAX = 30
const QUANTITY_MAX = 20
const MINUTES_MAX = 480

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

/** `POST /booking/price`: what a selection costs the caller. The server prices it (XC-8); availability is not checked. */
export class BookingPriceRequestDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string

  /** ISO 8601 with `Z` or an offset; the web posts the `startsAt` of the api's slot data. */
  @ApiProperty({ format: 'date-time' })
  @IsBookingStart()
  startsAt: string

  @ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MINUTES_MAX)
  minutes: number

  /** Distinct add-ons of the activity offered online. */
  @ApiProperty({ type: [BookingAddOnReqDto], maxItems: ADD_ONS_MAX })
  @IsArray()
  @ArrayMaxSize(ADD_ONS_MAX)
  @ArrayUnique((addOn: BookingAddOnReqDto | null) => addOn?.addOnId)
  @ValidateNested({ each: true })
  @Type(() => BookingAddOnReqDto)
  addOns: BookingAddOnReqDto[]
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

/** What the caller can finish the booking with (design §7.2): [] means prepayment, which v1 cannot take online. */
export class BookingCheckoutDto {
  @ApiProperty({ enum: RemainderMethodEnum, enumName: 'RemainderMethod', isArray: true })
  remainderMethods: RemainderMethodEnum[]

  @ApiProperty({ enum: PayLaterReasonEnum, enumName: 'PayLaterReason', nullable: true })
  payLaterReason: PayLaterReasonEnum | null
}

/** The price shown is the price charged (PRC-7): the confirmation compares `fingerprint`. */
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

  /** null for guests and callers without a profile here. */
  @ApiProperty({ type: BookingCheckoutDto, nullable: true })
  checkout: BookingCheckoutDto | null
}
