import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'
import { useNextMonthDisabled, usePreviousMonthDisabled } from '@mui/x-date-pickers/internals'

import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'

import { formatMonth } from './dateFormat'

import type { PickersCalendarHeaderProps } from '@mui/x-date-pickers/PickersCalendarHeader'

const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: theme.spacing(4),
}))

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
}: PickersCalendarHeaderProps) => {
  const { t, i18n } = useTranslation()
  const previousDisabled = usePreviousMonthDisabled(month, { disablePast, minDate, timezone }) || disabled === true
  const nextDisabled = useNextMonthDisabled(month, { disableFuture, maxDate, timezone }) || disabled === true
  return (
    <Header>
      <IconButton
        aria-label={t('components.date.previousMonth')}
        disabled={previousDisabled}
        onClick={() => {
          onMonthChange(month.subtract(1, 'month'))
        }}
      >
        <ChevronLeftIcon />
      </IconButton>
      <Typography id={labelId} variant="subtitle1" aria-live="polite">
        {formatMonth(month, i18n.language)}
      </Typography>
      <IconButton
        aria-label={t('components.date.nextMonth')}
        disabled={nextDisabled}
        onClick={() => {
          onMonthChange(month.add(1, 'month'))
        }}
      >
        <ChevronRightIcon />
      </IconButton>
    </Header>
  )
}
