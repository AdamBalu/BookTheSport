import { useTranslation } from 'react-i18next'

import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { ErrorText } from 'src/components/form/FormTextField.styles'
import { Grid2 } from 'src/components/Grid2'

import { INDOOR_CHOICES } from './priceList.schema'
import { surfaceLabel } from './priceLists.format'

import type { Control, FieldPath, FieldValues } from 'react-hook-form'
import type { CourtSurface } from 'src/api/model'

type CourtFilterFieldsProps<T extends FieldValues> = {
  control: Control<T>
  indoor: FieldPath<T>
  surface: FieldPath<T>
  surfaces: readonly CourtSurface[]
  error?: string
}

// G3 and G5: "Typ kurtu" (Všechny / Kryté / Venkovní, a short fixed set) and "Povrch" (Jakýkoli or a surface the
// sport's courts have, a dropdown); `error` names a filter the api refused (a superseding list keeps its predecessor's).
export const CourtFilterFields = <T extends FieldValues>({
  control,
  indoor,
  surface,
  surfaces,
  error,
}: CourtFilterFieldsProps<T>) => {
  const { t, i18n } = useTranslation()
  return (
    <>
      <Grid2 stackOnPhone>
        <FormSegmentField
          control={control}
          name={indoor}
          label={t('priceLists.courts.type')}
          options={INDOOR_CHOICES.map((value) => ({ value, label: t(`priceLists.courts.${value}`) }))}
          onSurface
        />
        <FormSelectField
          control={control}
          name={surface}
          label={t('priceLists.courts.surface')}
          options={[
            { value: 'any', label: t('priceLists.courts.anySurface') },
            ...surfaces.map((value) => ({ value, label: surfaceLabel(value, t, i18n.language) })),
          ]}
          onSurface
        />
      </Grid2>
      {error && <ErrorText role="alert">{error}</ErrorText>}
    </>
  )
}
