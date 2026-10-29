import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { ChevronLeftIcon, ChevronRightIcon } from 'src/components/icons/icons'

import { formatMonth } from './dateFormat'

import type { PickersCalendarHeaderProps } from '@mui/x-date-pickers/PickersCalendarHeader'

const Header = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  marginBottom: theme.spacing(4),
}))

export const CalendarHeader = ({ currentMonth, onMonthChange, labelId }: PickersCalendarHeaderProps) => {
  const { t, i18n } = useTranslation()
  const month = currentMonth
  return (
    <Header>
      <IconButton
        aria-label={t('components.date.previousMonth')}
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
        onClick={() => {
          onMonthChange(month.add(1, 'month'))
        }}
      >
        <ChevronRightIcon />
      </IconButton>
    </Header>
  )
}
