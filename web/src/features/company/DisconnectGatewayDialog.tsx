import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getPaymentGatewayGetQueryKey,
  usePaymentGatewayDelete,
} from 'src/api/endpoints/payment-gateway/payment-gateway'
import { AppDialog } from 'src/components/AppDialog'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { errorMessageKey } from 'src/utils/apiError'

import { GATEWAY_TEST_KEY } from './company.queries'

type DisconnectGatewayDialogProps = { open: boolean; onClose: () => void }

// G-P7 "Odpojit Comgate?": online payment stops being offered; what is under way finishes.
export const DisconnectGatewayDialog = ({ open, onClose }: DisconnectGatewayDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const remove = usePaymentGatewayDelete()
  const beat = useConfirmBeat()
  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('company.gateway.disconnectDialog.title')}
      sheetOnPhone
      danger
      submitLabel={t('company.gateway.disconnect')}
      doneLabel={t('company.gateway.disconnectDialog.done')}
      done={beat.done}
      submitting={remove.isPending}
      closeDisabled={remove.isPending || beat.done}
      onSubmit={(event) => {
        event.preventDefault()
        remove.mutate(undefined, {
          onSuccess: () => {
            beat.play(() => {
              onClose()
              queryClient.removeQueries({ queryKey: GATEWAY_TEST_KEY })
              void queryClient.invalidateQueries({ queryKey: getPaymentGatewayGetQueryKey() })
            })
          },
          onError: (error) => {
            enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
            void queryClient.invalidateQueries({ queryKey: getPaymentGatewayGetQueryKey() })
          },
        })
      }}
    >
      <Typography>{t('company.gateway.disconnectDialog.body')}</Typography>
    </AppDialog>
  )
}
