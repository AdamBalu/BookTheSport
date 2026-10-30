import { useEffect, useState } from 'react'

const TICK_MS = 30_000

// The current instant, re-read on a timer so a badge that depends on the clock turns over while the page stays open.
export const useNow = () => {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now())
    }, TICK_MS)
    return () => {
      clearInterval(timer)
    }
  }, [])
  return now
}
