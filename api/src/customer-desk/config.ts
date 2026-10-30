// The staff-facing customer routes (customers design §4): under the customer module's `/customers` prefix
// (`CUSTOMERS_TAG`), ids only in paths. Each task adds the constants its routes use (knip refuses unused exports).
export const CUSTOMER_DESK_TAG = 'customer-desk'
export const CUSTOMER_PARAM = 'customerId'

// The card and its booking history (customers T3).
export const CARD_PATH = `:${CUSTOMER_PARAM}/card`
export const BOOKINGS_PATH = `:${CUSTOMER_PARAM}/bookings`

// Duplicates and merge (customers T6).
export const DUPLICATES_PATH = 'duplicates'
export const DISMISSALS_PATH = `${DUPLICATES_PATH}/dismissals`
export const MERGE_PREVIEW_PATH = `:${CUSTOMER_PARAM}/merge-preview`
export const MERGE_PATH = `:${CUSTOMER_PARAM}/merge`

// Search and the full list (customers T2): POST with a body, so no search text reaches a URL.
export const SEARCH_PATH = 'search'
export const LIST_PATH = 'list'

// The centre admin's support grants (customers T7, XC-20): their own route prefix, not under `/customers`.
export const SUPPORT_GRANTS_TAG = 'support-grants'
export const GRANT_PARAM = 'grantId'
export const APPROVE_PATH = `:${GRANT_PARAM}/approve`
export const DECLINE_PATH = `:${GRANT_PARAM}/decline`
export const SUPPORT_REVOKE_PATH = `:${GRANT_PARAM}/revoke`

// Desk writes (customers T5): contact, notes, the block, the BKG-7 lift, pay later and group memberships.
export const NOTE_PARAM = 'noteId'
export const MEMBERSHIP_PARAM = 'membershipId'
export const CONTACT_PATH = `:${CUSTOMER_PARAM}`
export const NOTES_PATH = `:${CUSTOMER_PARAM}/notes`
export const NOTE_PATH = `${NOTES_PATH}/:${NOTE_PARAM}`
export const BLOCK_PATH = `:${CUSTOMER_PARAM}/block`
export const BOOKING_LIMIT_LIFT_PATH = `:${CUSTOMER_PARAM}/booking-limit/lift`
export const PAY_LATER_PATH = `:${CUSTOMER_PARAM}/pay-later`
export const GROUP_MEMBERSHIPS_PATH = `:${CUSTOMER_PARAM}/group-memberships`
export const REVOKE_PATH = `${GROUP_MEMBERSHIPS_PATH}/:${MEMBERSHIP_PARAM}/revoke`
