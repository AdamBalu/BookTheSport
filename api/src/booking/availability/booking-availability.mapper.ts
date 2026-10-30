import { Injectable } from '@nestjs/common'

import { BookingPickMode, BookingWatch, CourtSurface, WatchPart } from '../../../generated/prisma'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { CurrencyEnum } from '../../centre/centre-context.enum'
import type { Currency, Quote } from '../../pricing/engine/pricing.types'
import { linesFromQuote } from '../../sales/orders/orders.service'
import { BookingBlock, BookingBlockReasonEnum } from '../bookings/eligibility.service'
import { PayLaterReasonEnum } from '../bookings/pay-later'
import { NearestStart } from './alternatives'
import {
  AlternativesDto,
  BookingActivityDto,
  BookingDayDto,
  BookingDaysDto,
  BookingPriceDto,
  BookingSlotsDto,
  DayMeDto,
  WatchDto,
} from './booking-availability.dto'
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
import { DayState, FreeTimeDay, runsOf, slotAt, SlotKind } from './free-time'
import { ChipState, GRID_COLUMNS, GridChip } from './slot-grid'

const CURRENCIES: Record<Currency, CurrencyEnum> = { CZK: CurrencyEnum.CZK, EUR: CurrencyEnum.EUR }
const LINE_KINDS = {
  court_time: BookingLineKindEnum.COURT_TIME,
  surcharge: BookingLineKindEnum.SURCHARGE,
  add_on: BookingLineKindEnum.ADD_ON,
} as const satisfies Record<Quote['lines'][number]['kind'], BookingLineKindEnum>
/** A price check names no booking: the order lines' booking id is not part of the answer. */
const NO_BOOKING = ''

const SURFACES: Record<CourtSurface, BookingSurfaceEnum> = {
  [CourtSurface.clay]: BookingSurfaceEnum.CLAY,
  [CourtSurface.carpet]: BookingSurfaceEnum.CARPET,
  [CourtSurface.concrete]: BookingSurfaceEnum.CONCRETE,
  [CourtSurface.hard]: BookingSurfaceEnum.HARD,
  [CourtSurface.artificial_grass]: BookingSurfaceEnum.ARTIFICIAL_GRASS,
  [CourtSurface.wood]: BookingSurfaceEnum.WOOD,
  [CourtSurface.sand]: BookingSurfaceEnum.SAND,
  [CourtSurface.other]: BookingSurfaceEnum.OTHER,
}
const PICK_MODES: Record<BookingPickMode, PickModeEnum> = {
  [BookingPickMode.calendar]: PickModeEnum.CALENDAR,
  [BookingPickMode.time_slots]: PickModeEnum.TIME_SLOTS,
}
const WATCH_PARTS: Record<WatchPart, WatchPartEnum> = {
  [WatchPart.all_day]: WatchPartEnum.ALL_DAY,
  [WatchPart.afternoon]: WatchPartEnum.AFTERNOON,
  [WatchPart.evening]: WatchPartEnum.EVENING,
}
const DAY_STATES: Record<DayState, DayStateEnum> = {
  free: DayStateEnum.FREE,
  sold_out: DayStateEnum.SOLD_OUT,
  closed: DayStateEnum.CLOSED,
  past: DayStateEnum.PAST,
  beyond_horizon: DayStateEnum.BEYOND_HORIZON,
}
const RUN_KINDS: Record<SlotKind, RunKindEnum> = {
  free: RunKindEnum.FREE,
  booked: RunKindEnum.BOOKED,
  past: RunKindEnum.PAST,
  closed: RunKindEnum.CLOSED,
}
const CHIP_STATES: Record<ChipState, ChipStateEnum> = {
  free: ChipStateEnum.FREE,
  taken: ChipStateEnum.TAKEN,
  none: ChipStateEnum.NONE,
}

/** A live court of the activity, in display order. */
export interface BookingResource {
  id: string
  name: string
  surface: CourtSurface | null
  indoor: boolean
  floodlights: boolean
}

/** A live activity with its live courts (display order). */
export interface BookingActivity {
  id: string
  name: string
  slotMinutes: number
  offeredMinutes: number[]
  horizonDays: number
  defaultPickMode: BookingPickMode
  calendarModeEnabled: boolean
  timeSlotsModeEnabled: boolean
  resources: BookingResource[]
}

export interface DayCount {
  state: DayState
  freeCount: number
}

/** The sold-out day's alternatives, resolved: nearest starts with their prices, other activities with space. */
export interface ResolvedAlternatives {
  nearest: (NearestStart & { minutes: number; priceMinor: number | null })[]
  otherActivities: { activityId: string; name: string; freeCount: number; firstStartMinutes: number[] }[]
}

/** The caller's part of a day answer: null for guests and callers without a profile here. */
export type DayMe = { watch: BookingWatch | null; blocked: BookingBlock | null } | null

export interface DayExtra {
  activity: BookingActivity
  state: DayState
  nowMinute: number | null
  /** Per resource, per free slot start (ISO): the one-slot price. */
  prices: ReadonlyMap<string, ReadonlyMap<string, number | null>>
  alternatives: ResolvedAlternatives | null
  me: DayMe
}

export type SlotsExtra = Omit<DayExtra, 'nowMinute' | 'prices'> & { minutes: number; rows: GridChip[][] }

/** Customer-booking design §4: the picker's answers. Never touches the database. */
@Injectable()
export class BookingAvailabilityMapper {
  mapActivityToDto(activity: BookingActivity, extra: { defaultMinutes: number; today: DayCount }): BookingActivityDto {
    const surfaces = [...new Set(activity.resources.flatMap((r) => (r.surface === null ? [] : [r.surface])))]
    return {
      id: activity.id,
      name: activity.name,
      slotMinutes: activity.slotMinutes,
      offeredMinutes: [...activity.offeredMinutes],
      defaultMinutes: extra.defaultMinutes,
      defaultPickMode: PICK_MODES[activity.defaultPickMode],
      calendarModeEnabled: activity.calendarModeEnabled,
      timeSlotsModeEnabled: activity.timeSlotsModeEnabled,
      horizonDays: activity.horizonDays,
      resourceCount: activity.resources.length,
      surfaces: surfaces.map((surface) => SURFACES[surface]),
      today: { state: DAY_STATES[extra.today.state], freeCount: extra.today.freeCount },
    }
  }

  mapDaysToDto(activityId: string, extra: { minutes: number; days: (DayCount & { date: string })[] }): BookingDaysDto {
    return {
      activityId,
      minutes: extra.minutes,
      days: extra.days.map((day) => ({ date: day.date, state: DAY_STATES[day.state], freeCount: day.freeCount })),
    }
  }

  mapDayToDto(day: FreeTimeDay, extra: DayExtra): BookingDayDto {
    const span = day.span
    return {
      activityId: extra.activity.id,
      date: day.date,
      state: DAY_STATES[extra.state],
      slotMinutes: day.slotMinutes,
      span:
        span === null
          ? null
          : { startMinute: slotAt(day, span.first).startMinute, endMinute: slotAt(day, span.last).endMinute },
      nowMinute: extra.nowMinute,
      resources: day.resources.map((resourceDay) => {
        const resource = this.resourceOf(extra.activity, resourceDay.resourceId)
        const prices = extra.prices.get(resource.id)
        return {
          id: resource.id,
          name: resource.name,
          surface: resource.surface === null ? null : SURFACES[resource.surface],
          indoor: resource.indoor,
          floodlights: resource.floodlights,
          runs: runsOf(day, resourceDay).map((run) => ({
            kind: RUN_KINDS[run.kind],
            startMinute: run.startMinute,
            endMinute: run.endMinute,
          })),
          freeSlots: day.slots.flatMap((slot, i) =>
            resourceDay.kinds[i] === 'free'
              ? [
                  {
                    startMinute: slot.startMinute,
                    startsAt: slot.startsAt,
                    priceMinor: prices?.get(slot.startsAt.toISOString()) ?? null,
                  },
                ]
              : [],
          ),
        }
      }),
      alternatives: this.mapAlternativesToDto(extra.activity, extra.alternatives),
      me: this.mapMeToDto(extra.me),
    }
  }

  mapSlotsToDto(day: FreeTimeDay, extra: SlotsExtra): BookingSlotsDto {
    return {
      activityId: extra.activity.id,
      date: day.date,
      minutes: extra.minutes,
      state: DAY_STATES[extra.state],
      columns: GRID_COLUMNS,
      rows: extra.rows.map((chips) => ({
        chips: chips.map((chip) => ({
          startMinute: chip.startMinute,
          endMinute: chip.endMinute,
          state: CHIP_STATES[chip.state],
          startsAt: chip.startsAt,
          resourceIds: chip.resourceIds,
        })),
      })),
      resources: day.resources.map(({ resourceId }) => {
        const resource = this.resourceOf(extra.activity, resourceId)
        return {
          id: resource.id,
          name: resource.name,
          surface: resource.surface === null ? null : SURFACES[resource.surface],
          indoor: resource.indoor,
        }
      }),
      alternatives: this.mapAlternativesToDto(extra.activity, extra.alternatives),
      me: this.mapMeToDto(extra.me),
    }
  }

  /**
   * A quote as the customer sees it: one line per quote line with the quantity an order line will carry (pricing
   * design §6.4, `linesFromQuote`), court time with its window. `checkout` null for a caller without a profile here.
   */
  mapPriceToDto(
    quote: Quote,
    extra: { checkout: { payLaterReason: PayLaterReasonEnum | null } | null },
  ): BookingPriceDto {
    const orderLines = linesFromQuote(quote, NO_BOOKING)
    return {
      currency: CURRENCIES[quote.currency],
      totalMinor: quote.totalMinor,
      lines: quote.lines.map((line, i) => ({
        kind: LINE_KINDS[line.kind],
        label: line.kind === 'court_time' ? null : line.name,
        addOnId: line.kind === 'add_on' ? line.addOnId : null,
        quantity: orderLines[i]?.quantity ?? 0,
        unitPriceMinor: line.unitPriceMinor,
        amountMinor: line.amountMinor,
        vatRateBp: line.vatRateBp,
        startsAt: line.kind === 'court_time' ? line.startsAt : null,
        endsAt: line.kind === 'court_time' ? line.endsAt : null,
      })),
      vat: quote.vat.map(({ rateBp, grossMinor, vatMinor }) => ({ rateBp, grossMinor, vatMinor })),
      fingerprint: quote.fingerprint,
      checkout:
        extra.checkout === null
          ? null
          : {
              remainderMethods: extra.checkout.payLaterReason === null ? [] : [RemainderMethodEnum.PAY_LATER],
              payLaterReason: extra.checkout.payLaterReason,
            },
    }
  }

  private mapAlternativesToDto(
    activity: BookingActivity,
    alternatives: ResolvedAlternatives | null,
  ): AlternativesDto | null {
    if (alternatives === null) return null
    return {
      nearest: alternatives.nearest.map((start) => ({
        date: start.date,
        startMinute: start.startMinute,
        startsAt: start.startsAt,
        minutes: start.minutes,
        resourceId: start.resourceId,
        resourceName: this.resourceOf(activity, start.resourceId).name,
        priceMinor: start.priceMinor,
      })),
      otherActivities: alternatives.otherActivities.map((other) => ({ ...other })),
    }
  }

  private mapMeToDto(me: DayMe): DayMeDto | null {
    if (me === null) return null
    const { blocked } = me
    return {
      watch: me.watch === null ? null : this.mapWatchToDto(me.watch),
      blocked:
        blocked === null
          ? null
          : blocked.reason === BookingBlockReasonEnum.DEBT
            ? { reason: blocked.reason, owedMinor: blocked.owedMinor, strikes: null, depositMinor: null }
            : { reason: blocked.reason, owedMinor: null, strikes: blocked.strikes, depositMinor: blocked.depositMinor },
    }
  }

  mapWatchToDto(watch: BookingWatch): WatchDto {
    return {
      id: watch.id,
      activityId: watch.activityId,
      date: toLocalDate(watch.date),
      part: WATCH_PARTS[watch.part],
      notifiedAt: watch.notifiedAt,
    }
  }

  private resourceOf(activity: BookingActivity, resourceId: string): BookingResource {
    const resource = activity.resources.find((r) => r.id === resourceId)
    if (!resource) throw new Error(`Resource ${resourceId} is not a live court of activity ${activity.id}.`)
    return resource
  }
}
