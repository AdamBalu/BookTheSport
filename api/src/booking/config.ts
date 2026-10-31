// The booking routes (customer-booking design §4). Public reads and the watches live under `/booking`.
export const BOOKING_PATH = 'booking'

// Availability reads and prices (customer-booking T2).
export const BOOKING_AVAILABILITY_TAG = 'booking-availability'
export const ACTIVITIES_PATH = 'activities'
export const DAYS_PATH = 'days'
export const DAY_PATH = 'day'
export const SLOTS_PATH = 'slots'
export const PRICE_PATH = 'price'

// Holds and confirmation (customer-booking T3).
export const BOOKINGS_PATH = 'bookings'
export const BOOKINGS_TAG = 'bookings'
export const BOOKING_PARAM = 'bookingId'
// Multi-court orders (customer-booking design §18.3).
export const ORDERS_PATH = 'orders'
export const ORDER_PARAM = 'orderId'
export const MY_ORDERS_PATH = 'me/orders'
export const CONFIRM_PATH = 'confirm'
export const HOLD_PATH = 'hold'
export const DEFERRED_RELEASE_PATH = 'deferred-release'

// The centre's booking rules (customer-booking T4): reception reads them, the centre admin saves them.
export const BOOKING_RULES_TAG = 'booking-rules'
export const RULES_PATH = 'rules'

// My bookings, cancellation and watches (customer-booking T5).
export const MY_BOOKINGS_PATH = 'me/bookings'
export const MY_BOOKINGS_TAG = 'my-bookings'
export const CANCEL_PATH = 'cancel'
export const CALENDAR_PATH = 'calendar.ics'
export const BOOKING_WATCHES_TAG = 'booking-watches'
export const WATCHES_PATH = 'watches'
export const WATCH_PARAM = 'watchId'

// The reception calendar (reception-calendar design §4): staff routes under `/reception`.
export const RECEPTION_PATH = 'reception'
export const RECEPTION_BOOKINGS_TAG = 'reception-bookings'
export const PAY_LATER_PATH = 'pay-later'
export const RECEPTION_CALENDAR_TAG = 'reception-calendar'
export const RECEPTION_CALENDAR_PATH = 'calendar'
export const WEEK_PATH = 'week'
export const STAMP_PATH = 'stamp'
// A pass at the desk (passes design §7).
export const PASS_OPTIONS_PATH = 'pass-options'
export const PASS_PATH = 'pass'
// The booking panel's hover card (reception-calendar T4).
export const SUMMARY_PATH = 'summary'
export const SUMMARIES_PATH = 'summaries'
/** The blocks on screen one prefetch asks for at most. */
export const SUMMARIES_MAX = 20
// No-show and staff cancellation at the desk (reception-calendar T6); the cancel segment is `CANCEL_PATH`.
export const NO_SHOW_PATH = 'no-show'
// Moving a booking at the desk (reception-calendar T5).
export const MOVE_PREVIEW_PATH = 'move-preview'
export const MOVE_PATH = 'move'

// Check-in (check-in design §4): pairing and revoking entrance tablets (T3), the literal routes under
// `/reception/check-ins` (T2).
export const CHECK_IN_TAG = 'check-in'
export const KIOSKS_PATH = 'check-in/kiosks'
export const KIOSK_PARAM = 'kioskId'
export const CHECK_INS_PATH = 'check-ins'
export const LOOKUP_PATH = 'lookup'
export const ARRIVALS_PATH = 'arrivals'
export const UNRESOLVED_CARDS_PATH = 'unresolved-cards'
// Checking in and undoing it, under `/reception/bookings/:bookingId` (T5).
export const CHECK_IN_PATH = 'check-in'
export const UNDO_PATH = 'undo'
// Self check-in at a paired tablet (T7).
export const SELF_CHECK_IN_TAG = 'self-check-in'
export const SELF_CHECK_IN_PATH = 'self-check-in'
