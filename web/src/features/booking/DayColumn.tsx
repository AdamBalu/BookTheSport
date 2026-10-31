import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button, Typography } from '@mui/material'
import { keepPreviousData } from '@tanstack/react-query'

import { useBookingAvailabilityGetSlots } from 'src/api/endpoints/booking-availability/booking-availability'
import { CheckIcon } from 'src/components/icons/icons'
import { useLoaderVisibility } from 'src/components/useLoaderVisibility'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'

import { DayRowsSkeleton } from './BookingSkeletons'
import { Reserved } from './BookingView.styles'
import { freeRowsOf } from './courtTimes.model'
import {
  CourtChip,
  DayChips,
  DayHead,
  DayLine,
  DayRetry,
  DayRow,
  DayRows,
  DaySection,
  DayTime,
} from './DayColumn.styles'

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
  onTap: (day: string, resourceId: string, start: number, courtLimit: number) => void
}

// One day of screen-booking-timeslots: the start times with a free court, each with those courts. It loads and fails on
// its own; a closed or full day is one muted line. Until this day's answer it keeps what it showed, then a skeleton.
export const DayColumn = ({ activityId, day, minutes, surface, chosen, limited, step, onTap }: DayColumnProps) => {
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
    const rows = freeRowsOf(data.rows, data.resources)
    if (rows.length === 0) return line(t('booking.slots.full'))
    return (
      <DayRows step={step} stale={stale} inert={stale}>
        {rows.map(({ start, end, courts }) => (
          <DayRow key={start} role="group" aria-label={formatMinute(start)}>
            <DayTime aria-hidden>{formatMinute(start)}</DayTime>
            <DayChips>
              {courts.map((court) => {
                const inOrder = !stale && chosen.some((block) => block.resourceId === court.id)
                const on = inOrder && chosen.some((block) => block.resourceId === court.id && block.start === start)
                return (
                  <CourtChip
                    key={court.id}
                    type="button"
                    data-resource-id={court.id}
                    aria-pressed={on}
                    aria-label={t('booking.slots.courtTime', {
                      court: court.name,
                      time: formatMinute(start),
                      end: formatMinute(end),
                      day: label,
                    })}
                    disabled={limited && !inOrder}
                    onClick={() => {
                      onTap(day, court.id, start, data.courtLimit)
                    }}
                  >
                    {on && <CheckIcon />}
                    {court.name}
                  </CourtChip>
                )
              })}
            </DayChips>
          </DayRow>
        ))}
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
