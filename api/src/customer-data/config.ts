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

export const CUSTOMER_DATA_TAG = 'customer-data'
export const CUSTOMER_PARAM = 'customerId'

// The staff's erasure (design §4.1), under `/customers`.
export const ERASURE_PREVIEW_PATH = `:${CUSTOMER_PARAM}/erasure-preview`
export const ANONYMISE_PATH = `:${CUSTOMER_PARAM}/anonymise`

// The copy and the list export (design §4.1): under `/me` and `/customers`, whose prefixes their modules own.
export const ME_DATA_EXPORT_PATH = 'data-export'
export const CUSTOMER_DATA_EXPORT_PATH = `:${CUSTOMER_PARAM}/${ME_DATA_EXPORT_PATH}`
export const CUSTOMER_LIST_EXPORT_PATH = 'export'

// The customer's own erasure (design §4.1), under `/me`, beside `PROFILE_PATH`.
export const ME_ERASURE_PREVIEW_PATH = 'erasure-preview'
export const ME_ACCOUNT_PATH = 'account'
/** Deleting needs a sign-in this recent (design §4.1, §14.1 call 7): a session left open must not delete a person. */
export const RECENT_AUTH_MS = 15 * 60_000

// The inactivity period (design §4.1), under `/customer-data`.
export const RETENTION_PATH = 'retention'
export const RETENTION_IMPACT_PATH = `${RETENTION_PATH}/impact`
