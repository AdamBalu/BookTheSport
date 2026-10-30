export const HOUR_MS = 3_600_000

// The api's lapse of an unanswered support request (customers design §2.11): 24 h after it was asked.
export const SUPPORT_REQUEST_TTL_MS = 24 * HOUR_MS
