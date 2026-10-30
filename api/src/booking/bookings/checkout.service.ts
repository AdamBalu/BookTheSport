import { Injectable } from '@nestjs/common'

import { LocalDate } from '../../catalogue/availability/local-time'
import { TenantTx } from '../../sales/settlement/settlement.port'
import { RemainderMethodEnum } from '../availability/booking-availability.enum'
import { payLaterReason, PayLaterReasonEnum } from './pay-later'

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
}
