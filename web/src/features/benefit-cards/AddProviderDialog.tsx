import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getBenefitProvidersGetAllQueryKey,
  useBenefitProvidersCreate,
} from 'src/api/endpoints/benefit-providers/benefit-providers'
import { mockupTokens } from 'src/app/tokens'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { addProviderSchema, type AddProviderValues } from './provider.schema'

const EMPTY: AddProviderValues = { name: '', mark: '' }

type AddProviderDialogProps = { open: boolean; onClose: () => void }

// "Přidat poskytovatele" (G-B1): a name and a calendar mark, with an explicit confirm; the provider starts off.
export const AddProviderDialog = ({ open, onClose }: AddProviderDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const create = useBenefitProvidersCreate()
  const { control, handleSubmit, reset, setError } = useForm<AddProviderValues>({
    resolver: zodResolver(addProviderSchema),
    defaultValues: EMPTY,
  })
  const close = () => {
    reset(EMPTY)
    onClose()
  }
  const onSubmit = handleSubmit((data) => {
    create.mutate(
      { data },
      {
        onSuccess: (provider) => {
          enqueueSnackbar(t('benefitCards.add.created', { name: provider.name }), { variant: 'success' })
          close()
        },
        onError: (error) => {
          if (apiErrorCode(error) === 'BENEFIT_PROVIDER_NAME_TAKEN') {
            setError('name', { message: 'errors.BENEFIT_PROVIDER_NAME_TAKEN' })
            return
          }
          enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
        onSettled: () => {
          void queryClient.invalidateQueries({ queryKey: getBenefitProvidersGetAllQueryKey() })
        },
      },
    )
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t('benefitCards.add.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('benefitCards.add.submit')}
      submitting={create.isPending}
      closeDisabled={create.isPending}
      width={mockupTokens.benefitCards.dialogWidth}
    >
      <FormTextField
        control={control}
        name="name"
        label={t('benefitCards.provider.name')}
        placeholder={t('benefitCards.add.namePlaceholder')}
        autoComplete="off"
      />
      <FormTextField
        control={control}
        name="mark"
        label={t('benefitCards.provider.mark')}
        placeholder={t('benefitCards.add.markPlaceholder')}
        hint={t('benefitCards.add.markHint')}
        autoComplete="off"
      />
      <Typography variant="caption" component="p">
        {t('benefitCards.add.startsOff')}
      </Typography>
    </AppDialog>
  )
}
