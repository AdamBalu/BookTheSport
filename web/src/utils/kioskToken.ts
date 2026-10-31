import { readDevice } from './deviceStorage'

const KEY = 'bts-kiosk-token'

// The token of a tablet paired for self check-in. It is a credential: it lives in this device's storage and in the one
// request header, never in a URL or a log. Lost storage means pairing again.
export const readKioskToken = () => readDevice(KEY)

export const saveKioskToken = (token: string) => {
  try {
    window.localStorage.setItem(KEY, token)
    return true
  } catch {
    return false
  }
}

export const clearKioskToken = () => {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    // Blocked storage holds no token to clear.
  }
}
