import { FeeKind, Prisma, RefundTarget } from '../../../generated/prisma'

export interface DefaultBookingRows {
  settings: Prisma.CentreSettingsUncheckedCreateInput
  /** With its one tier, the no-show tier, created nested. */
  policy: Prisma.CancellationPolicyUncheckedCreateInput
  /** The disabled MultiSport row (benefit-cards design §3.2). */
  benefitProvider: Prisma.BenefitProviderUncheckedCreateInput
}

/**
 * The booking rules every centre starts with (customer-booking design §2.4–2.5, owner question Q2): hold 15 minutes, the
 * repeat late-canceller rule off, and one current cancellation policy with no fee tiers, a 0 % no-show fee and refunds
 * to credit. The product never invents fees on a centre's behalf. Plus a disabled MultiSport provider with no coverage,
 * which offers nothing until the centre turns it on. Written in `PlatformCentresService.create`'s transaction and by the
 * seed; the migrations' backfills wrote the same rows for the centres that existed before them.
 */
export function defaultBookingRows(centreId: string, updatedBy: string | null = null): DefaultBookingRows {
  return {
    settings: { centreId, updatedBy },
    policy: {
      centreId,
      refundTarget: RefundTarget.credit,
      updatedBy,
      tiers: { create: [{ feeKind: FeeKind.percent, feeValue: 0, noShow: true, updatedBy }] },
    },
    benefitProvider: { centreId, name: 'MultiSport', mark: 'MS', enabled: false, updatedBy },
  }
}
