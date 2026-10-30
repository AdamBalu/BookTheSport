import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { DangerTextButton } from 'src/components/DangerTextButton'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSwitchRow } from 'src/components/form/FormSwitchRow'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { ListSurface } from 'src/components/ListSurface.styles'
import { currencySymbol } from 'src/utils/money'

import { CourtFilterFields } from './CourtFilterFields'
import { DayChipsField } from './DayChipsField'
import { indoorValue, surfaceValue } from './priceList.schema'
import { matchingCourts } from './priceLists.format'
import { type SurchargeFormValues, surchargeOf, surchargeSchema, toSurchargeFormValues } from './surcharge.schema'

import type { SurchargeValues } from './priceList.schema'
import type { CourtSurface, ResourceDto } from 'src/api/model'

type SurchargeDialogProps = {
  open: boolean
  surcharge: SurchargeValues | null
  courts: readonly ResourceDto[]
  surfaces: readonly CourtSurface[]
  onApply: (surcharge: SurchargeValues) => void
  onDelete: (key: string) => void
  onClose: () => void
}

// G5 "Přidat / Upravit příplatek": Název, Částka, Účtovat, Dny (a ticked day applies on a holiday too; "Svátky" adds
// every holiday), Od–Do, the courts it applies to, "Jen kurty s osvětlením". It applies to the form only.
export const SurchargeDialog = ({
  open,
  surcharge,
  courts,
  surfaces,
  onApply,
  onDelete,
  onClose,
}: SurchargeDialogProps) => {
  const { t, i18n } = useTranslation()
  const { currency } = useCentre()
  const { control, handleSubmit, reset } = useForm<SurchargeFormValues>({
    resolver: zodResolver(surchargeSchema),
    values: toSurchargeFormValues(surcharge, i18n.language),
  })
  const [indoor, surface, floodlit] = useWatch({ control, name: ['indoor', 'surface', 'floodlit'] })
  const matching = matchingCourts(courts, {
    indoor: indoorValue(indoor),
    surface: surfaceValue(surface),
    floodlit: floodlit ? true : null,
  })
  const close = () => {
    reset()
    onClose()
  }
  const onSubmit = handleSubmit((values) => {
    onApply(surchargeOf(values, surcharge?.key ?? crypto.randomUUID()))
    close()
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(surcharge ? 'priceLists.surcharge.editTitle' : 'priceLists.surcharge.addTitle')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('priceLists.band.apply')}
      submitting={false}
      width={mockupTokens.priceLists.bandDialogWidth}
      extraAction={
        surcharge && (
          <DangerTextButton
            variant="text"
            size="small"
            onClick={() => {
              onDelete(surcharge.key)
              close()
            }}
          >
            {t('priceLists.surcharge.delete')}
          </DangerTextButton>
        )
      }
    >
      <Grid2 stackOnPhone>
        <FormTextField
          control={control}
          name="name"
          label={t('priceLists.surcharge.name')}
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="amount"
          label={t('priceLists.surcharge.amount')}
          inputMode="decimal"
          unit={currencySymbol(currency, i18n.language)}
          autoComplete="off"
          onSurface
        />
      </Grid2>
      <FormSegmentField
        control={control}
        name="unit"
        label={t('priceLists.surcharge.unit')}
        options={[
          { value: 'per_hour', label: t('priceLists.surcharge.per_hour') },
          { value: 'per_booking', label: t('priceLists.surcharge.per_booking') },
        ]}
        onSurface
      />
      <DayChipsField
        control={control}
        weekdays="weekdays"
        publicHoliday="publicHoliday"
        hint={t('priceLists.surcharge.holidayHint')}
      />
      <Grid2>
        <FormTextField control={control} name="from" label={t('priceLists.band.from')} inputMode="numeric" onSurface />
        <FormTextField control={control} name="to" label={t('priceLists.band.to')} inputMode="numeric" onSurface />
      </Grid2>
      <CourtFilterFields control={control} indoor="indoor" surface="surface" surfaces={surfaces} />
      <ListSurface>
        <FormSwitchRow
          control={control}
          name="floodlit"
          title={t('priceLists.surcharge.floodlit')}
          caption={
            matching.length > 0
              ? t('priceLists.courts.matching', { courts: matching.map((court) => court.name).join(', ') })
              : t('priceLists.courts.none')
          }
        />
      </ListSurface>
      <Typography variant="caption" component="p">
        {t('priceLists.surcharge.note')}
      </Typography>
    </AppDialog>
  )
}
