import { type PointerEvent, useRef, useState } from 'react'

import type { Block } from './timeline.model'

type Press = { resourceId: string; anchor: number; target: number; moved: boolean }

const cellOf = (element: Element | null) => {
  const cell = element?.closest<HTMLElement>('[data-cell]')
  const [resourceId, minute] = (cell?.dataset.cell ?? '').split('@')
  return resourceId && minute ? { resourceId, minute: Number(minute) } : null
}

// Mouse drag along one court (owner 2026-10-30), as the day range picker does it: the drag captures the pointer,
// the cell under it comes from `elementFromPoint`, the blocks preview while it moves and the release commits them.
// Touch keeps scrolling and tapping; a plain click stays a tap (the click after a drag is swallowed).
export const useTimelineDrag = (
  preview: (resourceId: string, anchor: number, target: number) => Block[] | null,
  commit: (resourceId: string, anchor: number, target: number) => void,
) => {
  const press = useRef<Press | null>(null)
  const swallow = useRef(false)
  const [shown, setShown] = useState<Block[] | null>(null)

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    const cell = cellOf(event.target as Element)
    if (!cell) return
    press.current = { resourceId: cell.resourceId, anchor: cell.minute, target: cell.minute, moved: false }
  }
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const current = press.current
    if (!current) return
    const cell = cellOf(document.elementFromPoint(event.clientX, event.clientY))
    if (cell?.resourceId !== current.resourceId || cell.minute === current.target) return
    // Captured only once it is a drag: a captured plain click would land on the grid, not on the cell.
    if (!current.moved) event.currentTarget.setPointerCapture(event.pointerId)
    press.current = { ...current, target: cell.minute, moved: true }
    setShown(preview(current.resourceId, current.anchor, cell.minute))
  }
  const onPointerUp = () => {
    const current = press.current
    press.current = null
    setShown(null)
    if (!current?.moved) return
    swallow.current = true
    commit(current.resourceId, current.anchor, current.target)
  }
  // True once for the click a drag's release produces.
  const swallowed = () => {
    const was = swallow.current
    swallow.current = false
    return was
  }
  return { shown, swallowed, handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp } }
}
