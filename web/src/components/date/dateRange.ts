import type { RangePosition } from './dayDecoration'
import type { Dayjs } from './dayjs'

export type DateRange = readonly [Dayjs | null, Dayjs | null]

// Which end a range picker was opened from: from the end, a day on or after the start moves only the end.
export type RangeEdge = 'start' | 'end'

// The first click sets the start, the second the end; a day before the start starts again.
export const nextRange = ([start, end]: DateRange, day: Dayjs, edge: RangeEdge = 'start'): DateRange => {
  if (edge === 'end' && start && end && !day.isBefore(start, 'day')) return [start, day]
  if (!start || end || day.isBefore(start, 'day')) return [day, null]
  return [start, day]
}

export const rangePosition = ([start, end]: DateRange, day: Dayjs): RangePosition | undefined => {
  if (!start) return undefined
  if (!end || start.isSame(end, 'day')) return day.isSame(start, 'day') ? 'single' : undefined
  if (day.isSame(start, 'day')) return 'start'
  if (day.isSame(end, 'day')) return 'end'
  return day.isAfter(start, 'day') && day.isBefore(end, 'day') ? 'middle' : undefined
}

// Days in a complete range, both ends included; null while the end is not picked.
export const rangeDays = ([start, end]: DateRange) => (start && end ? end.diff(start, 'day') + 1 : null)
