import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * The one check of the staff block (CUS-7, ADR draft F): booking eligibility calls it first, and every later online sale
 * path (credit top-up, passes, vouchers, payments) must call it too; no desk path does. Per centre (ERD Choice 20): RLS
 * keeps it to the request's centre, so the same person's profile at another centre is never consulted.
 */
@Injectable()
export class OnlineStandingService {
  /** Whether staff blocked online booking and sale for this profile. An unknown or foreign id is a 404 (P2025). */
  async onlineBlocked(tx: TenantTx, profileId: string): Promise<boolean> {
    const { blockedAt } = await tx.customerProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: { blockedAt: true },
    })
    return blockedAt !== null
  }
}
