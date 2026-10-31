import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { valuePerUseOf } from './pass-coverage'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

interface PassIssue {
  centreId: string
  productId: string
  holderProfileId: string
  /** The sale's line (`OrderLine.uid`); null for a membership's free-time pass. */
  orderLineId: string | null
  membershipId: string | null
  validFrom: Date
  validUntil: Date | null
  /** What the pass is worth: its value per use comes from this. 0 for free time, which holds no value. */
  priceMinor: number
  allowances: readonly { activityId: string; uses: number; minutesPerUse: number }[]
}

/** A sold pass and one allowance per service, every term copied (XC-26). Posts nothing. Returns the pass id. */
export async function issuePass(tx: TenantTx, input: PassIssue): Promise<string> {
  const { centreId, allowances } = input
  const allUses = allowances.reduce((sum, allowance) => sum + allowance.uses, 0)
  const valuePerUseMinor = valuePerUseOf(input.priceMinor, allUses)
  const { id } = await tx.pass.create({
    data: {
      centreId,
      productId: input.productId,
      holderProfileId: input.holderProfileId,
      orderLineId: input.orderLineId,
      membershipId: input.membershipId,
      validFrom: input.validFrom,
      validUntil: input.validUntil,
      allowances: {
        create: allowances.map(({ activityId, uses, minutesPerUse }) => ({
          activityId,
          usesGranted: uses,
          minutesPerUse,
          valuePerUseMinor,
        })),
      },
    },
    select: { id: true },
  })
  return id
}
