import type { GridMove } from './move/moveMode.types'
import type { NewBookingTarget } from './new/newBooking.model'
import type { CalendarChange } from './useCalendarParams'
import type { ReactNode } from 'react'
import type { CalendarCourtDto, ReceptionActivityDto } from 'src/api/model'

// What the calendar page hands its day and week views: the shown activity (and the week's court), the day, the open
// panel's booking and the ways back to the page (the URL, the panel, the new booking dialog).
export type CalendarViewProps = {
  activities: readonly ReceptionActivityDto[]
  activity: ReceptionActivityDto
  resource: CalendarCourtDto | null
  date: string
  today: string
  openId: string | null
  settled: boolean
  move: GridMove
  // The booking's panel beside the grid, and the line above the grid (a preselected customer, G-R26).
  panel: ReactNode
  notice: ReactNode
  onChange: (change: CalendarChange) => void
  onOpen: (bookingId: string) => void
  onClose: () => void
  // Absent for an archived activity: it takes no new booking (breaker S1).
  onNew?: (target: NewBookingTarget) => void
}
