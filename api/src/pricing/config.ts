// The pricing routes (pricing design §4): every route lives under `/pricing`.
export const PRICING_PATH = 'pricing'

// Quotes (pricing T3).
export const QUOTES_TAG = 'quotes'
export const QUOTES_PATH = 'quotes'
export const DESK_QUOTES_PATH = 'desk-quotes'

// Customer groups (pricing T2).
export const CUSTOMER_GROUPS_TAG = 'customer-groups'
export const CUSTOMER_GROUPS_PATH = 'customer-groups'
export const ARCHIVE_PATH = 'archive'
export const RESTORE_PATH = 'restore'
export const IMPACT_PATH = 'impact'
export const GROUP_PARAM = 'groupId'

// Price lists (pricing T4).
export const PRICE_LISTS_TAG = 'price-lists'
export const PRICE_LISTS_PATH = 'price-lists'
export const PUBLISH_PATH = 'publish'
export const PRICE_LIST_PARAM = 'priceListId'
// The preview of an unsaved price list (pricing T5).
export const PREVIEW_PATH = 'preview'

/** Minutes of the local day: 0 is 0:00, 1440 is 24:00 (ERD Choice 32). */
export const DAY_MINUTES = 1440
/** Design §9.1 (abuse): ≤ 480 minutes bound the work of one quote, and of one preview. */
export const MINUTES_MAX = 480
