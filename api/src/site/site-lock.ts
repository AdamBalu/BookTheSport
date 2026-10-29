import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../prisma/prisma.client'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * Locks the centre's `centre_site` row (`SELECT … FOR UPDATE`) and answers its id: writes to the site and its photos
 * serialise on it, so two saves never both bump `termsVersion` from the same value and two uploads never pass the photo
 * limit together.
 */
export async function lockCentreSite(tx: TenantTx, centreId: string): Promise<string> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id::text AS id FROM centre_site WHERE centre_id = ${centreId}::uuid FOR UPDATE`
  const [site] = rows
  if (!site) throw new Error('The centre has no centre_site row.')
  return site.id
}
