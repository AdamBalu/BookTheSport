import { HttpStatus, Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ActorContextStore } from '../../auth/authorization/actor-context.store'
import { ErrorCodeEnum } from '../../common/dto/error.dto'
import { AppException } from '../../common/exceptions/app.exception'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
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
    private readonly loader: PricingConfigLoader,
    private readonly mapper: QuotesMapper,
  ) {}

  /** `POST /pricing/quotes`: the caller's own profile at this centre (none yet: the default group), online add-ons. */
  async quoteOnline(body: QuoteRequestDto): Promise<QuoteDto> {
    const customerProfileId = await this.ownProfileId()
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

  /** The caller's profile at the request's centre, found as `MeService` does (RLS keeps it to this centre). */
  private async ownProfileId(): Promise<string | null> {
    const tx = this.txHost.tx
    const account = await tx.userAccount.findUnique({
      where: { keycloakSubject: this.actors.get().subject },
      select: { id: true },
    })
    if (!account) return null
    const profile = await tx.customerProfile.findFirst({ where: { userAccountId: account.id }, select: { id: true } })
    return profile?.id ?? null
  }
}
