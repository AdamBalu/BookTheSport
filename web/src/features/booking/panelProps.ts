import type { BookingParams, ParamChange } from './booking.params'
import type { CourtPicks } from './useCourtPicks'
import type { ReactNode } from 'react'
import type { BookingActivityDto, NearestTimeDto } from 'src/api/model'

// What the picker hands each mode's panel: the activity, its day (the first column in time slots), today and the day the
// selection is on, the title row, the date chips and the mode toggle with the court map it lays out above its
// content (null when the activity offers neither), the URL state.
export type PanelProps = {
  activity: BookingActivityDto
  date: string
  today: string
  selectionDay: string
  title: ReactNode
  chips: ReactNode
  toggle: ReactNode
  params: BookingParams
  update: (change: ParamChange) => void
  picks: CourtPicks
  linkTo: (nearest: NearestTimeDto) => string
}
