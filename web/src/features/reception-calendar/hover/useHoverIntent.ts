import { useEffect, useRef, useState } from 'react'

import { motion } from 'src/app/motion'
import { mockupTokens } from 'src/app/tokens'

// `read`: the pointer stayed, so the card may read (and log) the summary. `switching`: the open card moves to another block.
type Shown = { id: string; anchor: HTMLElement; read: boolean; switching: boolean }

// The hover card opens after a short rest on a block or keyboard focus (§2.8): a pointer crossing the grid opens nothing.
// With a card open the next block takes it over at once, showing what the grid knows, and reads only if the pointer rests
// there, so a sweep logs nothing. Leaving closes it after the track-out beat, so the pointer can cross into the card.
export const useHoverIntent = () => {
  const [shown, setShown] = useState<Shown | null>(null)
  const [leaving, setLeaving] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const clear = () => {
    window.clearTimeout(timer.current)
  }
  useEffect(() => clear, [])
  const readAfterRest = (id: string) => {
    timer.current = window.setTimeout(() => {
      setShown((current) => (current?.id === id ? { ...current, read: true } : current))
    }, mockupTokens.receptionCalendar.hoverDelay)
  }

  return {
    shown,
    leaving,
    start: (id: string, anchor: HTMLElement) => {
      clear()
      setLeaving(false)
      if (shown?.id === id) {
        if (!shown.read) readAfterRest(id)
        return
      }
      if (shown) {
        setShown({ id, anchor, read: false, switching: true })
        readAfterRest(id)
        return
      }
      timer.current = window.setTimeout(() => {
        setShown({ id, anchor, read: true, switching: false })
      }, mockupTokens.receptionCalendar.hoverDelay)
    },
    end: () => {
      clear()
      timer.current = window.setTimeout(() => {
        setLeaving(true)
        timer.current = window.setTimeout(() => {
          setShown(null)
          setLeaving(false)
        }, motion.exit)
      }, motion.trackOut)
    },
    keep: () => {
      clear()
      setLeaving(false)
      if (shown && !shown.read) setShown({ ...shown, read: true })
    },
    close: () => {
      clear()
      setLeaving(false)
      setShown(null)
    },
  }
}
