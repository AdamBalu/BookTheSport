import { type Control, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { FormSelectField } from 'src/components/form/FormSelectField'
import { Grid2 } from 'src/components/Grid2'
import { SectionCard } from 'src/components/SectionCard'

import { horizonChoices, lengthsBetween, SLOT_MINUTES } from './catalogue.format'
import { OfferedLengthsField } from './OfferedLengthsField'

import type { ActivitySettingsValues } from './activitySettings.schema'

type GranularityCardProps = {
  control: Control<ActivitySettingsValues>
  onLengthsChange: () => void
}

// Mockup "Délka a horizont rezervace" (RES-4): slot, shortest and longest booking, the horizon, the offered lengths.
// Staff are never limited by the horizon.
export const GranularityCard = ({ control, onLengthsChange }: GranularityCardProps) => {
  const { t } = useTranslation()
  const [slot, horizon] = useWatch({ control, name: ['slotMinutes', 'horizonDays'] })
  const minutes = (value: number) => ({ value: String(value), label: t('catalogue.minutes', { count: value }) })
  const lengths = lengthsBetween(Number(slot), Number(slot)).map(minutes)
  return (
    <SectionCard title={t('catalogue.granularity.title')}>
      <Grid2 stackOnPhone>
        <FormSelectField
          control={control}
          name="slotMinutes"
          label={t('catalogue.activity.slotLength')}
          options={SLOT_MINUTES.map((value) => minutes(Number(value)))}
          onChange={onLengthsChange}
          onSurface
        />
        <FormSelectField
          control={control}
          name="minMinutes"
          label={t('catalogue.granularity.min')}
          options={lengths}
          onChange={onLengthsChange}
          onSurface
        />
        <FormSelectField
          control={control}
          name="maxMinutes"
          label={t('catalogue.granularity.max')}
          options={lengths}
          onChange={onLengthsChange}
          onSurface
        />
        <FormSelectField
          control={control}
          name="horizonDays"
          label={t('catalogue.granularity.horizon')}
          options={horizonChoices(Number(horizon)).map((days) => ({
            value: String(days),
            label: t('catalogue.days', { count: days }),
          }))}
          onSurface
        />
      </Grid2>
      <OfferedLengthsField control={control} />
      <Typography variant="caption" component="p">
        {t('catalogue.granularity.staffNote')}
      </Typography>
    </SectionCard>
  )
}
