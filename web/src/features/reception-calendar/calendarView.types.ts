import type { NewBookingTarget } from './new/newBooking.model'
import type { CalendarChange } from './useCalendarParams'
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
  onChange: (change: CalendarChange) => void
  onOpen: (bookingId: string) => void
  onClose: () => void
  onNew: (target: NewBookingTarget) => void
}
