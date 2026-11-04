import { type CSSProperties, type ReactNode, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import { mockupTokens } from 'src/app/tokens'
import { useCurrencySign } from 'src/centre/useMoney'
import { formatMinute } from 'src/utils/localTime'

import { BookingHoverCard } from '../hover/BookingHoverCard'
import { useHoverIntent } from '../hover/useHoverIntent'
import { useIdleSummaries } from '../hover/useIdleSummaries'
import { MoveGhosts } from '../move/MoveGhosts'
import { movingMinutes } from '../move/moveMode.types'
import { useBlockDrag } from '../move/useBlockDrag'
import { BookingBlock } from './BookingBlock'
import { Grid, Scroll } from './CalendarGrid.styles'
import { ClosedNotes } from './ClosedNotes'
import { area } from './gridArea'
import { type GridColumn, type GridItem, type GridRow, type GridSlot, isPast, rowsOfMinutes } from './gridLayout'
import { useBoxedGrid } from './useBoxedGrid'
import { bookingNavKey, slotNavKey, useGridKeyboard } from './useGridKeyboard'
import { useKeptScroll } from './useKeptScroll'

import type { GridMove } from '../move/moveMode.types'
import type { CalendarBookingDto } from 'src/api/model'

const { receptionCalendar: cal, space } = mockupTokens
const MINUTES_PER_HOUR = 60
const PERCENT = 100

type GridHeader = { key: string; label: string; adornment?: ReactNode; today?: boolean }
// The now line over the columns from `from` up to `to`, in `row` and `fraction` of it down.
type NowLine = { from: number; to: number; row: number; fraction: number }

type CalendarGridProps = {
  label: string
  headers: readonly GridHeader[]
  rows: readonly GridRow[]
  columns: readonly GridColumn[]
  places: readonly string[]
  now: NowLine | null
  arrived: ReadonlySet<string>
  settled: boolean
  openId: string | null
  panelMounted: boolean
  // The week draws "Zavřeno" in its striped time; the day only the stripes.
  closedNotes?: boolean
  slotMinutes: number
  move: GridMove
  flagOf: (column: GridColumn, booking: CalendarBookingDto) => string | null
  // Without it the free slots offer nothing (an archived activity takes no new booking), except as a move's target.
  onSlot?: (column: GridColumn, slot: GridSlot) => void
  onOpen: (bookingId: string) => void
  onEscape: () => void
}

const laned = (column: number, item: GridItem) =>
  ({
    ...area(column, item.row, item.rows),
    '--lane-start': `${String((item.lane / item.lanes) * PERCENT)}%`,
    '--lane-end': `${String(((item.lanes - item.lane - 1) / item.lanes) * PERCENT)}%`,
  }) as CSSProperties

// The reception grid (CAL-1, CAL-5, BKG-17), shared by the day (courts as columns) and the week (days as columns):
// the sticky header and time column, half-hour lines, closed time striped, closures, the now line, the free slots'
// "+" and the booking blocks with their hover card. A grid wider than the page scrolls in its own box (G-R9).
export const CalendarGrid = ({
  label,
  headers,
  rows,
  columns: laidOut,
  places,
  now,
  arrived,
  settled,
  openId,
  panelMounted,
  closedNotes = false,
  slotMinutes,
  move,
  flagOf,
  onSlot,
  onOpen,
  onEscape,
}: CalendarGridProps) => {
  const { t } = useTranslation()
  const columns = onSlot || move.moving ? laidOut : laidOut.map((column) => ({ ...column, slots: [] }))
  const root = useRef<HTMLDivElement>(null)
  const { boxed, ref } = useBoxedGrid(cal.timeColumn + columns.length * cal.columnMin, panelMounted)
  const kept = useKeptScroll(boxed, root, openId)
  const currencySign = useCurrencySign()
  const hover = useHoverIntent()
  useIdleSummaries({ columns, root, paused: move.moving !== null })
  const keyboard = useGridKeyboard(columns, root, () => {
    hover.close()
    onEscape()
  })
  const drag = useBlockDrag({
    columns,
    rows,
    slotMinutes,
    root,
    move,
    onBegin: (moving) => {
      hover.close()
      move.start(moving)
    },
    onLand: onOpen,
  })
  const hovered = columns
    .flatMap((column) => column.items.map((item) => ({ column, item })))
    .find(({ item }) => item.kind === 'booking' && item.booking.id === hover.shown?.id)
  const step = (column: number) => `s${String(Math.min(column, space.staggerCap))}`

  return (
    <Scroll ref={ref} boxed={boxed} onScroll={kept.onScroll}>
      <Grid
        ref={root}
        role="group"
        aria-label={label}
        columns={columns.length}
        rowCount={rows.length}
        settled={settled}
        onFocus={keyboard.onFocus}
      >
        <span className="ch" aria-hidden />
        {headers.map((header) => (
          <span key={header.key} className={`ch${header.today ? ' today' : ''}`}>
            <span className="name">{header.label}</span>
            {header.adornment}
          </span>
        ))}
        {rows.map((row, index) => {
          const half = row.minute % MINUTES_PER_HOUR !== 0
          return [
            <span key={row.key} className={`tl${half ? ' half' : ''}`} style={area(-1, index)}>
              {half ? null : formatMinute(row.minute)}
            </span>,
            ...columns.map((column, at) => (
              <span
                key={`${row.key}|${column.source.key}`}
                className={`ln${half ? ' half' : ''}${column.off[index] ? ' off' : ''}`}
                style={area(at, index)}
              />
            )),
          ]
        })}
        {closedNotes && <ClosedNotes columns={columns} />}
        {columns.map((column, at) =>
          column.items.map((item) =>
            item.kind === 'closure' ? (
              <span
                key={`c:${item.closure?.closureId ?? column.source.key}`}
                className="closure"
                style={laned(at, item)}
              >
                {item.closure?.reason ?? t('receptionCalendar.closed')}
              </span>
            ) : (
              <BookingBlock
                key={item.booking.id}
                booking={item.booking}
                place={places[at] ?? ''}
                past={isPast(item.booking, column.now)}
                currencySign={currencySign}
                className={`${step(at)}${arrived.has(item.booking.id) ? ' arrive' : ''}${openId === item.booking.id ? ' open' : ''}${move.moving?.id === item.booking.id ? ' moving' : ''}`}
                style={laned(at, item)}
                navKey={bookingNavKey(item.booking.id)}
                drag={drag.handlersOf(column, item, item.booking)}
                tabIndex={keyboard.tabIndexOf(bookingNavKey(item.booking.id))}
                onOpen={() => {
                  hover.close()
                  onOpen(item.booking.id)
                }}
                onHoverStart={(anchor) => {
                  if (!move.moving) hover.start(item.booking.id, anchor)
                }}
                onHoverEnd={hover.end}
                onKeyDown={keyboard.onKeyDown}
              />
            ),
          ),
        )}
        {columns.map((column, at) =>
          column.slots.map((slot) => {
            const navKey = slotNavKey(column.source.key, slot.startsAt)
            return (
              <button
                key={navKey}
                type="button"
                className={move.moving ? 'plus fit' : 'plus'}
                style={area(at, slot.row, slot.rows)}
                data-nav={navKey}
                tabIndex={keyboard.tabIndexOf(navKey)}
                aria-label={t(move.moving ? 'receptionBooking.move.here' : 'receptionCalendar.slot', {
                  time: formatMinute(slot.minute),
                  place: places[at] ?? '',
                })}
                onClick={() => {
                  if (!move.moving) {
                    onSlot?.(column, slot)
                    return
                  }
                  move.pick({
                    resourceId: column.source.resourceId,
                    resourceName: column.source.resourceName,
                    date: column.source.date,
                    startMinute: slot.minute,
                    startsAt: slot.startsAt,
                    columnKey: column.source.key,
                    row: slot.row,
                    rows: rowsOfMinutes(movingMinutes(move.moving)),
                  })
                }}
                onKeyDown={keyboard.onKeyDown}
              />
            )
          }),
        )}
        <MoveGhosts columns={columns} move={move} over={drag.over} />
        {now && (
          <span
            className="now"
            aria-hidden
            style={
              {
                gridColumn: `${String(now.from + 2)} / span ${String(now.to - now.from)}`,
                gridRow: now.row + 2,
                '--now': now.fraction,
              } as CSSProperties
            }
          />
        )}
      </Grid>
      {hover.shown && hovered?.item.kind === 'booking' && (
        <BookingHoverCard
          booking={hovered.item.booking}
          resourceName={hovered.column.source.resourceName}
          anchor={hover.shown.anchor}
          flag={flagOf(hovered.column, hovered.item.booking)}
          read={hover.shown.read}
          switching={hover.shown.switching}
          leaving={hover.leaving}
          onOpen={() => {
            const id = hover.shown?.id
            hover.close()
            if (id) onOpen(id)
          }}
          onEnter={hover.keep}
          onLeave={hover.end}
          onDismiss={hover.close}
        />
      )}
    </Scroll>
  )
}
