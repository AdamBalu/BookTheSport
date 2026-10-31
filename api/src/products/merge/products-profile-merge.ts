import { ProfileMergeInput, ProfileMergeStep, TenantTx } from '../../customer-desk/merge/profile-merge.port'

/**
 * The products step of a customer merge (passes design §9.3, ADR-0060): the duplicate's passes, memberships, bought
 * vouchers and code uses move to the survivor. A pass's uses have no profile, and its group rows move with the core's
 * `membership-merge`, each still naming its membership. Nothing re-checks `maxUsesPerCustomer` against the joined history.
 * It injects nothing (depcruise `merge-steps-inject-nothing`): `profile-merge.module.ts` instantiates it.
 */
export class ProductsProfileMerge implements ProfileMergeStep {
  readonly name = 'products'

  async preview(tx: TenantTx, { duplicateId }: ProfileMergeInput): Promise<Record<string, number>> {
    return {
      passes: await tx.pass.count({ where: { holderProfileId: duplicateId } }),
      productMemberships: await tx.membership.count({ where: { customerProfileId: duplicateId } }),
      vouchers: await tx.giftVoucher.count({ where: { purchaserProfileId: duplicateId } }),
      codeRedemptions: await tx.discountCodeRedemption.count({ where: { customerProfileId: duplicateId } }),
    }
  }

  async merge(tx: TenantTx, { duplicateId, survivorId }: ProfileMergeInput): Promise<Record<string, number>> {
    const passes = await tx.pass.updateMany({
      where: { holderProfileId: duplicateId },
      data: { holderProfileId: survivorId },
    })
    const memberships = await tx.membership.updateMany({
      where: { customerProfileId: duplicateId },
      data: { customerProfileId: survivorId },
    })
    const vouchers = await tx.giftVoucher.updateMany({
      where: { purchaserProfileId: duplicateId },
      data: { purchaserProfileId: survivorId },
    })
    const redemptions = await tx.discountCodeRedemption.updateMany({
      where: { customerProfileId: duplicateId },
      data: { customerProfileId: survivorId },
    })
    return {
      passes: passes.count,
      productMemberships: memberships.count,
      vouchers: vouchers.count,
      codeRedemptions: redemptions.count,
    }
  }
}
