import { useForm, useWatch } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { useQueryClient } from '@tanstack/react-query'

import {
  getCustomerDuplicatesGetAllQueryKey,
  getCustomerListGetAllQueryKey,
  getCustomerSearchFindQueryKey,
} from 'src/api/endpoints/customer-desk/customer-desk'
import { useWalkInCreate } from 'src/api/endpoints/customers/customers'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { newCustomerSchema, type NewCustomerValues, prefillFrom } from './newCustomer.schema'
import { PhoneHolderNotice } from './PhoneHolderNotice'

import type { PickedCustomer } from './useCustomerSearch'

type NewCustomerDialogProps = {
  open: boolean
  query: string
  onClose: () => void
  onCreated: (customer: PickedCustomer) => void
}

// G-Q4: a desk profile from the search (AUTH-5 walk-in), prefilled from the query; a phone another profile already
// has is pointed out while typing.
export const NewCustomerDialog = ({ open, query, onClose, onCreated }: NewCustomerDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const { control, handleSubmit, setError } = useForm<NewCustomerValues>({
    resolver: zodResolver(newCustomerSchema),
    values: prefillFrom(query),
  })
  const phone = useWatch({ control, name: 'phone' })
  const create = useWalkInCreate()

  const onSubmit = handleSubmit((values) => {
    create.mutate(
      { data: { ...values, email: values.email === '' ? undefined : values.email } },
      {
        onSuccess: (customer) => {
          for (const queryKey of [
            getCustomerSearchFindQueryKey().slice(0, 2),
            getCustomerListGetAllQueryKey().slice(0, 2),
            getCustomerDuplicatesGetAllQueryKey(),
          ])
            void queryClient.invalidateQueries({ queryKey })
          enqueueSnackbar(t('customers.new.created'), { variant: 'success' })
          onCreated({ ...customer, phoneE164: customer.phone, groups: [], owedMinor: 0, standing: null })
        },
        onError: (error) => {
          const code = apiErrorCode(error)
          if (code === 'EMAIL_TAKEN') setError('email', { message: 'errors.EMAIL_TAKEN' }, { shouldFocus: true })
          else if (code === 'INVALID_PHONE')
            setError('phone', { message: 'errors.INVALID_PHONE' }, { shouldFocus: true })
          else enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
      },
    )
  })

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('customers.new.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('customers.new.submit')}
      submitting={create.isPending}
    >
      <Grid2 stackOnPhone>
        <FormTextField
          control={control}
          name="firstName"
          label={t('customers.new.firstName')}
          autoComplete="off"
          onSurface
        />
        <FormTextField
          control={control}
          name="lastName"
          label={t('customers.new.lastName')}
          autoComplete="off"
          onSurface
        />
      </Grid2>
      <FormTextField
        control={control}
        name="phone"
        type="tel"
        inputMode="tel"
        label={t('customers.new.phone')}
        autoComplete="off"
        onSurface
      />
      <PhoneHolderNotice phone={open ? phone : ''} actionLabel={t('customers.new.openCard')} onPick={onCreated} />
      <FormTextField
        control={control}
        name="email"
        type="email"
        inputMode="email"
        label={t('customers.new.email')}
        hint={t('customers.new.emailHint')}
        autoComplete="off"
        onSurface
      />
    </AppDialog>
  )
}
