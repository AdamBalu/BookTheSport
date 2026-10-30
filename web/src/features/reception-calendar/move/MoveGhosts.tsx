import { useTranslation } from 'react-i18next'

import { px } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { formatWindow } from 'src/utils/bookingFormat'

import { area } from '../grid/gridArea'
import { type GridColumn, rowsOfMinutes } from '../grid/gridLayout'
import { type GridMove, type MoveTarget, movingMinutes } from './moveMode.types'

import type { DragOver } from './useBlockDrag'
import type { CSSProperties } from 'react'

const { receptionCalendar: cal } = mockupTokens

type MoveGhostsProps = {
  columns: readonly GridColumn[]
  move: GridMove
  over: DragOver | null
}

// The booking at its target (G-R20): under the pointer while dragging, red with the reason over a place it cannot go,
// held there while the confirm is open; a ghost that could not land springs back to the block.
export const MoveGhosts = ({ columns, move, over }: MoveGhostsProps) => {
  const { t } = useTranslation()
  const { moving, bounce } = move
  if (!moving) return null
  const minutes = movingMinutes(moving)
  const rows = rowsOfMinutes(minutes)
  const columnOf = (key: string) => columns.findIndex((column) => column.source.key === key)

  const ghost = (target: MoveTarget, reason: string | null) => {
    const column = columnOf(target.columnKey)
    if (column < 0) return null
    return (
      <span className={`bk ghost${reason ? ' bad' : ''}`} style={area(column, target.row, target.rows)} aria-hidden>
        <span className="nm">
          <span>{moving.customerName}</span>
        </span>
        <span className="sub">
          {reason ??
            t('receptionBooking.move.ghost', {
              window: formatWindow(target.startMinute, target.startMinute + minutes),
              place: target.resourceName,
            })}
        </span>
      </span>
    )
  }

  const landing = () => {
    if (over) {
      const blocked = over.fit === 'taken' || over.fit === 'closed' || over.fit === 'past'
      return ghost(over.target, blocked ? t(`receptionBooking.move.blocked.${over.fit}`) : null)
    }
    return move.target && ghost(move.target, null)
  }

  const spring = () => {
    if (!bounce) return null
    const origin = columns.findIndex((column) =>
      column.items.some((item) => item.kind === 'booking' && item.booking.id === moving.id),
    )
    const item = columns[origin]?.items.find((entry) => entry.kind === 'booking' && entry.booking.id === moving.id)
    const from = columnOf(bounce.columnKey)
    if (!item || from < 0) return null
    const offset = {
      '--dx': `calc((100% + ${px(cal.blockMarginX * 2)}) * ${String(from - origin)})`,
      '--dy': `calc(var(--rh) * ${String(bounce.row - item.row)})`,
    } as CSSProperties
    return (
      <span className="bk ghost bounce" style={{ ...area(origin, item.row, rows), ...offset }} aria-hidden>
        <span className="nm">
          <span>{moving.customerName}</span>
        </span>
      </span>
    )
  }

  return (
    <>
      {landing()}
      {spring()}
    </>
  )
}
