import { dayRows, isPast, laneLayout, layoutColumn, nowPosition, rowAt, rowEnd, weekRows } from './gridLayout'

import type { CalendarBookingDto } from 'src/api/model'

const slot = (minute: number, startsAt = `t${String(minute)}`) => ({ minute, startsAt })

const booking = (startMinute: number, endMinute: number, extra: Partial<CalendarBookingDto> = {}) =>
  ({ id: `b${String(startMinute)}`, startMinute, endMinute, origin: 'native', ...extra }) as CalendarBookingDto

describe('dayRows', () => {
  it('has a half-hour row per slot of a 30-minute activity, each slot start carrying its instant', () => {
    const rows = dayRows({ startMinute: 420, endMinute: 540 }, [slot(420), slot(450), slot(480), slot(510)], 30)
    expect(rows.map((row) => row.minute)).toEqual([420, 450, 480, 510])
    expect(rows.map((row) => row.startsAt)).toEqual(['t420', 't450', 't480', 't510'])
  })

  it('keeps half-hour rows for a 60-minute activity, only the hour starts being slots', () => {
    const rows = dayRows({ startMinute: 420, endMinute: 540 }, [slot(420), slot(480)], 60)
    expect(rows.map((row) => row.minute)).toEqual([420, 450, 480, 510])
    expect(rows.map((row) => row.startsAt)).toEqual(['t420', null, 't480', null])
  })

  it('fills the span before the first slot and after the last (a span wider than the grid, P1)', () => {
    const rows = dayRows({ startMinute: 390, endMinute: 540 }, [slot(420)], 60)
    expect(rows.map((row) => row.minute)).toEqual([390, 420, 450, 480, 510])
  })

  it('gives the repeated hour of the autumn DST day rows of its own, keyed by instant', () => {
    const grid = [slot(90, 'a'), slot(120, 'b'), slot(150, 'c'), slot(120, 'd'), slot(150, 'e'), slot(180, 'f')]
    const rows = dayRows({ startMinute: 90, endMinute: 210 }, grid, 30)
    expect(rows.map((row) => row.minute)).toEqual([90, 120, 150, 120, 150, 180])
    expect(new Set(rows.map((row) => row.key)).size).toBe(rows.length)
  })

  it('skips nothing on the spring DST day: the missing hour is just not in the grid', () => {
    const rows = dayRows({ startMinute: 90, endMinute: 240 }, [slot(90), slot(180), slot(210)], 30)
    expect(rows.filter((row) => row.startsAt !== null).map((row) => row.minute)).toEqual([90, 180, 210])
  })
})

describe('rows of a range', () => {
  const rows = weekRows({ startMinute: 420, endMinute: 600 })

  it('finds the row of a minute and clamps outside the rows', () => {
    expect(rowAt(rows, 450)).toBe(1)
    expect(rowAt(rows, 465)).toBe(1)
    expect(rowAt(rows, 300)).toBe(0)
    expect(rowAt(rows, 700)).toBe(rows.length)
  })

  it('ends a range on the row its end minute reaches, or after the last row', () => {
    expect(rowEnd(rows, 0, 480)).toBe(2)
    expect(rowEnd(rows, 0, 700)).toBe(rows.length)
  })

  it('places the now line inside its row, and nowhere outside the rows', () => {
    expect(nowPosition(rows, 465)).toEqual({ row: 1, fraction: 0.5 })
    expect(nowPosition(rows, 700)).toBeNull()
    expect(nowPosition(rows, null)).toBeNull()
  })
})

describe('laneLayout', () => {
  it('leaves a lone item the whole column', () => {
    expect(laneLayout([{ row: 0, rows: 2 }])).toEqual([{ row: 0, rows: 2, lane: 0, lanes: 1 }])
  })

  it('puts overlapping items side by side and shares the lane count in their cluster', () => {
    const items = laneLayout([
      { row: 0, rows: 4 },
      { row: 1, rows: 1 },
      { row: 2, rows: 2 },
    ])
    expect(items.map(({ lane, lanes }) => [lane, lanes])).toEqual([
      [0, 2],
      [1, 2],
      [1, 2],
    ])
  })

  it('starts a new cluster once everything before has ended', () => {
    const items = laneLayout([
      { row: 0, rows: 2 },
      { row: 1, rows: 2 },
      { row: 3, rows: 2 },
    ])
    expect(items.map(({ lanes }) => lanes)).toEqual([2, 2, 1])
  })
})

describe('layoutColumn', () => {
  const rows = weekRows({ startMinute: 960, endMinute: 1140 })
  const source = {
    key: 'k',
    resourceId: 'r',
    date: '2026-10-30',
    state: 'open' as const,
    open: [{ startMinute: 960, endMinute: 1080 }],
    closures: [],
    bookable: [{ startMinute: 960, endMinute: 1080 }],
    grid: [slot(960), slot(990), slot(1020), slot(1050), slot(1080), slot(1110)],
    bookings: [],
  }
  const later = { pastDay: false, minute: null }

  it('stripes the rows outside the open hours', () => {
    expect(layoutColumn(source, rows, 30, later).off).toEqual([false, false, false, false, true, true])
  })

  it('offers "+" only on free bookable slots', () => {
    const column = layoutColumn({ ...source, bookings: [booking(990, 1020)] }, rows, 30, later)
    expect(column.slots.map((entry) => entry.minute)).toEqual([960, 1020, 1050])
  })

  it('offers "+" from the slot that contains now on, and none on a past day', () => {
    const today = layoutColumn(source, rows, 30, { pastDay: false, minute: 1000 })
    expect(today.slots.map((entry) => entry.minute)).toEqual([990, 1020, 1050])
    expect(layoutColumn(source, rows, 30, { pastDay: true, minute: null }).slots).toEqual([])
  })

  it('spans a 60-minute slot over two rows and refuses one that does not fit the bookable time', () => {
    const column = layoutColumn({ ...source, grid: [slot(960), slot(1020), slot(1080)] }, rows, 60, later)
    expect(column.slots.map((entry) => [entry.minute, entry.rows])).toEqual([
      [960, 2],
      [1020, 2],
    ])
  })

  it('leaves imported history out of what holds time, in a lane beside what overlaps it', () => {
    const history = booking(960, 1020, { origin: 'imported_history' })
    const column = layoutColumn({ ...source, bookings: [history, booking(990, 1050)] }, rows, 30, later)
    expect(column.items.filter((item) => item.kind === 'booking').map((item) => item.lanes)).toEqual([2, 2])
    expect(column.slots.map((entry) => entry.minute)).toEqual([960, 1050])
  })

  it('draws a closed day as one block, with its bookings beside it (P1)', () => {
    const closed = {
      ...source,
      state: 'closed' as const,
      open: [],
      bookable: [],
      grid: [],
      bookings: [booking(960, 1020)],
    }
    const column = layoutColumn(closed, rows, 30, later)
    expect(column.off.some(Boolean)).toBe(false)
    expect(column.items.map((item) => [item.kind, item.lanes])).toEqual([
      ['closure', 2],
      ['booking', 2],
    ])
  })
})

describe('isPast', () => {
  it('fades what ended before now, and everything on a past day', () => {
    expect(isPast(booking(960, 1020), { pastDay: false, minute: 1020 })).toBe(true)
    expect(isPast(booking(960, 1020), { pastDay: false, minute: 1000 })).toBe(false)
    expect(isPast(booking(960, 1020), { pastDay: true, minute: null })).toBe(true)
    expect(isPast(booking(960, 1020), { pastDay: false, minute: null })).toBe(false)
  })
})
