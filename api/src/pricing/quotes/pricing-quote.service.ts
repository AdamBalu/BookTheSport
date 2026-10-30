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
import { quote } from '../engine/pricing.engine'
import type { Quote } from '../engine/pricing.types'
import { PricingConfigInput, PricingConfigLoader } from './pricing-config.loader'
import { DeskQuoteRequestDto, QuoteDto, QuoteRequestDto } from './quotes.dto'
import { QuotesMapper } from './quotes.mapper'

const MINUTE_MS = 60_000

/** What one quote prices (the loader's input): the public surface's name for it. */
export type PricingQuoteInput = PricingConfigInput

/** A quote and the names of the groups it may name (the answer's `appliedGroups`). */
export interface PricedQuote {
  quote: Quote
  groupNames: ReadonlyMap<string, string>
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

const invalidStart = () =>
  new AppException(HttpStatus.BAD_REQUEST, ErrorCodeEnum.INVALID_TIME_WINDOW, 'The start must be on a whole minute.')

/**
 * Prices a booking (pricing design §5, §6): loads one `PricingConfig`, calls the pure `quote()` and answers an unpriced
 * slot with 409 PRICE_UNAVAILABLE `details [reason, date, minute]`. The one entry point for every price: the quote
 * routes here, and customer-booking / reception-calendar through `quote()` (design §6.6), whose `Quote` is the PRC-7
 * snapshot. Reads only, in the request's tenant transaction; no lock.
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
  async quoteOnline(body: QuoteRequestDto): Promise<QuoteDto> {
    const customerProfileId = await this.callerProfileId()
    return this.toDto(await this.quote({ ...this.inputOf(body), customerProfileId, onlineOnly: true }))
  }

  /** `POST /pricing/desk-quotes`: any profile of this centre or a walk-in, every add-on. */
  async quoteAtDesk(body: DeskQuoteRequestDto): Promise<QuoteDto> {
    const input = { ...this.inputOf(body), customerProfileId: body.customerProfileId, onlineOnly: false }
    return this.toDto(await this.quote(input))
  }

  /** The price of `input` now; unpriced → 409 PRICE_UNAVAILABLE. */
  async quote(input: PricingQuoteInput, now: Date = new Date()): Promise<PricedQuote> {
    if (input.startsAt.getTime() % MINUTE_MS !== 0) throw invalidStart()
    const { config, memberships, groupNames } = await this.loader.load(input)
    const outcome = quote(
      config,
      {
        startsAt: input.startsAt,
        minutes: input.minutes,
        addOns: input.addOns,
        customer: { memberships },
        bookingKind: 'single',
      },
      now,
    )
    if (!outcome.ok)
      throw new AppException(HttpStatus.CONFLICT, ErrorCodeEnum.PRICE_UNAVAILABLE, 'This time has no price.', [
        outcome.reason,
        outcome.date,
        String(outcome.minute),
      ])
    return { quote: outcome.quote, groupNames }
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
