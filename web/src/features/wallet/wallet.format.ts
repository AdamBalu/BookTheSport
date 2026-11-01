import type { TFunction } from 'i18next'
import type { CreditEntryDto, MyBookingSummaryDto } from 'src/api/model'

// A row's words (§2.10, G-KC4) come from its kind and the names the api read for it, never from a stored label.
export const entryLabel = ({ kind, method, booking, product }: CreditEntryDto, t: TFunction) => {
  const court = booking && t('myBookings.booking', { activity: booking.activityName, resource: booking.resourceName })
  switch (kind) {
    case 'top_up':
      return method ? t('wallet.entry.topUpBy', { method: t(`wallet.method.${method}`) }) : t('wallet.entry.topUp')
    case 'booking':
      return court ?? t('wallet.entry.booking')
    case 'fee':
      return booking ? t('wallet.entry.feeOf', { activity: booking.activityName }) : t('wallet.entry.fee')
    case 'product':
      if (!product) return t('wallet.entry.booking')
      return product.kind === 'pass' ? t('wallet.entry.pass', { name: product.name }) : product.name
    case 'refund':
      return court ? t('wallet.entry.refundOf', { name: court }) : t('wallet.entry.refund')
    case 'payout':
      return method ? t('wallet.entry.payoutBy', { method: t(`wallet.method.${method}`) }) : t('wallet.entry.payout')
    default:
      return t(`wallet.entry.${kind}`)
  }
}

// The name of what is owed, in the words the customer's bookings use.
export const debtName = ({ status, fee }: Pick<MyBookingSummaryDto, 'status' | 'fee'>, t: TFunction) => {
  if (!fee) return t('wallet.debt.charge')
  return t(status === 'no_show' ? 'myBookings.detail.noShowFee' : 'myBookings.detail.cancellationFee')
}
