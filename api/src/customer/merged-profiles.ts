import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * The profiles merged into `survivorId`, oldest merge first (customers design §2.9, §7.4). A merge leaves append-only
 * evidence (consents, documents, personal-data views) on the duplicate, so a reader that needs "everything about this
 * customer" (the GDPR export, anonymisation) reads the survivor and these. Chains are flattened at merge time, so one
 * level is all there is. The survivor itself is not in the list.
 */
export async function mergedProfileIds(tx: TenantTx, survivorId: string): Promise<string[]> {
  const rows = await tx.customerProfile.findMany({
    where: { mergedIntoId: survivorId },
    select: { id: true },
    orderBy: [{ mergedAt: 'asc' }, { id: 'asc' }],
  })
  return rows.map((row) => row.id)
}
