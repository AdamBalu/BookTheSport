import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { FormSwitchRow } from 'src/components/form/FormSwitchRow'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { GridIcon, ListIcon } from 'src/components/icons/icons'
import { ListSurface } from 'src/components/ListSurface.styles'
import { SectionCard } from 'src/components/SectionCard'
import { SegmentedControl } from 'src/components/SegmentedControl'

import { DefaultModeRow } from './ResourcesView.styles'

import type { ActivitySettingsValues } from './activitySettings.schema'
import type { BookingPickMode } from 'src/api/model'

// Mockup "Jak zákazník vybírá termín" (BKG-14, admin half): the default view and whether each mode is offered.
export const PickModeCard = ({ control }: { control: Control<ActivitySettingsValues> }) => {
  const { t } = useTranslation()
  return (
    <SectionCard title={t('catalogue.pickMode.title')}>
      <Controller
        name="defaultPickMode"
        control={control}
        render={({ field, fieldState }) => (
          <>
            <DefaultModeRow>
              <Typography variant="subtitle1" component="span">
                {t('catalogue.pickMode.default')}
              </Typography>
              <SegmentedControl<BookingPickMode>
                label={t('catalogue.pickMode.default')}
                value={field.value}
                onChange={field.onChange}
                options={[
                  { value: 'calendar', label: t('catalogue.pickMode.calendar'), icon: <GridIcon /> },
                  { value: 'time_slots', label: t('catalogue.pickMode.time_slots'), icon: <ListIcon /> },
                ]}
                onSurface
              />
            </DefaultModeRow>
            {fieldState.error?.message && <ErrorText role="alert">{t(fieldState.error.message)}</ErrorText>}
          </>
        )}
      />
      <ListSurface>
        <FormSwitchRow
          control={control}
          name="calendarModeEnabled"
          title={t('catalogue.pickMode.calendarEnabled')}
          caption={t('catalogue.pickMode.calendarCaption')}
        />
        <FormSwitchRow
          control={control}
          name="timeSlotsModeEnabled"
          title={t('catalogue.pickMode.timeSlotsEnabled')}
          caption={t('catalogue.pickMode.timeSlotsCaption')}
        />
      </ListSurface>
    </SectionCard>
  )
}
