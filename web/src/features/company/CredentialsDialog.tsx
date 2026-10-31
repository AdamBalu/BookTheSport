import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getPaymentGatewayGetQueryKey, usePaymentGatewayPut } from 'src/api/endpoints/payment-gateway/payment-gateway'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { GATEWAY_TEST_KEY } from './company.queries'
import { credentialsSchema, type CredentialsValues } from './company.schema'

import type { PaymentGatewayDto } from 'src/api/model'

const EMPTY: CredentialsValues = { merchantId: '', secret: '' }

type CredentialsDialogProps = { open: boolean; connected: boolean; onClose: () => void }

// G-P7 "Změnit klíče Comgate": the id and the secret are verified together before anything is saved, so a refusal keeps
// the old keys. The secret never comes back; closing the dialog forgets what was typed.
export const CredentialsDialog = ({ open, connected, onClose }: CredentialsDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const put = usePaymentGatewayPut()
  const [refused, setRefused] = useState(false)
  const { control, handleSubmit, reset } = useForm<CredentialsValues>({
    resolver: zodResolver(credentialsSchema),
    defaultValues: EMPTY,
  })
  const close = () => {
    reset(EMPTY)
    setRefused(false)
    onClose()
  }
  const onSubmit = handleSubmit((data) => {
    setRefused(false)
    put.mutate(
      { data },
      {
        onSuccess: (answer) => {
          queryClient.setQueryData<PaymentGatewayDto>(getPaymentGatewayGetQueryKey(), answer)
          void queryClient.invalidateQueries({ queryKey: GATEWAY_TEST_KEY })
          enqueueSnackbar(t('company.gateway.credentials.saved'), { variant: 'success' })
          close()
        },
        onError: (error) => {
          if (apiErrorCode(error) === 'GATEWAY_CREDENTIALS_REJECTED') setRefused(true)
          else enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
        },
      },
    )
  })

  return (
    <AppDialog
      open={open}
      onClose={close}
      title={t(connected ? 'company.gateway.credentials.changeTitle' : 'company.gateway.credentials.connectTitle')}
      sheetOnPhone
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('company.gateway.credentials.submit')}
      submitting={put.isPending}
      submittingLabel={t('company.gateway.credentials.verifying')}
    >
      <Typography variant="caption" component="p">
        {t('company.gateway.credentials.caption')}
      </Typography>
      <FormTextField
        control={control}
        name="merchantId"
        label={t('company.gateway.merchantId')}
        autoComplete="off"
        invalid={refused}
        onSurface
      />
      <FormTextField
        control={control}
        name="secret"
        label={t('company.gateway.secret')}
        type="password"
        autoComplete="new-password"
        invalid={refused}
        onSurface
      />
      {refused && (
        <Notice tone="caution" role="alert">
          <AlertIcon />
          <span>{t('errors.GATEWAY_CREDENTIALS_REJECTED')}</span>
        </Notice>
      )}
    </AppDialog>
  )
}
