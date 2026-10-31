import { Injectable } from '@nestjs/common'
import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../../prisma/prisma.client'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** The authorisation source of `Access.kiosk()` (check-in design §2.7). */
@Injectable()
export class KioskAccessReader {
  /** The live kiosk with this hash at the centre `tx` runs under (RLS): a revoked or foreign one counts as none. */
  findLive(tx: TenantTx, tokenHash: string): Promise<{ id: string } | null> {
    return tx.checkInKiosk.findFirst({ where: { tokenHash, revokedAt: null }, select: { id: true } })
  }
}
