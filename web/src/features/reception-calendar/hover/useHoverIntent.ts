import { useEffect, useRef, useState } from 'react'

import { motion } from 'src/app/motion'
import { mockupTokens } from 'src/app/tokens'

type Shown = { id: string; anchor: HTMLElement }

// The hover card opens after 400 ms of hover or keyboard focus on one block (§2.8): a pointer sweeping across the day
// asks for nothing. Leaving closes it after the track-out beat, so the pointer can cross into the card.
export const useHoverIntent = () => {
  const [shown, setShown] = useState<Shown | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const clear = () => {
    window.clearTimeout(timer.current)
  }
  useEffect(() => clear, [])

  return {
    shown,
    start: (id: string, anchor: HTMLElement) => {
      clear()
      if (shown?.id === id) return
      timer.current = window.setTimeout(() => {
        setShown({ id, anchor })
      }, mockupTokens.receptionCalendar.hoverDelay)
    },
    end: () => {
      clear()
      timer.current = window.setTimeout(() => {
        setShown(null)
      }, motion.trackOut)
    },
    keep: clear,
    close: () => {
      clear()
      setShown(null)
    },
  }
}
