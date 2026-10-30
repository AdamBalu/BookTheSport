// The booking being moved, as the grid and the confirm dialog read it (from a block or from the panel).
export type MovingBooking = {
  id: string
  version: number
  activityId: string
  customerName: string
  resourceId: string
  resourceName: string
  date: string
  startMinute: number
  endMinute: number
}

// Where a moved booking would go: a slot of a column, its instant from the view's grid. `columnKey`, `row` and `rows`
// place its ghost.
export type MoveTarget = {
  resourceId: string
  resourceName: string
  date: string
  startMinute: number
  startsAt: string
  columnKey: string
  row: number
  rows: number
}

// A ghost on its way back to the block (an invalid drop, a target just taken).
export type MoveBounce = { columnKey: string; row: number }

// What the day and week grids draw and call while a booking moves.
export type GridMove = {
  moving: MovingBooking | null
  target: MoveTarget | null
  bounce: MoveBounce | null
  start: (moving: MovingBooking) => void
  pick: (target: MoveTarget) => void
  bounceFrom: (from: MoveBounce) => void
}

export const movingMinutes = (moving: MovingBooking) => moving.endMinute - moving.startMinute
