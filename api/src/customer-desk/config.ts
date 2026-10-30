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
