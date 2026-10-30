import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * The caller's customer profile at `centreId`, or null: an account the api has never seen, or one without a profile
 * there (staff included). The centre is filtered explicitly as well as by RLS, so a read through an owner connection
 * (which bypasses even FORCE row level security) can never pick another centre's profile. Pricing's quote and the
 * booking reads price with it.
 */
export async function ownProfileId(
  tx: TenantTx,
  { subject, centreId }: { subject: string; centreId: string },
): Promise<string | null> {
  const account = await tx.userAccount.findUnique({ where: { keycloakSubject: subject }, select: { id: true } })
  if (!account) return null
  const profile = await tx.customerProfile.findFirst({
    where: { userAccountId: account.id, centreId },
    select: { id: true },
  })
  return profile?.id ?? null
}
