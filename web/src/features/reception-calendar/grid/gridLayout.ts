import { type MovingBooking, movingMinutes } from '../move/moveMode.types'

import type {
  CalendarBookingDto,
  CalendarClosureDto,
  CalendarDayState,
  CalendarGridRowDto,
  CalendarMinuteRangeDto,
} from 'src/api/model'

// Rows are half hours on every activity (BKG-17); a 60-minute activity's slot covers two of them (G-R10).
export const ROW_MINUTES = 30

// `startsAt` marks a row where one of the activity's slots starts (an instant of the api's grid).
export type GridRow = { key: string; minute: number; startsAt: string | null }

const rowsBetween = (from: number, to: number) =>
  Array.from({ length: Math.max(0, Math.ceil((to - from) / ROW_MINUTES)) }, (_, index) => from + index * ROW_MINUTES)

// The day's half-hour rows over the span, walked along the api's grid of instants: the autumn DST day repeats the
// wall-clock minutes 120–179, and each repeat gets rows of its own keyed by its instant, never by its minute.
export const dayRows = (
  span: CalendarMinuteRangeDto,
  grid: readonly CalendarGridRowDto[],
  slotMinutes: number,
): GridRow[] => {
  const rows: GridRow[] = []
  let minute = span.startMinute
  const fill = (to: number) => {
    for (const at of rowsBetween(minute, to)) rows.push({ key: `m${String(at)}`, minute: at, startsAt: null })
  }
  for (const slot of grid) {
    if (slot.minute >= minute) fill(slot.minute)
    for (const [index, at] of rowsBetween(slot.minute, slot.minute + slotMinutes).entries())
      rows.push({ key: `${slot.startsAt}~${String(index)}`, minute: at, startsAt: index === 0 ? slot.startsAt : null })
    minute = slot.minute + slotMinutes
  }
  fill(span.endMinute)
  return rows.filter((row) => row.minute < span.endMinute)
}

// The week's half-hour rows: every day shares them, so they follow the wall clock over the span of the seven days.
export const weekRows = (span: CalendarMinuteRangeDto): GridRow[] =>
  rowsBetween(span.startMinute, span.endMinute).map((minute) => ({ key: `m${String(minute)}`, minute, startsAt: null }))

const inRow = (row: GridRow, minute: number) => row.minute <= minute && minute < row.minute + ROW_MINUTES

// The row a minute falls in (the first, on a repeated stretch); before the rows 0, after them their count.
export const rowAt = (rows: readonly GridRow[], minute: number) => {
  const index = rows.findIndex((row) => inRow(row, minute))
  if (index >= 0) return index
  return rows.length > 0 && minute < (rows[0]?.minute ?? 0) ? 0 : rows.length
}

// The row after the last one a range ending at `minute` covers, searched from its first row.
export const rowEnd = (rows: readonly GridRow[], from: number, minute: number) => {
  const index = rows.findIndex((row, at) => at > from && row.minute >= minute)
  return index < 0 ? rows.length : index
}

// Where the now line crosses the rows: the row and how far down it, or null outside them.
export const nowPosition = (rows: readonly GridRow[], minute: number | null) => {
  if (minute === null) return null
  const row = rows.findIndex((entry) => inRow(entry, minute))
  if (row < 0) return null
  return { row, fraction: (minute - (rows[row]?.minute ?? minute)) / ROW_MINUTES }
}

type Placed = { row: number; rows: number }
export type Laned<T> = T & { lane: number; lanes: number }

// Overlapping items of a column side by side (imported history is outside XC-7; a booking beside its closure, G-R4):
// a cluster of items that overlap one another shares its lane count, each item in the first free lane.
export const laneLayout = <T extends Placed>(items: readonly T[]): Laned<T>[] => {
  const sorted = [...items].sort((a, b) => a.row - b.row || b.rows - a.rows)
  const placed: Laned<T>[] = []
  let cluster: Laned<T>[] = []
  let ends: number[] = []
  const close = () => {
    for (const item of cluster) item.lanes = ends.length
    cluster = []
    ends = []
  }
  for (const item of sorted) {
    if (cluster.length > 0 && ends.every((end) => end <= item.row)) close()
    const free = ends.findIndex((end) => end <= item.row)
    const lane = free < 0 ? ends.length : free
    ends[lane] = item.row + item.rows
    const laned = { ...item, lane, lanes: 1 }
    cluster.push(laned)
    placed.push(laned)
  }
  close()
  return placed
}

export type ColumnSource = {
  key: string
  resourceId: string
  resourceName: string
  activityId: string
  date: string
  state: CalendarDayState
  open: readonly CalendarMinuteRangeDto[]
  closures: readonly CalendarClosureDto[]
  bookable: readonly CalendarMinuteRangeDto[]
  grid: readonly CalendarGridRowDto[]
  bookings: readonly CalendarBookingDto[]
}

// What is now on this column's day: a past day is past all day, today up to `minute`, a later day not at all.
export type ColumnNow = { pastDay: boolean; minute: number | null }

type Block = Placed &
  ({ kind: 'booking'; booking: CalendarBookingDto } | { kind: 'closure'; closure: CalendarClosureDto | null })

export type GridItem = Laned<Block>

export type GridSlot = Placed & { minute: number; startsAt: string }

export type GridColumn = {
  source: ColumnSource
  now: ColumnNow
  off: boolean[]
  items: GridItem[]
  slots: GridSlot[]
}

const within = (ranges: readonly CalendarMinuteRangeDto[], from: number, to: number) =>
  ranges.some((range) => range.startMinute <= from && to <= range.endMinute)

// A block before now is faded (§2.2); imported history is faded as read-only.
export const isPast = (booking: CalendarBookingDto, now: ColumnNow) =>
  now.pastDay || (now.minute !== null && booking.endMinute <= now.minute)

// Every shown booking holds its time (XC-7) except imported history.
const holdsTime = (booking: CalendarBookingDto) => booking.origin !== 'imported_history'

const placed = (rows: readonly GridRow[], startMinute: number, endMinute: number) => {
  const row = rowAt(rows, startMinute)
  return { row, rows: Math.max(1, rowEnd(rows, row, endMinute) - row) }
}

// What a slot start means for the booking being moved (or a new slot's length): the time is gone, closed, taken, or it
// fits; `same` is where the moved booking already is. From the slot that contains now on, in staff-bookable time (§2.3).
export type SlotFit = 'fit' | 'same' | 'taken' | 'closed' | 'past'

const slotFit = (
  source: ColumnSource,
  minute: number,
  slotMinutes: number,
  now: ColumnNow,
  moving: MovingBooking | null,
): SlotFit => {
  // A move stays within the booking's activity (§2.4), also where courts are shared.
  if (moving && moving.activityId !== source.activityId) return 'closed'
  const end = minute + (moving ? movingMinutes(moving) : slotMinutes)
  if (now.pastDay || (now.minute !== null && minute + slotMinutes <= now.minute)) return 'past'
  if (!within(source.bookable, minute, end)) return 'closed'
  const taken = source.bookings.some(
    (booking) =>
      booking.id !== moving?.id && holdsTime(booking) && booking.startMinute < end && minute < booking.endMinute,
  )
  if (taken) return 'taken'
  const same = moving?.resourceId === source.resourceId && moving.date === source.date && moving.startMinute === minute
  return same ? 'same' : 'fit'
}

const slotRow = (rows: readonly GridRow[], slot: CalendarGridRowDto) => {
  const keyed = rows.findIndex((row) => row.startsAt === slot.startsAt)
  return keyed >= 0 ? keyed : rowAt(rows, slot.minute)
}

// A slot's "+", or while a booking moves a tinted cell where it fits (G-R20); past days have none (G-R6).
const openSlots = (
  source: ColumnSource,
  rows: readonly GridRow[],
  slotMinutes: number,
  now: ColumnNow,
  moving: MovingBooking | null,
) =>
  source.grid.flatMap((slot) => {
    if (slotFit(source, slot.minute, slotMinutes, now, moving) !== 'fit') return []
    const row = slotRow(rows, slot)
    return row < rows.length
      ? [{ row, rows: slotMinutes / ROW_MINUTES, minute: slot.minute, startsAt: slot.startsAt }]
      : []
  })

// One column of a grid (a court of the day, a day of the week's court): closed rows striped, closures and bookings
// placed in lanes, a closed day as one "Zavřeno" block (G-R10), the free slots.
export const layoutColumn = (
  source: ColumnSource,
  rows: readonly GridRow[],
  slotMinutes: number,
  now: ColumnNow,
  moving: MovingBooking | null = null,
): GridColumn => {
  const closedDay = source.state === 'closed' && source.open.length === 0
  const blocks: Block[] = [
    ...(closedDay && rows.length > 0
      ? [{ kind: 'closure' as const, closure: null, row: 0, rows: rows.length }]
      : source.closures.map((closure) => ({
          kind: 'closure' as const,
          closure,
          ...placed(rows, closure.startMinute, closure.endMinute),
        }))),
    ...source.bookings.map((booking) => ({
      kind: 'booking' as const,
      booking,
      ...placed(rows, booking.startMinute, booking.endMinute),
    })),
  ]
  return {
    source,
    now,
    off: rows.map((row) => !closedDay && !within(source.open, row.minute, row.minute + ROW_MINUTES)),
    items: laneLayout(blocks),
    slots: openSlots(source, rows, slotMinutes, now, moving),
  }
}

// The stretches of a column's striped rows, each one a note of the week (screen-reception-week).
export const closedRuns = (off: readonly boolean[]) =>
  off.reduce<Placed[]>((runs, closed, row) => {
    const last = runs.at(-1)
    if (closed && last && last.row + last.rows === row) last.rows += 1
    else if (closed) runs.push({ row, rows: 1 })
    return runs
  }, [])

// Where the grid's new scroll box starts when it takes over from the page: what the page could no longer scroll moves
// into the box, so the content stays where it was; the open booking must show below the box's sticky header.
export const boxedScrollTop = (
  moved: number,
  box: { height: number; header: number },
  block: { top: number; height: number } | null,
) => (block ? Math.min(Math.max(moved, block.top + block.height - box.height), block.top - box.header) : moved)

// Staff can move a confirmed booking of this system that has not ended (§2.4).
export const isMovable = (booking: CalendarBookingDto, now: ColumnNow) =>
  (booking.status === 'confirmed_unpaid' || booking.status === 'confirmed_paid') &&
  booking.origin !== 'imported_history' &&
  !isPast(booking, now)

// The half-hour rows a booking of `minutes` covers.
export const rowsOfMinutes = (minutes: number) => Math.ceil(minutes / ROW_MINUTES)

// The slot under a row of a column, snapped to the activity's slot grid, and what dropping the moved booking there
// would mean; null where the column has no slot.
export const dragCell = (
  column: GridColumn,
  rows: readonly GridRow[],
  row: number,
  slotMinutes: number,
  moving: MovingBooking,
) => {
  const span = rowsOfMinutes(slotMinutes)
  const slot = column.source.grid.find((entry) => {
    const first = slotRow(rows, entry)
    return first <= row && row < first + span
  })
  if (!slot) return null
  return {
    row: slotRow(rows, slot),
    minute: slot.minute,
    startsAt: slot.startsAt,
    fit: slotFit(column.source, slot.minute, slotMinutes, column.now, moving),
  }
}

export type GridMetrics = { left: number; top: number; width: number; header: number; rowHeight: number }

// The column and row under a point of the grid, clamped to its cells; every row is equally tall.
export const cellAtPoint = (
  metrics: GridMetrics,
  timeColumn: number,
  size: { columns: number; rows: number },
  point: { x: number; y: number },
) => {
  const columnWidth = (metrics.width - timeColumn) / Math.max(1, size.columns)
  const column = Math.floor((point.x - metrics.left - timeColumn) / columnWidth)
  const row = Math.floor((point.y - metrics.top - metrics.header) / metrics.rowHeight)
  return {
    column: Math.min(Math.max(column, 0), size.columns - 1),
    row: Math.min(Math.max(row, 0), size.rows - 1),
  }
}
