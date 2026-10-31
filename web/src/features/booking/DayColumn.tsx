import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import { useBookingAvailabilityGetSlots } from 'src/api/endpoints/booking-availability/booking-availability'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'

import { DayRowsSkeleton } from './BookingSkeletons'
import { Reserved } from './BookingView.styles'
import { timeRowsOf } from './courtTimes.model'
import { DayFull, DayHead, DayLine, DayRetry, DayRow, DayRows, DaySection, DayTime } from './DayColumn.styles'
import { TimeRow } from './TimeRow'

import type { Block } from './timeline.model'
import type { CourtSurface } from 'src/api/model'

type DayColumnProps = {
  activityId: string
  day: string
  minutes: number
  surface: CourtSurface | undefined
  chosen: readonly Block[]
  limited: boolean
  step: number | null
  openStart: number | null
  onOpen: (day: string, start: number | null) => void
  onTap: (day: string, resourceId: string, start: number, courtLimit: number) => void
}

// One day of screen-booking-timeslots: its start times, each a TimeRow, or "full" when no court is free. It loads and
// fails on its own; a closed or full day is one muted line. Until this day's answer it keeps what it showed, then a
// skeleton.
export const DayColumn = ({
  activityId,
  day,
  minutes,
  surface,
  chosen,
  limited,
  step,
  openStart,
  onOpen,
  onTap,
}: DayColumnProps) => {
  const { t, i18n } = useTranslation()
  const id = useId()
  const slots = useBookingAvailabilityGetSlots(
    { activityId, date: day, minutes, surface },
    { query: { placeholderData: keepPreviousData } },
  )
  const { data } = slots
  const stale = slots.isPlaceholderData
  const { showLoader } = useLoaderVisibility(!slots.isError && (!data || stale))
  const label = formatBookingDay(day, i18n.language)
  const line = (text: string) => (
    <DayLine variant="caption" component="p">
      {text}
    </DayLine>
  )

  const body = () => {
    if (slots.isError)
      return (
        <DayRetry>
          <Typography variant="caption" component="p">
            {t('booking.dayError')}
          </Typography>
          <Button onClick={() => void slots.refetch()}>{t('common.action.reload')}</Button>
        </DayRetry>
      )
    if (showLoader || !data)
      return (
        <Reserved shown={showLoader}>
          <DayRowsSkeleton />
        </Reserved>
      )
    if (data.state === 'closed') return line(t('booking.slots.closed'))
    const rows = timeRowsOf(data.rows, data.resources)
    if (rows.every(({ courts }) => courts.length === 0)) return line(t('booking.slots.full'))
    return (
      <DayRows step={step} stale={stale} inert={stale}>
        {rows.map((row) =>
          row.courts.length === 0 ? (
            <DayRow key={row.start} role="group" aria-label={formatMinute(row.start)} data-resource-ids="">
              <DayTime aria-hidden>{formatMinute(row.start)}</DayTime>
              <DayFull>{t('booking.slots.full')}</DayFull>
            </DayRow>
          ) : (
            <TimeRow
              key={row.start}
              row={row}
              dayLabel={label}
              chosen={stale ? [] : chosen}
              limited={limited}
              open={!stale && openStart === row.start}
              onOpen={(start) => {
                onOpen(day, start)
              }}
              onTap={(resourceId, start) => {
                onTap(day, resourceId, start, data.courtLimit)
              }}
            />
          ),
        )}
      </DayRows>
    )
  }

  return (
    <DaySection aria-labelledby={id}>
      <DayHead id={id}>{label}</DayHead>
      {body()}
    </DaySection>
  )
}
