import { Injectable } from '@nestjs/common'

import { BookingPickMode, BookingWatch, CourtSurface, SportPreset, WatchPart } from '../../../generated/prisma'
import { OrderCoverage } from '../../benefit-cards/uses/benefit-card-uses.service'
import { toLocalDate } from '../../catalogue/availability/local-time'
import { sportPresetToDto } from '../../catalogue/presets/sport-presets'
import { CurrencyEnum } from '../../centre/centre-context.enum'
import type { Currency, Quote } from '../../pricing/engine/pricing.types'
import { orderFingerprint } from '../../pricing/quotes/pricing-quote.service'
import type { PassOffer } from '../../products/tenders/products-tenders.service'
import { linesFromQuote } from '../../sales/orders/orders.service'
import { CheckoutOptions } from '../bookings/checkout.service'
import type { CheckoutTenders, CheckoutVoucher } from '../bookings/checkout-tenders.service'
import { BookingBlock, BookingBlockReasonEnum } from '../bookings/eligibility.service'
import { TOP_UP_RULE_MODES } from '../rules/booking-rules.mapper'
import { NearestStart } from './alternatives'
import {
  AlternativesDto,
  BookingActivityDto,
  BookingBenefitPriceDto,
  BookingBlockDto,
  BookingDayDto,
  BookingDaysDto,
  BookingLineDto,
  BookingPriceDto,
  BookingSlotsDto,
  BookingVoucherPriceDto,
  CheckoutPassDto,
  DayMeDto,
  WatchDto,
} from './booking-availability.dto'
import {
  BookingLineKindEnum,
  BookingSurfaceEnum,
  ChipStateEnum,
  DayStateEnum,
  PickModeEnum,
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
  discount: BookingLineKindEnum.DISCOUNT,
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
  surfaceName: string | null
  indoor: boolean
  floodlights: boolean
  seasonStartMmdd: number | null
  seasonEndMmdd: number | null
}

/** A live activity with its live courts (display order). */
export interface BookingActivity {
  id: string
  name: string
  sportPreset: SportPreset | null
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
  /** The caller's court limit on the date (design §18.2). */
  courtLimit: number
}

/** One court's quote of a price check or an order, in display order. */
export interface CourtQuote {
  resourceId: string
  /** The court's own window (owner 2026-10-30). */
  startsAt: Date
  minutes: number
  quote: Quote
}

export type SlotsExtra = Omit<DayExtra, 'nowMinute' | 'prices'> & { minutes: number; rows: GridChip[][] }

/** Customer-booking design §4: the picker's answers. Never touches the database. */
@Injectable()
export class BookingAvailabilityMapper {
  mapActivityToDto(
    activity: BookingActivity,
    extra: { defaultMinutes: number; horizonDays: number; today: DayCount; resourceCount: number },
  ): BookingActivityDto {
    const surfaces = [...new Set(activity.resources.flatMap((r) => (r.surface === null ? [] : [r.surface])))]
    return {
      id: activity.id,
      name: activity.name,
      sportPreset: sportPresetToDto(activity.sportPreset),
      slotMinutes: activity.slotMinutes,
      offeredMinutes: [...activity.offeredMinutes],
      defaultMinutes: extra.defaultMinutes,
      defaultPickMode: PICK_MODES[activity.defaultPickMode],
      calendarModeEnabled: activity.calendarModeEnabled,
      timeSlotsModeEnabled: activity.timeSlotsModeEnabled,
      horizonDays: extra.horizonDays,
      resourceCount: extra.resourceCount,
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
          surfaceName: resource.surfaceName,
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
      courtLimit: extra.courtLimit,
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
          surfaceName: resource.surfaceName,
          indoor: resource.indoor,
        }
      }),
      alternatives: this.mapAlternativesToDto(extra.activity, extra.alternatives),
      me: this.mapMeToDto(extra.me),
      courtLimit: extra.courtLimit,
    }
  }

  /**
   * The quotes of a selection's courts (display order) as the customer sees them (design §18.3): per court its lines
   * with the quantity an order line will carry (pricing design §6.4, `linesFromQuote`), court time with its window;
   * the order's total, lines, VAT per rate and fingerprint (`order-fingerprint.ts`). `checkout` null for a caller
   * without a profile here.
   */
  mapPriceToDto(
    courts: readonly CourtQuote[],
    extra: {
      checkout: CheckoutOptions | null
      benefit: OrderCoverage | null
      /** A code was applied: its label; what it took off comes from the quotes' lines. */
      discount: { label: string | null } | null
      /** Steps 2 and 3 of the tender order; null when no one asked. */
      tenders: CheckoutTenders | null
    },
  ): BookingPriceDto {
    const [first] = courts
    if (!first) throw new Error('A price has at least one court.')
    const perCourt = courts.map(({ resourceId, quote }) => ({
      resourceId,
      totalMinor: quote.totalMinor,
      fingerprint: quote.fingerprint,
      lines: this.mapQuoteLines(resourceId, quote),
    }))
    const refs = courts.map(({ resourceId, startsAt, minutes, quote }) => ({
      resourceId,
      startsAt,
      minutes,
      fingerprint: quote.fingerprint,
      totalMinor: quote.totalMinor,
    }))
    const vat = new Map<number, { rateBp: number; grossMinor: number; vatMinor: number }>()
    for (const { quote } of courts)
      for (const { rateBp, grossMinor, vatMinor } of quote.vat) {
        const sum = vat.get(rateBp) ?? { rateBp, grossMinor: 0, vatMinor: 0 }
        vat.set(rateBp, { rateBp, grossMinor: sum.grossMinor + grossMinor, vatMinor: sum.vatMinor + vatMinor })
      }
    const totalMinor = perCourt.reduce((total, court) => total + court.totalMinor, 0)
    const discountedMinor = courts
      .flatMap(({ quote }) => quote.lines)
      .reduce((total, line) => (line.kind === 'discount' ? total - line.amountMinor : total), 0)
    return {
      currency: CURRENCIES[first.quote.currency],
      totalMinor,
      lines: perCourt.flatMap((court) => court.lines),
      vat: [...vat.values()],
      fingerprint: orderFingerprint(first.quote.currency, refs),
      courts: perCourt,
      checkout:
        extra.checkout === null
          ? null
          : {
              remainderMethods: [...extra.checkout.remainderMethods],
              payLaterReason: extra.checkout.payLaterReason,
              benefitOffers: extra.checkout.benefitOffers.map((offer) => ({ ...offer })),
              passOffers: extra.checkout.passOffers.map((offer) => this.mapPassOfferToDto(offer)),
              voucherAccepted: extra.checkout.voucherAccepted,
              credit:
                extra.checkout.credit === null
                  ? null
                  : {
                      ...extra.checkout.credit,
                      remainderMethodsWithoutCredit: [...extra.checkout.credit.remainderMethodsWithoutCredit],
                    },
            },
      benefit: extra.benefit === null ? null : this.mapBenefitToDto(extra.benefit),
      discount: extra.discount === null ? null : { label: extra.discount.label, amountMinor: discountedMinor },
      pass: extra.tenders?.pass ? this.mapPassOfferToDto(extra.tenders.pass) : null,
      voucher: extra.tenders?.voucher ? this.mapVoucherToDto(extra.tenders.voucher) : null,
      remainderMinor: extra.tenders?.remainderMinor ?? extra.benefit?.remainderMinor ?? totalMinor,
    }
  }

  private mapPassOfferToDto(offer: PassOffer): CheckoutPassDto {
    return {
      passId: offer.passId,
      name: offer.name,
      validUntil: offer.validUntil,
      usesGranted: offer.usesGranted,
      remaining: offer.remaining,
      reservedUses: offer.reservedUses,
      usesNeeded: offer.usesNeeded,
      coveredMinor: offer.coveredMinor,
      remainderMinor: offer.remainderMinor,
      courts: offer.courts.map(({ key, uses, coveredMinor }) => ({ resourceId: key, uses, coveredMinor })),
    }
  }

  private mapVoucherToDto(voucher: CheckoutVoucher): BookingVoucherPriceDto {
    return {
      last4: voucher.last4,
      availableMinor: voucher.availableMinor,
      reservedMinor: voucher.reservedMinor,
      amountMinor: voucher.amountMinor,
      remainingAfterMinor: voucher.remainingAfterMinor,
    }
  }

  private mapQuoteLines(resourceId: string, quote: Quote): BookingLineDto[] {
    const orderLines = linesFromQuote(quote, NO_BOOKING)
    return quote.lines.map((line, i) => ({
      kind: LINE_KINDS[line.kind],
      label: line.kind === 'court_time' ? null : line.name,
      addOnId: line.kind === 'add_on' ? line.addOnId : null,
      resourceId,
      quantity: orderLines[i]?.quantity ?? 0,
      unitPriceMinor: line.unitPriceMinor,
      amountMinor: line.amountMinor,
      vatRateBp: line.vatRateBp,
      startsAt: line.kind === 'court_time' ? line.startsAt : null,
      endsAt: line.kind === 'court_time' ? line.endsAt : null,
    }))
  }

  private mapBenefitToDto(benefit: OrderCoverage): BookingBenefitPriceDto {
    return {
      providerId: benefit.providerId,
      providerName: benefit.providerName,
      minutesPerCard: benefit.minutesPerCard,
      maxCards: benefit.maxCards,
      cards: benefit.cards,
      coveredMinor: benefit.coveredMinor,
      remainderMinor: benefit.remainderMinor,
      courts: benefit.courts.map(({ resourceId, cards, coveredMinutes, coveredMinor, remainderMinor }) => ({
        resourceId,
        cards,
        coveredMinutes,
        coveredMinor,
        remainderMinor,
      })),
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
      blocked: blocked === null ? null : this.mapBookingBlockToDto(blocked),
    }
  }

  /** The block's own figures; the staff block has none (its reason is staff-internal, CUS-7). */
  private mapBookingBlockToDto(blocked: BookingBlock): BookingBlockDto {
    const none = {
      owedMinor: null,
      strikes: null,
      depositMinor: null,
      topUpMode: null,
      requiredMinor: null,
      missingMinor: null,
    }
    switch (blocked.reason) {
      case BookingBlockReasonEnum.STAFF_BLOCK:
        return { reason: blocked.reason, ...none }
      case BookingBlockReasonEnum.DEBT:
        return { reason: blocked.reason, ...none, owedMinor: blocked.owedMinor }
      case BookingBlockReasonEnum.LIMIT:
        return { reason: blocked.reason, ...none, strikes: blocked.strikes, depositMinor: blocked.depositMinor }
      case BookingBlockReasonEnum.TOP_UP: {
        const { rule, missingMinor } = blocked.standing
        return {
          reason: blocked.reason,
          ...none,
          topUpMode: TOP_UP_RULE_MODES[rule.mode],
          requiredMinor: rule.amountMinor,
          missingMinor,
        }
      }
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
