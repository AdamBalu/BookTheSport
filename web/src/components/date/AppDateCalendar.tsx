import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { styled } from '@mui/material/styles'
import { AdapterDayjs } from '@mui/x-date-pickers/AdapterDayjs'
import { DateCalendar } from '@mui/x-date-pickers/DateCalendar'
import { LocalizationProvider } from '@mui/x-date-pickers/LocalizationProvider'

import { trackHover } from 'src/app/motion'
import { px } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { centreToday, DAY_MONTH_YEAR } from 'src/utils/localTime'

import { CalendarDay } from './CalendarDay'
import { CalendarHeader } from './CalendarHeader'
import { DAYS_PER_WEEK, MONTHS_PER_ROW } from './calendarLayout'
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
  '& .MuiDayCalendar-weekContainer': { borderRadius: space.dayRadius, ...trackHover('background-color') },
  '& .MuiDayCalendar-weekContainer:has([data-week-band="preview"])': {
    backgroundColor: theme.vars.palette.accentTint,
  },
  '& .MuiDayCalendar-weekContainer:has([data-week-band="chosen"])': {
    backgroundColor: theme.vars.palette.accentTint,
    boxShadow: `inset 0 0 0 ${px(space.ring)} ${theme.vars.palette.accentInk}`,
  },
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
  '& .MuiMonthCalendar-root': {
    display: 'grid',
    gridTemplateColumns: `repeat(${MONTHS_PER_ROW.toString()}, minmax(0, 1fr))`,
    gap: space.dayGap,
    width: '100%',
    padding: 0,
  },
  '& .MuiMonthCalendar-button': {
    width: '100%',
    height: tokens.space.minTarget,
    borderRadius: space.dayRadius,
    ...theme.typography.subtitle1,
    ...trackHover('background-color'),
    '&:hover, &:focus': { backgroundColor: theme.vars.palette.accentTint },
    '&.Mui-selected, &.Mui-selected:hover, &.Mui-selected:focus': {
      backgroundColor: theme.vars.palette.primary.main,
      color: theme.vars.palette.primary.contrastText,
      fontWeight: tokens.type.label.weight,
    },
  },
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
  yearless?: boolean
  showOutsideDays?: boolean
}

// The days are zone-free wall-clock dates; only today (and so the past) is the centre's.
const calendarDay = (day: Dayjs) => dayjs(isoDate(day))

const DAY_VIEWS = ['day'] as const
// A day of any year: the months of DAY_MONTH_YEAR, a month picked from the header, no year anywhere.
const DAY_MONTH_VIEWS = ['month', 'day'] as const
const yearStart = dayjs(`${String(DAY_MONTH_YEAR)}-01-01`)
const yearEnd = yearStart.endOf('year')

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
  yearless = false,
  showOutsideDays,
}: AppDateCalendarProps) => {
  const { i18n } = useTranslation()
  // The calendar moves to its value's month whenever the value's identity changes: a new object on every render would
  // send it back from any month the arrows reached as soon as the parent re-rendered.
  const chosenDay = value ? isoDate(value) : null
  const selected = useMemo(() => (chosenDay === null ? null : dayjs(chosenDay)), [chosenDay])
  const today = timezone === undefined ? undefined : dayjs(centreToday(timezone))
  const earliest = yearless ? yearStart : disablePast && today && !minDate?.isAfter(today, 'day') ? today : minDate
  const decorateDay = today ? (day: Dayjs) => ({ ...decorate(day), today: day.isSame(today, 'day') }) : decorate
  const reference = referenceDate ?? today
  return (
    <LocalizationProvider dateAdapter={AdapterDayjs} adapterLocale={dateLocale(i18n.language)}>
      <DayDecorationContext value={decorateDay}>
        <Calendar
          value={selected}
          minDate={earliest && calendarDay(earliest)}
          maxDate={yearless ? yearEnd : maxDate && calendarDay(maxDate)}
          referenceDate={reference && calendarDay(reference)}
          disablePast={today ? undefined : disablePast}
          views={yearless ? DAY_MONTH_VIEWS : DAY_VIEWS}
          openTo="day"
          monthsPerRow={MONTHS_PER_ROW}
          reduceAnimations
          showDaysOutsideCurrentMonth={showOutsideDays}
          slots={{ calendarHeader: CalendarHeader, day: CalendarDay }}
          dayOfWeekFormatter={(day) => formatWeekday(day, i18n.language)}
          onChange={(day, selection) => {
            if (day && selection !== 'partial') onChange(day)
          }}
          onMonthChange={(month) => {
            onMonthChange?.(month)
          }}
        />
      </DayDecorationContext>
    </LocalizationProvider>
  )
}
