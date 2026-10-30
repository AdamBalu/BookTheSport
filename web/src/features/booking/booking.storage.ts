import { BookingPickMode } from 'src/api/model'

// Per-device conveniences only (design §9): the last activity and the pick mode; the account keeps the mode too.
const PICK_MODE_KEY = 'bts-pick-mode'
const LAST_ACTIVITY_KEY = 'bts-last-activity'

const read = (key: string) => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Without storage the picker opens the default mode and the first activity; nothing else depends on it.
  }
}

export const storedPickMode = () => Object.values(BookingPickMode).find((mode) => mode === read(PICK_MODE_KEY)) ?? null

export const storePickMode = (mode: BookingPickMode) => {
  write(PICK_MODE_KEY, mode)
}

export const lastActivity = () => read(LAST_ACTIVITY_KEY)

export const storeLastActivity = (activityId: string) => {
  write(LAST_ACTIVITY_KEY, activityId)
}
