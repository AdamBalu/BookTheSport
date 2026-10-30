import { Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getPriceListsGetAllQueryKey,
  getPriceListsGetQueryOptions,
  usePriceListsCreate,
} from 'src/api/endpoints/price-lists/price-lists'
import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { AppDialog } from 'src/components/AppDialog'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { errorMessageKey } from 'src/utils/apiError'
import { centreToday } from 'src/utils/localTime'

import { newListBody, newListSchema, type NewListValues } from './newList.schema'
import { formatVatRate, vatRatesOf } from './priceLists.format'

import type { ActivityDto, CustomerGroupDto, PriceListSummaryDto } from 'src/api/model'

type NewPriceListDialogProps = {
  open: boolean
  activity: ActivityDto
  lists: readonly PriceListSummaryDto[]
  basedOn: string | null
  groups: readonly CustomerGroupDto[]
  onClose: () => void
  onCreated: (listId: string) => void
}

const EMPTY = ''

// G2 "Nový ceník": the header of a new draft and "Vycházet z" (an empty list, or a copy of an existing one's bands,
// prices and surcharges); it is created as a draft and applies only once published.
export const NewPriceListDialog = ({
  open,
  activity,
  lists,
  basedOn,
  groups,
  onClose,
  onCreated,
}: NewPriceListDialogProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const { currency, timezone } = useCentre()
  const create = usePriceListsCreate()
  const latest = [...lists].sort((a, b) => a.validFrom.localeCompare(b.validFrom)).at(-1)
  const preset = lists.find((list) => list.id === basedOn) ?? latest
  // A refetch of the lists keeps what the admin typed; "Vycházet z" brings its rate and unit along.
  const { control, handleSubmit, reset, setValue } = useForm<NewListValues>({
    resolver: zodResolver(newListSchema),
    values: {
      name: '',
      validFrom: centreToday(timezone),
      validTo: '',
      vatRateBp: preset ? String(preset.vatRateBp) : '',
      unit: preset?.unit ?? 'per_hour',
      basedOn: basedOn ?? EMPTY,
    },
    resetOptions: { keepDirtyValues: true },
  })
  const [chosenSource, unit] = useWatch({ control, name: ['basedOn', 'unit'] })
  const source = lists.find((list) => list.id === chosenSource)
  const close = () => {
    reset()
    onClose()
  }
  const onSubmit = handleSubmit(async (values) => {
    try {
      const source =
        values.basedOn === EMPTY ? null : await queryClient.query(getPriceListsGetQueryOptions(values.basedOn))
      const created = await create.mutateAsync({
        data: { ...newListBody(values, source, groups), activityId: activity.id },
      })
      enqueueSnackbar(t('priceLists.toast.created', { name: created.name }), { variant: 'success' })
      onCreated(created.id)
      close()
    } catch (error) {
      enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
    } finally {
      void queryClient.invalidateQueries({ queryKey: getPriceListsGetAllQueryKey() })
    }
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('priceLists.newDialog.title', { activity: activity.name })}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('priceLists.newDialog.create')}
      submitting={create.isPending}
      closeDisabled={create.isPending}
      width={mockupTokens.priceLists.newDialogWidth}
    >
      <FormTextField control={control} name="name" label={t('priceLists.header.name')} autoComplete="off" onSurface />
      <Grid2 stackOnPhone>
        <Controller
          control={control}
          name="validFrom"
          render={({ field }) => (
            <DatePickerField
              label={t('priceLists.header.validFrom')}
              value={field.value}
              onChange={field.onChange}
              timezone={timezone}
              onSurface
            />
          )}
        />
        <Controller
          control={control}
          name="validTo"
          render={({ field, fieldState }) => (
            <DatePickerField
              label={t('priceLists.header.validTo')}
              value={field.value}
              onChange={field.onChange}
              timezone={timezone}
              onSurface
              error={fieldState.error?.message && t(fieldState.error.message)}
              clear={{
                label: t('priceLists.noEndAction'),
                emptyText: t('priceLists.noEnd'),
                onClear: () => {
                  field.onChange('')
                },
              }}
            />
          )}
        />
      </Grid2>
      <Grid2 stackOnPhone>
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
        <FormSegmentField
          control={control}
          name="unit"
          label={t('priceLists.header.unit')}
          options={[
            { value: 'per_hour', label: t('priceLists.unit.per_hour') },
            { value: 'per_slot', label: t('priceLists.unit.per_slot') },
          ]}
          onSurface
        />
      </Grid2>
      <FormSelectField
        control={control}
        name="basedOn"
        label={t('priceLists.newDialog.basedOn')}
        hint={t('priceLists.newDialog.basedOnHint')}
        options={[
          { value: EMPTY, label: t('priceLists.newDialog.empty') },
          ...lists.map((list) => ({ value: list.id, label: list.name })),
        ]}
        onChange={(id) => {
          const picked = lists.find((list) => list.id === id)
          if (!picked) return
          setValue('vatRateBp', String(picked.vatRateBp), { shouldDirty: true })
          setValue('unit', picked.unit, { shouldDirty: true })
        }}
        onSurface
      />
      {source && source.unit !== unit && (
        <Typography variant="caption" component="p">
          {t('priceLists.newDialog.unitChanged')}
        </Typography>
      )}
      <Typography variant="caption" component="p">
        {t('priceLists.newDialog.note')}
      </Typography>
    </AppDialog>
  )
}
