import { type RefObject, useLayoutEffect, useRef } from 'react'

type Anchor = { row: Element; top: number }

const rowInSight = (host: Element): Anchor | null => {
  const column = host.querySelector('section')
  const head = column?.querySelector('h2')
  if (!column || !head) return null
  const under = head.getBoundingClientRect().bottom
  for (const row of column.querySelectorAll('[data-resource-ids]')) {
    const { top } = row.getBoundingClientRect()
    if (top >= under) return { row, top }
  }
  return null
}

// A toggle on the map changes the height of every row at once, also those above the screen: the first row in sight of the
// first column stays where it is. Safari has no scroll anchoring of its own, and the rows change one commit after the tap.
export const useRowAnchor = (host: RefObject<HTMLElement | null>, changeKey: string) => {
  const anchor = useRef<Anchor | null>(null)
  useLayoutEffect(() => {
    const held = anchor.current
    anchor.current = null
    if (!held?.row.isConnected) return
    const moved = held.row.getBoundingClientRect().top - held.top
    if (moved !== 0) window.scrollBy(0, moved)
  }, [changeKey])
  return () => {
    anchor.current = host.current && rowInSight(host.current)
  }
}
