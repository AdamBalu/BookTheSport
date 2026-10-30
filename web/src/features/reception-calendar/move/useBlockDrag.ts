import {
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react'

import { mockupTokens } from 'src/app/tokens'

import {
  cellAtPoint,
  dragCell,
  type GridColumn,
  type GridItem,
  type GridMetrics,
  type GridRow,
  isMovable,
  rowsOfMinutes,
  type SlotFit,
} from '../grid/gridLayout'
import { type GridMove, type MoveTarget, type MovingBooking, movingMinutes } from './moveMode.types'

import type { CalendarBookingDto } from 'src/api/model'

const { receptionCalendar: cal } = mockupTokens

type Press = {
  pointerId: number
  x: number
  y: number
  element: HTMLElement
  moving: MovingBooking
  itemRow: number
  columnKey: string
  active: boolean
  timer: ReturnType<typeof setTimeout> | null
  // How many rows under the block's top the pointer took hold of it.
  grabRow: number
}

// Where the ghost is while dragging: a target and whether it could land there.
export type DragOver = { target: MoveTarget; fit: SlotFit }

export type BlockDragHandlers = {
  onPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerMove?: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerUp?: (event: ReactPointerEvent<HTMLElement>) => void
  onPointerCancel?: (event: ReactPointerEvent<HTMLElement>) => void
  onClickCapture?: (event: MouseEvent<HTMLElement>) => void
  onContextMenu?: (event: MouseEvent<HTMLElement>) => void
}

const metricsOf = (root: HTMLElement): GridMetrics => {
  const box = root.getBoundingClientRect()
  return {
    left: box.left,
    top: box.top,
    width: box.width,
    header: root.querySelector('.ch')?.getBoundingClientRect().height ?? 0,
    rowHeight: root.querySelector('.ln')?.getBoundingClientRect().height ?? 1,
  }
}

type DragOptions = {
  columns: readonly GridColumn[]
  rows: readonly GridRow[]
  slotMinutes: number
  root: RefObject<HTMLElement | null>
  move: GridMove
  // The drag took hold of a block: move mode starts.
  onBegin: (moving: MovingBooking) => void
  // It was let go: the booking's panel opens only now, so the grid does not narrow under the pointer.
  onLand: (bookingId: string) => void
}

// Dragging a block to another time or court (G-R20, native Pointer Events): a mouse takes hold after a few pixels, a
// finger after a long press, so a swipe still scrolls the day. The ghost snaps to the slot grid; a drop where the
// booking fits picks that target, anywhere else it springs back. Esc lets go.
export const useBlockDrag = ({ columns, rows, slotMinutes, root, move, onBegin, onLand }: DragOptions) => {
  const press = useRef<Press | null>(null)
  const dragged = useRef(false)
  const [dragging, setDragging] = useState(false)
  const [over, setOver] = useState<DragOver | null>(null)

  const clear = () => {
    if (press.current?.timer) clearTimeout(press.current.timer)
    press.current = null
    setDragging(false)
    setOver(null)
  }

  const overAt = (held: Press, x: number, y: number): DragOver | null => {
    const grid = root.current
    if (!grid) return null
    const cell = cellAtPoint(metricsOf(grid), cal.timeColumn, { columns: columns.length, rows: rows.length }, { x, y })
    const column = columns[cell.column]
    if (!column) return null
    const slot = dragCell(column, rows, Math.max(0, cell.row - held.grabRow), slotMinutes, held.moving)
    if (!slot) return null
    return {
      fit: slot.fit,
      target: {
        resourceId: column.source.resourceId,
        resourceName: column.source.resourceName,
        date: column.source.date,
        startMinute: slot.minute,
        startsAt: slot.startsAt,
        columnKey: column.source.key,
        row: slot.row,
        rows: rowsOfMinutes(movingMinutes(held.moving)),
      },
    }
  }

  const takeHold = (held: Press) => {
    held.active = true
    held.element.setPointerCapture(held.pointerId)
    const grid = root.current
    if (grid) {
      const pointerRow = cellAtPoint(
        metricsOf(grid),
        cal.timeColumn,
        { columns: columns.length, rows: rows.length },
        { x: held.x, y: held.y },
      ).row
      held.grabRow = Math.max(0, pointerRow - held.itemRow)
    }
    setDragging(true)
    setOver(overAt(held, held.x, held.y))
    onBegin(held.moving)
  }

  const handlersOf = (column: GridColumn, item: GridItem, booking: CalendarBookingDto): BlockDragHandlers => {
    if (!isMovable(booking, column.now)) return {}
    return {
      onPointerDown: (event) => {
        dragged.current = false
        if (event.button !== 0) return
        const held: Press = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          element: event.currentTarget,
          moving: {
            id: booking.id,
            version: booking.version,
            activityId: booking.activityId,
            customerName: booking.customerName,
            resourceId: column.source.resourceId,
            resourceName: column.source.resourceName,
            date: column.source.date,
            startMinute: booking.startMinute,
            endMinute: booking.endMinute,
          },
          itemRow: item.row,
          columnKey: column.source.key,
          active: false,
          timer: null,
          grabRow: 0,
        }
        if (event.pointerType === 'touch')
          held.timer = setTimeout(() => {
            takeHold(held)
          }, cal.longPress)
        press.current = held
      },
      onPointerMove: (event) => {
        const held = press.current
        if (!held) return
        if (held.active) {
          setOver(overAt(held, event.clientX, event.clientY))
          return
        }
        if (Math.hypot(event.clientX - held.x, event.clientY - held.y) < cal.dragThreshold) return
        // A finger moving before the long press is a scroll, a mouse moving is a drag.
        if (event.pointerType === 'touch') clear()
        else takeHold(held)
      },
      onPointerUp: (event) => {
        const held = press.current
        if (!held?.active) {
          clear()
          return
        }
        dragged.current = true
        const landed = overAt(held, event.clientX, event.clientY)
        clear()
        onLand(held.moving.id)
        if (landed?.fit === 'fit') move.pick(landed.target)
        else if (landed?.fit !== 'same')
          move.bounceFrom(landed?.target ?? { columnKey: held.columnKey, row: held.itemRow })
      },
      onPointerCancel: clear,
      // The click that ends a drag opens nothing.
      onClickCapture: (event) => {
        if (!dragged.current) return
        dragged.current = false
        event.stopPropagation()
      },
      onContextMenu: (event) => {
        if (press.current) event.preventDefault()
      },
    }
  }

  // While dragging, the page must not scroll under a finger and Esc lets go.
  useEffect(() => {
    if (!dragging) return undefined
    const holdPage = (event: TouchEvent) => {
      event.preventDefault()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (press.current?.timer) clearTimeout(press.current.timer)
      press.current = null
      setDragging(false)
      setOver(null)
    }
    document.addEventListener('touchmove', holdPage, { passive: false })
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('touchmove', holdPage)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [dragging])

  return { over, handlersOf }
}
