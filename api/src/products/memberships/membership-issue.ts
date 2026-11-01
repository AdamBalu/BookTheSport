import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { fromLocalDate, LocalDate } from '../../catalogue/availability/local-time'
import { GroupMembershipsService } from '../../pricing/customer-groups/group-memberships.service'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'
import { issuePass } from '../passes/pass-issue'
import { IssuedProduct } from '../sales/sold-product'
import { membershipDates } from './membership-dates'

type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/**
 * A membership sale (passes design §2.3), in the money's transaction: the membership with its terms copied, its group
 * row, and a free-time pass for the period when it has free time. Free minutes shorter than one use give no pass.
 */
export async function issueMembership(
  tx: TenantTx,
  groups: GroupMembershipsService,
  input: {
    product: IssuedProduct
    profileId: string
    orderLineId: string
    /** Today, or the day the buyer chose. */
    from: LocalDate
    updatedBy: string | null
  },
): Promise<void> {
  const { product, profileId, from } = input
  const { centreId, grantsGroupId, periodMonths } = product
  if (grantsGroupId === null || periodMonths === null)
    throw new Error('A membership product has its group and period (CHECK product_kind_columns).')
  const latestEnd = await groups.latestEndOf(tx, profileId, grantsGroupId)
  const { startsOn, endsOn } = membershipDates(from, latestEnd, periodMonths)
  const validFrom = fromLocalDate(startsOn)
  const validUntil = fromLocalDate(endsOn)
  const { id: membershipId } = await tx.membership.create({
    data: {
      centreId,
      productId: product.id,
      customerProfileId: profileId,
      orderLineId: input.orderLineId,
      startsOn: validFrom,
      endsOn: validUntil,
      horizonDays: product.horizonDays,
      freeMinutesPerPeriod: product.freeMinutesPerPeriod,
    },
    select: { id: true },
  })
  await groups.grantBySale(tx, {
    centreId,
    profileId,
    groupId: grantsGroupId,
    membershipId,
    validFrom: startsOn,
    validUntil: endsOn,
    updatedBy: input.updatedBy,
  })
  const { freeTimeActivity, freeTimeActivityId, freeMinutesPerPeriod } = product
  if (freeTimeActivity === null || freeTimeActivityId === null || freeMinutesPerPeriod === null) return
  const minutesPerUse = freeTimeActivity.minMinutes
  const uses = Math.floor(freeMinutesPerPeriod / minutesPerUse)
  if (uses === 0) return
  await issuePass(tx, {
    centreId,
    productId: product.id,
    holderProfileId: profileId,
    orderLineId: null,
    membershipId,
    validFrom,
    validUntil,
    priceMinor: 0,
    allowances: [{ activityId: freeTimeActivityId, uses, minutesPerUse }],
  })
}
