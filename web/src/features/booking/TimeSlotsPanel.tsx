import { useEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { keepPreviousData, useQueries } from '@tanstack/react-query'

import {
  getBookingAvailabilityGetSlotsQueryOptions,
  useBookingAvailabilityGetSlots,
} from 'src/api/endpoints/booking-availability/booking-availability'
import { useSettled } from 'src/components/motion/useSettled'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { AppSelect } from 'src/components/select/AppSelect'
import { formatWindow } from 'src/utils/bookingFormat'
import { capitalize } from 'src/utils/capitalize'
import { addDays } from 'src/utils/localTime'

import { useHolding } from './booking.queries'
import { Between, Column, Controls, LengthBox, Page } from './BookingView.styles'
import { CourtPicker } from './CourtPicker'
import { atCourtLimit, type DaySelection, pickedTimes, tapDayChip } from './courtTimes.model'
import { DayColumn } from './DayColumn'
import { DayGrid } from './DayColumn.styles'
import { columnDays, prefetchDays } from './dayColumns.model'
import { BlockedCard } from './DayNotices'
import { FloatingSummary } from './FloatingSummary'
import { PickedSummary } from './PickedSummary'
import { Announcement } from './Timeline.styles'
import { UnbookableDay } from './UnbookableDay'
import { useCalendarLayout } from './useCalendarLayout'
import { useDayColumnCount } from './useDayColumnCount'
import { useLatestCallback } from './useLatestCallback'
import { useOpenRow } from './useOpenRow'

import type { PanelProps } from './panelProps'
import type { Block } from './timeline.model'
import type { ReactNode } from 'react'
import type { CourtSurface } from 'src/api/model'

const ALL_SURFACES = 'all'
const NOTHING_CHOSEN: readonly Block[] = []

// Time slots mode (screen-booking-timeslots): "Délka hry" and the surface filter (shown when the courts differ), then
// day columns from the chosen date, as many as fit, each listing its times, under or beside the court map when there are
// several courts. One row is open at a time, and rows holding a
// chosen court stay open. One order is one day, so a tap on another day starts over there. The summary is the phone's dock or, from 1280 px, the floating bar. When
// nothing in the whole range can be booked, the first day's sold-out or closed card stands instead.
export const TimeSlotsPanel = ({
  activity,
  date,
  today,
  selectionDay,
  title,
  chips,
  toggle,
  params,
  update,
  picks,
  linkTo,
}: PanelProps) => {
  const { t, i18n } = useTranslation()
  const beside = !useCalendarLayout().vertical
  const settled = useSettled()
  const mapped = activity.resourceCount > 1
  const count = useDayColumnCount(mapped)
  const minutes =
    params.minutes !== null && activity.offeredMinutes.includes(params.minutes)
      ? params.minutes
      : activity.defaultMinutes
  const surface = params.surface !== null && activity.surfaces.includes(params.surface) ? params.surface : undefined
  const { openStartOf, openRow } = useOpenRow(`${activity.id} ${String(minutes)} ${surface ?? ''}`)
  const lastDay = addDays(today, activity.horizonDays)
  const days = columnDays(date, count, lastDay)
  const slotsOf = (day: string) =>
    getBookingAvailabilityGetSlotsQueryOptions({ activityId: activity.id, date: day, minutes, surface })
  const columns = useQueries({ queries: days.map(slotsOf) })
  useQueries({ queries: prefetchDays(date, count, today, lastDay).map(slotsOf), combine: () => null })
  // The courts of the map: every court, or the surface's while the filter is on; a pick outside them waits in the link.
  const courtSlots = useBookingAvailabilityGetSlots(
    { activityId: activity.id, date, minutes },
    { query: { enabled: mapped, placeholderData: keepPreviousData } },
  )
  const mapCourts = courtSlots.data?.resources.filter((court) => !surface || court.surface === surface)
  const pickedKey = (
    mapCourts ? picks.ids.filter((id) => mapCourts.some((court) => court.id === id)) : mapped ? picks.ids : []
  ).join(' ')
  const picked = useMemo(() => (pickedKey === '' ? [] : pickedKey.split(' ')), [pickedKey])
  // The router commits a tap in a transition, about 100 ms on a full day: a second quick tap must build on the first,
  // not on the blocks of the render it was drawn in. Cleared when the link catches up.
  const untilCommitted = useRef<DaySelection | null>(null)
  const blocksKey = `${selectionDay} ${JSON.stringify(params.blocks)}`
  useEffect(() => {
    untilCommitted.current = null
  }, [blocksKey])

  const lengthControls = (
    <LengthBox>
      <Typography variant="subtitle1" component="span" id="length-label">
        {t('booking.slots.length')}
      </Typography>
      <SegmentedControl
        label={t('booking.slots.length')}
        value={String(minutes)}
        options={activity.offeredMinutes.map((value) => ({
          value: String(value),
          label: t('booking.slots.lengthOption', { minutes: value }),
        }))}
        onChange={(value) => {
          update({ minutes: value, blocks: [] })
        }}
      />
    </LengthBox>
  )
  const surfaceControl = activity.surfaces.length > 1 && (
    <AppSelect<CourtSurface | typeof ALL_SURFACES>
      label={t('booking.slots.surface')}
      sheetTitle={t('booking.slots.surface')}
      value={surface ?? ALL_SURFACES}
      options={[
        { value: ALL_SURFACES, label: t('booking.slots.surfaceAll') },
        ...activity.surfaces.map((value) => ({
          value,
          label: capitalize(t(`catalogue.surface.${value}`), i18n.language),
        })),
      ]}
      onChange={(value) => {
        update({ surface: value === ALL_SURFACES ? null : value, blocks: [] })
      }}
    />
  )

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
        <Between>
          {lengthControls}
          {surfaceControl}
        </Between>
        {body}
        {float}
      </Column>
    </Page>
  )

  const selected = columns[days.indexOf(selectionDay)]?.data
  const courtLimit = selected?.courtLimit ?? 1
  const inOrder = selected ? pickedTimes(selected.rows, selected.resources, params.blocks, minutes, courtLimit) : []
  const blocks = inOrder.map(({ id, start }) => ({ resourceId: id, start, minutes }))
  const limited = atCourtLimit(inOrder.length, courtLimit)
  const blocked = columns.find(({ data }) => data?.me?.blocked)?.data?.me?.blocked ?? null
  const blocksDateOf = (day: string, courts: number) => (courts > 0 && day !== date ? day : null)
  const summary = inOrder.length > 0 && (
    <PickedSummary
      picked={{ activity, date: selectionDay, blocks: inOrder }}
      place={beside ? 'dock' : 'phone'}
      blocked={blocked !== null}
      limitNote={limited ? t('booking.toast.limit', { count: courtLimit }) : null}
      onCleared={() => {
        update({ blocks: [] })
      }}
      onRemove={(id) => {
        const rest = blocks.filter((block) => block.resourceId !== id)
        update({ blocks: rest, blocksDate: blocksDateOf(selectionDay, rest.length) })
      }}
    />
  )
  const tap = (day: string, resourceId: string, start: number, dayLimit: number) => {
    const current = untilCommitted.current ?? { day: selectionDay, blocks }
    const next = tapDayChip(current, day, resourceId, start, minutes, dayLimit)
    untilCommitted.current = next
    openRow(day, start)
    update({ blocks: next.blocks, blocksDate: blocksDateOf(day, next.blocks.length) })
  }

  const stableTap = useLatestCallback(tap)
  const stableOpen = useLatestCallback(openRow)

  const first = columns[0]?.data
  if (first && columns.every(({ data }) => data && data.state !== 'free'))
    return page(<UnbookableDay {...first} linkTo={linkTo} />)

  const grid = (
    <DayGrid style={{ gridTemplateColumns: `repeat(${String(count)}, minmax(0, 1fr))` }}>
      {days.map((day, index) => (
        <DayColumn
          key={index}
          activityId={activity.id}
          day={day}
          minutes={minutes}
          surface={surface}
          chosen={day === selectionDay ? blocks : NOTHING_CHOSEN}
          picks={picked.length > 0 ? picked : null}
          limited={limited && day === selectionDay}
          step={settled ? null : index}
          openStart={openStartOf(day)}
          onOpen={stableOpen}
          onTap={stableTap}
        />
      ))}
    </DayGrid>
  )

  return page(
    <>
      {blocked && <BlockedCard blocked={blocked} />}
      {mapped ? (
        <CourtPicker
          courts={mapCourts}
          count={activity.resourceCount}
          failed={courtSlots.isError}
          onRetry={() => void courtSlots.refetch()}
          picked={picked}
          picks={picks}
        >
          {grid}
        </CourtPicker>
      ) : (
        grid
      )}
      <Announcement aria-live="polite">
        {inOrder
          .map(({ name, start }) =>
            t('booking.summary.block', { resource: name, window: formatWindow(start, start + minutes) }),
          )
          .join(', ')}
      </Announcement>
      {!beside && summary}
    </>,
    beside && (
      <FloatingSummary count={inOrder.length} selectionKey={blocksKey}>
        {summary}
      </FloatingSummary>
    ),
  )
}
