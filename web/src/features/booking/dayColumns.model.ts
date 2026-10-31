import { mockupTokens } from 'src/app/tokens'
import { addDays, daysBetween } from 'src/utils/localTime'

const { booking, calendar, courtMap } = mockupTokens

const PREFETCH_AHEAD = 2

const inRange = (day: string, today: string, lastDay: string) => day >= today && day <= lastDay

const plainColumnsFrom = (count: number) =>
  count * booking.dayColumnMin + (count - 1) * booking.dayColumnGap + booking.dayPagePadding

// The viewport width from which `count` columns fit beside each other in the booking page. From the width where the court
// map stands beside the columns, it takes its share and the columns may be a little narrower (screen-booking-timeslots
// T21); below it the map stands above them and costs no width.
export const columnsFrom = (count: number, mapped = false) => {
  const plain = plainColumnsFrom(count)
  if (!mapped || plain < calendar.horizontalFrom) return plain
  return count * booking.dayColumnMinMapped + count * booking.dayColumnGap + booking.dayPagePadding + courtMap.sideWidth
}

// The days shown side by side, from the chosen one, never past the horizon.
export const columnDays = (first: string, count: number, lastDay: string) =>
  Array.from({ length: count }, (_, index) => addDays(first, index)).filter((day) => day <= lastDay)

// What one more step of the date chips would need: the day before and the next days past the last column.
export const prefetchDays = (first: string, count: number, today: string, lastDay: string) =>
  [addDays(first, -1), ...Array.from({ length: PREFETCH_AHEAD }, (_, index) => addDays(first, count + index))].filter(
    (day) => inRange(day, today, lastDay),
  )

// The calendar shows one day: its neighbours.
export const neighbourDays = (day: string, today: string, lastDay: string) =>
  [addDays(day, -1), addDays(day, 1)].filter((neighbour) => inRange(neighbour, today, lastDay))

// A selection's day stays on screen: a link opened on a narrower screen starts from it.
export const firstColumn = (chosen: string, selectionDay: string | null, count: number) => {
  if (selectionDay === null) return chosen
  const offset = daysBetween(chosen, selectionDay)
  return offset >= 0 && offset < count ? chosen : selectionDay
}
