import { useEffect, useState } from 'react'

import { motion } from 'src/app/motion'

// The booking the open panel shows: another one takes its place once the shown one has faded out.
export const useBookingSwap = (bookingId: string) => {
  const [shownId, setShownId] = useState(bookingId)
  const [swapped, setSwapped] = useState(false)
  const leaving = shownId !== bookingId

  useEffect(() => {
    if (!leaving) return undefined
    const timer = window.setTimeout(() => {
      setShownId(bookingId)
      setSwapped(true)
    }, motion.exit)
    return () => {
      window.clearTimeout(timer)
    }
  }, [bookingId, leaving])

  return { shownId, leaving, swapped }
}
