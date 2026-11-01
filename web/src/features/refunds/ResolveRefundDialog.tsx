import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetOpenItemsQueryKey,
  getRefundsQueueGetAllQueryKey,
  useRefundsQueueResolve,
} from 'src/api/endpoints/payments/payments'
import { AppDialog } from 'src/components/AppDialog'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { errorMessageKey } from 'src/utils/apiError'

import { useRefundRowText } from './useRefundRowText'

import type { RefundOutcome, RefundRowDto } from 'src/api/model'

export type ResolveRequest = { row: RefundRowDto; outcome: RefundOutcome }

type ResolveRefundDialogProps = { request: ResolveRequest | null; onClose: () => void }

// G-P4: what a person found in the Comgate portal, written down. Comgate has no refund status to ask, so nothing checks it.
export const ResolveRefundDialog = ({ request, onClose }: ResolveRefundDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const textOf = useRefundRowText()
  const beat = useConfirmBeat()
  const shown = useLastNonNull(request)
  const resolve = useRefundsQueueResolve()
  if (!shown) return null
  const { row, outcome } = shown
  const text = textOf(row)
  const copy = outcome === 'accepted' ? 'refunds.resolve.done' : 'refunds.resolve.notDone'
  const refresh = () => {
    for (const queryKey of [
      getRefundsQueueGetAllQueryKey(),
      getDailyPaymentsGetQueryKey(),
      getDeskPaymentsGetOpenItemsQueryKey(),
    ])
      void queryClient.invalidateQueries({ queryKey })
  }
  return (
    <AppDialog
      open={request !== null}
      onClose={onClose}
      title={t(`${copy}.title`)}
      sheetOnPhone
      danger={outcome === 'failed'}
      onSubmit={(event) => {
        event.preventDefault()
        resolve.mutate(
          { refundId: row.id, data: { outcome } },
          {
            onSuccess: () => {
              refresh()
              beat.play(onClose)
            },
            onError: (error) => {
              refresh()
              enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              onClose()
            },
          },
        )
      }}
      submitLabel={t(`${copy}.submit`)}
      submitting={resolve.isPending}
      doneLabel={t('refunds.resolve.saved')}
      done={beat.done}
    >
      <Typography variant="subtitle1" component="p" className="tnum">
        {`${text.amount} · ${text.customer}`}
      </Typography>
      <Typography variant="body1">{t(`${copy}.body`)}</Typography>
    </AppDialog>
  )
}
