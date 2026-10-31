import { useEffect, useState } from 'react'

const TICK_MS = 1000

// What is left of a hold on this device's clock; a one-second timer is the effect's external sync.
export const useHoldClock = (deadline: number) => {
  const [now, setNow] = useState(() => Date.now())
  const left = Math.max(0, deadline - now)
  const running = left > 0
  useEffect(() => {
    if (!running) return undefined
    const timer = setInterval(() => {
      setNow(Date.now())
    }, TICK_MS)
    return () => {
      clearInterval(timer)
    }
  }, [running])
  return left
}
