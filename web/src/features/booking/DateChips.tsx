import { useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useBookingAvailabilityGetDays } from 'src/api/endpoints/booking-availability/booking-availability'
import { useCentre } from 'src/centre/useCentre'
import { AvailabilityDatePicker } from 'src/components/date/AvailabilityDatePicker'
import { isoDate } from 'src/components/date/dateFormat'
import { type Dayjs, dayjs } from 'src/components/date/dayjs'
import { CalendarIcon, CalendarTodayIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { formatChipDay } from 'src/utils/bookingFormat'
import { addDays, daysBetween } from 'src/utils/localTime'

import { ChipRow, ChipsBlock, ChipSkeleton, DateChip, OtherChip } from './DateChips.styles'

import type { BookingActivityDto, BookingDayCountDto, DayState } from 'src/api/model'
import type { Availability } from 'src/components/date/dayDecoration'

const WEEK = 7
const MONTH_DAYS = 31

const AVAILABILITY: Partial<Record<DayState, Availability>> = { free: 'free', sold_out: 'soldOut' }

type DateChipsProps = { activity: BookingActivityDto; date: string; today: string; onPick: (date: string) => void }

// The fixed seven-day block from today that holds the chosen day, so a tap never shifts the chips under the pointer.
const weekStart = (date: string, today: string) =>
  addDays(today, Math.max(0, Math.floor(daysBetween(today, date) / WEEK)) * WEEK)

// Seven date chips with their free counts (D1: free start times for the shortest offered length), then "Jiné datum"
// for the month picker and, when today's chip is not in this block, "Dnes" after it, so the chips never move; days
// beyond the horizon are disabled with the caption that says why (G5).
export const DateChips = ({ activity, date, today, onPick }: DateChipsProps) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const from = weekStart(date, today)
  const otherDate = useRef<HTMLButtonElement>(null)
  const week = useBookingAvailabilityGetDays({ activityId: activity.id, from, to: addDays(from, WEEK - 1) })
  const [month, setMonth] = useState<string | null>(null)
  const monthFrom = month !== null && month > today ? month : today
  const monthDays = useBookingAvailabilityGetDays(
    { activityId: activity.id, from: monthFrom, to: addDays(monthFrom, MONTH_DAYS - 1) },
    { query: { enabled: month !== null } },
  )
  const lastDay = addDays(today, activity.horizonDays)
  const known = [...(week.data?.days ?? []), ...(monthDays.data?.days ?? [])]
  const availability = Object.fromEntries(
    known.flatMap((day) => (AVAILABILITY[day.state] ? [[day.date, AVAILABILITY[day.state]]] : [])),
  ) as Partial<Record<string, Availability>>
  const horizon = t('booking.dates.horizon', { count: activity.horizonDays })
  const horizonId = useId()
  const stateLabel = (day: BookingDayCountDto) =>
    day.state === 'free'
      ? t('booking.dates.free', { count: day.freeCount })
      : day.state === 'sold_out'
        ? t('booking.dates.soldOut')
        : day.state === 'closed'
          ? t('booking.dates.closed')
          : ''

  return (
    <ChipsBlock>
      <ChipRow role="group" aria-label={t('booking.dates.label')}>
        <LoadSwap
          loading={week.isPending}
          skeleton={Array.from({ length: WEEK }, (_, index) => (
            <ChipSkeleton key={index} variant="rounded" />
          ))}
        >
          {week.data?.days.map((day) => {
            const { weekday, day: number } = formatChipDay(day.date, i18n.language)
            const label = stateLabel(day)
            const off = day.state === 'past' || day.state === 'beyond_horizon'
            return (
              <DateChip
                key={day.date}
                full={day.state !== 'free'}
                aria-pressed={day.date === date}
                aria-label={t('booking.dates.chip', { day: `${weekday} ${number}`, state: label })}
                disabled={off}
                aria-describedby={day.state === 'beyond_horizon' ? horizonId : undefined}
                onClick={() => {
                  onPick(day.date)
                }}
              >
                {weekday}
                <b>{number}</b>
                {label && <small>{label}</small>}
              </DateChip>
            )
          })}
        </LoadSwap>
        <AvailabilityDatePicker
          name={t('booking.dates.label')}
          label={t('booking.dates.other')}
          sheetTitle={t('booking.dates.other')}
          value={dayjs(date)}
          onChange={(day: Dayjs) => {
            onPick(isoDate(day))
          }}
          availability={availability}
          timezone={timezone}
          maxDate={dayjs(lastDay)}
          note={horizon}
          onMonthChange={(day) => {
            setMonth(isoDate(day.startOf('month')))
          }}
          trigger={({ onClick, expanded }) => (
            <OtherChip
              ref={otherDate}
              aria-haspopup="dialog"
              aria-expanded={expanded}
              onClick={(event) => {
                if (month === null) setMonth(isoDate(dayjs(date).startOf('month')))
                onClick(event)
              }}
            >
              <CalendarIcon />
              <small>{t('booking.dates.other')}</small>
            </OtherChip>
          )}
        />
        {from !== today && (
          <OtherChip
            onClick={() => {
              onPick(today)
              // This chip goes away with its week, so the keyboard stays on the row.
              otherDate.current?.focus()
            }}
          >
            <CalendarTodayIcon />
            <small>{t('booking.dates.today')}</small>
          </OtherChip>
        )}
      </ChipRow>
      {week.data?.days.some((day) => day.state === 'beyond_horizon') && (
        <Typography id={horizonId} variant="caption" component="p">
          {horizon}
        </Typography>
      )}
    </ChipsBlock>
  )
}
