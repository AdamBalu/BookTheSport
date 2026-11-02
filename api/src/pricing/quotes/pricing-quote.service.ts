import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { addDays, LocalDate } from '../../catalogue/availability/local-time'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ownProfileId } from '../../customer/own-profile'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { orderFingerprint } from '../engine/order-fingerprint'
import { quote } from '../engine/pricing.engine'
import type { DiscountInput, QuoteOutcome } from '../engine/pricing.types'
import { PricingConfigInput, PricingConfigLoader } from './pricing-config.loader'
import { DeskQuoteDto, DeskQuoteRequestDto, QuoteDto, QuoteRequestDto, UnpricedQuoteDto } from './quotes.dto'
import { OrderQuote, PricedQuote, QuotesMapper } from './quotes.mapper'

// Booking reaches the order fingerprint and the unpriced answer through the quote service (`pricing-public-surface`).
export { orderFingerprint } from '../engine/order-fingerprint'
export { pricedOrUnpriced, UnpricedQuoteDto } from './quotes.dto'

const MINUTE_MS = 60_000

/** What one quote prices (the loader's input, and a code's rule when one applies): the public surface's name for it. */
export interface PricingQuoteInput extends PricingConfigInput {
  /** This court's share of a code (passes design §2.5); the caller has already passed it through the code gate. */
  discount?: DiscountInput | null
}

/** What `quoteOrder` prices: several courts of one activity at one start and length, each with its own add-ons. */
export interface OrderQuoteInput extends Omit<PricingQuoteInput, 'resourceId' | 'addOns'> {
  courts: readonly { resourceId: string; addOns: PricingQuoteInput['addOns'] }[]
}

/** What `priceSlots` prices: the starts per resource of one activity on one local date, for one caller. */
export interface PriceSlotsInput {
  activityId: string
  date: LocalDate
  resources: readonly { id: string; slotStarts: readonly Date[] }[]
  /** null: a guest (the default group alone). */
  customerProfileId: string | null
  /** The length priced from each start; defaults to the activity's slot. */
  minutes?: number
}

/** Per resource, per start (ISO instant): the price in minor units, or null when that time has no price. */
export type SlotPrices = Map<string, Map<string, number | null>>

/** The courts of a desk quote: `courts`, or the single form's court (the DTO sends exactly one form). */
const deskCourtsOf = (body: DeskQuoteRequestDto): OrderQuoteInput['courts'] => {
  if (body.courts) return body.courts
  if (body.resourceId === undefined || body.addOns === undefined)
    throw new Error('A desk quote without courts has a resourceId and addOns (DeskQuoteRequestDto).')
  return [{ resourceId: body.resourceId, addOns: body.addOns }]
}

const invalidStart = () =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_TIME_WINDOW, 'The start must be on a whole minute.')

/** The refusal of an unpriced time, keeping its outcome for `orUnpriced`: a write's 409 as the client reads it. */
class UnpricedTimeException extends AppException {
  constructor(readonly unpriced: Extract<QuoteOutcome, { ok: false }>) {
    super(HttpStatus.CONFLICT, ErrorCodeEnum.PRICE_UNAVAILABLE, 'This time has no price.', [
      unpriced.reason,
      unpriced.date,
      String(unpriced.minute),
    ])
  }
}

/**
 * Prices a booking (pricing design §5, §6): loads one `PricingConfig`, calls the pure `quote()` and refuses an unpriced
 * slot with 409 PRICE_UNAVAILABLE `details [reason, date, minute]`, which a read that only asks turns into its answer
 * (`orUnpriced`). The one entry point for every price: the quote routes here, and customer-booking / reception-calendar
 * through `quote()` (design §6.6), whose `Quote` is the PRC-7 snapshot. Reads only, in the request's tenant transaction;
 * no lock.
 */
@Injectable()
export class PricingQuoteService {
  constructor(
    private readonly txHost: TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>,
    private readonly actors: ActorContextStore,
    private readonly centres: CentreContextStore,
    private readonly loader: PricingConfigLoader,
    private readonly mapper: QuotesMapper,
  ) {}

  /** `POST /pricing/quotes`: the caller's own profile at this centre (none yet: the default group), online add-ons. */
  async quoteOnline(body: QuoteRequestDto): Promise<QuoteDto | UnpricedQuoteDto> {
    const customerProfileId = await this.callerProfileId()
    return this.orUnpriced(async () =>
      this.toDto(await this.quote({ ...this.inputOf(body), customerProfileId, onlineOnly: true })),
    )
  }

  /**
   * `POST /pricing/desk-quotes`: any profile of this centre or a walk-in, every add-on, one court or several at one
   * start and length (reception-calendar G-R12), as the desk create prices them (`quoteOrder`).
   */
  async quoteAtDesk(body: DeskQuoteRequestDto): Promise<DeskQuoteDto | UnpricedQuoteDto> {
    return this.orUnpriced(async () => {
      const order = await this.quoteOrder({
        activityId: body.activityId,
        startsAt: new Date(body.startsAt),
        minutes: body.minutes,
        courts: deskCourtsOf(body),
        customerProfileId: body.customerProfileId,
        onlineOnly: false,
      })
      return this.mapper.mapDeskQuoteToDto(order)
    })
  }

  /**
   * The price of an order of several courts now (reception-calendar G-R12; customer-booking §18.3): one `quote()` per
   * court in display order, the order's total and fingerprint. The desk quote and the desk create both call it, so the
   * fingerprint the dialog shows is the one the create compares. Unpriced → 409 PRICE_UNAVAILABLE; a foreign court 404.
   */
  async quoteOrder(input: OrderQuoteInput, now: Date = new Date()): Promise<OrderQuote> {
    const { courts: requested, ...window } = input
    const ranks = await this.txHost.tx.resource.findMany({
      where: { id: { in: requested.map((court) => court.resourceId) } },
      select: { id: true, sortOrder: true },
    })
    const rank = (id: string) => ranks.find((resource) => resource.id === id)?.sortOrder ?? Number.MAX_SAFE_INTEGER
    const ordered = [...requested].sort(
      (a, b) => rank(a.resourceId) - rank(b.resourceId) || (a.resourceId < b.resourceId ? -1 : 1),
    )
    const courts: OrderQuote['courts'] = []
    for (const court of ordered)
      courts.push({ resourceId: court.resourceId, ...(await this.quote({ ...window, ...court }, now)) })
    const [first] = courts
    if (!first) throw new Error('An order quote has at least one court.')
    const refs = courts.map(({ resourceId, quote: priced }) => ({
      resourceId,
      startsAt: window.startsAt,
      minutes: window.minutes,
      fingerprint: priced.fingerprint,
      totalMinor: priced.totalMinor,
    }))
    return {
      courts,
      totalMinor: refs.reduce((total, court) => total + court.totalMinor, 0),
      fingerprint: orderFingerprint(first.quote.currency, refs),
    }
  }

  /** The price of `input` now; unpriced → 409 PRICE_UNAVAILABLE. */
  async quote(input: PricingQuoteInput, now: Date = new Date()): Promise<PricedQuote> {
    if (input.startsAt.getTime() % MINUTE_MS !== 0) throw invalidStart()
    const { config, memberships, groupNames } = await this.loader.load(input)
    const outcome = quote(
      { ...config, discounts: input.discount ? [input.discount] : [] },
      {
        startsAt: input.startsAt,
        minutes: input.minutes,
        addOns: input.addOns,
        customer: { memberships },
        bookingKind: 'single',
      },
      now,
    )
    if (!outcome.ok) throw new UnpricedTimeException(outcome)
    return { quote: outcome.quote, groupNames }
  }

  /**
   * Runs a read that only asks for a price: a time without one is its answer, not an error, and logs nothing. Every other
   * refusal passes through. What writes must not call: they refuse that time.
   */
  async orUnpriced<T>(read: () => Promise<T>): Promise<T | UnpricedQuoteDto> {
    try {
      return await read()
    } catch (error) {
      if (error instanceof UnpricedTimeException) return this.mapper.mapUnpricedToDto(error.unpriced)
      throw error
    }
  }

  /**
   * Customer-booking design §5.1: the price of each start (court time plus matching surcharges, no add-ons) for the
   * caller's groups, from one config load per call (lists, groups, memberships and holidays once, resource attributes
   * per resource) and one `quote()` per start. An unpriced start is null, never a 409: the picker shows "Bez ceny".
   */
  async priceSlots(input: PriceSlotsInput, now: Date = new Date()): Promise<SlotPrices> {
    const prices: SlotPrices = new Map(
      input.resources.map((resource) => [resource.id, new Map<string, number | null>()]),
    )
    if (input.resources.every((resource) => resource.slotStarts.length === 0)) return prices
    const { configs, memberships } = await this.loader.loadForResources({
      activityId: input.activityId,
      resourceIds: input.resources.map((resource) => resource.id),
      first: input.date,
      // A start late in the day may run into the next one: its lists and holidays count too.
      last: addDays(input.date, 1),
      customerProfileId: input.customerProfileId,
    })
    for (const resource of input.resources) {
      const config = configs.get(resource.id)
      if (!config) throw new Error(`Resource ${resource.id} of the slot prices was not found.`)
      const minutes = input.minutes ?? config.activity.slotMinutes
      const byStart = prices.get(resource.id) ?? new Map<string, number | null>()
      for (const startsAt of resource.slotStarts) {
        const request = { startsAt, minutes, addOns: [], customer: { memberships }, bookingKind: 'single' } as const
        const outcome = quote(config, request, now)
        byStart.set(startsAt.toISOString(), outcome.ok ? outcome.quote.totalMinor : null)
      }
    }
    return prices
  }

  private inputOf(body: QuoteRequestDto): Omit<PricingQuoteInput, 'customerProfileId' | 'onlineOnly'> {
    return {
      activityId: body.activityId,
      resourceId: body.resourceId,
      startsAt: new Date(body.startsAt),
      minutes: body.minutes,
      addOns: body.addOns.map(({ addOnId, quantity }) => ({ addOnId, quantity })),
    }
  }

  private toDto({ quote: priced, groupNames }: PricedQuote): QuoteDto {
    return this.mapper.mapQuoteToDto(priced, { groupNames })
  }

  /** The caller's profile at the request's centre (`ownProfileId`, shared with the booking reads). */
  private async callerProfileId(): Promise<string | null> {
    const centre = this.centres.get()
    if (!centre) throw new Error('A quote needs a resolved centre (CentreScope required).')
    return ownProfileId(this.txHost.tx, { subject: this.actors.get().subject, centreId: centre.id })
  }
}
