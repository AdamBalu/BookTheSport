import { useLocation, useSearchParams } from 'react-router'

import { useCentre } from 'src/centre/useCentre'
import { readDevice, writeDevice } from 'src/utils/deviceStorage'
import { centreToday } from 'src/utils/localTime'

import type { ReceptionActivityDto } from 'src/api/model'

export type CalendarView = 'day' | 'week'

type ParamKey = 'view' | 'date' | 'activity' | 'resource' | 'booking'
export type CalendarChange = Partial<Record<ParamKey, string | null>>

const DATE = /^\d{4}-\d{2}-\d{2}$/u
// The last activity per device (design §11); the account keeps none (open question: a default per staff member).
const ACTIVITY_KEY = 'bts-reception-activity'

// The calendar's state lives in the URL, ids and dates only (§11): view, date, activity, the week's court and the
// open panel's booking. A change replaces the history entry and keeps its state (a preselected customer), so the back
// button leaves the calendar.
export const useCalendarParams = (activities: readonly ReceptionActivityDto[]) => {
  const [search, setSearch] = useSearchParams()
  const { state } = useLocation() as { state: unknown }
  const { timezone } = useCentre()
  const today = centreToday(timezone)
  const dateParam = search.get('date')
  const known = (id: string | null) => activities.find((activity) => activity.id === id)
  const activity = known(search.get('activity')) ?? known(readDevice(ACTIVITY_KEY)) ?? activities[0] ?? null
  const resourceParam = search.get('resource')
  const resource = activity?.resources.find((entry) => entry.id === resourceParam) ?? activity?.resources[0] ?? null

  const update = (change: CalendarChange) => {
    if (change.activity) writeDevice(ACTIVITY_KEY, change.activity)
    setSearch(
      (current) => {
        const next = new URLSearchParams(current)
        for (const [key, value] of Object.entries(change)) {
          if (value === null) next.delete(key)
          else next.set(key, value)
        }
        return next
      },
      { replace: true, state },
    )
  }

  return {
    view: search.get('view') === 'week' ? 'week' : 'day',
    date: dateParam !== null && DATE.test(dateParam) ? dateParam : today,
    today,
    activity,
    resource,
    bookingId: search.get('booking'),
    update,
  }
}
