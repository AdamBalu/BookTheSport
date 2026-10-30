import { useEffect, useState } from 'react'

// The value once it has stayed the same for `delayMs` (a timer, the effect's external sync); compare by value, so
// pass a string or a primitive key.
export const useDebouncedValue = <T>(value: T, delayMs: number) => {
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
