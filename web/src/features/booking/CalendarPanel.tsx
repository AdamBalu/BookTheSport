import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useBookingAvailabilityGetDay } from 'src/api/endpoints/booking-availability/booking-availability'
import { formatLongDay, formatWindow } from 'src/utils/bookingFormat'
import { formatMinute } from 'src/utils/localTime'

import { useHolding } from './booking.queries'
import { TimelineSkeleton } from './BookingSkeletons'
import { Between, Column, Controls, Page, SideColumn } from './BookingView.styles'
import { BlockedCard, DayErrorCard } from './DayNotices'
import { EmptySummary } from './EmptySummary'
import { lengthIssue } from './pickedSelection'
import { SelectionSummary } from './SelectionSummary'
import { Timeline } from './Timeline'
import { liveSelection, tapCell } from './timeline.model'
import { Announcement, TimelineCard, TimelineHeader } from './Timeline.styles'
import { TimelineLegend } from './TimelineLegend'
import { UnbookableDay } from './UnbookableDay'

import type { PanelProps } from './panelProps'
import type { ReactNode } from 'react'

// Calendar mode (screen-booking-calendar): the day's timeline, the selection's dock under it; a sold-out or closed day
// shows its card instead (both modes alike).
export const CalendarPanel = ({ activity, date, title, chips, toggle, params, update, linkTo }: PanelProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const day = useBookingAvailabilityGetDay({ activityId: activity.id, date })
  const data = day.data
  const holding = useHolding()
  const page = (body: ReactNode, side?: ReactNode) => (
    <Page withSide={side !== undefined}>
      <Column disabled={holding}>
        <Controls>
          {title}
          <Between>
            {chips}
            {toggle}
          </Between>
        </Controls>
        {body}
      </Column>
      {side !== undefined && <SideColumn>{side}</SideColumn>}
    </Page>
  )

  if (day.isError) return page(<DayErrorCard onRetry={() => void day.refetch()} />)
  if (!data) return page(<TimelineSkeleton />)
  const blocked = data.me?.blocked ?? null
  const span = data.span
  if (data.state !== 'free' || span === null)
    return page(<UnbookableDay {...data} linkTo={linkTo} />, <EmptySummary nearest={data.alternatives !== null} />)

  const rules = {
    resources: data.resources,
    slotMinutes: data.slotMinutes,
    longestMinutes: Math.max(...activity.offeredMinutes),
    courtLimit: data.courtLimit,
  }
  const selection = liveSelection(rules, params.selection)
  const nameOf = (id: string) => data.resources.find((resource) => resource.id === id)?.name ?? ''
  const first = selection && data.resources.find(({ id }) => id === selection.resourceIds[0])
  const startsAt = first?.freeSlots.find((slot) => slot.startMinute === selection?.start)?.startsAt
  const tap = (resourceId: string, minute: number) => {
    const outcome = tapCell(rules, selection, resourceId, minute)
    if (outcome.kind === 'select') update({ selection: outcome.selection })
    else if (outcome.kind === 'limit')
      enqueueSnackbar(t('booking.toast.limit', { count: rules.courtLimit }), { variant: 'warning' })
    else
      enqueueSnackbar(
        t('booking.toast.notFree', { resource: nameOf(outcome.resourceId), time: formatMinute(outcome.minute) }),
        {
          variant: 'warning',
        },
      )
  }

  return page(
    <>
      {blocked && <BlockedCard blocked={blocked} />}
      <TimelineCard component="section" aria-labelledby="timeline-heading">
        <TimelineHeader>
          <Typography id="timeline-heading" variant="subtitle1" component="h2">
            {t('booking.timeline.heading', {
              day: formatLongDay(date, i18n.language),
              window: formatWindow(span.startMinute, span.endMinute),
            })}
          </Typography>
          <TimelineLegend placement="header" />
        </TimelineHeader>
        <Timeline day={{ ...data, span }} selection={selection} attributes={activity.surfaces.length > 1} onTap={tap} />
        <Announcement aria-live="polite">
          {selection &&
            t('booking.timeline.selected', {
              window: formatWindow(selection.start, selection.start + selection.minutes),
              courts: selection.resourceIds.map(nameOf).join(', '),
            })}
        </Announcement>
        <TimelineLegend placement="footer" />
        <TimelineLegend placement="hint" />
      </TimelineCard>
      {selection && startsAt && (
        <SelectionSummary
          picked={{
            activity,
            date,
            start: selection.start,
            minutes: selection.minutes,
            startsAt,
            courts: selection.resourceIds.map((id) => ({ id, name: nameOf(id) })),
          }}
          variant="dock"
          issue={lengthIssue(activity.offeredMinutes, selection.minutes)}
          blocked={blocked !== null}
          onRemoveCourt={(id) => {
            const resourceIds = selection.resourceIds.filter((resourceId) => resourceId !== id)
            update({ selection: resourceIds.length > 0 ? { ...selection, resourceIds } : null })
          }}
          onCleared={() => {
            update({ selection: null })
          }}
        />
      )}
    </>,
  )
}
