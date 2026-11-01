import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'

import {
  useAddOnsArchive,
  useAddOnsCreate,
  useAddOnsRestore,
  useAddOnsUpdate,
} from 'src/api/endpoints/catalogue/catalogue'
import { addOnsCreateBodyPriceMinorMax } from 'src/api/zod/catalogue/catalogue.zod'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormSwitchRow } from 'src/components/form/FormSwitchRow'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { ListSurface } from 'src/components/ListSurface.styles'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'
import { currencySymbol } from 'src/utils/money'
import { formatVatRate, vatRatesOf } from 'src/utils/vatRates'

import { addOnBody, addOnSchema, type AddOnValues, toAddOnValues, VAT_FROM_PRICE_LIST } from './addOn.schema'
import { ArchiveButton } from './ArchiveButton'
import { useCatalogueRefresh } from './useCatalogueRefresh'

import type { ActivityDto, AddOnDto } from 'src/api/model'

type AddOnDialogProps = { open: boolean; addOn: AddOnDto | null; activity: ActivityDto; onClose: () => void }

// G4 "Přidat / Upravit doplněk" (RES-5, G-P10): name, price in the centre currency, per booking or per hour, its VAT
// rate ("Podle ceníku" by default), offered online; Archivovat or Obnovit on an existing add-on.
export const AddOnDialog = ({ open, addOn, activity, onClose }: AddOnDialogProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { currency } = useCentre()
  const money = useMoney()
  const refresh = useCatalogueRefresh()
  const create = useAddOnsCreate()
  const update = useAddOnsUpdate()
  const archive = useAddOnsArchive()
  const restore = useAddOnsRestore()
  const { control, handleSubmit, reset, setError } = useForm<AddOnValues>({
    resolver: zodResolver(
      addOnSchema(t('catalogue.addOn.priceTooHigh', { limit: money(addOnsCreateBodyPriceMinorMax) })),
    ),
    values: toAddOnValues(addOn, i18n.language),
  })
  const archived = addOn !== null && addOn.archivedAt !== null

  const close = () => {
    reset()
    onClose()
  }
  const feedback = (key: string) => ({
    onSuccess: (saved: AddOnDto) => {
      enqueueSnackbar(t(key, { name: saved.name }), { variant: 'success' })
      close()
    },
    onError: (error: unknown) => {
      if (apiErrorCode(error) === 'ADD_ON_NAME_TAKEN') setError('name', { message: 'errors.ADD_ON_NAME_TAKEN' })
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    },
    onSettled: () => {
      refresh({ activityIds: [activity.id] })
    },
  })
  const onSubmit = handleSubmit((values) => {
    const data = addOnBody(values)
    if (addOn) update.mutate({ addOnId: addOn.id, data }, feedback('catalogue.addOn.saved'))
    else create.mutate({ activityId: activity.id, data }, feedback('catalogue.addOn.created'))
  })
  const toggleArchive = () => {
    if (!addOn) return
    const mutation = archived ? restore : archive
    mutation.mutate({ addOnId: addOn.id }, feedback(archived ? 'catalogue.addOn.restored' : 'catalogue.addOn.archived'))
  }

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(addOn ? 'catalogue.addOn.editTitle' : 'catalogue.addOn.addTitle', { activity: activity.name })}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('common.action.save')}
      submitting={create.isPending || update.isPending}
      extraAction={
        addOn && (
          <ArchiveButton archived={archived} pending={archive.isPending || restore.isPending} onClick={toggleArchive} />
        )
      }
    >
      <FormTextField control={control} name="name" label={t('catalogue.addOn.name')} autoComplete="off" onSurface />
      <Grid2 stackOnPhone>
        <FormTextField
          control={control}
          name="price"
          label={t('catalogue.addOn.price')}
          inputMode="decimal"
          unit={currencySymbol(currency, i18n.language)}
          autoComplete="off"
          onSurface
        />
        <FormSegmentField
          control={control}
          name="unit"
          label={t('catalogue.addOn.unit')}
          options={[
            { value: 'per_booking', label: t('catalogue.addOn.per_booking') },
            { value: 'per_hour', label: t('catalogue.addOn.per_hour') },
          ]}
          onSurface
        />
      </Grid2>
      <FormSelectField
        control={control}
        name="vatRate"
        label={t('catalogue.addOn.vat')}
        options={[
          { value: VAT_FROM_PRICE_LIST, label: t('catalogue.addOn.vatFromPriceList') },
          ...vatRatesOf(currency).map((rate) => ({ value: String(rate), label: formatVatRate(rate, i18n.language) })),
        ]}
        onSurface
      />
      <ListSurface>
        <FormSwitchRow
          control={control}
          name="onlineEnabled"
          title={t('catalogue.addOn.online')}
          caption={t('catalogue.addOn.onlineCaption')}
        />
      </ListSurface>
    </AppDialog>
  )
}
