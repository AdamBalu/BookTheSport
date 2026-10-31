import { useCallback, useLayoutEffect, useRef } from 'react'

// A function that keeps one identity and always runs the latest render's version, for a memoised child's event handler.
export const useLatestCallback = <Args extends unknown[], Result>(callback: (...args: Args) => Result) => {
  const latest = useRef(callback)
  useLayoutEffect(() => {
    latest.current = callback
  })
  return useCallback((...args: Args) => latest.current(...args), [])
}
