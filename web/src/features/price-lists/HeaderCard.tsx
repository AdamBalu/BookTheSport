import { type Control, Controller } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Divider, Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { SegmentedControl } from 'src/components/SegmentedControl'
import { StackCard } from 'src/components/StackCard'
import { formatLocalDate } from 'src/utils/localTime'

import { CourtFilterFields } from './CourtFilterFields'
import { formatVatRate, vatRatesOf } from './priceLists.format'
import { FieldStack, ValueRow } from './PriceListsView.styles'

import type { PriceListValues } from './priceList.schema'
import type { CourtSurface, PriceUnit } from 'src/api/model'

type HeaderCardProps = {
  control: Control<PriceListValues>
  validFrom: {
    value: string
    previously: string | null
    minDate?: string
    error?: string
    onChange: (date: string) => void
  }
  validTo: { error?: string; onChange: () => void }
  filter: { shown: boolean; surfaces: readonly CourtSurface[]; matching: readonly string[]; error?: string }
}

const UNITS = ['per_hour', 'per_slot'] as const satisfies PriceUnit[]

// The list's header card: Název, Sazba DPH, Platí od (with "Dříve: …" on an edited published list), Platí do (empty
// = no end), "Cena se zadává", and "Platí pro kurty" when the sport's courts differ (G3).
export const HeaderCard = ({ control, validFrom, validTo, filter }: HeaderCardProps) => {
  const { t, i18n } = useTranslation()
  const { currency, timezone } = useCentre()
  return (
    <StackCard>
      <Grid2 stackOnPhone>
        <FormTextField control={control} name="name" label={t('priceLists.header.name')} autoComplete="off" onSurface />
        <FormSelectField
          control={control}
          name="vatRateBp"
          label={t('priceLists.header.vat')}
          options={vatRatesOf(currency).map((rate) => ({
            value: String(rate),
            label: formatVatRate(rate, i18n.language),
          }))}
          onSurface
        />
        <FieldStack>
          <DatePickerField
            label={t('priceLists.header.validFrom')}
            value={validFrom.value}
            onChange={validFrom.onChange}
            minDate={validFrom.minDate}
            timezone={timezone}
            onSurface
            error={validFrom.error}
          />
          {validFrom.previously && (
            <Typography variant="caption" component="p">
              {t('priceLists.header.previously', { date: formatLocalDate(validFrom.previously, i18n.language, true) })}
            </Typography>
          )}
        </FieldStack>
        <Controller
          control={control}
          name="validTo"
          render={({ field, fieldState }) => (
            <DatePickerField
              label={t('priceLists.header.validTo')}
              value={field.value}
              onChange={(date) => {
                validTo.onChange()
                field.onChange(date)
              }}
              minDate={validFrom.value}
              timezone={timezone}
              onSurface
              error={fieldState.error?.message ? t(fieldState.error.message) : validTo.error}
              clear={{
                label: t('priceLists.noEndAction'),
                emptyText: t('priceLists.noEnd'),
                onClear: () => {
                  validTo.onChange()
                  field.onChange('')
                },
              }}
            />
          )}
        />
      </Grid2>
      <ValueRow>
        <Typography variant="subtitle1" component="span">
          {t('priceLists.header.unit')}
        </Typography>
        <Controller
          control={control}
          name="unit"
          render={({ field }) => (
            <SegmentedControl
              label={t('priceLists.header.unit')}
              value={field.value}
              onChange={field.onChange}
              options={UNITS.map((unit) => ({ value: unit, label: t(`priceLists.unit.${unit}`) }))}
              onSurface
            />
          )}
        />
      </ValueRow>
      {filter.shown && (
        <>
          <Divider />
          <FieldStack>
            <Typography variant="subtitle1">{t('priceLists.courts.title')}</Typography>
            <CourtFilterFields
              control={control}
              indoor="indoor"
              surface="surface"
              surfaces={filter.surfaces}
              error={filter.error}
            />
            <Typography variant="caption" component="p">
              {filter.matching.length > 0
                ? t('priceLists.courts.matching', { courts: filter.matching.join(', ') })
                : t('priceLists.courts.none')}
            </Typography>
          </FieldStack>
        </>
      )}
    </StackCard>
  )
}
