import type { BookingParams, ParamChange } from './booking.params'
import type { ReactNode } from 'react'
import type { BookingActivityDto, NearestTimeDto } from 'src/api/model'

// What the picker hands each mode's panel: the activity and day, the title row, the date chips and the mode toggle it
// lays out above its content (null when the activity offers one mode), the URL state.
export type PanelProps = {
  activity: BookingActivityDto
  date: string
  title: ReactNode
  chips: ReactNode
  toggle: ReactNode
  params: BookingParams
  update: (change: ParamChange) => void
  linkTo: (nearest: NearestTimeDto) => string
}
