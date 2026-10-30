import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'
import { useNextMonthDisabled, usePreviousMonthDisabled } from '@mui/x-date-pickers/internals'

import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'

import { Header, MonthButton } from './CalendarHeader.styles'
import { formatMonth, formatMonthName } from './dateFormat'

import type { PickersCalendarHeaderProps } from '@mui/x-date-pickers/PickersCalendarHeader'

// A calendar with a month view and no year view picks a day of any year: the header names the month only and opens
// the month view.
export const CalendarHeader = ({
  currentMonth: month,
  onMonthChange,
  labelId,
  disabled,
  disablePast,
  disableFuture,
  minDate,
  maxDate,
  timezone,
  view,
  views,
  onViewChange,
}: PickersCalendarHeaderProps) => {
  const { t, i18n } = useTranslation()
  const previousDisabled = usePreviousMonthDisabled(month, { disablePast, minDate, timezone }) || disabled === true
  const nextDisabled = useNextMonthDisabled(month, { disableFuture, maxDate, timezone }) || disabled === true
  const yearless = views.includes('month') && !views.includes('year')
  const label = yearless ? formatMonthName(month, i18n.language) : formatMonth(month, i18n.language)
  const arrows = view === 'day'
  return (
    <Header>
      {arrows && (
        <IconButton
          aria-label={t('components.date.previousMonth')}
          disabled={previousDisabled}
          onClick={() => {
            onMonthChange(month.subtract(1, 'month'))
          }}
        >
          <ChevronLeftIcon />
        </IconButton>
      )}
      {yearless ? (
        <MonthButton
          variant="text"
          size="small"
          aria-label={t(arrows ? 'components.date.pickMonth' : 'components.date.pickDay', { month: label })}
          onClick={() => {
            onViewChange?.(arrows ? 'month' : 'day')
          }}
        >
          <span id={labelId} aria-live="polite">
            {label}
          </span>
        </MonthButton>
      ) : (
        <Typography id={labelId} variant="subtitle1" aria-live="polite">
          {label}
        </Typography>
      )}
      {arrows && (
        <IconButton
          aria-label={t('components.date.nextMonth')}
          disabled={nextDisabled}
          onClick={() => {
            onMonthChange(month.add(1, 'month'))
          }}
        >
          <ChevronRightIcon />
        </IconButton>
      )}
    </Header>
  )
}
