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
// Touch keeps scrolling and tapping; a plain click stays a tap.
const keyOf = (blocks: readonly Block[]) => JSON.stringify(blocks)
const PRIMARY_BUTTON = 1

export const useTimelineDrag = (
  chosen: readonly Block[],
  preview: (resourceId: string, anchor: number, target: number) => Block[] | null,
  commit: (resourceId: string, anchor: number, target: number) => void,
) => {
  const press = useRef<Press | null>(null)
  const swallow = useRef(false)
  // `until`: after the release the preview stays until the committed blocks (the URL) render, so no frame shows the
  // blocks from before the drag (the owner saw that flicker).
  const [shown, setShown] = useState<{ blocks: Block[] | null; until: string | null } | null>(null)
  const key = keyOf(chosen)
  // Dropped once the committed blocks arrived, or returning to the blocks from before the drag would bring it back.
  if (shown && shown.until !== null && shown.until !== key) setShown(null)

  // A drag's click goes to the capturing grid, so a cell usually never sees it and only the next input can disarm.
  const disarm = () => {
    swallow.current = false
  }
  const abandon = () => {
    press.current = null
    setShown(null)
  }
  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    disarm()
    if (event.pointerType !== 'mouse' || event.button !== 0) return
    const cell = cellOf(event.target as Element)
    if (!cell) return
    press.current = { resourceId: cell.resourceId, anchor: cell.minute, target: cell.minute, moved: false }
  }
  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const current = press.current
    if (!current) return
    // The release happened where the grid could not hear it (outside it before any capture, or in another window).
    if ((event.buttons & PRIMARY_BUTTON) === 0) {
      event.currentTarget.releasePointerCapture(event.pointerId)
      abandon()
      return
    }
    const cell = cellOf(document.elementFromPoint(event.clientX, event.clientY))
    if (cell?.resourceId !== current.resourceId || cell.minute === current.target) return
    // Captured only once it is a drag: a captured plain click would land on the grid, not on the cell.
    if (!current.moved) event.currentTarget.setPointerCapture(event.pointerId)
    press.current = { ...current, target: cell.minute, moved: true }
    setShown({ blocks: preview(current.resourceId, current.anchor, cell.minute), until: null })
  }
  const onPointerUp = () => {
    const current = press.current
    press.current = null
    if (!current?.moved) {
      setShown(null)
      return
    }
    setShown((last) => last && { ...last, until: keyOf(chosen) })
    swallow.current = true
    commit(current.resourceId, current.anchor, current.target)
  }
  // True for a click on a cell straight after a drag's release (a browser that does not retarget it to the capture).
  const swallowed = () => {
    const was = swallow.current
    swallow.current = false
    return was
  }
  const active = shown && (shown.until === null || shown.until === keyOf(chosen)) ? shown.blocks : null
  return {
    shown: active,
    swallowed,
    handlers: { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: abandon, onKeyDownCapture: disarm },
  }
}
