import { anonymisedCustomerNumber } from '../config'
import { PersonalDataInput, PersonalDataStep, StepBlocker, TenantTx } from '../personal-data.port'
import { exportCustomerData } from './customer-personal-data.export'

/**
 * The customer step of an erasure (customer-data-gdpr design §2.1, §2.2, §7.1), last because it clears the link the other
 * steps read: notes (soft-deleted ones too, their text is still there), memberships and dismissals go; every person takes
 * the fixed label, and the trigger refolds the search keys; every profile is anonymised in place. Consents stay.
 *
 * It injects nothing (depcruise `personal-data-steps-inject-nothing`): `personal-data-steps.module.ts` instantiates it.
 */
export class CustomerPersonalData implements PersonalDataStep {
  readonly name = 'customer'

  blockers(): Promise<StepBlocker[]> {
    return Promise.resolve([])
  }

  export(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, unknown[]>> {
    return exportCustomerData(tx, input)
  }

  async erase(tx: TenantTx, input: PersonalDataInput): Promise<Record<string, number>> {
    const profileIds = [...input.profileIds]
    const notes = await tx.customerNote.deleteMany({ where: { customerProfileId: { in: profileIds } } })
    const memberships = await tx.customerGroupMembership.deleteMany({
      where: { customerProfileId: { in: profileIds } },
    })
    const dismissals = await tx.customerDuplicateDismissal.deleteMany({
      where: { OR: [{ profileAId: { in: profileIds } }, { profileBId: { in: profileIds } }] },
    })
    const people = await tx.person.updateMany({
      where: { customerProfileId: { in: profileIds } },
      data: { ...input.label, dateOfBirth: null, updatedBy: null },
    })
    // One update per profile, its number being its own; the set is the survivor and its merged duplicates.
    for (const id of profileIds) {
      await tx.customerProfile.update({
        where: { id },
        data: {
          emailNormalized: null,
          phoneE164: null,
          phoneRaw: null,
          userAccountId: null,
          preferredPickMode: null,
          bookingLimitLiftedAt: null,
          lastActivityAt: null,
          importedLastVisitAt: null,
          entryToken: null,
          blockedAt: null,
          blockReason: null,
          blockedByStaffId: null,
          updatedBy: null,
          trustedPayLater: false,
          reminderEmails: false,
          language: input.language,
          customerNumber: anonymisedCustomerNumber(id),
          anonymisedAt: input.now,
          deletedAt: input.now,
        },
      })
    }
    return {
      notes: notes.count,
      memberships: memberships.count,
      dismissals: dismissals.count,
      people: people.count,
      profiles: profileIds.length,
    }
  }
}
