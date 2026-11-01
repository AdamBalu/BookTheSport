import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { inCentre } from './centre.utils'

/**
 * Going live is one-way, and no route undoes it. A spec that goes live in one case and needs a centre still on test in the
 * next starts it over by hand, on every account row the centre has.
 */
export const neverWentLive = (db: ExtendedPrismaClient, centreId: string) =>
  inCentre(db, centreId, (tx) =>
    tx.paymentGatewayAccount.updateMany({ where: { centreId }, data: { testMode: true, wentLiveAt: null } }),
  )
