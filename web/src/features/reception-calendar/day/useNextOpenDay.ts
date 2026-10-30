import { useQueries } from '@tanstack/react-query'

import { getCalendarGetDayQueryOptions } from 'src/api/endpoints/reception-calendar/reception-calendar'
import { addDays } from 'src/utils/localTime'

const LOOK_AHEAD = 7

// The next day the activity is open, for the closed day's link (G-R2): the following week's days, read only while
// the closed day is shown (they are the days the arrows lead to next anyway).
export const useNextOpenDay = (activityId: string, date: string, enabled: boolean) => {
  const days = useQueries({
    queries: Array.from({ length: LOOK_AHEAD }, (_, index) =>
      getCalendarGetDayQueryOptions({ activityId, date: addDays(date, index + 1) }, { query: { enabled } }),
    ),
  })
  // The first day not known to be closed decides: open, or still loading (no link yet).
  const first = days.find((day) => day.data?.state !== 'closed')
  return first?.data?.state === 'open' ? first.data.date : null
}
