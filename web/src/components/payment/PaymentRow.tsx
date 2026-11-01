import { Fragment } from 'react'
import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { StatusBadge } from 'src/components/StatusBadge'
import { formatCalendarDate } from 'src/utils/calendarDate'

import { isWholeSurplus } from './isWholeSurplus'
import { paymentLabel, refundBadge } from './paymentRow.format'
import { PaymentAmount, PaymentDocs, PaymentItem, PaymentSub, PaymentText, TextAction } from './PaymentRow.styles'

import type { ReactNode } from 'react'
import type { BillingDocumentDto, MyPaymentDto } from 'src/api/model'

const STATUS_BADGE = {
  pending: { tone: 'neutral', key: 'account.payments.status.pending' },
  paid: { tone: 'accent', key: 'account.payments.status.paid' },
  returned: { tone: 'pending', key: 'account.payments.status.returned' },
  cancelled: { tone: 'neutral', key: 'account.payments.status.cancelled' },
  failed: { tone: 'neutral', key: 'account.payments.status.failed' },
} as const

type PaymentRowProps = {
  payment: MyPaymentDto
  // The customer's route or the desk's.
  documentLink: (document: BillingDocumentDto) => ReactNode
  // No way to ask for an invoice: an anonymised profile's card is read-only.
  onInvoice?: (paymentId: string) => void
}

// One payment (G-P6, and on the customer card): what it paid, when and how, the status; a partial refund or late money on
// its own line; its documents, and "Vystavit fakturu" while it has no invoice.
export const PaymentRow = ({ payment, documentLink, onInvoice }: PaymentRowProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  const badge = STATUS_BADGE[payment.outcome]
  const invoiceable =
    onInvoice !== undefined &&
    payment.outcome === 'paid' &&
    payment.invoiceAllowed &&
    !payment.documents.some(({ kind }) => kind === 'invoice')
  const lateMoney = payment.outcome === 'returned' && !isWholeSurplus(payment)
  const date = formatCalendarDate(payment.paidAt ?? payment.createdAt, timezone, i18n.language)
  return (
    <PaymentItem>
      <PaymentText>
        <Typography variant="subtitle1" component="p">
          {paymentLabel(payment, t)}
        </Typography>
        <Typography variant="caption" component="p" className="tnum">
          {`${date} · ${t(`account.payments.tender.${payment.tender}`)}`}
        </Typography>
      </PaymentText>
      <PaymentAmount>
        <Typography variant="subtitle1" component="span" className="tnum">
          {money(payment.amountMinor)}
        </Typography>
        <StatusBadge tone={badge.tone}>{t(badge.key)}</StatusBadge>
      </PaymentAmount>
      {lateMoney ? (
        <PaymentSub>
          {t(payment.productName === null ? 'account.payments.returnedNote' : 'account.payments.returnedProductNote')}
        </PaymentSub>
      ) : (
        payment.refunds.map((refund, index) => {
          const refunded = refundBadge(refund)
          return (
            <PaymentSub key={index}>
              <span>{t(`account.payments.refund.${refund.target}`, { amount: money(refund.amountMinor) })}</span>
              <StatusBadge tone={refunded.tone}>{t(refunded.key)}</StatusBadge>
            </PaymentSub>
          )
        })
      )}
      {(payment.documents.length > 0 || invoiceable) && (
        <PaymentDocs>
          {payment.documents.map((document) => (
            <Fragment key={document.id}>{documentLink(document)}</Fragment>
          ))}
          {invoiceable && (
            <TextAction
              onClick={() => {
                onInvoice(payment.id)
              }}
            >
              {t('account.invoice.title')}
            </TextAction>
          )}
        </PaymentDocs>
      )}
    </PaymentItem>
  )
}
