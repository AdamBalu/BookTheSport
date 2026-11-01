import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'

import { useCentre } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { MoneyLine, Tight } from 'src/components/booking-fees/FeeDialogParts.styles'
import { DocumentDownload } from 'src/components/payment/DocumentDownload'
import { formatCalendarDate } from 'src/utils/calendarDate'

import type { ReceptionBookingPaymentDto } from 'src/api/model'

// "Platby" in the panel (G-R19): each payment on this booking, whatever day it was paid, with its share and its documents.
export const PanelPayments = ({ payments }: { payments: ReceptionBookingPaymentDto[] }) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { timezone } = useCentre()
  if (payments.length === 0) return null
  return (
    <Tight>
      <Typography variant="subtitle1" component="h3">
        {t('receptionBooking.panel.payments')}
      </Typography>
      {payments.map((payment) => (
        <div key={payment.id}>
          <MoneyLine>
            <span className="muted">
              {[
                payment.paidAt && formatCalendarDate(payment.paidAt, timezone, i18n.language),
                t(`account.payments.tender.${payment.tender}`),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <span className="tnum">{money(payment.amountMinor)}</span>
          </MoneyLine>
          {payment.documents.map((document) => (
            <DocumentDownload key={document.id} document={document} />
          ))}
        </div>
      ))}
    </Tight>
  )
}
