import { ANONYMISED_NAME, anonymisedCustomerNumber } from '../../src/customer-data/config'
import { OwnerTx } from './centre.utils'

/** The columns `customer_profile_anonymised` requires of an anonymised profile, without the row's other changes. */
export const anonymisedColumns = (at: Date) => ({
  anonymisedAt: at,
  deletedAt: at,
  emailNormalized: null,
  phoneE164: null,
  phoneRaw: null,
  userAccountId: null,
  blockedAt: null,
  blockReason: null,
  blockedByStaffId: null,
})

/** A profile anonymised in place as the owner, its self person under the fixed label: a fixture for later readers. */
export async function anonymiseProfile(tx: OwnerTx, profileId: string, at: Date): Promise<void> {
  await tx.customerProfile.update({
    where: { id: profileId },
    data: { ...anonymisedColumns(at), customerNumber: anonymisedCustomerNumber(profileId) },
  })
  await tx.person.updateMany({
    where: { customerProfileId: profileId },
    data: { ...ANONYMISED_NAME.cs, dateOfBirth: null },
  })
}
