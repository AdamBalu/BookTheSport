import { type RefObject, useLayoutEffect, useRef } from 'react'

import { motion, reducedMotionQuery } from 'src/app/motion'
import { mockupTokens } from 'src/app/tokens'

const { pickEnter, pickEnterReduced, pickRise, pickSpread } = mockupTokens.courtMap

const ITEMS = '[data-row-item]'
const RISE = [
  { opacity: 0, transform: `translateY(${String(pickRise)}px)` },
  { opacity: 1, transform: 'none' },
]
const FADE = [{ opacity: 0 }, { opacity: 1 }]

// A toggle on the map changes what the rows show: what is new in a row on screen eases in, a touch later further down the
// screen. An element animates once, as it arrives, so what stays never moves and quick toggles have nothing to stack. The
// rows are read at the tap and compared by element; the snapshot then follows every commit, since the router may commit an
// earlier tap's change after a later tap.
export const useRowsEnter = (host: RefObject<HTMLElement | null>, changeKey: string) => {
  const known = useRef<Set<Element> | null>(null)
  useLayoutEffect(() => {
    if (!known.current || !host.current) return
    const items = host.current.querySelectorAll(ITEMS)
    const reduced = window.matchMedia(reducedMotionQuery).matches
    const first = Math.max(host.current.getBoundingClientRect().top, 0)
    const height = window.innerHeight
    for (const item of items) {
      if (known.current.has(item)) continue
      const { top, bottom } = item.getBoundingClientRect()
      if (bottom <= 0 || top >= height) continue
      const down = Math.max(top - first, 0) / (height - first)
      item.animate(reduced ? FADE : RISE, {
        duration: reduced ? pickEnterReduced : pickEnter,
        delay: reduced ? 0 : pickSpread * down,
        easing: motion.ease,
        fill: 'backwards',
      })
    }
    known.current = new Set(items)
  }, [host, changeKey])
  return () => {
    known.current = new Set(host.current?.querySelectorAll(ITEMS))
  }
}
