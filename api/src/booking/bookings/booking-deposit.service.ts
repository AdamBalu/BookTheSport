import { Inject, Injectable } from '@nestjs/common'

import { PaymentMethod } from '../../../generated/prisma'
import { CompanyService } from '../../centre/company/company.service'
import { OnlineStandingService } from '../../customer/online-standing'
import { SETTLEMENT, Settlement, TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { debtRefusal } from './debt-refusal'
import { effectivePaymentMethods } from './effective-payment-methods'
import { lateCancelRule, strikesOf, strikesSince } from './strikes'

/**
 * The deposit a repeat late canceller holds (BKG-7, credit design §2.5). Only booking knows the strikes, so the money
 * routes ask here.
 */
@Injectable()
export class BookingDepositService {
  constructor(
    private readonly centres: CentreContextStore,
    @Inject(SETTLEMENT) private readonly settlement: Settlement,
    private readonly company: CompanyService,
    private readonly standing: OnlineStandingService,
  ) {}

  /** The deposit while the profile's strikes reach the centre's rule, whatever the credit; null otherwise. */
  async requiredOf(tx: TenantTx, profileId: string, now: Date): Promise<number | null> {
    const centre = this.centres.get()
    if (!centre) throw new Error('The deposit needs a resolved centre (CentreScope required).')
    const rule = await lateCancelRule(tx, centre.id)
    if (rule.count === 0 || rule.depositMinor === 0) return null
    const { bookingLimitLiftedAt } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { bookingLimitLiftedAt: true },
    })
    const { strikes } = await strikesOf(tx, profileId, strikesSince(rule, bookingLimitLiftedAt, centre.timezone, now))
    return strikes >= rule.count ? rule.depositMinor : null
  }

  /**
   * Eligibility's debt step for a route that sells online (BKG-13, G-V6): the same figure and the same refusal, so a
   * purchase follows what a hold answers. The money routes reach booking here.
   */
  async assertNoDebt(tx: TenantTx, profileId: string, now: Date): Promise<void> {
    const owedMinor = await this.settlement.owedPastDue(tx, profileId, now)
    if (owedMinor > 0) throw debtRefusal(owedMinor)
  }

  /**
   * What an online checkout may draw (credit design §2.5): the available credit less the deposit it must leave behind,
   * never below 0. "Holding" means it is still there afterwards. A debt, the desk, a payout and an expiry do not ask.
   */
  async spendableOnline(
    tx: TenantTx,
    profileId: string,
    now: Date,
  ): Promise<{ spendableMinor: number; depositMinor: number | null }> {
    const availableMinor = await this.settlement.creditAvailable(tx, profileId, now)
    const depositMinor = await this.requiredOf(tx, profileId, now)
    return { spendableMinor: Math.max(0, availableMinor - (depositMinor ?? 0)), depositMinor }
  }

  /** Whether every activity of the order takes credit: the activity's switch, as a checkout reads it (credit design §2.4). */
  async creditAcceptedOn(tx: TenantTx, orderId: string): Promise<boolean> {
    const modules = this.centres.modules()
    const bookings = await tx.booking.findMany({
      where: { orderId },
      select: { activity: { select: { paymentMethods: true } } },
    })
    return bookings.every(({ activity }) =>
      effectivePaymentMethods(activity.paymentMethods, modules).includes(PaymentMethod.credit),
    )
  }

  /**
   * What "Zaplatit z kreditu" on an unpaid order draws, 0 where the route would refuse: the same figure the spend reads under
   * the lock, so the screen shows what the server will take. A court not yet played is no debt, so the deposit stays.
   */
  async orderCreditDraw(
    tx: TenantTx,
    { orderId, profileId, payableMinor, now }: { orderId: string; profileId: string; payableMinor: number; now: Date },
  ): Promise<number> {
    if (payableMinor === 0 || (await this.standing.onlineBlocked(tx, profileId))) return 0
    if (!(await this.creditAcceptedOn(tx, orderId)) || !(await this.company.isComplete(tx))) return 0
    const { spendableMinor } = await this.spendableOnline(tx, profileId, now)
    return Math.min(spendableMinor, payableMinor)
  }
}
