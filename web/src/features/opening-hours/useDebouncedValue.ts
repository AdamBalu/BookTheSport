import { useEffect, useState } from 'react'

// The value once it has stayed the same for `delayMs` (a timer, the effect's external sync).
export const useDebouncedValue = (value: string, delayMs: number) => {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => {
      setSettled(value)
    }, delayMs)
    return () => {
      clearTimeout(timer)
    }
  }, [value, delayMs])
  return settled
}
