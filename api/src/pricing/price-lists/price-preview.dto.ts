import { ApiProperty } from '@nestjs/swagger'
import { Type } from 'class-transformer'
import { IsInt, IsObject, IsUUID, Max, Min, ValidateNested } from 'class-validator'

import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { CourtTimeLineDto, linesOneOfByKind, QuoteVatDto, SurchargeLineDto } from '../quotes/quotes.dto'
import { QuoteLineKindEnum } from '../quotes/quotes.enum'
import { SavePriceListDto } from './price-lists.dto'
import { UnpricedReasonEnum } from './price-lists.enum'

/** Minutes of the local day: a start is 0:00–23:59. */
const DAY_MINUTES = 1440
/** Design §9.1 (abuse): ≤ 480 minutes bound the work of one preview, as of one quote. */
const MINUTES_MAX = 480

/**
 * `POST /pricing/price-lists/preview` (PRC-9): the editor's unsaved list priced for one time, court and group. The
 * list is validated as a save is; nothing is written and no lock is taken.
 */
export class PricePreviewRequestDto {
  /** The list's activity: its slot cuts the time; another centre's or an unknown one → 404 (XC-3). */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  /** The form as it stands, the same body a save takes. */
  @ApiProperty({ type: SavePriceListDto })
  @IsObject()
  @ValidateNested()
  @Type(() => SavePriceListDto)
  list: SavePriceListDto

  /** A court serving the activity (else 400 RESOURCE_NOT_FOR_ACTIVITY); its attributes meet the list's filters. */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string

  /** The centre-local day of play. */
  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  date: string

  /** Minute of the local day the booking starts at (540 = 9:00). */
  @ApiProperty({ minimum: 0, maximum: DAY_MINUTES - 1, type: 'integer' })
  @IsInt()
  @Min(0)
  @Max(DAY_MINUTES - 1)
  startMinute: number

  /** A multiple of the activity's slot, at least one slot (else 400 INVALID_BOOKING_LENGTHS). */
  @ApiProperty({ minimum: 1, maximum: MINUTES_MAX, type: 'integer' })
  @IsInt()
  @Min(1)
  @Max(MINUTES_MAX)
  minutes: number

  /** The customer group priced: the lower of its cell and the default group's applies (PRC-4). */
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  groupId: string
}

/** A preview prices no add-ons: its lines are court time and surcharges only. */
export type PricePreviewLineDto = CourtTimeLineDto | SurchargeLineDto

/**
 * What the previewed time costs the group (PRC-9), or why it has no price ("Bez ceny"): an unpriced time is an answer,
 * not an error. Lines and VAT as a quote's, without add-ons; the unsaved list's lines carry the nil uuid as
 * `priceListId` and null row and surcharge ids.
 */
export class PricePreviewDto {
  @ApiProperty()
  priced: boolean

  /** null when priced. */
  @ApiProperty({ enum: UnpricedReasonEnum, enumName: 'UnpricedReason', nullable: true })
  reason: UnpricedReasonEnum | null

  /** VAT-inclusive minor units of the centre currency; null when unpriced. */
  @ApiProperty({ type: 'integer', nullable: true })
  totalMinor: number | null

  /** Empty when unpriced. */
  @ApiProperty(
    linesOneOfByKind({
      [QuoteLineKindEnum.COURT_TIME]: CourtTimeLineDto,
      [QuoteLineKindEnum.SURCHARGE]: SurchargeLineDto,
    }),
  )
  lines: PricePreviewLineDto[]

  /** Empty when unpriced. */
  @ApiProperty({ type: [QuoteVatDto] })
  vat: QuoteVatDto[]
}
