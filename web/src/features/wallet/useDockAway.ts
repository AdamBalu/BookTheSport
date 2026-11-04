import { type RefObject, useEffect, useState } from 'react'

import { mockupTokens } from 'src/app/tokens'

const { dockAwayDelta } = mockupTokens.wallet

// The phone's dock steps away while the customer reads down the entries and comes back on the way up; reaching the end
// leaves it away, so it doesn't flash back mid-read (owner, 2026-11-04). Only past the amounts, so it never leaves
// anyone choosing one. The scroll is the effect's external sync; it reads once a frame and sets state only on a turn.
export const useDockAway = (amounts: RefObject<HTMLElement | null>, enabled: boolean) => {
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (!enabled) return undefined
    let last = window.scrollY
    let frame = 0
    const read = () => {
      frame = 0
      const end = document.documentElement.scrollHeight - window.innerHeight
      const at = Math.min(Math.max(0, window.scrollY), end)
      if (Math.abs(at - last) < dockAwayDelta) return
      const down = at > last
      last = at
      const past = (amounts.current?.getBoundingClientRect().bottom ?? 0) < 0
      setAway(down && past)
    }
    const onScroll = () => {
      frame ||= requestAnimationFrame(read)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [amounts, enabled])
  return enabled && away
}
