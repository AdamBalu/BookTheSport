import { useMe } from 'src/auth/useMe'

import { useSavePickMode } from './booking.queries'
import { storedPickMode, storePickMode } from './booking.storage'

import type { BookingActivityDto, BookingPickMode } from 'src/api/model'

// The mode the picker shows: the one in the link, else the account's choice, else this device's, else the activity's
// default; always one the activity offers (G10: an activity with one mode off has no toggle).
export const usePickMode = (activity: BookingActivityDto, linked: BookingPickMode | null) => {
  const profile = useMe().data?.profile
  const savePickMode = useSavePickMode()
  const modes: BookingPickMode[] = [
    ...(activity.calendarModeEnabled ? (['calendar'] as const) : []),
    ...(activity.timeSlotsModeEnabled ? (['time_slots'] as const) : []),
  ]
  const mode =
    [linked, profile?.preferredPickMode ?? null, storedPickMode(), activity.defaultPickMode].find(
      (candidate): candidate is BookingPickMode => candidate !== null && modes.includes(candidate),
    ) ??
    modes[0] ??
    activity.defaultPickMode
  const remember = (next: BookingPickMode) => {
    storePickMode(next)
    if (profile) savePickMode(next)
  }
  return { mode, modes, remember }
}
