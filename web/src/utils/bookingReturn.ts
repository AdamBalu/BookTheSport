import { safeReturnTo } from 'src/auth/returnTo'

// The booking view a customer left to top up their credit (centre booking rules plan §1), so the top-up's return page
// can lead back to it. Per tab (sessionStorage, which outlives the trip to the gateway's page and back) and only for an
// hour; storage may be missing or blocked, so a read falls back to null and a write is dropped.
const KEY = 'bts-booking-return'
const FRESH_MS = 60 * 60 * 1000

export const rememberBookingReturn = (path: string, now = Date.now()) => {
  try {
    window.sessionStorage.setItem(KEY, JSON.stringify({ path, at: now }))
  } catch {
    // Nothing depends on it: the return page leads to the wallet instead.
  }
}

export const bookingReturn = (now = Date.now()): string | null => {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? 'null')
    if (typeof stored !== 'object' || stored === null || !('path' in stored) || !('at' in stored)) return null
    const { path, at } = stored
    // Only a path of this app, never another origin.
    if (typeof path !== 'string' || safeReturnTo({ returnTo: path }) !== path) return null
    return typeof at === 'number' && now - at < FRESH_MS ? path : null
  } catch {
    return null
  }
}

export const clearBookingReturn = () => {
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    // A stale entry ends by its age.
  }
}
