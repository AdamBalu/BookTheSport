import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import { DateCalendar } from '@mui/x-date-pickers/DateCalendar'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'

import { mockupTokens } from 'src/app/tokens'
import { centreToday } from 'src/utils/localTime'

import { CalendarDay } from './CalendarDay'
import { CalendarHeader } from './CalendarHeader'
import { DAYS_PER_WEEK } from './calendarLayout'
import { formatWeekday, isoDate } from './dateFormat'
import { type DayDecoration, DayDecorationContext } from './dayDecoration'
import { dateLocale, type Dayjs, dayjs } from './dayjs'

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
  maxDate?: Dayjs
  referenceDate?: Dayjs
  onMonthChange?: (month: Dayjs) => void
}

// The days are zone-free wall-clock dates; only today (and so the past) is the centre's.
const calendarDay = (day: Dayjs) => dayjs(isoDate(day))

// A zone handed to the MUI calendar makes it convert every day it touches (dayjs `tz`, one `Intl` formatter per call),
// which cost about 75 ms per open; the centre's today is marked through the day decoration instead.
export const AppDateCalendar = ({
  value,
  onChange,
  decorate,
  timezone,
  disablePast,
  minDate,
  maxDate,
  referenceDate,
  onMonthChange,
}: AppDateCalendarProps) => {
  const { i18n } = useTranslation()
  const today = timezone === undefined ? undefined : dayjs(centreToday(timezone))
  const earliest = disablePast && today && !minDate?.isAfter(today, 'day') ? today : minDate
  const decorateDay = today ? (day: Dayjs) => ({ ...decorate(day), today: day.isSame(today, 'day') }) : decorate
  const reference = referenceDate ?? today
  return (
    <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale={dateLocale(i18n.language)}>
      <DayDecorationContext value={decorateDay}>
        <Calendar
          value={value && calendarDay(value)}
          minDate={earliest && calendarDay(earliest)}
          maxDate={maxDate && calendarDay(maxDate)}
          referenceDate={reference && calendarDay(reference)}
          disablePast={today ? undefined : disablePast}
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
