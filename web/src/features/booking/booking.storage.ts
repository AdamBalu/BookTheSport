import { BookingPickMode } from 'src/api/model'
import { readDevice as read, writeDevice as write } from 'src/utils/deviceStorage'

// Per-device conveniences only (design §9): the last activity, the pick mode (the account keeps it too) and whether the
// court map's window stands open in each mode.
const PICK_MODE_KEY = 'bts-pick-mode'
const LAST_ACTIVITY_KEY = 'bts-last-activity'
const MAP_OPEN_KEY = 'bts-court-map-open'
const OPEN = 'open'
const MINIMISED = 'minimised'

export const storedPickMode = () => Object.values(BookingPickMode).find((mode) => mode === read(PICK_MODE_KEY)) ?? null

export const storePickMode = (mode: BookingPickMode) => {
  write(PICK_MODE_KEY, mode)
}

export const lastActivity = () => read(LAST_ACTIVITY_KEY)

export const storeLastActivity = (activityId: string) => {
  write(LAST_ACTIVITY_KEY, activityId)
}

export const storedMapOpen = (mode: BookingPickMode) => {
  const stored = read(`${MAP_OPEN_KEY}-${mode}`)
  return stored === OPEN ? true : stored === MINIMISED ? false : null
}

export const storeMapOpen = (mode: BookingPickMode, open: boolean) => {
  write(`${MAP_OPEN_KEY}-${mode}`, open ? OPEN : MINIMISED)
}
