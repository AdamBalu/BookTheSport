import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useBookingAvailabilityGetSlots } from 'src/api/endpoints/booking-availability/booking-availability'
import { mockupTokens } from 'src/app/tokens'
import { useSettled } from 'src/components/motion/useSettled'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { AppSelect } from 'src/components/select/AppSelect'
import { formatWindow } from 'src/utils/bookingFormat'
import { capitalize } from 'src/utils/capitalize'

import { useHolding } from './booking.queries'
import { CourtTimesSkeleton } from './BookingSkeletons'
import { Between, Column, Controls, LengthBox, Page, PanelCard, SideColumn } from './BookingView.styles'
import { CourtTimes } from './CourtTimes'
import { atCourtLimit, courtTimesOf, pickedTimes, tapTime } from './courtTimes.model'
import { CourtList } from './CourtTimes.styles'
import { BlockedCard, DayErrorCard } from './DayNotices'
import { PickedSummary } from './PickedSummary'
import { Announcement } from './Timeline.styles'
import { UnbookableDay } from './UnbookableDay'
import { useCalendarLayout } from './useCalendarLayout'

import type { PanelProps } from './panelProps'
import type { Block } from './timeline.model'
import type { ReactNode } from 'react'
import type { CourtSurface } from 'src/api/model'

const { calendar } = mockupTokens

const ALL_SURFACES = 'all'

// Time slots mode (screen-booking-timeslots): "Délka hry" and the surface filter (shown when the courts differ), then a
// section per court with its own free starts, so a time is never picked only to find it full. Each court may have its
// own time; the summary is the phone's dock or, from 1280 px, a card beside the times (owner 2026-10-31: the corner was
// too far from the times, and unlike the calendar this view has the room). The card starts under the header row, so the
// switch stays where the calendar has it. A sold-out or closed day shows its card.
export const TimeSlotsPanel = ({ activity, date, title, chips, toggle, params, update, linkTo }: PanelProps) => {
  const { t, i18n } = useTranslation()
  const beside = !useCalendarLayout().vertical
  const settled = useSettled()
  const minutes =
    params.minutes !== null && activity.offeredMinutes.includes(params.minutes)
      ? params.minutes
      : activity.defaultMinutes
  const surface = params.surface !== null && activity.surfaces.includes(params.surface) ? params.surface : undefined
  const slots = useBookingAvailabilityGetSlots({ activityId: activity.id, date, minutes, surface })
  const data = slots.data
  // The router commits a tap in a transition, about 100 ms on a full day: a second quick tap must build on the first,
  // not on the blocks of the render it was drawn in. Cleared when the link catches up.
  const untilCommitted = useRef<Block[] | null>(null)
  const blocksKey = JSON.stringify(params.blocks)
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
  const page = (body: ReactNode, side?: ReactNode) => (
    <Page withSide={false}>
      <Column disabled={holding}>
        <Controls>
          {title}
          <Between>
            {chips}
            {toggle}
          </Between>
        </Controls>
      </Column>
      <Page withSide={side !== undefined} sideWidth={calendar.sideColumnWide}>
        <Column disabled={holding}>
          <Between>
            {lengthControls}
            {surfaceControl}
          </Between>
          {body}
        </Column>
        {side !== undefined && <SideColumn>{side}</SideColumn>}
      </Page>
    </Page>
  )

  if (slots.isError) return page(<DayErrorCard onRetry={() => void slots.refetch()} />)
  const pickPrompt = beside ? (
    <PanelCard>
      <Typography variant="subtitle1" component="p" color="text.secondary">
        {t('booking.summary.pickPill')}
      </Typography>
    </PanelCard>
  ) : undefined
  if (!data) return page(<CourtTimesSkeleton courts={activity.resourceCount} beside={beside} />, pickPrompt)
  const blocked = data.me?.blocked ?? null
  if (data.state !== 'free') return page(<UnbookableDay {...data} linkTo={linkTo} />)

  const { courtLimit } = data
  const picked = pickedTimes(data.rows, data.resources, params.blocks, minutes, courtLimit)
  const blocks = picked.map(({ id, start }) => ({ resourceId: id, start, minutes }))
  const limited = atCourtLimit(picked.length, courtLimit)
  const summary = picked.length > 0 && (
    <PickedSummary
      picked={{ activity, date, blocks: picked }}
      place={beside ? 'side' : 'phone'}
      blocked={blocked !== null}
      limitNote={limited ? t('booking.toast.limit', { count: courtLimit }) : null}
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
      <CourtList beside={beside}>
        {data.resources.map((court, index) => (
          <CourtTimes
            key={court.id}
            court={court}
            times={courtTimesOf(data.rows, court.id)}
            chosen={blocks.find((block) => block.resourceId === court.id)?.start ?? null}
            showSurface={activity.surfaces.length > 1}
            limited={limited}
            beside={beside}
            step={settled ? null : index}
            onTap={(start) => {
              const next = tapTime(untilCommitted.current ?? blocks, court.id, start, minutes, courtLimit)
              untilCommitted.current = next
              update({ blocks: next })
            }}
          />
        ))}
      </CourtList>
      <Announcement aria-live="polite">
        {picked
          .map(({ name, start }) =>
            t('booking.summary.block', { resource: name, window: formatWindow(start, start + minutes) }),
          )
          .join(', ')}
      </Announcement>
      {!beside && summary}
    </>,
    beside ? summary || pickPrompt : undefined,
  )
}
