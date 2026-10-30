import { useTranslation } from 'react-i18next'
import { Typography, useMediaQuery } from '@mui/material'
import { useTheme } from '@mui/material/styles'

import { useBookingAvailabilityGetSlots } from 'src/api/endpoints/booking-availability/booking-availability'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { AppSelect } from 'src/components/select/AppSelect'
import { capitalize } from 'src/utils/capitalize'
import { formatMinute } from 'src/utils/localTime'

import { useHolding } from './booking.queries'
import { ChipGridSkeleton } from './BookingSkeletons'
import { Between, Column, Controls, LengthBox, Page, SideColumn } from './BookingView.styles'
import { CountStepper } from './CountStepper'
import { CourtSelect } from './CourtSelect'
import { BlockedCard, DayErrorCard, NothingForCountCard } from './DayNotices'
import { EmptySummary } from './EmptySummary'
import { SelectionSummary } from './SelectionSummary'
import { SlotGrid } from './SlotGrid'
import { anyFreeFor, chipSelection } from './slotGrid.model'
import { UnbookableDay } from './UnbookableDay'

import type { PanelProps } from './panelProps'
import type { ReactNode } from 'react'
import type { CourtSurface } from 'src/api/model'

const ALL_SURFACES = 'all'

// Time slots mode (screen-booking-timeslots): "Délka hry", "Počet kurtů" (§18.7, shown for more than one court) and the
// surface filter (shown when the courts differ), then the start times; the summary is the phone's dock or the desktop's
// card. A sold-out or closed day shows its card, an open day with nothing for the count G36.
export const TimeSlotsPanel = ({ activity, date, title, chips, toggle, params, update, linkTo }: PanelProps) => {
  const { t, i18n } = useTranslation()
  const theme = useTheme()
  const desktop = useMediaQuery(theme.breakpoints.up('md'), { noSsr: true })
  const minutes =
    params.minutes !== null && activity.offeredMinutes.includes(params.minutes)
      ? params.minutes
      : activity.defaultMinutes
  const surface = params.surface !== null && activity.surfaces.includes(params.surface) ? params.surface : undefined
  const slots = useBookingAvailabilityGetSlots({ activityId: activity.id, date, minutes, surface })
  const data = slots.data
  const maxCount = Math.max(1, Math.min(data?.courtLimit ?? 1, activity.resourceCount))
  const count = Math.min(params.courts ?? 1, maxCount)
  const picked = data?.state === 'free' ? chipSelection(data.rows, params.selection, count) : null
  const courtsAt = picked ? (data?.resources.filter(({ id }) => picked.chip.resourceIds.includes(id)) ?? []) : []
  const nameOf = (id: string) => data?.resources.find((resource) => resource.id === id)?.name ?? ''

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
          update({ minutes: value, selection: null })
        }}
      />
    </LengthBox>
  )
  const extraControls = (
    <>
      {activity.resourceCount > 1 && maxCount > 1 && (
        <CountStepper
          value={count}
          max={maxCount}
          onChange={(value) => {
            update({ courts: String(value) })
          }}
        />
      )}
      {activity.surfaces.length > 1 && (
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
            update({ surface: value === ALL_SURFACES ? null : value, selection: null })
          }}
        />
      )}
    </>
  )

  const holding = useHolding()
  const page = (body: ReactNode, side?: ReactNode) => (
    <Page withSide={side !== undefined}>
      <Column disabled={holding}>
        <Controls>
          {title}
          {chips}
        </Controls>
        <Between>
          {toggle}
          {lengthControls}
          {extraControls}
        </Between>
        {body}
      </Column>
      {side !== undefined && <SideColumn>{side}</SideColumn>}
    </Page>
  )

  const emptySide = desktop ? <EmptySummary nearest={false} /> : undefined
  if (slots.isError) return page(<DayErrorCard onRetry={() => void slots.refetch()} />, emptySide)
  if (!data) return page(<ChipGridSkeleton />, emptySide)
  const blocked = data.me?.blocked ?? null
  if (data.state !== 'free')
    return page(<UnbookableDay {...data} linkTo={linkTo} />, <EmptySummary nearest={data.alternatives !== null} />)
  if (count > 1 && !anyFreeFor(data.rows, count))
    return page(
      <NothingForCountCard
        count={count}
        onTryOne={() => {
          update({ courts: '1' })
        }}
      />,
      emptySide,
    )

  const summary = picked && (
    <SelectionSummary
      picked={{
        activity,
        date,
        blocks: picked.resourceIds.map((id) => ({
          id,
          name: nameOf(id),
          start: picked.chip.startMinute,
          minutes,
          startsAt: picked.startsAt,
        })),
      }}
      place={desktop ? 'side' : 'phone'}
      issue={null}
      blocked={blocked !== null}
      courtChange={
        courtsAt.length > count && (
          <CourtSelect
            time={formatMinute(picked.chip.startMinute)}
            courts={courtsAt}
            count={count}
            value={picked.resourceIds}
            onChange={(resourceIds) => {
              update({ selection: { start: picked.chip.startMinute, minutes, resourceIds } })
            }}
          />
        )
      }
      onCleared={() => {
        update({ selection: null })
      }}
    />
  )

  return page(
    <>
      {blocked && <BlockedCard blocked={blocked} />}
      <SlotGrid
        rows={data.rows}
        count={count}
        selectedStart={picked?.chip.startMinute ?? null}
        onPick={(start) => {
          const chip = data.rows.flatMap((row) => row.chips).find((candidate) => candidate.startMinute === start)
          update({ selection: { start, minutes, resourceIds: chip?.resourceIds.slice(0, count) ?? [] } })
        }}
      />
      {!desktop && summary}
    </>,
    // The card is always there on the desktop, so picking a chip never narrows the grid.
    desktop ? (summary ?? emptySide) : undefined,
  )
}
