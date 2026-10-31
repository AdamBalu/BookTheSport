import { useRef } from 'react'

export const REPEAT_IGNORED_MS = 3000

// One read of a code, however it arrived: the same code is ignored for 3 s, also from the end of a pause, then read
// again; another code passes at once. A code read while paused does nothing.
export const useRepeatGuard = () => {
  const last = useRef<{ code: string; at: number } | null>(null)
  return (code: string, paused: boolean) => {
    const now = Date.now()
    const seen = last.current?.code === code ? last.current : null
    if (paused) {
      if (seen) last.current = { code, at: now }
      return false
    }
    if (seen && now - seen.at < REPEAT_IGNORED_MS) return false
    last.current = { code, at: now }
    return true
  }
}
