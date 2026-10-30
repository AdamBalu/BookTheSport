import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import { DateCalendar } from '@mui/x-date-pickers/DateCalendar'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'

import { mockupTokens } from 'src/app/tokens'

import { CalendarDay } from './CalendarDay'
import { CalendarHeader } from './CalendarHeader'
import { DAYS_PER_WEEK } from './calendarLayout'
import { formatWeekday } from './dateFormat'
import { type DayDecoration, DayDecorationContext } from './dayDecoration'
import { dateLocale, type Dayjs } from './dayjs'

const { space } = mockupTokens
const Calendar = styled(DateCalendar)(({ theme }) => ({
  width: '100%',
  height: 'auto',
  maxHeight: 'none',
  overflow: 'visible',
  '& .MuiDayCalendar-header, & .MuiDayCalendar-weekContainer': {
    display: 'grid',
    gridTemplateColumns: `repeat(${DAYS_PER_WEEK.toString()}, minmax(0, 1fr))`,
    gap: space.dayGap,
    margin: 0,
  },
  '& .MuiDayCalendar-monthContainer': { display: 'flex', flexDirection: 'column', gap: space.dayGap },
  '& .MuiDayCalendar-weekDayLabel': {
    ...theme.typography.weekday,
    width: 'auto',
    height: 'auto',
    margin: 0,
    padding: theme.spacing(2, 0),
    color: theme.vars.palette.text.secondary,
  },
  '& .MuiDayCalendar-slideTransition, & .MuiPickersFadeTransitionGroup-root': { minHeight: 0, overflow: 'visible' },
  '& .MuiDayCalendar-header + div': { minHeight: 0, marginTop: space.dayGap },
}))

type AppDateCalendarProps = {
  value: Dayjs | null
  onChange: (day: Dayjs) => void
  decorate: (day: Dayjs) => DayDecoration
  timezone?: string
  disablePast?: boolean
  minDate?: Dayjs
  referenceDate?: Dayjs
  onMonthChange?: (month: Dayjs) => void
}

export const AppDateCalendar = ({ onChange, decorate, onMonthChange, ...props }: AppDateCalendarProps) => {
  const { i18n } = useTranslation()
  return (
    <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale={dateLocale(i18n.language)}>
      <DayDecorationContext value={decorate}>
        <Calendar
          {...props}
          views={['day']}
          reduceAnimations
          slots={{ calendarHeader: CalendarHeader, day: CalendarDay }}
          dayOfWeekFormatter={(day) => formatWeekday(day, i18n.language)}
          onChange={(day) => {
            if (day) onChange(day)
          }}
          onMonthChange={(month) => {
            onMonthChange?.(month)
          }}
        />
      </DayDecorationContext>
    </LocalizationProvider>
  )
}
