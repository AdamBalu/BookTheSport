import { ApiProperty } from '@nestjs/swagger'
import { IsUUID } from 'class-validator'

import { SportPresetEnum } from '../../catalogue/presets/sport-presets'
import { IsLocalDate } from '../../common/validation/is-local-date.decorator'
import { BookingSurfaceEnum } from '../availability/booking-availability.enum'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import {
  CalendarAttentionEnum,
  CalendarBookingOriginEnum,
  CalendarBookingSourceEnum,
  CalendarClosureReasonEnum,
  CalendarDayStateEnum,
} from './calendar.enum'

/** `GET /reception/calendar/day` and its stamp: one activity, one local date. */
export class ReceptionDayQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  activityId: string

  @ApiProperty({ format: 'date' })
  @IsLocalDate()
  date: string
}

/** `GET /reception/calendar/week` and its stamp: one court of the activity, the week of `date` (any day of it). */
export class ReceptionWeekQuery extends ReceptionDayQuery {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  resourceId: string
}

/** A view's change stamp (design §2.7): it changes when anything the view shows may have changed. */
export class CalendarStampDto {
  @ApiProperty()
  stamp: string
}

/** Minutes of the local day, 0 ≤ start < end ≤ 1440 (1440 is the next midnight). */
export class CalendarMinuteRangeDto {
  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number
}

/** A live court of the activity, in display order. */
export class CalendarCourtDto {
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
}

export class ReceptionActivityDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  @ApiProperty()
  name: string

  /** RES-9: which sport it is, for its icon. null: a custom sport. */
  @ApiProperty({ enum: SportPresetEnum, enumName: 'SportPreset', nullable: true })
  sportPreset: SportPresetEnum | null

  /** Archived, listed for its past days only: it takes no new booking (breaker S1). */
  @ApiProperty()
  archived: boolean

  @ApiProperty({ type: 'integer' })
  slotMinutes: number

  @ApiProperty({ type: 'integer' })
  minMinutes: number

  @ApiProperty({ type: 'integer' })
  maxMinutes: number

  /** The desk lengths: every multiple of the slot in [min, max] (architect's call 3). */
  @ApiProperty({ type: 'integer', isArray: true })
  deskMinutes: number[]

  @ApiProperty({ type: [CalendarCourtDto] })
  resources: CalendarCourtDto[]
}

/** A slot start of the view: the only source of the instants the web sends back (ADR-0037). */
export class CalendarGridRowDto {
  /** Wall-clock minute of the local day; a DST night repeats or skips minutes, `startsAt` stays unique. */
  @ApiProperty({ type: 'integer' })
  minute: number

  @ApiProperty({ type: Date })
  startsAt: Date
}

/** A closure of the resource that day, clipped to it (RES-7). */
export class CalendarClosureDto extends CalendarMinuteRangeDto {
  @ApiProperty({ format: 'uuid' })
  closureId: string

  @ApiProperty({ enum: CalendarClosureReasonEnum, enumName: 'ClosureReasonKind' })
  reasonKind: CalendarClosureReasonEnum

  @ApiProperty()
  reason: string
}

/** The resource's hours of one day as staff see them. */
export class CalendarHoursDto {
  /** The hours after exceptions and the season. */
  @ApiProperty({ type: [CalendarMinuteRangeDto] })
  open: CalendarMinuteRangeDto[]

  @ApiProperty({ type: [CalendarClosureDto] })
  closures: CalendarClosureDto[]

  /** `open` minus `closures`: where the desk can book (bookings are not subtracted). */
  @ApiProperty({ type: [CalendarMinuteRangeDto] })
  bookable: CalendarMinuteRangeDto[]
}

export class CalendarResourceDto extends CalendarCourtDto {
  @ApiProperty({ type: [CalendarMinuteRangeDto] })
  open: CalendarMinuteRangeDto[]

  @ApiProperty({ type: [CalendarClosureDto] })
  closures: CalendarClosureDto[]

  @ApiProperty({ type: [CalendarMinuteRangeDto] })
  bookable: CalendarMinuteRangeDto[]
}

/** What the settlement says of the booking's price (design §2.2). */
export class CalendarPaymentDto {
  @ApiProperty({ enum: PaymentStateEnum, enumName: 'PaymentState' })
  state: PaymentStateEnum

  @ApiProperty({ type: 'integer' })
  outstandingMinor: number
}

/** A block: the booker's name only (design §2.8), the one mark, and what reception needs to act. */
export class CalendarBookingDto {
  @ApiProperty({ format: 'uuid' })
  id: string

  /** The optimistic version the panel's actions send back. */
  @ApiProperty({ type: 'integer' })
  version: number

  @ApiProperty({ format: 'uuid' })
  resourceId: string

  @ApiProperty({ format: 'uuid' })
  activityId: string

  /** Set only when the booking is of another activity than the shown one (a shared court). */
  @ApiProperty({ type: String, nullable: true })
  activityName: string | null

  @ApiProperty({ type: 'integer' })
  startMinute: number

  @ApiProperty({ type: 'integer' })
  endMinute: number

  /** The effective status: a held booking past its hold is never shown. */
  @ApiProperty({ enum: BookingStatusEnum, enumName: 'BookingStatus' })
  status: BookingStatusEnum

  @ApiProperty({ enum: CalendarBookingSourceEnum, enumName: 'BookingSource' })
  source: CalendarBookingSourceEnum

  @ApiProperty({ enum: CalendarBookingOriginEnum, enumName: 'BookingOrigin' })
  origin: CalendarBookingOriginEnum

  @ApiProperty()
  customerName: string

  @ApiProperty({ enum: CalendarAttentionEnum, enumName: 'CalendarAttention', nullable: true })
  attention: CalendarAttentionEnum | null

  /**
   * The provider's mark (raw text, XC-19) while its cards wait for the desk (CAL-7), before and after the booking's time:
   * such a block is never faded, whatever its `attention` (a closure wins over `verify_benefit`).
   */
  @ApiProperty({ type: String, nullable: true })
  benefitMark: string | null

  @ApiProperty()
  checkedIn: boolean

  @ApiProperty({ type: Date, nullable: true })
  holdExpiresAt: Date | null

  @ApiProperty({ type: CalendarPaymentDto })
  payment: CalendarPaymentDto
}

/** What the views share: the clock, the stamp and the span the grid draws. */
class CalendarViewDto {
  @ApiProperty({ format: 'uuid' })
  activityId: string

  @ApiProperty({ type: 'integer' })
  slotMinutes: number

  /** Plan P1: the open hours and the shown bookings, rounded out to half hours; null when nothing is shown. */
  @ApiProperty({ type: CalendarMinuteRangeDto, nullable: true })
  span: CalendarMinuteRangeDto | null

  /** Today's wall-clock minute when the view shows today; null otherwise. */
  @ApiProperty({ type: 'integer', nullable: true })
  nowMinute: number | null

  @ApiProperty({ type: Date })
  serverNow: Date

  /** The view's change stamp at `serverNow`, as its stamp route answers it. */
  @ApiProperty()
  stamp: string
}

export class ReceptionDayDto extends CalendarViewDto {
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ enum: CalendarDayStateEnum, enumName: 'CalendarDayState' })
  state: CalendarDayStateEnum

  @ApiProperty({ type: [CalendarGridRowDto] })
  grid: CalendarGridRowDto[]

  @ApiProperty({ type: [CalendarResourceDto] })
  resources: CalendarResourceDto[]

  @ApiProperty({ type: [CalendarBookingDto] })
  bookings: CalendarBookingDto[]
}

export class CalendarWeekDayDto extends CalendarHoursDto {
  @ApiProperty({ format: 'date' })
  date: string

  @ApiProperty({ enum: CalendarDayStateEnum, enumName: 'CalendarDayState' })
  state: CalendarDayStateEnum

  /** The slot starts of this date over the week's span. */
  @ApiProperty({ type: [CalendarGridRowDto] })
  grid: CalendarGridRowDto[]
}

export class CalendarWeekBookingDto extends CalendarBookingDto {
  @ApiProperty({ format: 'date' })
  date: string
}

export class ReceptionWeekDto extends CalendarViewDto {
  @ApiProperty({ type: CalendarCourtDto })
  resource: CalendarCourtDto

  /** The Monday of the week in the centre's calendar. */
  @ApiProperty({ format: 'date' })
  weekStart: string

  @ApiProperty({ format: 'date' })
  todayDate: string

  @ApiProperty({ type: [CalendarWeekDayDto] })
  days: CalendarWeekDayDto[]

  @ApiProperty({ type: [CalendarWeekBookingDto] })
  bookings: CalendarWeekBookingDto[]
}
