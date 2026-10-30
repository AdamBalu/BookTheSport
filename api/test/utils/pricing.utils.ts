import { GroupJoinRule } from '../../generated/prisma'
import { ExtendedPrismaClient } from '../../src/prisma/prisma.client'
import { inCentre } from './centre.utils'

/**
 * The id of a centre's default group (`automatic`): created by the seed or with the centre, never at a fixed id, because
 * the pricing migration backfilled it for the centres that existed before (pricing design §3, §8).
 */
export const defaultGroupIdOf = (db: ExtendedPrismaClient, centreId: string): Promise<string> =>
  inCentre(db, centreId, async (tx) => {
    const group = await tx.customerGroup.findFirstOrThrow({
      where: { centreId, joinRule: GroupJoinRule.automatic },
      select: { id: true },
    })
    return group.id
  })
