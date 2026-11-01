import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import {
  getDailyPaymentsGetQueryKey,
  getDeskPaymentsGetQueryKey,
  useDeskPaymentsIssueInvoice,
} from 'src/api/endpoints/payments/payments'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { useLastNonNull } from 'src/components/useLastNonNull'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { DocumentDownload } from './DocumentDownload'
import { invoiceSchema, type InvoiceValues, invoiceValuesToBody } from './invoice.schema'

import type { DeskPaymentDto } from 'src/api/model'

type InvoiceDialogProps = { payment: DeskPaymentDto | null; onClose: () => void }

const EMPTY: InvoiceValues = { companyName: '', ico: '', dic: '', street: '', city: '' }

// G-P6 at the desk: company fields, digits and shape only, no register lookup. A second invoice is refused, and the
// existing one is linked instead.
export const InvoiceDialog = ({ payment, onClose }: InvoiceDialogProps) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const money = useMoney()
  const queryClient = useQueryClient()
  const beat = useConfirmBeat()
  const shown = useLastNonNull(payment)
  const issue = useDeskPaymentsIssueInvoice()
  const [exists, setExists] = useState(false)
  const { control, handleSubmit, reset } = useForm<InvoiceValues>({
    resolver: zodResolver(invoiceSchema),
    defaultValues: EMPTY,
  })
  if (!shown) return null
  const invoice = shown.documents.find((document) => document.kind === 'invoice')
  const receipt = shown.documents.find((document) => document.kind === 'receipt')
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: getDeskPaymentsGetQueryKey(shown.id) })
    void queryClient.invalidateQueries({ queryKey: getDailyPaymentsGetQueryKey() })
  }
  const leave = () => {
    reset(EMPTY)
    setExists(false)
    onClose()
  }
  return (
    <AppDialog
      open={payment !== null}
      onClose={leave}
      title={t('invoiceDialog.title')}
      sheetOnPhone
      noSubmit={exists}
      cancelLabel={exists ? t('common.action.close') : undefined}
      onSubmit={(event) => {
        void handleSubmit((values) => {
          issue.mutate(
            { paymentId: shown.id, data: invoiceValuesToBody(values) },
            {
              onSuccess: () => {
                refresh()
                beat.play(leave)
              },
              onError: (error) => {
                if (apiErrorCode(error) === 'INVOICE_EXISTS') {
                  refresh()
                  setExists(true)
                  return
                }
                enqueueSnackbar(t(errorMessageKey(error)), { variant: 'error' })
              },
            },
          )
        })(event)
      }}
      submitLabel={t('invoiceDialog.submit')}
      submitting={issue.isPending}
      doneLabel={t('invoiceDialog.done')}
      done={beat.done}
    >
      {exists ? (
        <>
          <Typography variant="body1">{t('invoiceDialog.exists')}</Typography>
          {invoice && <DocumentDownload document={invoice} />}
        </>
      ) : (
        <>
          <Typography variant="caption" component="p" className="tnum">
            {t('invoiceDialog.about', { number: receipt?.number ?? '', amount: money(shown.amountMinor) })}
          </Typography>
          <FormTextField control={control} name="companyName" label={t('invoiceDialog.companyName')} onSurface />
          <FormTextField control={control} name="ico" label={t('invoiceDialog.ico')} inputMode="numeric" onSurface />
          <FormTextField control={control} name="dic" label={t('invoiceDialog.dic')} onSurface />
          <FormTextField control={control} name="street" label={t('invoiceDialog.street')} onSurface />
          <FormTextField control={control} name="city" label={t('invoiceDialog.city')} onSurface />
        </>
      )}
    </AppDialog>
  )
}
