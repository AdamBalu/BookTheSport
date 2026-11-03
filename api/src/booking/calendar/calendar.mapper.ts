import { Injectable } from '@nestjs/common'

import {
  BookingOrigin,
  BookingSource,
  ClosureReasonKind,
  CourtSurface,
  Prisma,
  SportPreset,
} from '../../../generated/prisma'
import { BenefitUse } from '../../benefit-cards/uses/benefit-card-uses.service'
import { InstantRange, LocalDate, ResourceDayAvailability } from '../../catalogue/availability/availability.types'
import { localPartsOf } from '../../catalogue/availability/local-time'
import { sportPresetToDto } from '../../catalogue/presets/sport-presets'
import { TOTAL_LINE_KINDS } from '../../sales/orders/orders.service'
import { effectiveStatus, payableMinorOf } from '../bookings/booking-status'
import { BookingStatusEnum, PaymentStateEnum } from '../bookings/bookings.enum'
import { SURFACES } from '../bookings/bookings.mapper'
import { deskMinutes } from '../desk/desk-rules'
import { STATUSES } from '../me/my-bookings.mapper'
import { Attention, AttentionDay, attentionOf, paymentOf, PaymentState } from './attention'
import {
  CalendarBookingDto,
  CalendarCourtDto,
  CalendarHoursDto,
  CalendarMinuteRangeDto,
  CalendarWeekBookingDto,
  ReceptionActivityDto,
  ReceptionDayDto,
  ReceptionWeekDto,
} from './calendar.dto'
import {
  CalendarAttentionEnum,
  CalendarBookingOriginEnum,
  CalendarBookingSourceEnum,
  CalendarClosureReasonEnum,
  CalendarDayStateEnum,
} from './calendar.enum'
import { gridOf, minutesOf, MinuteSpan, spanOf } from './grid-span'

/** The block fields of a shown booking and the booker's self person's names (design §5.1 query 4). */
export const CALENDAR_BOOKING_SELECT = {
  id: true,
  version: true,
  resourceId: true,
  activityId: true,
  status: true,
  source: true,
  origin: true,
  startsAt: true,
  endsAt: true,
  holdExpiresAt: true,
  activity: { select: { name: true } },
  // The total: every revision's price lines and their reversals (design §2.4).
  orderLines: { where: { kind: { in: [...TOTAL_LINE_KINDS] } }, select: { amountMinor: true } },
  bookerProfile: {
    select: {
      people: { where: { relation: 'self', deletedAt: null }, select: { firstName: true, lastName: true }, take: 1 },
    },
  },
} satisfies Prisma.BookingSelect

export type CalendarBookingRow = Prisma.BookingGetPayload<{ select: typeof CALENDAR_BOOKING_SELECT }>

export interface CalendarCourt {
  id: string
  name: string
  surface: CourtSurface | null
  surfaceName: string | null
  indoor: boolean
  floodlights: boolean
}

export interface CalendarActivity {
  id: string
  name: string
  sportPreset: SportPreset | null
  /** Shown for its history only: it takes no new booking. */
  archived: boolean
  slotMinutes: number
  minMinutes: number
  maxMinutes: number
  /** The live courts in display order; a day adds the archived ones holding a booking that day. */
  resources: CalendarCourt[]
}

/** What both views are mapped with: the clock, the stamp and the settlement figures of the shown bookings. */
export interface CalendarExtra {
  activity: CalendarActivity
  timezone: string
  now: Date
  today: LocalDate
  stamp: string
  /** The resolver's rows (staff audience) of the shown resources and dates. */
  availability: readonly ResourceDayAvailability[]
  /** The shown bookings (effectively active or no-show), by start. */
  bookings: readonly CalendarBookingRow[]
  /** `SETTLEMENT.settledByBooking`; every shown id is a key. */
  settled: ReadonlyMap<string, number>
  /** The benefit card uses of the shown bookings; a booking without one is not a key. */
  uses: ReadonlyMap<string, BenefitUse>
  /** The closures' reasons by id, read from `catalogue_resource_closure`. */
  closureReasons: ReadonlyMap<string, string>
}

export type CalendarDayExtra = CalendarExtra & { date: LocalDate }
export type CalendarWeekExtra = CalendarExtra & { resource: CalendarCourt; dates: readonly LocalDate[] }

/** The fields of a DTO class as a plain shape: spread into a larger answer (no class instance is spread). */
type Fields<T> = Pick<T, keyof T>

const ATTENTIONS: Record<Attention, CalendarAttentionEnum> = {
  no_show: CalendarAttentionEnum.NO_SHOW,
  closure: CalendarAttentionEnum.CLOSURE,
  outside_hours: CalendarAttentionEnum.OUTSIDE_HOURS,
  verify_benefit: CalendarAttentionEnum.VERIFY_BENEFIT,
  unpaid: CalendarAttentionEnum.UNPAID,
}
const PAYMENT_STATES: Record<PaymentState, PaymentStateEnum> = {
  paid: PaymentStateEnum.PAID,
  partly_paid: PaymentStateEnum.PARTLY_PAID,
  unpaid: PaymentStateEnum.UNPAID,
}
const SOURCES: Record<BookingSource, CalendarBookingSourceEnum> = {
  online: CalendarBookingSourceEnum.ONLINE,
  desk: CalendarBookingSourceEnum.DESK,
}
const ORIGINS: Record<BookingOrigin, CalendarBookingOriginEnum> = {
  native: CalendarBookingOriginEnum.NATIVE,
  imported: CalendarBookingOriginEnum.IMPORTED,
  imported_history: CalendarBookingOriginEnum.IMPORTED_HISTORY,
}
const CLOSURE_REASONS: Record<ClosureReasonKind, CalendarClosureReasonEnum> = {
  repair: CalendarClosureReasonEnum.REPAIR,
  tournament: CalendarClosureReasonEnum.TOURNAMENT,
  other: CalendarClosureReasonEnum.OTHER,
}

const nameOf = (row: CalendarBookingRow): string => {
  const [self] = row.bookerProfile.people
  return self === undefined ? '' : `${self.firstName} ${self.lastName}`
}

/** The local date a booking is drawn on: its start's, or the window's first date when it started before it. */
const drawnDateOf = (row: CalendarBookingRow, dates: readonly LocalDate[], tz: string): LocalDate => {
  const start = localPartsOf(row.startsAt, tz).date
  const [first = start] = dates
  return start < first ? first : start
}

/**
 * The reception calendar's views (design §4.2): minutes of the local day for everything drawn, the grid rows the web
 * sends instants from, and per block the one mark (`attention.ts`) and the settlement figures. Never touches the
 * database.
 */
@Injectable()
export class CalendarMapper {
  mapActivityToDto(activity: CalendarActivity): ReceptionActivityDto {
    return {
      id: activity.id,
      name: activity.name,
      sportPreset: sportPresetToDto(activity.sportPreset),
      archived: activity.archived,
      slotMinutes: activity.slotMinutes,
      minMinutes: activity.minMinutes,
      maxMinutes: activity.maxMinutes,
      deskMinutes: deskMinutes(activity),
      resources: activity.resources.map((court) => this.mapCourtToDto(court)),
    }
  }

  mapDayToDto(extra: CalendarDayExtra): ReceptionDayDto {
    const { activity, date, timezone: tz } = extra
    const rows = extra.availability.filter((row) => row.date === date)
    const bookings = extra.bookings.map((row) => this.mapBookingToDto(row, date, extra))
    const span = spanOf(this.shownOf(rows, bookings, date, tz))
    return {
      activityId: activity.id,
      date,
      state: rows.some((row) => row.open.length > 0) ? CalendarDayStateEnum.OPEN : CalendarDayStateEnum.CLOSED,
      slotMinutes: activity.slotMinutes,
      span,
      nowMinute: date === extra.today ? localPartsOf(extra.now, tz).minute : null,
      serverNow: extra.now,
      stamp: extra.stamp,
      grid: gridOf(date, span, activity.slotMinutes, tz),
      resources: activity.resources.map((court) => {
        const hours = this.mapHoursToDto(
          rows.find((row) => row.resourceId === court.id),
          date,
          extra,
        )
        return { ...this.mapCourtToDto(court), ...hours }
      }),
      bookings,
    }
  }

  mapWeekToDto(extra: CalendarWeekExtra): ReceptionWeekDto {
    const { activity, dates, timezone: tz } = extra
    const rows = extra.availability.filter((row) => row.resourceId === extra.resource.id)
    const bookings: CalendarWeekBookingDto[] = extra.bookings.map((row) => {
      const date = drawnDateOf(row, dates, tz)
      return { ...this.mapBookingToDto(row, date, extra), date }
    })
    const span = spanOf(
      dates.flatMap((date) =>
        this.shownOf(
          rows.filter((row) => row.date === date),
          bookings.filter((booking) => booking.date === date),
          date,
          tz,
        ),
      ),
    )
    return {
      activityId: activity.id,
      resource: this.mapCourtToDto(extra.resource),
      weekStart: dates[0] ?? extra.today,
      todayDate: extra.today,
      slotMinutes: activity.slotMinutes,
      span,
      nowMinute: dates.includes(extra.today) ? localPartsOf(extra.now, tz).minute : null,
      serverNow: extra.now,
      stamp: extra.stamp,
      days: dates.map((date) => {
        const row = rows.find((r) => r.date === date)
        return {
          date,
          state: row !== undefined && row.open.length > 0 ? CalendarDayStateEnum.OPEN : CalendarDayStateEnum.CLOSED,
          ...this.mapHoursToDto(row, date, extra),
          grid: gridOf(date, span, activity.slotMinutes, tz),
        }
      }),
      bookings,
    }
  }

  private mapCourtToDto(court: CalendarCourt): Fields<CalendarCourtDto> {
    return {
      id: court.id,
      name: court.name,
      surface: court.surface === null ? null : SURFACES[court.surface],
      surfaceName: court.surfaceName,
      indoor: court.indoor,
      floodlights: court.floodlights,
    }
  }

  /** A resource's day as minutes; no resolver row (archived since, or outside the query) is a closed day. */
  private mapHoursToDto(
    row: ResourceDayAvailability | undefined,
    date: LocalDate,
    extra: CalendarExtra,
  ): Fields<CalendarHoursDto> {
    const tz = extra.timezone
    const ranges = (ranges: readonly InstantRange[]): CalendarMinuteRangeDto[] =>
      ranges.flatMap((range) => {
        const minutes = minutesOf(range, date, tz)
        return minutes === null ? [] : [minutes]
      })
    return {
      open: ranges(row?.open ?? []),
      closures: (row?.closures ?? []).flatMap((closure) => {
        const minutes = minutesOf(closure, date, tz)
        return minutes === null
          ? []
          : [
              {
                closureId: closure.closureId,
                ...minutes,
                reasonKind: CLOSURE_REASONS[closure.reasonKind],
                reason: extra.closureReasons.get(closure.closureId) ?? '',
              },
            ]
      }),
      bookable: ranges(row?.bookable ?? []),
    }
  }

  private mapBookingToDto(row: CalendarBookingRow, date: LocalDate, extra: CalendarExtra): Fields<CalendarBookingDto> {
    const day: AttentionDay | null =
      extra.availability.find((r) => r.resourceId === row.resourceId && r.date === date) ?? null
    const totalMinor = row.orderLines.reduce((total, line) => total + line.amountMinor, 0)
    const payment = paymentOf(payableMinorOf(row, totalMinor), extra.settled.get(row.id) ?? 0)
    const use = extra.uses.get(row.id)
    const pendingBenefit = use?.cardsUsed === null
    const attention = attentionOf(row, day, payment.outstandingMinor, pendingBenefit, extra.now)
    const minutes = minutesOf(row, date, extra.timezone) ?? { startMinute: 0, endMinute: 0 }
    const effective = effectiveStatus(row, extra.now)
    const status = STATUSES[effective]
    const waiting = pendingBenefit && (effective === 'confirmed_unpaid' || effective === 'confirmed_paid')
    return {
      id: row.id,
      version: row.version,
      resourceId: row.resourceId,
      activityId: row.activityId,
      activityName: row.activityId === extra.activity.id ? null : row.activity.name,
      ...minutes,
      status,
      source: SOURCES[row.source],
      origin: ORIGINS[row.origin],
      customerName: nameOf(row),
      attention: attention === null ? null : ATTENTIONS[attention],
      benefitMark: waiting && row.origin !== BookingOrigin.imported_history ? use.providerMark : null,
      checkedIn: status === BookingStatusEnum.CHECKED_IN,
      holdExpiresAt: row.holdExpiresAt,
      payment: { state: PAYMENT_STATES[payment.state], outstandingMinor: payment.outstandingMinor },
    }
  }

  /** Plan P1: what a day shows, as minutes: every open range of its resources and every shown booking. */
  private shownOf(
    rows: readonly ResourceDayAvailability[],
    bookings: readonly CalendarBookingDto[],
    date: LocalDate,
    tz: string,
  ): MinuteSpan[] {
    const open = rows.flatMap((row) =>
      row.open.flatMap((range) => {
        const minutes = minutesOf(range, date, tz)
        return minutes === null ? [] : [minutes]
      }),
    )
    return [...open, ...bookings.map(({ startMinute, endMinute }) => ({ startMinute, endMinute }))]
  }
}
