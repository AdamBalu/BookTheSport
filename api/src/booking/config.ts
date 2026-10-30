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
export const CONFIRM_PATH = 'confirm'
export const HOLD_PATH = 'hold'
// Live holds one customer profile may have at once (owner 2026-10-30): an abuse guard, not a centre setting.
export const MAX_LIVE_HOLDS = 4

// The centre's booking rules (customer-booking T4): reception reads them, the centre admin saves them.
export const BOOKING_RULES_TAG = 'booking-rules'
export const RULES_PATH = 'rules'
