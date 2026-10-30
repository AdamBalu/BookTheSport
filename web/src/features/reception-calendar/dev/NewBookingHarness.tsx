import { useState } from 'react'
import { Button, Stack, Typography } from '@mui/material'

import { useCalendarGetActivities, useCalendarGetDay } from 'src/api/endpoints/reception-calendar/reception-calendar'
import { useCentre } from 'src/centre/useCentre'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { AppSelect } from 'src/components/select/AppSelect'
import { useBundledTranslation } from 'src/i18n/useBundledTranslation'
import { formatWindow } from 'src/utils/bookingFormat'
import { addDays, centreToday, formatMinute } from 'src/utils/localTime'

import { deskStarts } from '../new/newBooking.model'
import { NewBookingDialog } from '../new/NewBookingDialog'
import cs from './locales/cs.json'
import en from './locales/en.json'

import type { NewBookingTarget } from '../new/newBooking.model'

// DEV only: opens the new booking dialog from a chosen slot or as the header would, until the calendar grid (T8)
// does; lists the court's bookings of the day so a created one can be seen.
export const NewBookingHarness = () => {
  const { t } = useBundledTranslation('devNewBooking', { cs, en })
  const { timezone } = useCentre()
  const activities = useCalendarGetActivities().data ?? []
  const [activityId, setActivityId] = useState<string | null>(null)
  const activity = activities.find((entry) => entry.id === activityId) ?? activities[0]
  const [date, setDate] = useState(addDays(centreToday(timezone), 1))
  const [resourceId, setResourceId] = useState<string | null>(null)
  const [startsAt, setStartsAt] = useState<string | null>(null)
  const [target, setTarget] = useState<NewBookingTarget | null>(null)
  const day = useCalendarGetDay(
    { activityId: activity?.id ?? '', date },
    { query: { enabled: activity !== undefined } },
  ).data
  const court = resourceId ?? activity?.resources[0]?.id ?? null
  if (!activity) return null
  return (
    <Stack spacing={8}>
      <Typography variant="h1">{t('devNewBooking.title')}</Typography>
      <Typography variant="caption">{t('devNewBooking.caption')}</Typography>
      <AppSelect
        label={t('devNewBooking.activity')}
        sheetTitle={t('devNewBooking.activity')}
        value={activity.id}
        onChange={setActivityId}
        options={activities.map((entry) => ({ value: entry.id, label: entry.name }))}
      />
      <DatePickerField label={t('devNewBooking.day')} value={date} timezone={timezone} onChange={setDate} />
      <AppSelect
        label={t('devNewBooking.court')}
        sheetTitle={t('devNewBooking.court')}
        value={court}
        onChange={setResourceId}
        options={activity.resources.map((entry) => ({ value: entry.id, label: entry.name }))}
      />
      <AppSelect
        label={t('devNewBooking.start')}
        sheetTitle={t('devNewBooking.start')}
        value={startsAt}
        onChange={setStartsAt}
        options={(day ? deskStarts(day) : []).map((row) => ({ value: row.startsAt, label: formatMinute(row.minute) }))}
      />
      <Stack direction="row" spacing={6}>
        <Button
          disabled={court === null || startsAt === null}
          onClick={() => {
            if (court && startsAt) setTarget({ activityId: activity.id, date, resourceId: court, startsAt })
          }}
        >
          {t('devNewBooking.fromSlot')}
        </Button>
        <Button
          variant="outlined"
          onClick={() => {
            setTarget({ activityId: activity.id, date })
          }}
        >
          {t('devNewBooking.fromHeader')}
        </Button>
      </Stack>
      <Typography variant="subtitle1">{t('devNewBooking.bookings')}</Typography>
      {(day?.bookings ?? [])
        .filter((booking) => booking.resourceId === court)
        .map((booking) => (
          <Typography key={booking.id} variant="body1">
            {t('devNewBooking.row', {
              window: formatWindow(booking.startMinute, booking.endMinute),
              name: booking.customerName,
              status: booking.status,
              attention: booking.attention ?? '',
            })}
          </Typography>
        ))}
      <NewBookingDialog
        target={target}
        onClose={() => {
          setTarget(null)
        }}
      />
    </Stack>
  )
}
