import { useLayoutEffect, useRef, useState } from 'react'

import { motion } from 'src/app/motion'

// Keeps a closed panel's booking mounted until its exit has finished. `expanded` turns true one commit after the panel
// appears, with the collapsed column measured in between, so the browser has a width to animate from; a panel already
// open on load, or remounted by the day/week switch, starts expanded and does not animate.
export const usePanelPresence = (bookingId: string | null) => {
  const [id, setId] = useState(bookingId)
  const [expanded, setExpanded] = useState(bookingId !== null)
  const slot = useRef<HTMLDivElement>(null)
  if (bookingId !== null && bookingId !== id) setId(bookingId)
  const open = bookingId !== null

  useLayoutEffect(() => {
    if (open) {
      slot.current?.getBoundingClientRect()
      setExpanded(true)
      return undefined
    }
    setExpanded(false)
    const timer = window.setTimeout(() => {
      setId(null)
    }, motion.state)
    return () => {
      window.clearTimeout(timer)
    }
  }, [open])

  return { id, expanded: open && expanded, slot }
}
