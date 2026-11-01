import { useTranslation } from 'react-i18next'

import { StatusBadge } from 'src/components/StatusBadge'

import { PaymentBadges } from './BookingDetailView.styles'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingDto } from 'src/api/model'

// "Platba" of a booking (G-P6): with credit in it, one line per way it was paid (G-KC3), and what is still due under them.
export const BookingPaymentBadges = ({ booking, online }: { booking: MyBookingDto; online: boolean }) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  const { payment, creditMinor, gatewayMinor, voucherMinor } = booking
  const due = (
    <StatusBadge tone="pending">
      {t(online ? 'myBookings.badge.unpaid' : 'myBookings.detail.payAtDesk', {
        price: money(payment.outstandingMinor),
      })}
    </StatusBadge>
  )
  if (creditMinor === 0)
    return payment.state === 'paid' ? (
      <StatusBadge tone="accent">{t('myBookings.detail.paid', { price: money(booking.totalMinor) })}</StatusBadge>
    ) : (
      due
    )
  const otherMinor = payment.settledMinor - creditMinor - gatewayMinor - voucherMinor
  return (
    <PaymentBadges>
      <StatusBadge tone="accent">{t('myBookings.detail.paidCredit', { price: money(creditMinor) })}</StatusBadge>
      {gatewayMinor > 0 && (
        <StatusBadge tone="accent">{t('myBookings.detail.paidOnline', { price: money(gatewayMinor) })}</StatusBadge>
      )}
      {otherMinor > 0 && (
        <StatusBadge tone="accent">{t('myBookings.detail.paid', { price: money(otherMinor) })}</StatusBadge>
      )}
      {payment.outstandingMinor > 0 && due}
    </PaymentBadges>
  )
}
