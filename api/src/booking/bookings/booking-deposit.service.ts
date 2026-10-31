import { Injectable } from '@nestjs/common'

import { TenantTx } from '../../sales/settlement/settlement.port'
import { CentreContextStore } from '../../tenancy/centre-context.store'
import { lateCancelRule, strikesOf, strikesSince } from './strikes'

/**
 * The deposit a repeat late canceller holds (BKG-7, credit design §2.5). Only booking knows the strikes, so the money
 * routes ask here.
 */
@Injectable()
export class BookingDepositService {
  constructor(private readonly centres: CentreContextStore) {}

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
}
