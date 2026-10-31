import { Injectable } from '@nestjs/common'

import { maxCards } from '../../benefit-cards/coverage/card-coverage'
import { BenefitCardUsesService } from '../../benefit-cards/uses/benefit-card-uses.service'
import { LocalDate } from '../../catalogue/availability/local-time'
import { TenantTx } from '../../sales/settlement/settlement.port'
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
}

/**
 * The options once cards are chosen (benefit-cards design §2.4, ADR draft B): nothing left to pay is pay later by nature;
 * a remainder takes the customer's ordinary methods, none meaning the confirmation refuses. Payments adds `gateway` to
 * the ordinary methods, and the prepay case then opens with no change here.
 */
export function withCards(options: CheckoutOptions, remainderMinor: number): CheckoutOptions {
  if (remainderMinor > 0) return options
  return {
    ...options,
    remainderMethods: [RemainderMethodEnum.PAY_LATER],
    payLaterReason: PayLaterReasonEnum.BENEFIT_CARD,
  }
}

/**
 * The ways a booking's remainder can be settled (design §7.2): `[pay_later]` when pay later is allowed for the profile,
 * the activity and the date of play (§2.6, `pay-later.ts`), else `[]` (prepayment, which v1 cannot take online).
 * Payments adds `gateway`. The one rule behind `POST /booking/price`, the hold (409 ONLINE_PAYMENT_UNAVAILABLE) and the
 * confirmation (409 PAYMENT_METHOD_UNAVAILABLE); nothing branches on a method that does not exist yet.
 */
@Injectable()
export class BookingCheckoutService {
  constructor(private readonly benefitCards: BenefitCardUsesService) {}

  async options(
    tx: TenantTx,
    ctx: { profileId: string; activityId: string; date: LocalDate; now: Date; courtMinutes: readonly number[] },
  ): Promise<CheckoutOptions> {
    const reason = await payLaterReason(tx, ctx)
    const offers = await this.benefitCards.offers(tx, ctx.activityId)
    return {
      remainderMethods: reason === null ? [] : [RemainderMethodEnum.PAY_LATER],
      payLaterReason: reason,
      benefitOffers: offers.map((offer) => ({
        ...offer,
        maxCards: ctx.courtMinutes.reduce((total, minutes) => total + maxCards(minutes, offer.minutesPerCard), 0),
      })),
    }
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
