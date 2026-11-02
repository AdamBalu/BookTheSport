import { ProfileMergeInput, ProfileMergeStep, TenantTx } from '../../customer-desk/merge/profile-merge.port'

const profileRefs = (profileId: string) => ({ entityType: 'customer_profile' as const, entityId: profileId })

/**
 * Data migration design §10.4, customers design §7.3: a merged duplicate's source ids and past payments follow it to the
 * survivor, so a re-run finds the survivor by either id. A `person` ref stays: the duplicate's person stays on the duplicate.
 *
 * It injects nothing (depcruise `merge-steps-inject-nothing`): `profile-merge.module.ts` instantiates it.
 */
export class ImportProfileMerge implements ProfileMergeStep {
  readonly name = 'import'

  async preview(tx: TenantTx, { duplicateId }: ProfileMergeInput): Promise<Record<string, number>> {
    return {
      importRefs: await tx.externalRef.count({ where: profileRefs(duplicateId) }),
      importedPayments: await tx.importedPayment.count({ where: { customerProfileId: duplicateId } }),
    }
  }

  async merge(tx: TenantTx, { survivorId, duplicateId }: ProfileMergeInput): Promise<Record<string, number>> {
    const refs = await tx.externalRef.updateMany({ where: profileRefs(duplicateId), data: { entityId: survivorId } })
    const payments = await tx.importedPayment.updateMany({
      where: { customerProfileId: duplicateId },
      data: { customerProfileId: survivorId },
    })
    return { importRefs: refs.count, importedPayments: payments.count }
  }
}
