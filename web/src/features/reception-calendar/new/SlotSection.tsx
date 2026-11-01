import { useState } from 'react'
import { type Control, type UseFormSetValue, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FormMultiSelectField } from 'src/components/form/FormMultiSelectField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { Grid2 } from 'src/components/Grid2'
import { ClockIcon, CourtIcon } from 'src/components/icons/icons'
import { formatBookingDay, formatCourtNames } from 'src/utils/bookingFormat'
import { centreToday, formatMinute } from 'src/utils/localTime'

import { courtState, deskStarts, type SlotState, slotState } from './newBooking.model'
import { CardRow, FlatCard, Grow } from './NewBookingDialog.styles'

import type { NewBookingValues } from './newBooking.schema'
import type { ReceptionActivityDto, ReceptionDayDto } from 'src/api/model'
import type { AppSelectOption } from 'src/components/select/selectOption'

type SlotSectionProps = {
  control: Control<NewBookingValues>
  setValue: UseFormSetValue<NewBookingValues>
  activity: ReceptionActivityDto
  day: ReceptionDayDto
  // From the header (D10) the day, court and start are chosen here; from a slot they fold into the card.
  fromHeader: boolean
  // The courts the api has just refused at the chosen start.
  justTaken: readonly string[]
}

// The slot of a new booking (screen-reception-new-booking, G-R12): the folded card "Squash · Kurt 3 a Kurt 4 / Čt 30.
// 10. · od 17:00" with "Změnit", which opens into the courts and start dropdowns ("Hotovo" folds it back); from the
// header the day too. A court or start that is taken or closed is disabled with its reason; a picked court that stopped
// being free stays pickable, so that it can be removed, and holds the create until it is. Instants come from the day's
// grid.
export const SlotSection = ({ control, setValue, activity, day, fromHeader, justTaken }: SlotSectionProps) => {
  const { t, i18n } = useTranslation()
  const { timezone } = useCentre()
  const [editing, setEditing] = useState(false)
  const [resourceIds, startsAt, date] = useWatch({ control, name: ['resourceIds', 'startsAt', 'date'] })
  const starts = deskStarts(day)
  const start = starts.find((row) => row.startsAt === startsAt)
  const picked = activity.resources.filter((entry) => resourceIds.includes(entry.id))
  const reason = (state: SlotState) =>
    state === 'free'
      ? undefined
      : t(state === 'taken' ? 'receptionBooking.new.slotTaken' : 'receptionBooking.new.slotClosed')

  const courtReason = (id: string) => (start ? reason(courtState(day, id, start.minute, justTaken)) : undefined)
  const blocked = picked.filter((entry) => courtReason(entry.id) !== undefined).map((entry) => entry.name)
  const courtOptions: AppSelectOption[] = activity.resources.map((entry) => ({
    value: entry.id,
    label: entry.name,
    ...(resourceIds.includes(entry.id)
      ? { caption: courtReason(entry.id) }
      : { disabledReason: courtReason(entry.id) }),
  }))
  const startOptions: AppSelectOption[] = starts.map((row) => {
    const states = (picked.length > 0 ? picked : activity.resources).map(({ id }) => slotState(day, id, row.minute))
    const best = states.includes('free') ? 'free' : states.includes('taken') ? 'taken' : 'closed'
    return { value: row.startsAt, label: formatMinute(row.minute), disabledReason: reason(best) }
  })

  const court = (
    <FormMultiSelectField
      control={control}
      name="resourceIds"
      checkboxes
      label={t('receptionBooking.new.courts')}
      placeholder={t('receptionBooking.new.pick')}
      onSurface
      icon={<CourtIcon />}
      options={courtOptions}
      hint={
        blocked.length > 0
          ? t('receptionBooking.new.courtsBlocked', { courts: formatCourtNames(blocked, i18n.language) })
          : fromHeader
            ? t('receptionBooking.new.courtsHint')
            : undefined
      }
    />
  )
  const startField = (
    <FormSelectField
      control={control}
      name="startsAt"
      label={t('receptionBooking.new.start')}
      placeholder={t('receptionBooking.new.pick')}
      onSurface
      icon={<ClockIcon />}
      options={startOptions}
    />
  )

  if (fromHeader)
    return (
      <>
        <Grid2>
          <DatePickerField
            label={t('receptionBooking.new.day')}
            value={date}
            minDate={centreToday(timezone)}
            timezone={timezone}
            onSurface
            onChange={(next) => {
              setValue('date', next)
              setValue('startsAt', null)
            }}
          />
          {startField}
        </Grid2>
        {court}
      </>
    )

  if (editing || picked.length === 0)
    return (
      <FlatCard stack>
        <CardRow>
          <CourtIcon />
          <Grow>
            <Typography variant="subtitle1">
              {t('receptionBooking.new.slotDay', {
                activity: activity.name,
                day: formatBookingDay(date, i18n.language),
              })}
            </Typography>
          </Grow>
          <Button
            variant="text"
            size="small"
            disabled={picked.length === 0}
            onClick={() => {
              setEditing(false)
            }}
          >
            {t('receptionBooking.new.done')}
          </Button>
        </CardRow>
        <Grid2>
          {court}
          {startField}
        </Grid2>
      </FlatCard>
    )

  const when = [
    formatBookingDay(date, i18n.language),
    start && t('receptionBooking.new.from', { time: formatMinute(start.minute) }),
    blocked.length > 0 &&
      (picked.length > 1
        ? t('receptionBooking.new.takenCourts', { courts: formatCourtNames(blocked, i18n.language) })
        : t('receptionBooking.new.taken')),
  ].filter(Boolean)
  return (
    <FlatCard ring={blocked.length > 0 ? 'danger' : 'none'}>
      <CourtIcon />
      <Grow>
        <Typography variant="subtitle1">
          {t('receptionBooking.new.slot', {
            activity: activity.name,
            resource: formatCourtNames(
              picked.map((entry) => entry.name),
              i18n.language,
            ),
          })}
        </Typography>
        <Typography variant="caption" component="p">
          {when.join(' · ')}
        </Typography>
      </Grow>
      <Button
        variant="text"
        size="small"
        onClick={() => {
          setEditing(true)
        }}
      >
        {t('receptionBooking.new.change')}
      </Button>
    </FlatCard>
  )
}
