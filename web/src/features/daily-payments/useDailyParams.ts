import { useSearchParams } from 'react-router'

import { useCentre } from 'src/centre/useCentre'
import { centreToday } from 'src/utils/localTime'

type ParamKey = 'date' | 'staff' | 'tab'

const DATE = /^\d{4}-\d{2}-\d{2}$/u

// The screen's state lives in the URL, ids and dates only, so a looked-up day survives a reload. A change replaces the
// history entry: the back button leaves the screen.
export const useDailyParams = () => {
  const [search, setSearch] = useSearchParams()
  const { timezone } = useCentre()
  const dateParam = search.get('date')
  const update = (change: Partial<Record<ParamKey, string | null>>) => {
    setSearch(
      (current) => {
        const next = new URLSearchParams(current)
        for (const [key, value] of Object.entries(change)) {
          if (value === null) next.delete(key)
          else next.set(key, value)
        }
        return next
      },
      { replace: true },
    )
  }
  return {
    tab: search.get('tab') === 'open' ? 'open' : 'day',
    date: dateParam !== null && DATE.test(dateParam) ? dateParam : centreToday(timezone),
    staffMemberId: search.get('staff'),
    update,
  }
}
