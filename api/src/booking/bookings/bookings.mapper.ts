import { Injectable } from '@nestjs/common'

import { ChargeUnit, CourtSurface, Prisma } from '../../../generated/prisma'
import { localPartsOf } from '../../catalogue/availability/local-time'
import type { Quote } from '../../pricing/engine/pricing.types'
import { BookingSurfaceEnum } from '../availability/booking-availability.enum'
import { BookingAvailabilityMapper, CourtQuote } from '../availability/booking-availability.mapper'
import { BookingResourceRefDto, BookingSpanDto, BookingWhenDto, HeldOrderDto, PendingPaymentDto } from './bookings.dto'
import { BookingChargeUnitEnum, BookingStatusEnum } from './bookings.enum'
import { CheckoutOptions } from './checkout.service'

const DAY_MINUTES = 1440
const MINUTE_MS = 60_000

/** What every booking answer shows of where it lies: the activity, the court and the window. */
export const BOOKING_WHEN_SELECT = {
  id: true,
  startsAt: true,
  endsAt: true,
  activity: { select: { id: true, name: true } },
  resource: { select: { id: true, name: true, surface: true, surfaceName: true, indoor: true } },
} satisfies Prisma.BookingSelect

/** `BookingWhenDto`'s fields as a plain object: what the answers spread into their own DTOs. */
export type BookingWhen = Pick<BookingWhenDto, keyof BookingWhenDto>
type BookingSpan = Pick<BookingSpanDto, keyof BookingSpanDto>

export type BookingWhenRow = Prisma.BookingGetPayload<{ select: typeof BOOKING_WHEN_SELECT }>

export const SURFACES: Record<CourtSurface, BookingSurfaceEnum> = {
  clay: BookingSurfaceEnum.CLAY,
  carpet: BookingSurfaceEnum.CARPET,
  concrete: BookingSurfaceEnum.CONCRETE,
  hard: BookingSurfaceEnum.HARD,
  artificial_grass: BookingSurfaceEnum.ARTIFICIAL_GRASS,
  wood: BookingSurfaceEnum.WOOD,
  sand: BookingSurfaceEnum.SAND,
  other: BookingSurfaceEnum.OTHER,
}
const CHARGE_UNITS: Record<ChargeUnit, BookingChargeUnitEnum> = {
  per_booking: BookingChargeUnitEnum.PER_BOOKING,
  per_hour: BookingChargeUnitEnum.PER_HOUR,
}

export interface HeldExtra {
  timezone: string
  holdExpiresAt: Date
  /** One quote per booking, in the bookings' (display) order. */
  quotes: readonly Quote[]
  checkout: CheckoutOptions
  addOns: readonly { id: string; name: string; unit: ChargeUnit; priceMinor: number }[]
  /** The centre's terms version when the caller must accept it at confirmation; null otherwise. */
  termsVersion: number | null
  serverNow: Date
  pendingPayment: PendingPaymentDto | null
}

@Injectable()
export class BookingsMapper {
  constructor(private readonly availability: BookingAvailabilityMapper) {}

  /**
   * A booking's place in the centre's calendar (ADR-0037): the local date of its start and the minutes of that day,
   * the end read on the same day (1440 at midnight); shared by every booking answer.
   */
  mapBookingWhen(row: BookingWhenRow, timezone: string): BookingWhen {
    return { id: row.id, ...this.mapSpan(row, timezone), resource: this.mapResource(row.resource) }
  }

  /**
   * `POST /bookings`, `GET /bookings/orders/:orderId` (design §18.3): one span (every booking of an order shares it),
   * the courts in display order, the order quote without add-ons.
   */
  mapHeldOrderToDto(orderId: string, rows: readonly BookingWhenRow[], extra: HeldExtra): HeldOrderDto {
    const [first] = rows
    if (!first) throw new Error(`Order ${orderId} has no booking.`)
    const quotes: CourtQuote[] = rows.map((row, i) => {
      const quote = extra.quotes[i]
      if (!quote) throw new Error(`Booking ${row.id} has no quote.`)
      return {
        resourceId: row.resource.id,
        startsAt: row.startsAt,
        minutes: Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / MINUTE_MS),
        quote,
      }
    })
    return {
      orderId,
      status: BookingStatusEnum.HELD,
      ...this.mapSpan(first, extra.timezone),
      bookings: rows.map((row) => this.mapBookingWhen(row, extra.timezone)),
      holdExpiresAt: extra.holdExpiresAt,
      serverNow: extra.serverNow,
      price: this.availability.mapPriceToDto(quotes, {
        checkout: extra.checkout,
        benefit: null,
        discount: null,
        tenders: null,
      }),
      addOns: extra.addOns.map((addOn) => ({
        addOnId: addOn.id,
        name: addOn.name,
        unit: CHARGE_UNITS[addOn.unit],
        priceMinor: addOn.priceMinor,
      })),
      termsConsent: extra.termsVersion === null ? null : { version: extra.termsVersion },
      pendingPayment: extra.pendingPayment,
    }
  }

  private mapResource(resource: BookingWhenRow['resource']): BookingResourceRefDto {
    return {
      id: resource.id,
      name: resource.name,
      surface: resource.surface === null ? null : SURFACES[resource.surface],
      surfaceName: resource.surfaceName,
      indoor: resource.indoor,
    }
  }

  private mapSpan(row: Omit<BookingWhenRow, 'id' | 'resource'>, timezone: string): BookingSpan {
    const start = localPartsOf(row.startsAt, timezone)
    const end = localPartsOf(row.endsAt, timezone)
    return {
      activity: { id: row.activity.id, name: row.activity.name },
      date: start.date,
      startMinute: start.minute,
      endMinute: end.date === start.date ? end.minute : end.minute + DAY_MINUTES,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      minutes: Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / MINUTE_MS),
    }
  }
}
