import { useEffect, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { getPublicOpeningHoursGetQueryKey } from 'src/api/endpoints/opening-hours/opening-hours'
import { wallClock } from 'src/utils/localTime'

const TICK_MS = 30_000

// The current instant, re-read on a timer so the open / closed badge turns over while the page stays open; once the
// centre's calendar has moved past the card's `today`, the hours are fetched again (the api decides what today is).
export const useHoursClock = (today: string, timeZone: string) => {
  const queryClient = useQueryClient()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => {
      const at = Date.now()
      setNow(at)
      if (wallClock(at, timeZone).date !== today) {
        void queryClient.invalidateQueries({ queryKey: getPublicOpeningHoursGetQueryKey() })
      }
    }, TICK_MS)
    return () => {
      clearInterval(timer)
    }
  }, [queryClient, today, timeZone])
  return now
}
