import { useTranslation } from 'react-i18next'
import { useSnackbar } from 'notistack'
import { Typography } from '@mui/material'

import { useDeskPaymentsGet } from 'src/api/endpoints/payments/payments'
import { useMoney } from 'src/centre/useMoney'
import { MoneyLine, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { DownloadIcon } from 'src/components/icons/icons'
import { downloadFile } from 'src/utils/downloadFile'

import { DocumentLink } from './TakePayment.styles'

import type { RecordedPaymentDto, RecordedPaymentsDto } from 'src/api/model'

const RENDER_POLL_MS = 5000
// A series pattern may hold a "/", which a file name may not.
const fileNameOf = (number: string) => `${number.replace(/[^\w.-]+/g, '-')}.pdf`

// The receipt as a link once its PDF is rendered, after the commit; until then one line that the link replaces (G-P3).
const ReceiptLine = ({ payment }: { payment: RecordedPaymentDto }) => {
  const { t } = useTranslation()
  const { enqueueSnackbar } = useSnackbar()
  const answered = payment.receipt
  const reading = useDeskPaymentsGet(payment.id, {
    query: {
      enabled: !answered.ready,
      refetchInterval: ({ state }) =>
        state.data?.documents.find((document) => document.id === answered.id)?.ready ? false : RENDER_POLL_MS,
    },
  })
  const receipt = reading.data?.documents.find((document) => document.id === answered.id) ?? answered
  if (!receipt.ready)
    return (
      <Typography variant="caption" component="p">
        {t('takePayment.saved.preparing')}
      </Typography>
    )
  return (
    <DocumentLink
      onClick={() => {
        downloadFile(`/reception/billing-documents/${receipt.id}/pdf`, fileNameOf(receipt.number)).catch(() => {
          enqueueSnackbar(t('takePayment.saved.downloadFailed'), { variant: 'error' })
        })
      }}
    >
      <DownloadIcon fontSize="small" />
      {receipt.number}
    </DocumentLink>
  )
}

// G-P3: what was taken as the api answered it, and the receipts. Nothing to print or e-mail here.
export const TakePaymentSaved = ({ saved }: { saved: RecordedPaymentsDto }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const line = (payment: RecordedPaymentDto) => {
    if (payment.tender === 'card_terminal')
      return { label: t('takePayment.saved.terminal'), amount: money(payment.amountMinor) }
    if (payment.tenderedMinor === null)
      return { label: t('takePayment.saved.cash'), amount: money(payment.amountMinor) }
    return { label: t('takePayment.saved.tendered'), amount: money(payment.tenderedMinor) }
  }
  const changes = saved.payments.flatMap((payment) => (payment.changeMinor === null ? [] : [payment.changeMinor]))
  return (
    <>
      <Tight>
        {saved.payments.map((payment) => {
          const { label, amount } = line(payment)
          return (
            <MoneyLine key={payment.id}>
              <span className="muted">{label}</span>
              <span className="tnum">{amount}</span>
            </MoneyLine>
          )
        })}
        <MoneyLine>
          <Typography variant="subtitle1" component="span">
            {t('takePayment.saved.paid')}
          </Typography>
          <Typography variant="subtitle1" component="span" className="tnum">
            {money(saved.payments.reduce((sum, payment) => sum + payment.amountMinor, 0))}
          </Typography>
        </MoneyLine>
        {changes.map((change) => (
          <MoneyLine key={change}>
            <span className="muted">{t('takePayment.change')}</span>
            <span className="tnum">{money(change)}</span>
          </MoneyLine>
        ))}
      </Tight>
      {saved.payments.map((payment) => (
        <ReceiptLine key={payment.id} payment={payment} />
      ))}
    </>
  )
}
