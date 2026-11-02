import { type Control, Controller, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre, useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { CalendarIcon, InfoIcon } from 'src/components/icons/icons'
import { StackCard } from 'src/components/StackCard'
import { StatusBadge } from 'src/components/StatusBadge'
import { ToggleSwitch } from 'src/components/ToggleSwitch'
import { addDays } from 'src/utils/localTime'

import { HoursRow } from './HoursRow'
import { formatDates } from './openingHours.format'
import { WEEKDAYS } from './schedule.format'
import { Days, FollowedDays, SwitchRow, TitleRow, ValidFrom, VersionNote } from './WeeklyScheduleCard.styles'

import type { HoursValues } from './hours.schema'
import type { ScheduleValues } from './schedule.schema'
import type { SubmitEventHandler } from 'react'
import type { OpeningScheduleDto } from 'src/api/model'

type WeeklyScheduleCardProps = {
  formId: string
  control: Control<ScheduleValues>
  onSubmit: SubmitEventHandler<HTMLFormElement>
  resourceScope: boolean
  centreWeek: HoursValues[]
  upcoming: OpeningScheduleDto[]
  viewing: OpeningScheduleDto | null
  today: string
  onValidFrom: (date: string, apply: (date: string) => void) => void
  onShow: (scheduleId: string | null) => void
  onDelete: () => void
  deleting: boolean
}

// "Týdenní rozvrh" (screen-admin-opening-hours, G6, G7): the version from "Platí od", notes on the other versions,
// a court's own hours or the centre's shown muted, and the delete action of an upcoming version.
export const WeeklyScheduleCard = ({
  formId,
  control,
  onSubmit,
  resourceScope,
  centreWeek,
  upcoming,
  viewing,
  today,
  onValidFrom,
  onShow,
  onDelete,
  deleting,
}: WeeklyScheduleCardProps) => {
  const { t, i18n } = useTranslation()
  const ownHours = useWatch({ control, name: 'ownHours' })
  const { timezone } = useCentre()
  const { reservations } = useCentreModules()
  const dayName = (index: number) => t(`openingHours.weekday.${String(WEEKDAYS[index])}`)
  const date = (day: string) => formatDates(day, day, { language: i18n.language, today }, t)

  return (
    <StackCard component="form" id={formId} noValidate onSubmit={onSubmit} aria-label={t('openingHours.week.title')}>
      <TitleRow>
        <Typography variant="h2">
          {t('openingHours.week.title')}
          {viewing && <StatusBadge tone="accent">{t('openingHours.week.upcoming')}</StatusBadge>}
        </Typography>
        <Typography variant="caption">{t('openingHours.week.validFrom')}</Typography>
        <ValidFrom>
          <Controller
            name="validFrom"
            control={control}
            render={({ field }) => (
              <DatePickerField
                label={t('openingHours.week.validFrom')}
                hiddenLabel
                value={field.value}
                minDate={today}
                timezone={timezone}
                onSurface
                onChange={(date) => {
                  onValidFrom(date, field.onChange)
                }}
              />
            )}
          />
        </ValidFrom>
      </TitleRow>
      {viewing ? (
        <VersionNote tone="accent">
          <InfoIcon />
          <p>{t('openingHours.week.currentUntil', { date: date(addDays(viewing.validFrom, -1)) })}</p>
          <Button
            variant="text"
            size="small"
            onClick={() => {
              onShow(null)
            }}
          >
            {t('openingHours.week.showCurrent')}
          </Button>
        </VersionNote>
      ) : (
        upcoming.map((version) => (
          <VersionNote key={version.id} tone="accent">
            <CalendarIcon />
            <p>{t('openingHours.week.upcomingFrom', { date: date(version.validFrom) })}</p>
            <Button
              variant="text"
              size="small"
              onClick={() => {
                onShow(version.id)
              }}
            >
              {t('openingHours.week.show')}
            </Button>
          </VersionNote>
        ))
      )}
      {resourceScope && (
        <SwitchRow>
          <div id={`${formId}-own`}>
            <Typography variant="subtitle1">{t('openingHours.week.ownHours')}</Typography>
            {!ownHours && <Typography variant="caption">{t('openingHours.week.followsCentre')}</Typography>}
          </div>
          <Controller
            name="ownHours"
            control={control}
            render={({ field }) => (
              <ToggleSwitch
                checked={field.value}
                onChange={(_, checked) => {
                  field.onChange(checked)
                }}
                slotProps={{ input: { 'aria-labelledby': `${formId}-own` } }}
              />
            )}
          />
        </SwitchRow>
      )}
      {ownHours ? (
        <Days>
          {WEEKDAYS.map((weekday, index) => (
            <Controller
              key={weekday}
              name={`days.${String(index)}` as `days.${number}`}
              control={control}
              render={({ field, fieldState }) => (
                <HoursRow
                  label={dayName(index)}
                  value={field.value}
                  onChange={field.onChange}
                  error={fieldState.error?.message}
                />
              )}
            />
          ))}
        </Days>
      ) : (
        <FollowedDays aria-disabled>
          {centreWeek.map((hours, index) => (
            <HoursRow key={WEEKDAYS[index]} label={dayName(index)} value={hours} disabled />
          ))}
        </FollowedDays>
      )}
      {!viewing && ownHours && (
        <Typography variant="caption">
          {t(reservations ? 'openingHours.week.footnote' : 'openingHours.week.footnoteNoBooking')}
        </Typography>
      )}
      {viewing && (
        <div>
          <DangerTextButton variant="text" size="small" loading={deleting} onClick={onDelete}>
            {t('openingHours.week.deleteUpcoming')}
          </DangerTextButton>
        </div>
      )}
    </StackCard>
  )
}
