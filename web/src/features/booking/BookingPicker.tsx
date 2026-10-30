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
import { Between, ToggleBox } from './BookingView.styles'
import { CalendarPanel } from './CalendarPanel'
import { DateChips } from './DateChips'
import { TimeSlotsPanel } from './TimeSlotsPanel'
import { useBookingParams } from './useBookingParams'
import { usePickMode } from './usePickMode'

import type { BookingActivityDto, BookingPickMode, NearestTimeDto } from 'src/api/model'

type BookingPickerProps = { activity: BookingActivityDto; activities: readonly BookingActivityDto[] }

// screen-booking-calendar / -timeslots / -full-day: the activity, its date chips and the mode toggle, then the mode's
// panel. The day, mode, length, court count and selection live in the URL (booking.params.ts).
export const BookingPicker = ({ activity, activities }: BookingPickerProps) => {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { timezone } = useCentre()
  const { enqueueSnackbar } = useSnackbar()
  const { params, search, update } = useBookingParams()
  const { mode, modes, remember } = usePickMode(activity, params.mode)
  const today = centreToday(timezone)
  // L2: a linked day before today or past the horizon opens the nearest bookable one.
  const lastDay = addDays(today, activity.horizonDays)
  const linked = params.date ?? today
  const date = linked < today ? today : linked > lastDay ? lastDay : linked

  // The device remembers the activity it last showed (`/book` opens it next time); storage is outside React.
  useEffect(() => {
    storeLastActivity(activity.id)
  }, [activity.id])

  // Back from sign-in or onboarding with the selection in the link (G1): say so once, then drop the marker.
  useEffect(() => {
    if (!params.restored) return
    enqueueSnackbar(t('booking.summary.restored'), { variant: 'info', preventDuplicate: true })
    update({ restored: null })
  }, [params.restored, enqueueSnackbar, t, update])

  const title = (
    <Between>
      <Typography variant="h1">{activity.name}</Typography>
      <AppSelect
        label={t('booking.activity')}
        sheetTitle={t('booking.activity')}
        icon={<CourtIcon />}
        value={activity.id}
        options={activities.map(({ id, name }) => ({ value: id, label: name, icon: <CourtIcon /> }))}
        onChange={(activityId) => {
          void navigate(pickerPath(activityId, date, mode === activity.defaultPickMode ? {} : { mode }))
        }}
      />
    </Between>
  )
  const chips = (
    <DateChips
      activity={activity}
      date={date}
      today={today}
      onPick={(next) => {
        update({ date: next, selection: null, blocks: [] })
      }}
    />
  )
  const toggle =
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
            update({ mode: next, selection: null, blocks: [] })
          }}
        />
      </ToggleBox>
    ) : null
  const linkTo = (nearest: NearestTimeDto) =>
    `?${applyChange(search, {
      date: nearest.date,
      ...(mode === 'time_slots'
        ? {
            minutes: String(nearest.minutes),
            courts: '1',
            selection: { start: nearest.startMinute, minutes: nearest.minutes, resourceIds: [nearest.resourceId] },
          }
        : { blocks: [{ resourceId: nearest.resourceId, start: nearest.startMinute, minutes: nearest.minutes }] }),
    }).toString()}`
  const panel = { activity, date, title, chips, toggle, params, update, linkTo }

  return mode === 'calendar' ? <CalendarPanel {...panel} /> : <TimeSlotsPanel {...panel} />
}
