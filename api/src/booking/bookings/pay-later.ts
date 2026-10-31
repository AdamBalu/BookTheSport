import { TransactionHost } from '@nestjs-cls/transactional'
import { TransactionalAdapterPrisma } from '@nestjs-cls/transactional-adapter-prisma'

import { Prisma } from '../../../generated/prisma'
import { fromLocalDate, LocalDate } from '../../catalogue/availability/local-time'
import { ExtendedPrismaClient } from '../../prisma/prisma.client'

/** The request's tenant transaction, as `TransactionHost.tx` hands it out (each module declares it locally). */
type TenantTx = TransactionHost<TransactionalAdapterPrisma<ExtendedPrismaClient>>['tx']

/** Why a customer may pay later (BKG-5); `benefit_card`: cards cover it all, pay later by nature (benefit-cards §2.4). */
export enum PayLaterReasonEnum {
  ACTIVITY = 'activity',
  GROUP = 'group',
  TRUSTED = 'trusted',
  BENEFIT_CARD = 'benefit_card',
}

/**
 * The profile's memberships valid on the date of play (pricing Choice 37) and not revoked by `now`: the memberships pay
 * later (§2.6) and the court limit (§18.2) read.
 */
export function validMembershipsOn(
  profileId: string,
  date: LocalDate,
  now: Date,
): Prisma.CustomerGroupMembershipWhereInput {
  const day = fromLocalDate(date)
  return {
    customerProfileId: profileId,
    validFrom: { lte: day },
    AND: [
      { OR: [{ validUntil: null }, { validUntil: { gte: day } }] },
      { OR: [{ revokedAt: null }, { revokedAt: { gt: now } }] },
    ],
  }
}

/**
 * BKG-5 (customer-booking design §2.6, architect's call 5): a profile may pay later for an activity on a date of play
 * when the activity allows it for everyone, when it holds a membership valid on that date (pricing Choice 37, not
 * revoked by `now`) in a non-archived group that allows it, or when staff marked it trusted. The union of the three;
 * the first reason in that order is named. null: prepayment required.
 */
export async function payLaterReason(
  tx: TenantTx,
  { profileId, activityId, date, now }: { profileId: string; activityId: string; date: LocalDate; now: Date },
): Promise<PayLaterReasonEnum | null> {
  const activity = await tx.activity.findUniqueOrThrow({ where: { id: activityId }, select: { payLaterAllowed: true } })
  if (activity.payLaterAllowed) return PayLaterReasonEnum.ACTIVITY
  const membership = await tx.customerGroupMembership.findFirst({
    where: { ...validMembershipsOn(profileId, date, now), group: { archivedAt: null, payLaterAllowed: true } },
    select: { id: true },
  })
  if (membership) return PayLaterReasonEnum.GROUP
  const profile = await tx.customerProfile.findUniqueOrThrow({
    where: { id: profileId },
    select: { trustedPayLater: true },
  })
  return profile.trustedPayLater ? PayLaterReasonEnum.TRUSTED : null
}
