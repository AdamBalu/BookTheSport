import { useEffect, useState } from 'react'

import { mockupTokens } from './tokens'

const SUBPIXEL = 1
const NO_EDGES = { above: false, below: false }

// Clear of the fade, so the active link never sits under it.
const reveal = (box: HTMLElement, link: Element) => {
  const inset = mockupTokens.space.sidebarRailFade
  const { top, bottom } = box.getBoundingClientRect()
  const item = link.getBoundingClientRect()
  if (item.top < top + inset) box.scrollTop -= top + inset - item.top
  else if (item.bottom > bottom - inset) box.scrollTop += item.bottom - bottom + inset
}

// The sidebar's scrolling links: which edges have more behind them, and the active link kept in sight. It watches the
// DOM rather than the route, since the admin links arrive only once the signed-in staff member has loaded.
export const useSideLinksScroll = () => {
  const [box, setBox] = useState<HTMLElement | null>(null)
  const [edges, setEdges] = useState(NO_EDGES)
  useEffect(() => {
    if (box === null) return undefined
    const measure = () => {
      const above = box.scrollTop > SUBPIXEL
      const below = box.scrollTop + box.clientHeight < box.scrollHeight - SUBPIXEL
      setEdges((seen) => (seen.above === above && seen.below === below ? seen : { above, below }))
    }
    let active: Element | null = null
    const sync = () => {
      const link = box.querySelector('[aria-current="page"]')
      if (link !== null && link !== active) reveal(box, link)
      active = link
      measure()
    }
    sync()
    box.addEventListener('scroll', measure, { passive: true })
    const resize = new ResizeObserver(measure)
    resize.observe(box)
    const links = new MutationObserver(sync)
    links.observe(box, { subtree: true, childList: true, attributeFilter: ['aria-current'] })
    return () => {
      box.removeEventListener('scroll', measure)
      resize.disconnect()
      links.disconnect()
    }
  }, [box])
  return { ref: setBox, edges }
}
