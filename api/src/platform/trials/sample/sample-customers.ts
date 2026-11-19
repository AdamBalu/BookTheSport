import { Language } from '../../../../generated/prisma'
import { SampleTx as Tx } from './sample-tx'

export interface DeskProfile {
  id: string
  firstName: string
  lastName: string
  phoneE164: string | null
  email: string | null
  language: Language
}

export const desk = (
  id: string,
  name: string,
  phoneE164: string | null,
  email: string | null = null,
  language: Language = Language.cs,
): DeskProfile => {
  const [firstName = '', lastName = ''] = name.split(' ')
  return { id, firstName, lastName, phoneE164, email, language }
}

/**
 * A rerun un-erases a seeded person (customer-data-gdpr design §9): the row becomes live again, and each seed writes its
 * contacts, name and rows back. It runs before the seed's own write, which the `customer_profile_anonymised` CHECK would
 * refuse on a row still anonymised. The `anon-…` number gets a new one from the sequence. Raw SQL, so it sets `updated_at`.
 */
export async function restoreErasedProfile(tx: Tx, profileId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE customer_profile
    SET anonymised_at = NULL, deleted_at = NULL, reminder_emails = true,
        customer_number = nextval('customer_number_seq')::text, updated_at = now() AT TIME ZONE 'UTC'
    WHERE id = ${profileId}::uuid AND anonymised_at IS NOT NULL`
}

const formatPhone = (e164: string): string =>
  [e164.slice(0, 4), e164.slice(4, 7), e164.slice(7, 10), e164.slice(10)].join(' ')

/** Contact and self person; merge and block state are reset afterwards for every seeded profile at once. */
export async function seedDeskProfile(tx: Tx, centreId: string, profile: DeskProfile): Promise<void> {
  const contact = {
    emailNormalized: profile.email,
    phoneE164: profile.phoneE164,
    phoneRaw: profile.phoneE164 === null ? null : formatPhone(profile.phoneE164),
    language: profile.language,
  }
  await restoreErasedProfile(tx, profile.id)
  await tx.customerProfile.upsert({
    where: { id: profile.id },
    create: { id: profile.id, centreId, ...contact },
    update: { ...contact, userAccountId: null, deletedAt: null },
  })
  const name = { firstName: profile.firstName, lastName: profile.lastName }
  const self = await tx.person.updateMany({ where: { customerProfileId: profile.id, relation: 'self' }, data: name })
  if (self.count === 0) await tx.person.create({ data: { centreId, customerProfileId: profile.id, ...name } })
}
