import { useRef } from 'react'

// A write answers 409 to a second request for the version it already moved on, and a button's `loading` only arrives
// with the next render: one shown version goes out once, whatever the render timing. A failed write gives it back.
export const useOncePerVersion = () => {
  const sent = useRef<string | null>(null)
  return {
    claim: (bookingId: string, version: number) => {
      const key = `${bookingId}:${String(version)}`
      if (sent.current === key) return false
      sent.current = key
      return true
    },
    release: () => {
      sent.current = null
    },
  }
}
