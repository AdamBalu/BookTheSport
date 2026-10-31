import { type RefObject, type UIEvent, useEffect, useEffectEvent, useLayoutEffect, useRef } from 'react'

import { motion, reducedMotionQuery } from 'src/app/motion'

import { boxedScrollTop } from './gridLayout'
import { bookingNavKey } from './useGridKeyboard'

// When the grid turns into its own scroll box, or back, the content stays where it was on screen: the page's scroll
// and the box's add up to the same as before (a shorter page has already clamped its own by the time this runs, so the
// last value it reported is remembered). The open booking also ends up inside the box; its sideways place can only be
// settled once the panel's column has grown.
export const useKeptScroll = (boxed: boolean, root: RefObject<HTMLDivElement | null>, openId: string | null) => {
  const pageTop = useRef(0)
  const boxTop = useRef(0)
  const wasBoxed = useRef(boxed)

  useEffect(() => {
    const read = () => {
      pageTop.current = window.scrollY
    }
    read()
    window.addEventListener('scroll', read, { passive: true })
    return () => {
      window.removeEventListener('scroll', read)
    }
  }, [])

  const keep = useEffectEvent(() => {
    const grid = root.current
    const box = grid?.parentElement
    if (!grid || !box) return undefined
    if (!boxed) {
      window.scrollTo(0, window.scrollY + boxTop.current)
      boxTop.current = 0
      return undefined
    }
    const before = pageTop.current
    const block = openId ? grid.querySelector<HTMLElement>(`[data-nav="${bookingNavKey(openId)}"]`) : null
    box.scrollTop = boxedScrollTop(
      before - window.scrollY,
      { height: box.clientHeight, header: grid.querySelector<HTMLElement>('.ch')?.offsetHeight ?? 0 },
      block && {
        top: block.getBoundingClientRect().top - grid.getBoundingClientRect().top,
        height: block.offsetHeight,
      },
    )
    boxTop.current = box.scrollTop
    window.scrollTo(0, before - box.scrollTop)
    if (!block) return undefined
    block.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    const timer = window.setTimeout(() => {
      block.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: window.matchMedia(reducedMotionQuery).matches ? 'auto' : 'smooth',
      })
    }, motion.state)
    return () => {
      window.clearTimeout(timer)
    }
  })

  useLayoutEffect(() => {
    if (wasBoxed.current === boxed) return undefined
    wasBoxed.current = boxed
    return keep()
  }, [boxed])

  return {
    onScroll: (event: UIEvent<HTMLElement>) => {
      boxTop.current = event.currentTarget.scrollTop
    },
  }
}
