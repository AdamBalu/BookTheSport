import { useTranslation } from 'react-i18next'
import { IconButton } from '@mui/material'

import { Button } from 'src/components/Button'
import { AlertIcon, ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'

import { DateGroup, DateRow, Stale } from './ReceptionCalendarView.styles'

import type { ReactNode } from 'react'

type Step = -1 | 1

type CalendarDateRowProps = {
  title: ReactNode
  labels: { prev: string; next: string; today: string }
  atToday: boolean
  stale: boolean
  onStep: (step: Step) => void
  // The day the arrow leads to is asked for while the pointer or focus is on it (CAL-4: switching is instant).
  onPrefetch: (step: Step) => void
  onToday: () => void
  refreshing: boolean
  onRefresh: () => void
  children: ReactNode
}

// The date row (screen-reception-calendar, -week): ‹ the day or week ›, "Dnes" (disabled on today, G-R7), the stale
// line after failed polls (G-R8); the view's selects and Den / Týden at the far end.
export const CalendarDateRow = ({
  title,
  labels,
  atToday,
  stale,
  onStep,
  onPrefetch,
  onToday,
  refreshing,
  onRefresh,
  children,
}: CalendarDateRowProps) => {
  const { t } = useTranslation()
  const arrow = (step: Step) => ({
    'aria-label': step < 0 ? labels.prev : labels.next,
    onClick: () => {
      onStep(step)
    },
    onPointerEnter: () => {
      onPrefetch(step)
    },
    onFocus: () => {
      onPrefetch(step)
    },
  })
  return (
    <DateRow>
      <DateGroup>
        <IconButton {...arrow(-1)}>
          <ChevronLeftIcon />
        </IconButton>
        {title}
        <IconButton {...arrow(1)}>
          <ChevronRightIcon />
        </IconButton>
        <Button variant="text" size="small" disabled={atToday} onClick={onToday}>
          {labels.today}
        </Button>
        {stale && (
          <Stale role="status">
            <AlertIcon fontSize="small" />
            {t('receptionCalendar.stale')}
            <Button variant="text" size="small" loading={refreshing} onClick={onRefresh}>
              {t('receptionCalendar.refresh')}
            </Button>
          </Stale>
        )}
      </DateGroup>
      <div className="end">{children}</div>
    </DateRow>
  )
}
