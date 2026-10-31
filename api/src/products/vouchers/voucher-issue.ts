import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Currency } from '../../../generated/prisma'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * The voucher's row only (passes design §2.4 step 1): its hash stays null, so it has its value and cannot be redeemed
 * until the issuer prepares it with its code and PDF. Returns the voucher id.
 */
export async function issueVoucher(
  tx: TenantTx,
  input: {
    centreId: string
    productId: string
    orderLineId: string
    purchaserProfileId: string
    faceValueMinor: number
    currency: Currency
    validUntil: Date | null
  },
): Promise<string> {
  const { id } = await tx.giftVoucher.create({ data: input, select: { id: true } })
  return id
}
