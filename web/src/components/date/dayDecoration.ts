import { createContext } from 'react'

import type { Dayjs } from './dayjs'

export type Availability = 'free' | 'soldOut'
export type RangePosition = 'start' | 'middle' | 'end' | 'single'
type WeekBand = 'chosen' | 'preview'
export type DayDecoration = {
  availability?: Availability
  range?: RangePosition
  today?: boolean
  week?: string
  weekBand?: WeekBand
}

export const DayDecorationContext = createContext<(day: Dayjs) => DayDecoration>(() => ({}))
