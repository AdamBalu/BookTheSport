import { useTranslation } from 'react-i18next'

import { StatusBadge } from 'src/components/StatusBadge'

import { PaymentBadges } from './BookingDetailView.styles'
import { useBookingCopy } from './useBookingCopy'

import type { MyBookingDto } from 'src/api/model'

// "Platba" of a booking (G-P6): with credit in it, one line per way it was paid (G-KC3), and what is still due under them.
// A pass's or a voucher's money has its own line above (G-V11). What a pass settled has no figure here, so with a pass
// only the named tenders and what is due show. What a no-show owes is its fee, a row of its own, so it reads as paid only.
// `debtMinor`: what the booking owes past due beyond a fee row; it reads "Dluh", in place of what would be due.
type BookingPaymentBadgesProps = { booking: MyBookingDto; online: boolean; debtMinor?: number }

export const BookingPaymentBadges = ({ booking, online, debtMinor = 0 }: BookingPaymentBadgesProps) => {
  const { t } = useTranslation()
  const { money } = useBookingCopy()
  const { payment, creditMinor, gatewayMinor, voucherMinor, passUse } = booking
  const tendered = passUse !== null || voucherMinor > 0
  const noShow = booking.status === 'no_show'
  const due = (
    <StatusBadge tone="pending">
      {t(online ? 'myBookings.badge.unpaid' : 'myBookings.detail.payAtDesk', {
        price: money(payment.outstandingMinor),
      })}
    </StatusBadge>
  )
  const debt = <StatusBadge tone="pending">{t('myBookings.badge.debt', { price: money(debtMinor) })}</StatusBadge>
  const paidOut = payment.state === 'paid' || noShow
  const paid = (
    <StatusBadge tone="accent">
      {t('myBookings.detail.paid', { price: money(noShow ? payment.settledMinor : booking.totalMinor) })}
    </StatusBadge>
  )
  if (creditMinor === 0 && !tendered) {
    if (debtMinor === 0) return paidOut ? paid : due
    return (
      <PaymentBadges>
        {paidOut && payment.settledMinor > 0 && paid}
        {debt}
      </PaymentBadges>
    )
  }
  const otherMinor = payment.settledMinor - creditMinor - gatewayMinor - voucherMinor - (passUse?.coveredMinor ?? 0)
  return (
    <PaymentBadges>
      {creditMinor > 0 && (
        <StatusBadge tone="accent">{t('myBookings.detail.paidCredit', { price: money(creditMinor) })}</StatusBadge>
      )}
      {gatewayMinor > 0 && (
        <StatusBadge tone="accent">{t('myBookings.detail.paidOnline', { price: money(gatewayMinor) })}</StatusBadge>
      )}
      {otherMinor > 0 && (
        <StatusBadge tone="accent">{t('myBookings.detail.paid', { price: money(otherMinor) })}</StatusBadge>
      )}
      {debtMinor > 0 ? debt : !noShow && payment.outstandingMinor > 0 && due}
    </PaymentBadges>
  )
}
