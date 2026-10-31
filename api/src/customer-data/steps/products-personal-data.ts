import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../personal-data.port'

/**
 * The products step of an erasure (passes design §9.1): a voucher loses its purchaser and stays valid, because someone
 * else may hold it; failed code attempts go. Passes, memberships and redemptions stay on the anonymised profile. Its
 * blocker and its part of the copy are still to come (passes plan V11).
 *
 * It injects nothing (depcruise `personal-data-steps-inject-nothing`): `personal-data-steps.module.ts` instantiates it.
 */
export class ProductsPersonalData implements PersonalDataStep {
  readonly name = 'products'

  blockers(): Promise<StepBlocker[]> {
    return Promise.resolve([])
  }

  export(): Promise<Record<string, unknown[]>> {
    return Promise.resolve({})
  }

  async erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>> {
    const profileIds = { in: [...input.profileIds] }
    const vouchers = await tx.giftVoucher.updateMany({
      where: { purchaserProfileId: profileIds },
      data: { purchaserProfileId: null },
    })
    const codeAttempts = await tx.codeAttempt.deleteMany({ where: { customerProfileId: profileIds } })
    return { vouchers: vouchers.count, codeAttempts: codeAttempts.count }
  }
}
