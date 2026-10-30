import { Injectable } from '@nestjs/common'

import { LocalDate } from '../../catalogue/availability/local-time'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { RemainderMethodEnum } from '../availability/booking-availability.enum'
import { effectiveCourtLimit } from './court-limit'
import { payLaterReason, PayLaterReasonEnum, validMembershipsOn } from './pay-later'

/** What the caller can finish a booking with: the price check's `checkout`, the hold's and the confirmation's rule. */
export interface CheckoutOptions {
  remainderMethods: RemainderMethodEnum[]
  payLaterReason: PayLaterReasonEnum | null
}

/**
 * The ways a booking's remainder can be settled (design §7.2): `[pay_later]` when pay later is allowed for the profile,
 * the activity and the date of play (§2.6, `pay-later.ts`), else `[]` (prepayment, which v1 cannot take online).
 * Payments adds `gateway`. The one rule behind `POST /booking/price`, the hold (409 ONLINE_PAYMENT_UNAVAILABLE) and the
 * confirmation (409 PAYMENT_METHOD_UNAVAILABLE); nothing branches on a method that does not exist yet.
 */
@Injectable()
export class BookingCheckoutService {
  async options(
    tx: TenantTx,
    ctx: { profileId: string; activityId: string; date: LocalDate; now: Date },
  ): Promise<CheckoutOptions> {
    const reason = await payLaterReason(tx, ctx)
    return { remainderMethods: reason === null ? [] : [RemainderMethodEnum.PAY_LATER], payLaterReason: reason }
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
