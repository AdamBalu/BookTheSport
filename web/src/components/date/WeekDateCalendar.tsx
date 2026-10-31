import { useState } from 'react'

import { AppDateCalendar } from './AppDateCalendar'
import { DAYS_PER_WEEK } from './calendarLayout'
import { isoDate } from './dateFormat'

import type { DayDecoration } from './dayDecoration'
import type { Dayjs } from './dayjs'

type WeekDateCalendarProps = {
  value: Dayjs | null
  onChange: (day: Dayjs) => void
  timezone?: string
}

// Monday whatever the locale of the instance: the calendar's own days and a plain dayjs() differ in their week start.
const mondayOf = (day: Dayjs) => isoDate(day.subtract((day.day() + DAYS_PER_WEEK - 1) % DAYS_PER_WEEK, 'day'))

const weekUnder = (target: EventTarget) =>
  (target instanceof Element ? target.closest<HTMLElement>('[data-week]')?.dataset.week : undefined) ?? null

// The whole week is the choice: the chosen one is one band across its row, the hovered or focused one a lighter band.
// Days of the neighbouring months are shown, so a week across a month or a year stays seven days long.
export const WeekDateCalendar = ({ value, onChange, timezone }: WeekDateCalendarProps) => {
  const [hovered, setHovered] = useState<string | null>(null)
  const [focused, setFocused] = useState<string | null>(null)
  const chosen = value && mondayOf(value)
  const decorate = (day: Dayjs): DayDecoration => {
    const week = mondayOf(day)
    if (week === chosen) return { week, weekBand: 'chosen' }
    return { week, weekBand: week === hovered || week === focused ? 'preview' : undefined }
  }
  return (
    <div
      onPointerOver={(event) => {
        if (event.pointerType !== 'touch') setHovered(weekUnder(event.target))
      }}
      onPointerLeave={() => {
        setHovered(null)
      }}
      onFocus={(event) => {
        setFocused(weekUnder(event.target))
      }}
      onBlur={() => {
        setFocused(null)
      }}
    >
      <AppDateCalendar value={value} onChange={onChange} decorate={decorate} timezone={timezone} showOutsideDays />
    </div>
  )
}
