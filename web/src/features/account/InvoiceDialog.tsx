import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { zodResolver } from '@hookform/resolvers/zod'
import { Typography } from '@mui/material'
import { useQueryClient } from '@tanstack/react-query'

import { getMyPaymentsGetAllQueryKey, useMyPaymentsIssueInvoice } from 'src/api/endpoints/payments/payments'
import { useMoney } from 'src/centre/useMoney'
import { AppDialog } from 'src/components/AppDialog'
import { FormTextField } from 'src/components/form/FormTextField'
import { Grid2 } from 'src/components/Grid2'
import { AlertIcon } from 'src/components/icons/icons'
import { Notice } from 'src/components/Notice'
import { useConfirmBeat } from 'src/components/useConfirmBeat'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { INVOICE_DEFAULTS, invoiceBody, invoiceSchema, type InvoiceValues } from './invoice.schema'
import { MyDocumentLink } from './MyPaymentDocuments'
import { ExistsNote } from './MyPaymentsView.styles'

import type { MyPaymentDto } from 'src/api/model'

type InvoiceDialogProps = { payment: MyPaymentDto; open: boolean; onClose: () => void }

// G-P6: company fields for one invoice per payment. `payment` follows the list, so a refusal INVOICE_EXISTS re-reads it
// and links the invoice that is already there.
export const InvoiceDialog = ({ payment, open, onClose }: InvoiceDialogProps) => {
  const { t } = useTranslation()
  const money = useMoney()
  const { enqueueSnackbar } = useSnackbar()
  const queryClient = useQueryClient()
  const beat = useConfirmBeat()
  const [exists, setExists] = useState(false)
  const issue = useMyPaymentsIssueInvoice()
  const { control, handleSubmit } = useForm<InvoiceValues>({
    resolver: zodResolver(invoiceSchema),
    defaultValues: INVOICE_DEFAULTS,
  })
  const reread = () => queryClient.invalidateQueries({ queryKey: getMyPaymentsGetAllQueryKey() })
  const receipt = payment.documents.find(({ kind }) => kind === 'receipt')
  const invoice = payment.documents.find(({ kind }) => kind === 'invoice')
  const amount = money(payment.amountMinor)

  const onSubmit = handleSubmit((values) => {
    issue.mutate(
      { paymentId: payment.id, data: invoiceBody(values) },
      {
        onSuccess: () => {
          void reread()
          beat.play(onClose)
        },
        onError: (error) => {
          if (apiErrorCode(error) === 'INVOICE_EXISTS') {
            setExists(true)
            void reread()
            return
          }
          enqueueSnackbar(t(errorMessageKey(error, 'common.error.retryLater')), { variant: 'error' })
        },
      },
    )
  })

  if (exists)
    return (
      <AppDialog
        open={open}
        onClose={onClose}
        title={t('account.invoice.title')}
        onSubmit={(event) => {
          event.preventDefault()
        }}
        submitLabel=""
        noSubmit
        submitting={false}
        cancelLabel={t('common.action.close')}
        sheetOnPhone
      >
        <Notice tone="caution" role="status">
          <AlertIcon />
          <ExistsNote>
            <span>{t('account.invoice.exists')}</span>
            {invoice?.ready && <MyDocumentLink document={invoice} />}
          </ExistsNote>
        </Notice>
      </AppDialog>
    )

  return (
    <AppDialog
      open={open}
      onClose={onClose}
      title={t('account.invoice.title')}
      onSubmit={(event) => void onSubmit(event)}
      submitLabel={t('account.invoice.title')}
      submitting={issue.isPending}
      doneLabel={t('account.invoice.done')}
      done={beat.done}
      closeDisabled={issue.isPending}
      sheetOnPhone
    >
      <Typography variant="caption" component="p" className="tnum">
        {receipt
          ? t('account.invoice.forReceipt', { number: receipt.number, amount })
          : t('account.invoice.forPayment', { amount })}
      </Typography>
      <FormTextField
        control={control}
        name="companyName"
        label={t('account.invoice.companyName')}
        autoComplete="organization"
      />
      <Grid2>
        <FormTextField control={control} name="ico" label={t('account.invoice.ico')} inputMode="numeric" />
        <FormTextField control={control} name="dic" label={t('account.invoice.dic')} />
      </Grid2>
      <FormTextField control={control} name="street" label={t('account.invoice.street')} autoComplete="address-line1" />
      <FormTextField control={control} name="city" label={t('account.invoice.city')} autoComplete="address-line2" />
    </AppDialog>
  )
}
