import { Skeleton } from '@mui/material'

import { mockupTokens, tokens } from 'src/app/tokens'

import { CalendarLegend } from './CalendarLegend'
import { GridAndPanel } from './detail/BookingPanel.styles'
import { GridSkeleton } from './grid/GridSkeleton'
import { DateGroup, DateRow } from './ReceptionCalendarView.styles'
import { ViewSwitch } from './ViewSwitch'

import type { CalendarView } from './useCalendarParams'

const { receptionCalendar: cal } = mockupTokens
const DAYS_PER_WEEK = 7

const Arrow = () => <Skeleton variant="circular" width={tokens.space.minTarget} height={tokens.space.minTarget} />

// The page below the search before the sports are known: the date row, the legend (no data in it) and the grid.
export const CalendarSkeleton = ({ view, onView }: { view: CalendarView; onView: (view: CalendarView) => void }) => (
  <>
    <DateRow>
      <DateGroup>
        <Arrow />
        <Skeleton variant="rounded" width={cal.skeletonDayTitle} height={tokens.space.minTarget} />
        <Arrow />
        <Skeleton variant="rounded" width={cal.skeletonToday} height={tokens.space.minTarget} />
      </DateGroup>
      <div className="end">
        <Skeleton variant="rounded" width={cal.skeletonSelect} height={tokens.space.minTarget} />
        <ViewSwitch value={view} onChange={onView} />
      </div>
    </DateRow>
    <CalendarLegend />
    <GridAndPanel>
      <GridSkeleton columns={view === 'week' ? DAYS_PER_WEEK : cal.skeletonColumns} />
    </GridAndPanel>
  </>
)
