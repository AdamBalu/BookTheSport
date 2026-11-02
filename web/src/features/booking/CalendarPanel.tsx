import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { keepPreviousData, useQueries } from '@tanstack/react-query'

import {
  getBookingAvailabilityGetDayQueryOptions,
  useBookingAvailabilityGetDay,
} from 'src/api/endpoints/booking-availability/booking-availability'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { formatLongDay, formatWindow } from 'src/utils/bookingFormat'
import { addDays, formatMinute } from 'src/utils/localTime'
import { showsCourtSurfaces } from 'src/utils/surfaceLabel'

import { useHolding } from './booking.queries'
import { TimelineSkeleton } from './BookingSkeletons'
import { Between, Column, Controls, Page } from './BookingView.styles'
import { StaleBody } from './DayColumn.styles'
import { neighbourDays } from './dayColumns.model'
import { BlockedCard, DayErrorCard } from './DayNotices'
import { FloatingSummary } from './FloatingSummary'
import { PickedSummary } from './PickedSummary'
import { Timeline } from './Timeline'
import { dragBlock, liveBlocks, tapCell } from './timeline.model'
import { Announcement, TimelineCard, TimelineHeader } from './Timeline.styles'
import { TimelineLegend } from './TimelineLegend'
import { UnbookableDay } from './UnbookableDay'
import { useCalendarLayout } from './useCalendarLayout'

import type { PanelProps } from './panelProps'
import type { ReactNode } from 'react'

const MINUTES_PER_HOUR = 60

// Calendar mode (screen-booking-calendar, 55af0ab): the day's calendar, one block per court, and the selection's dock
// (from 1280 px the floating bar); a sold-out or closed day shows its card instead (both modes alike). Today
// starts at the full hour before now, never before opening, and the heading names that range. The neighbouring days are
// fetched ahead; a day not there yet keeps the previous one on screen, a skeleton only after motion.skeletonDelay.
export const CalendarPanel = ({ activity, date, today, title, chips, toggle, params, update, linkTo }: PanelProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { vertical, wide } = useCalendarLayout()
  const day = useBookingAvailabilityGetDay(
    { activityId: activity.id, date },
    { query: { placeholderData: keepPreviousData } },
  )
  useQueries({
    queries: neighbourDays(date, today, addDays(today, activity.horizonDays)).map((neighbour) =>
      getBookingAvailabilityGetDayQueryOptions({ activityId: activity.id, date: neighbour }),
    ),
    combine: () => null,
  })
  const data = day.data
  const stale = day.isPlaceholderData
  const holding = useHolding()
  const page = (body: ReactNode, float?: ReactNode) => (
    <Page>
      <Column disabled={holding}>
        <Controls>
          {title}
          <Between>
            {chips}
            {toggle}
          </Between>
        </Controls>
        <StaleBody stale={stale} inert={stale}>
          <LoadSwap loading={!day.isError && (!data || stale)} stale={Boolean(data)} skeleton={<TimelineSkeleton />}>
            {body}
          </LoadSwap>
        </StaleBody>
        {float}
      </Column>
    </Page>
  )

  if (day.isError) return page(<DayErrorCard retrying={day.isFetching} onRetry={() => void day.refetch()} />)
  const float = (count: number, content?: ReactNode) =>
    !vertical && (
      <FloatingSummary count={count} selectionKey={JSON.stringify(params.blocks)} foldOnChange>
        {content}
      </FloatingSummary>
    )
  if (!data) return page(null, float(0))
  const blocked = data.me?.blocked ?? null
  const span = data.span
  if (data.state !== 'free' || span === null) return page(<UnbookableDay {...data} linkTo={linkTo} />)

  const rules = { resources: data.resources, slotMinutes: data.slotMinutes, courtLimit: data.courtLimit }
  const blocks = stale ? [] : liveBlocks(rules, params.blocks)
  const from =
    data.nowMinute === null
      ? span.startMinute
      : Math.min(
          Math.max(span.startMinute, Math.floor(data.nowMinute / MINUTES_PER_HOUR) * MINUTES_PER_HOUR),
          span.endMinute - data.slotMinutes,
        )
  const nameOf = (id: string) => data.resources.find((resource) => resource.id === id)?.name ?? ''
  const startsAtOf = (id: string, minute: number) =>
    data.resources.find((resource) => resource.id === id)?.freeSlots.find((slot) => slot.startMinute === minute)
      ?.startsAt
  const picked = blocks.flatMap((block) => {
    const startsAt = startsAtOf(block.resourceId, block.start)
    return startsAt
      ? [{ id: block.resourceId, name: nameOf(block.resourceId), start: block.start, minutes: block.minutes, startsAt }]
      : []
  })
  const tap = (resourceId: string, minute: number) => {
    const outcome = tapCell(rules, blocks, resourceId, minute)
    if (outcome.kind === 'select') update({ blocks: outcome.blocks })
    else if (outcome.kind === 'limit')
      enqueueSnackbar(t('booking.toast.limit', { count: rules.courtLimit }), { variant: 'warning' })
    else
      enqueueSnackbar(
        t('booking.toast.notFree', { resource: nameOf(outcome.resourceId), time: formatMinute(outcome.minute) }),
        { variant: 'warning' },
      )
  }
  const longDay = formatLongDay(data.date, i18n.language)
  const heading = t('booking.timeline.heading', {
    day:
      data.nowMinute === null
        ? longDay
        : t('booking.timeline.today', { day: longDay.toLocaleLowerCase(i18n.language) }),
    window: formatWindow(from, span.endMinute),
  })
  const summary = picked.length > 0 && (
    <PickedSummary
      picked={{ activity, date, blocks: picked }}
      place={vertical ? 'phone' : 'dock'}
      blocked={blocked !== null}
      onCleared={() => {
        update({ blocks: [] })
      }}
      onRemove={(id) => {
        update({ blocks: blocks.filter((block) => block.resourceId !== id) })
      }}
    />
  )

  return page(
    <>
      {blocked && <BlockedCard blocked={blocked} />}
      <TimelineCard flat={vertical} aria-label={heading}>
        {!vertical && (
          <TimelineHeader>
            <Typography variant="subtitle1" component="h2">
              {heading}
            </Typography>
            <TimelineLegend />
          </TimelineHeader>
        )}
        <Timeline
          day={{ ...data, span }}
          from={from}
          blocks={blocks}
          attributes={showsCourtSurfaces(data.resources, t, i18n.language)}
          vertical={vertical}
          wide={wide}
          onTap={tap}
          onDrag={(resourceId, anchor, target) => {
            const outcome = dragBlock(rules, blocks, resourceId, anchor, target)
            if (outcome.kind === 'select') update({ blocks: outcome.blocks })
            else enqueueSnackbar(t('booking.toast.limit', { count: rules.courtLimit }), { variant: 'warning' })
          }}
          dragPreview={(resourceId, anchor, target) => {
            const outcome = dragBlock(rules, blocks, resourceId, anchor, target)
            return outcome.kind === 'select' ? outcome.blocks : null
          }}
          onRemove={(resourceId) => {
            update({ blocks: blocks.filter((block) => block.resourceId !== resourceId) })
          }}
        />
        <Announcement aria-live="polite">
          {picked
            .map(({ name, start, minutes }) =>
              t('booking.summary.block', { resource: name, window: formatWindow(start, start + minutes) }),
            )
            .join(', ')}
        </Announcement>
        {vertical ? (
          <TimelineLegend />
        ) : (
          <Typography variant="caption" component="p">
            {t('booking.timeline.hint')}
          </Typography>
        )}
      </TimelineCard>
      {vertical && summary}
    </>,
    float(picked.length, summary),
  )
}
