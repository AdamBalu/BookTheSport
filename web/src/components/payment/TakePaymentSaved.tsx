import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useMoney } from 'src/centre/useMoney'
import { MoneyLine, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'

import { ReceiptLine } from './ReceiptLine'

import type { RecordedPaymentDto, RecordedPaymentsDto } from 'src/api/model'

// G-P3: what was taken as the api answered it, and the receipts. Nothing to print or e-mail here.
// `noTotal`: a sale's first line already says the sum (G-V9).
export const TakePaymentSaved = ({ saved, noTotal = false }: { saved: RecordedPaymentsDto; noTotal?: boolean }) => {
  const { t } = useTranslation()
  const money = useMoney()
  const line = (payment: RecordedPaymentDto) => {
    if (payment.tender === 'credit') return { label: t('takePayment.saved.credit'), amount: money(payment.amountMinor) }
    if (payment.tender === 'voucher')
      return { label: t('takePayment.saved.voucher'), amount: money(payment.amountMinor) }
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
        {!noTotal && (
          <MoneyLine>
            <Typography variant="subtitle1" component="span">
              {t('takePayment.saved.paid')}
            </Typography>
            <Typography variant="subtitle1" component="span" className="tnum">
              {money(saved.payments.reduce((sum, payment) => sum + payment.amountMinor, 0))}
            </Typography>
          </MoneyLine>
        )}
        {changes.map((change) => (
          <MoneyLine key={change}>
            <span className="muted">{t('takePayment.change')}</span>
            <span className="tnum">{money(change)}</span>
          </MoneyLine>
        ))}
      </Tight>
      {saved.payments.map((payment) => (
        <ReceiptLine key={payment.id} paymentId={payment.id} receipt={payment.receipt} />
      ))}
    </>
  )
}
