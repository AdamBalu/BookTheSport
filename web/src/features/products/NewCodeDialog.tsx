import { type Control, Controller, useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'

import { getDiscountCodesGetAllQueryKey, useDiscountCodesCreate } from 'src/api/endpoints/discount-codes/discount-codes'
import { discountCodesCreateBodyValueMax } from 'src/api/zod/discount-codes/discount-codes.zod'
import { mockupTokens } from 'src/app/tokens'
import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { DatePickerField } from 'src/components/date/DatePickerField'
import { FormSegmentField } from 'src/components/form/FormSegmentField'
import { FormSelectField } from 'src/components/form/FormSelectField'
import { FormTextField } from 'src/components/form/FormTextField'
import { errorMessageKey } from 'src/utils/apiError'
import { currencySymbol } from 'src/utils/money'

import {
  ALL_SPORTS_OPTION,
  NEW_CODE_DEFAULTS,
  newCodeBody,
  newCodeSchema,
  type NewCodeValues,
} from './discountCode.schema'
import { EditorGrid } from './ProductsView.styles'
import { useProductActivities } from './useProductChoices'

import type { DiscountCodeDto } from 'src/api/model'

type DateFieldProps = { control: Control<NewCodeValues>; name: 'validFrom' | 'validTo'; label: string; empty: string }

const DateField = ({ control, name, label, empty }: DateFieldProps) => {
  const { t } = useTranslation()
  const { timezone } = useCentre()
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <DatePickerField
          label={label}
          value={field.value}
          onChange={field.onChange}
          timezone={timezone}
          onSurface
          error={fieldState.error?.message && t(fieldState.error.message)}
          clear={{
            label: empty,
            emptyText: empty,
            onClear: () => {
              field.onChange('')
            },
          }}
        />
      )}
    />
  )
}

type NewCodeDialogProps = { open: boolean; onClose: () => void; onCreated: (code: DiscountCodeDto) => void }

// G-V3 "Nový kód": only the prefix is typed, the rest of the code is generated (D3). A discount is on court time, so a
// service that is not booked is not offered.
export const NewCodeDialog = ({ open, onClose, onCreated }: NewCodeDialogProps) => {
  const { t, i18n } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const { currency } = useCentre()
  const money = useMoney()
  const queryClient = useQueryClient()
  const create = useDiscountCodesCreate()
  const activities = useProductActivities()
  const { control, handleSubmit, reset, setValue } = useForm<NewCodeValues>({
    resolver: zodResolver(
      newCodeSchema(t('products.codes.amountTooLarge', { limit: money(discountCodesCreateBodyValueMax) })),
    ),
    defaultValues: NEW_CODE_DEFAULTS,
  })
  const kind = useWatch({ control, name: 'kind' })
  const close = () => {
    reset()
    onClose()
  }
  const onSubmit = handleSubmit((values) => {
    create.mutate(
      { data: newCodeBody(values) },
      {
        onSuccess: (code) => {
          close()
          onCreated(code)
        },
        onError: (error) => {
          enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
        onSettled: () => {
          void queryClient.invalidateQueries({ queryKey: [getDiscountCodesGetAllQueryKey()[0]] })
        },
      },
    )
  })
  const unit = currencySymbol(currency, i18n.language)
  const noLimit = t('products.codes.noLimit')
  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('products.codes.new')}
      sheetOnPhone
      width={mockupTokens.products.dialogWidth}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('products.codes.create')}
      submitting={create.isPending}
      closeDisabled={create.isPending}
    >
      <FormTextField
        control={control}
        name="prefix"
        label={t('products.codes.prefix')}
        hint={t('products.codes.prefixHint')}
        autoComplete="off"
        onSurface
        onChange={(text) => {
          setValue('prefix', text.toUpperCase())
        }}
      />
      <EditorGrid>
        <FormSegmentField
          control={control}
          name="kind"
          label={t('products.codes.kind')}
          options={[
            { value: 'percent', label: '%' },
            { value: 'amount', label: unit },
          ]}
          onSurface
        />
        <FormTextField
          control={control}
          name="value"
          label={t('products.codes.discount')}
          inputMode="decimal"
          unit={kind === 'percent' ? '%' : unit}
          autoComplete="off"
          onSurface
        />
      </EditorGrid>
      <FormSelectField
        control={control}
        name="activityId"
        label={t('products.codes.appliesTo')}
        options={[
          { value: ALL_SPORTS_OPTION, label: t('products.codes.allSports') },
          ...activities
            .filter((activity) => activity.bookable)
            .map((activity) => ({ value: activity.id, label: activity.name })),
        ]}
        onSurface
      />
      <EditorGrid>
        <DateField
          control={control}
          name="validFrom"
          label={t('products.codes.validFrom')}
          empty={t('products.codes.fromCreation')}
        />
        <DateField
          control={control}
          name="validTo"
          label={t('products.codes.validTo')}
          empty={t('products.codes.noEnd')}
        />
        <FormTextField
          control={control}
          name="maxUses"
          label={t('products.codes.maxUses')}
          inputMode="numeric"
          unit="×"
          placeholder={noLimit}
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="maxUsesPerCustomer"
          label={t('products.codes.perCustomer')}
          inputMode="numeric"
          unit="×"
          placeholder={noLimit}
          autoComplete="off"
          onSurface
        />
      </EditorGrid>
    </AppDialog>
  )
}
