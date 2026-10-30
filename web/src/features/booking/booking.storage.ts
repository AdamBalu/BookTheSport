import { BookingPickMode } from 'src/api/model'
import { readDevice as read, writeDevice as write } from 'src/utils/deviceStorage'

// Per-device conveniences only (design §9): the last activity and the pick mode; the account keeps the mode too.
const PICK_MODE_KEY = 'bts-pick-mode'
const LAST_ACTIVITY_KEY = 'bts-last-activity'

export const storedPickMode = () => Object.values(BookingPickMode).find((mode) => mode === read(PICK_MODE_KEY)) ?? null

export const storePickMode = (mode: BookingPickMode) => {
  write(PICK_MODE_KEY, mode)
}

export const lastActivity = () => read(LAST_ACTIVITY_KEY)

export const storeLastActivity = (activityId: string) => {
  write(LAST_ACTIVITY_KEY, activityId)
}
