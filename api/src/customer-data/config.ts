import { Language } from '../../generated/prisma'

/**
 * The name an anonymised person's row takes, in the centre's default language (customer-data-gdpr design §2.2): every
 * reader of a booker's name keeps working with no null case. It is not personal data. Gender-neutral (D1).
 */
export const ANONYMISED_NAME: Readonly<Record<Language, { firstName: string; lastName: string }>> = {
  cs: { firstName: 'Anonymizovaný', lastName: 'profil' },
  en: { firstName: 'Anonymised', lastName: 'profile' },
}

/** The customer number of an anonymised profile: a source system's number can identify a person. */
export const anonymisedCustomerNumber = (profileId: string): string => `anon-${profileId}`
