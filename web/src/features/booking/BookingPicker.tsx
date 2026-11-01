import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { CourtIcon, GridIcon, ListIcon } from 'src/components/icons/icons'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { AppSelect } from 'src/components/select/AppSelect'
import { pickerPath } from 'src/utils/bookingPaths'
import { addDays, centreToday } from 'src/utils/localTime'

import { applyChange } from './booking.params'
import { storeLastActivity } from './booking.storage'
import { ModeRow, SportHeading, TitleRow, ToggleBox } from './BookingView.styles'
import { CalendarPanel } from './CalendarPanel'
import { CourtMap } from './CourtMap'
import { DateChips } from './DateChips'
import { firstColumn } from './dayColumns.model'
import { PickerHelp } from './PickerHelp'
import { TimeSlotsPanel } from './TimeSlotsPanel'
import { useBookingParams } from './useBookingParams'
import { useCourtPicks } from './useCourtPicks'
import { useDayColumnCount } from './useDayColumnCount'
import { usePickMode } from './usePickMode'

import type { BookingActivityDto, BookingPickMode, NearestTimeDto } from 'src/api/model'

type BookingPickerProps = { activity: BookingActivityDto; activities: readonly BookingActivityDto[] }

// screen-booking-calendar / -timeslots / -full-day: the activity, its date chips and the mode toggle, then the mode's
// panel. The day, mode, length and selection live in the URL (booking.params.ts).
export const BookingPicker = ({ activity, activities }: BookingPickerProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { timezone } = useCentre()
  const { enqueueSnackbar } = useSnackbar()
  const { params: linkedParams, search, update: updateLink, updateFromEffect } = useBookingParams()
  const { mode, modes, remember } = usePickMode(activity, linkedParams.mode)
  const today = centreToday(timezone)
  // L2: a linked day before today or past the horizon opens the nearest bookable one.
  const lastDay = addDays(today, activity.horizonDays)
  const linked = linkedParams.date ?? today
  const chosen = linked < today ? today : linked > lastDay ? lastDay : linked
  const mapped = activity.resourceCount > 1
  const columns = useDayColumnCount()
  // A selection on a day out of range is gone; the calendar shows one day, so the selection's day is that day. When the
  // shown day differs from the link's, the next change writes it, so nothing jumps back.
  const { blocksDate } = linkedParams
  const selectionOff = blocksDate !== null && (blocksDate < today || blocksDate > lastDay)
  const blocksDay = selectionOff ? null : blocksDate
  const date = mode === 'calendar' ? (blocksDay ?? chosen) : firstColumn(chosen, blocksDay, columns)
  const params = selectionOff ? { ...linkedParams, blocks: [] } : linkedParams
  const update: typeof updateLink = (change) => {
    updateLink(date === chosen ? change : { date, ...change })
  }

  const picks = useCourtPicks(linkedParams.picks, update)

  // The device remembers the activity it last showed (`/book` opens it next time); storage is outside React.
  useEffect(() => {
    storeLastActivity(activity.id)
  }, [activity.id])

  // Back from sign-in or onboarding with the selection in the link (G1): say so once, then drop the marker.
  useEffect(() => {
    if (!params.restored) return
    enqueueSnackbar(t('booking.summary.restored'), { variant: 'info', preventDuplicate: true })
    updateFromEffect({ restored: null })
  }, [params.restored, enqueueSnackbar, t, updateFromEffect])

  // The sport is the page's title and its main choice; with one sport there is nothing to choose.
  const heading =
    activities.length > 1 ? (
      <SportHeading variant="h1" aria-label={activity.name}>
        <AppSelect
          large
          label={t('booking.activity')}
          sheetTitle={t('booking.activity')}
          icon={<CourtIcon />}
          value={activity.id}
          options={activities.map(({ id, name }) => ({ value: id, label: name, icon: <CourtIcon /> }))}
          onChange={(activityId) => {
            void navigate(pickerPath(activityId, date, mode === activity.defaultPickMode ? {} : { mode }))
          }}
        />
      </SportHeading>
    ) : (
      <Typography variant="h1">{activity.name}</Typography>
    )
  const title = (
    <TitleRow spaced={activities.length > 1}>
      {heading}
      <PickerHelp
        mode={mode}
        mapped={mapped}
        switchable={modes.length > 1}
        lengths={activity.offeredMinutes.length > 1}
      />
    </TitleRow>
  )
  const chips = (
    <DateChips
      activity={activity}
      date={date}
      today={today}
      onPick={(next) => {
        update({ date: next, blocks: [] })
      }}
    />
  )
  const modeToggle =
    modes.length > 1 ? (
      <ToggleBox>
        <SegmentedControl<BookingPickMode>
          label={t('booking.modes.label')}
          value={mode}
          options={[
            { value: 'calendar', label: t('booking.modes.calendar'), icon: <GridIcon /> },
            { value: 'time_slots', label: t('booking.modes.time_slots'), icon: <ListIcon /> },
          ]}
          onChange={(next) => {
            remember(next)
            update({ mode: next, blocks: [] })
          }}
        />
      </ToggleBox>
    ) : null
  // Time slots hold the map themselves (TimeSlotsPanel); Kalendář's starts from here, floating from 1000 px.
  const courtMap = mapped && mode === 'calendar' ? <CourtMap activity={activity} date={date} picks={picks} /> : null
  const toggle =
    modeToggle || courtMap ? (
      <ModeRow>
        {modeToggle}
        {courtMap}
      </ModeRow>
    ) : null
  const linkTo = (nearest: NearestTimeDto) =>
    `?${applyChange(search, {
      date: nearest.date,
      ...(mode === 'time_slots' && { minutes: String(nearest.minutes) }),
      blocks: [{ resourceId: nearest.resourceId, start: nearest.startMinute, minutes: nearest.minutes }],
    }).toString()}`
  const panel = {
    activity,
    date,
    today,
    selectionDay: blocksDay ?? date,
    title,
    chips,
    toggle,
    params,
    update,
    picks,
    linkTo,
  }

  return mode === 'calendar' ? <CalendarPanel {...panel} /> : <TimeSlotsPanel {...panel} />
}
