// Route paths — the router, navigation and tests interpolate these, never string literals.
export const HOME_ROUTE = '/'
export const START_ROUTE = '/start'
export const TERMS_ROUTE = '/terms'
export const RULES_ROUTE = '/rules'
export const PRIVACY_ROUTE = '/privacy'
export const PROFILE_ROUTE = '/profile'
export const PROFILE_COMPLETE_ROUTE = '/profile/complete'
export const BOOK_ROUTE = '/book'
export const BOOK_ACTIVITY_ROUTE = '/book/:activityId'
// A selection in the query (?activity=&resources=<id>,<id>&start=<the api's startsAt>&minutes=) is held, then opens
// the order's checkout (checkout.selection.ts).
export const CHECKOUT_START_ROUTE = '/book/checkout'
export const CHECKOUT_ROUTE = '/book/checkout/:orderId'
export const BOOKING_CONFIRMED_ROUTE = '/book/confirmed/:orderId'
export const PAYMENT_RETURN_ROUTE = '/payment/return/:paymentId'
export const MY_PAYMENTS_ROUTE = '/profile/payments'
export const WALLET_ROUTE = '/credit'
export const PASSES_ROUTE = '/credit/passes'
export const PRODUCT_CHECKOUT_ROUTE = '/credit/passes/buy/:productId'
export const MY_BOOKINGS_ROUTE = '/bookings'
export const MY_BOOKING_ROUTE = '/bookings/:bookingId'
export const MY_ORDER_ROUTE = '/bookings/order/:orderId'
export const STAFF_HOME_ROUTE = '/admin'
export const ADMIN_STAFF_ROUTE = '/admin/staff'
export const ADMIN_RESOURCES_ROUTE = '/admin/resources'
export const ADMIN_OPENING_HOURS_ROUTE = '/admin/opening-hours'
export const ADMIN_PRICE_LISTS_ROUTE = '/admin/price-lists'
export const ADMIN_CUSTOMER_GROUPS_ROUTE = '/admin/customer-groups'
export const ADMIN_BOOKING_RULES_ROUTE = '/admin/booking-rules'
export const ADMIN_CREDIT_ROUTE = '/admin/products/credit'
export const ADMIN_BENEFIT_CARDS_ROUTE = '/admin/benefit-cards'
export const ADMIN_LOOK_ROUTE = '/admin/look'
export const ADMIN_LOOK_DETAILS_ROUTE = '/admin/look/details'
export const ADMIN_COMPANY_ROUTE = '/admin/company'
export const ADMIN_PRODUCTS_HOME_ROUTE = '/admin/products'
// The tabs of "Produkty" (components/product-tabs): passes, memberships, vouchers, codes.
export const ADMIN_PRODUCTS_ROUTE = '/admin/products/:tab'
export const ADMIN_SUPPORT_ACCESS_ROUTE = '/admin/support-access'
export const ADMIN_AUDIT_LOG_ROUTE = '/admin/audit-log'
// The reception calendar; its state (view, date, activity, resource, booking) is in the query, ids and dates only.
export const RECEPTION_CALENDAR_ROUTE = '/calendar'
// Staff customer desk; a search query reaches the list through router state, never the URL.
export const CUSTOMERS_ROUTE = '/customers'
export const CUSTOMER_ROUTE = '/customers/:customerId'
// The scanner screen; `booking` in the query is the open result, an id. A QR code never enters a URL.
export const CHECK_IN_ROUTE = '/check-in'
// The day's money and what is still unpaid; `date`, `staff` and `tab` in the query, ids and dates only.
export const RECEPTION_PAYMENTS_ROUTE = '/reception/payments'
// Refunds, for the centre admin and the Refund permission.
export const REFUNDS_ROUTE = '/reception/refunds'
// The tablet by the entrance: no sign-in, a kiosk token in this device's storage.
export const SELF_CHECK_IN_ROUTE = '/self-check-in'
export const DEV_COMPONENTS_ROUTE = '/dev/components'

const PRODUCT_TAB = new RegExp(`^${ADMIN_PRODUCTS_HOME_ROUTE}(/|$)`)
const PICKER = /^\/book(\/(?!checkout|confirmed)[^/]+)?$/

// Which screen a path shows: tabs by route, and the picker of each activity, are one screen, so moving between them is
// no arrival. Everything else is its own path.
export const screenOf = (pathname: string) => {
  if (PICKER.test(pathname)) return BOOK_ROUTE
  if (PRODUCT_TAB.test(pathname)) return ADMIN_PRODUCTS_HOME_ROUTE
  if (pathname === PASSES_ROUTE) return WALLET_ROUTE
  if (pathname === ADMIN_LOOK_DETAILS_ROUTE) return ADMIN_LOOK_ROUTE
  return pathname
}
