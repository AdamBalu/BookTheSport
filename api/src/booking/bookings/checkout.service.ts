import { Injectable } from '@nestjs/common'

import { Currency, PaymentMethod } from '../../../generated/prisma'
import { maxCards } from '../../benefit-cards/coverage/card-coverage'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { LocalDate } from '../../catalogue/availability/local-time'
import { CompanyService } from '../../centre/company/company.service'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { RemainderMethodEnum } from '../availability/booking-availability.enum'
import { effectiveCourtLimit } from './court-limit'
import { payLaterReason, PayLaterReasonEnum, validMembershipsOn } from './pay-later'

/** A scheme the caller can use on the priced courts (benefit-cards design §2.4). */
interface CheckoutBenefitOffer {
  providerId: string
  providerName: string
  minutesPerCard: number
  /** Σ `maxCards` of the priced courts. */
  maxCards: number
}

/** What the caller can finish a booking with: the price check's `checkout`, the hold's and the confirmation's rule. */
export interface CheckoutOptions {
  remainderMethods: RemainderMethodEnum[]
  payLaterReason: PayLaterReasonEnum | null
  benefitOffers: CheckoutBenefitOffer[]
  /** What the gateway takes at the least, in the centre's currency. */
  gatewayMinimumMinor: number
}

/** The gateway refuses less (payments design §2.8). */
export const GATEWAY_MINIMUM_MINOR: Record<Currency, number> = { [Currency.CZK]: 100, [Currency.EUR]: 10 }

/** The options for an amount now known: the gateway only from its minimum up. */
export function forAmount(options: CheckoutOptions, amountMinor: number): CheckoutOptions {
  if (amountMinor >= options.gatewayMinimumMinor) return options
  return {
    ...options,
    remainderMethods: options.remainderMethods.filter((method) => method !== RemainderMethodEnum.GATEWAY),
  }
}

/**
 * The options once cards are chosen (benefit-cards design §2.4, ADR draft B): nothing left to pay is pay later by nature;
 * a remainder takes the customer's ordinary methods, none meaning the confirmation refuses.
 */
export function withCards(options: CheckoutOptions, remainderMinor: number): CheckoutOptions {
  if (remainderMinor > 0) return forAmount(options, remainderMinor)
  return {
    ...options,
    remainderMethods: [RemainderMethodEnum.PAY_LATER],
    payLaterReason: PayLaterReasonEnum.BENEFIT_CARD,
  }
}

/**
 * The ways a booking's remainder can be settled (design §7.2): `pay_later` when pay later is allowed for the profile,
 * the activity and the date of play (§2.6, `pay-later.ts`); `gateway` when the centre can take it online (payments
 * design §4). The one rule behind `POST /booking/price`, the hold (409 ONLINE_PAYMENT_UNAVAILABLE) and the confirmation
 * (409 PAYMENT_METHOD_UNAVAILABLE). The gateway's minimum is applied by `forAmount` once the amount is known.
 */
@Injectable()
export class BookingCheckoutService {
  constructor(
    private readonly benefitCards: BenefitCardUsesService,
    private readonly company: CompanyService,
    private readonly centres: CentreContextStore,
  ) {}

  async options(
    tx: TenantTx,
    ctx: { profileId: string; activityId: string; date: LocalDate; now: Date; courtMinutes: readonly number[] },
  ): Promise<CheckoutOptions> {
    const reason = await payLaterReason(tx, ctx)
    const offers = await this.benefitCards.offers(tx, ctx.activityId)
    const centre = this.centres.get()
    if (!centre) throw new Error('The checkout options need a resolved centre.')
    return {
      remainderMethods: [
        ...(reason === null ? [] : [RemainderMethodEnum.PAY_LATER]),
        ...((await this.gatewayOffered(tx, ctx)) ? [RemainderMethodEnum.GATEWAY] : []),
      ],
      gatewayMinimumMinor: GATEWAY_MINIMUM_MINOR[centre.currency],
      payLaterReason: reason,
      benefitOffers: offers.map((offer) => ({
        ...offer,
        maxCards: ctx.courtMinutes.reduce((total, minutes) => total + maxCards(minutes, offer.minutesPerCard), 0),
      })),
    }
  }

  /** An active account, the activity's switch, the company gate and a contact the gateway requires (payments §4). */
  private async gatewayOffered(tx: TenantTx, ctx: { profileId: string; activityId: string }): Promise<boolean> {
    const accounts = await tx.paymentGatewayAccount.count({ where: { archivedAt: null } })
    if (accounts === 0) return false
    const activity = await tx.activity.findUniqueOrThrow({
      where: { id: ctx.activityId },
      select: { paymentMethods: true },
    })
    if (!activity.paymentMethods.includes(PaymentMethod.gateway)) return false
    const profile = await tx.customerProfile.findUniqueOrThrow({
      where: { id: ctx.profileId },
      select: { emailNormalized: true, phoneE164: true },
    })
    if (profile.emailNormalized === null && profile.phoneE164 === null) return false
    return this.company.isComplete(tx)
  }

  /**
   * How many courts the caller may select and hold at once on the date of play (design §18.2): the centre default, or
   * more by the live groups of the memberships valid that day (the same memberships as pay later). A guest or a caller
   * without a profile here gets the centre default.
   */
  async courtLimit(tx: TenantTx, ctx: { profileId: string | null; date: LocalDate; now: Date }): Promise<number> {
    const settings = await tx.centreSettings.findFirstOrThrow({ select: { maxCourtsAtOnce: true } })
    if (ctx.profileId === null) return effectiveCourtLimit(settings.maxCourtsAtOnce, [])
    const groups = await tx.customerGroup.findMany({
      where: {
        archivedAt: null,
        maxCourtsAtOnce: { not: null },
        memberships: { some: validMembershipsOn(ctx.profileId, ctx.date, ctx.now) },
      },
      select: { maxCourtsAtOnce: true },
    })
    return effectiveCourtLimit(
      settings.maxCourtsAtOnce,
      groups.flatMap((group) => (group.maxCourtsAtOnce === null ? [] : [group.maxCourtsAtOnce])),
    )
  }
}
