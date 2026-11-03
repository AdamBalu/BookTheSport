import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * Share locks on the activity and the courts a new booking takes, before their `archivedAt` is read: an archive locks
 * the row `FOR UPDATE` before it counts the upcoming bookings (`CatalogueScope.assertNoUpcomingBookings`), so the two
 * serialise and never both win. Courts in id order; released at commit.
 */
export async function shareCatalogueRows(
  tx: TenantTx,
  activityId: string,
  resourceIds: readonly string[],
): Promise<void> {
  await tx.$queryRaw`SELECT id FROM catalogue_activity WHERE id = ${activityId}::uuid FOR SHARE`
  const ids = [...new Set(resourceIds)].sort()
  if (ids.length === 0) return
  await tx.$queryRaw`
    SELECT id FROM catalogue_resource WHERE id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY id FOR SHARE`
}
