// Products and discount codes (passes design §7).
export const PRODUCTS_TAG = 'products'
export const DISCOUNT_CODES_TAG = 'discount-codes'
export const PRODUCT_PARAM = 'productId'
export const DISCOUNT_CODE_PARAM = 'discountCodeId'
export const ITEMS_PATH = 'items'
export const ARCHIVE_PATH = 'archive'
export const RESTORE_PATH = 'restore'

// What a customer holds and can buy (passes design §7).
export const HOLDINGS_TAG = 'holdings'
export const ME_PATH = 'me'
export const RECEPTION_PATH = 'reception'
export const SHOP_PATH = 'products'
export const PRODUCT_DATES_PATH = `products/:${PRODUCT_PARAM}/dates`
export const HOLDINGS_PATH = 'holdings'
export const CUSTOMER_PARAM = 'customerId'
export const RECEPTION_CUSTOMER_HOLDINGS_PATH = `customers/:${CUSTOMER_PARAM}/${HOLDINGS_PATH}`
export const VOUCHER_PARAM = 'voucherId'
export const IMPORTED_VOUCHERS_PATH = 'vouchers/imported'
export const VOUCHER_PDF_PATH = `vouchers/:${VOUCHER_PARAM}/pdf`

// One field takes both kinds of code, so one gate does (passes design §2.6).
export const CODES_PATH = 'codes'
export const CHECK_PATH = 'check'

// The desk's writes on a pass (passes design §7).
export const RECEPTION_PASSES_PATH = 'reception/passes'
export const PASS_PARAM = 'passId'
export const DRAW_PATH = 'draw'
export const ADJUST_PATH = 'adjust'

// Entry with no booking at the desk (centre modules design §10).
export const ENTRIES_TAG = 'entries'
export const RECEPTION_ENTRIES_PATH = 'reception/entries'
export const ARRIVE_PATH = 'arrive'
export const ENTRY_PARAM = 'entryId'
export const UNDO_ENTRY_PATH = 'undo'
