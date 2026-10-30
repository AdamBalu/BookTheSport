/**
 * The time slots grid (customer-booking design §2.10, BKG-14). Pure (depcruise `booking-free-time-pure`). Four chips a
 * row; a row spans four slots and rows are aligned to multiples of it from local midnight, so a time keeps its column on
 * every day (architect's call 8).
 */
import { freeResourcesAt, FreeTimeDay, slotAt } from './free-time'

export const GRID_COLUMNS = 4

export type ChipState = 'free' | 'taken' | 'none'

export interface GridChip {
  startMinute: number
  endMinute: number
  state: ChipState
  /** The start instant of a free chip; null otherwise. */
  startsAt: Date | null
  /** The courts free for the whole length, in display order (the first is assigned); [] unless free. */
  resourceIds: string[]
}

/**
 * Per grid start whose `[s, s + minutes)` lies inside the day's span: `free` when some court is free for the whole
 * length; `taken` when it lies inside some court's service time (open, under no closure), not in the past, and no
 * court is free (the faint outline); `none` otherwise (past, outside every court's hours or under its closure,
 * outside the span: an invisible placeholder). Leading and trailing all-`none` rows are dropped, so today starts at
 * the row containing now.
 */
export function slotGridOf(day: FreeTimeDay, minutes: number, now: Date): GridChip[][] {
  if (day.span === null) return []
  const count = minutes / day.slotMinutes
  const { first, last } = day.span
  const firstRow = Math.floor(first / GRID_COLUMNS)
  const lastRow = Math.floor(last / GRID_COLUMNS)
  const chipAt = (index: number): GridChip => {
    const startMinute = index * day.slotMinutes
    const none: GridChip = {
      startMinute,
      endMinute: startMinute + minutes,
      state: 'none',
      startsAt: null,
      resourceIds: [],
    }
    if (index < first || index + count - 1 > last) return none
    const slot = slotAt(day, index)
    const resourceIds = freeResourcesAt(day, index, minutes)
    if (resourceIds.length > 0) return { ...none, state: 'free', startsAt: slot.startsAt, resourceIds }
    if (slot.startsAt < now) return none
    const inHours = day.resources.some((resource) => resource.inService.slice(index, index + count).every(Boolean))
    return inHours ? { ...none, state: 'taken' } : none
  }
  const rows = Array.from({ length: lastRow - firstRow + 1 }, (_, r) =>
    Array.from({ length: GRID_COLUMNS }, (_, c) => chipAt((firstRow + r) * GRID_COLUMNS + c)),
  )
  const visible = (row: GridChip[]) => row.some((chip) => chip.state !== 'none')
  const start = rows.findIndex(visible)
  if (start === -1) return []
  const end = rows.length - [...rows].reverse().findIndex(visible)
  return rows.slice(start, end)
}
