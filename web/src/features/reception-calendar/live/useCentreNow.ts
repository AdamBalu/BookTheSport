import { useEffect, useState } from 'react'

import { useCentre } from 'src/centre/useCentre'
import { wallClock } from 'src/utils/localTime'

const MINUTE_MS = 60_000

// The centre's date and minute now, on the server's clock (`serverNow` of the view, read at `readAt`), moved on every
// minute so the now line and the faded past follow it without a refetch (§2.2).
export const useCentreNow = (serverNow: string | undefined, readAt: number) => {
  const { timezone } = useCentre()
  const [tick, setTick] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => {
      setTick(Date.now())
    }, MINUTE_MS)
    return () => {
      window.clearInterval(timer)
    }
  }, [])
  if (serverNow === undefined) return null
  const skew = Date.parse(serverNow) - readAt
  return wallClock(Math.max(tick, readAt) + skew, timezone)
}
