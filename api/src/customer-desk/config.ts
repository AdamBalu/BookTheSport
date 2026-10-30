// The staff-facing customer routes (customers design §4): under the customer module's `/customers` prefix
// (`CUSTOMERS_TAG`), ids only in paths. Each task adds the constants its routes use (knip refuses unused exports).
export const CUSTOMER_DESK_TAG = 'customer-desk'
export const CUSTOMER_PARAM = 'customerId'

// The card and its booking history (customers T3).
export const CARD_PATH = `:${CUSTOMER_PARAM}/card`
export const BOOKINGS_PATH = `:${CUSTOMER_PARAM}/bookings`
