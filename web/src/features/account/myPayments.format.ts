import type { TFunction } from 'i18next'
import type { MyPaymentDto, MyPaymentRefundDto } from 'src/api/model'

// What a row says it paid for (G-P6): the court, a fee, or what the shares have in common.
export const paymentLabel = (
  { items, topUp, productName }: Pick<MyPaymentDto, 'items' | 'topUp' | 'productName'>,
  t: TFunction,
) => {
  if (topUp) return t('account.payments.topUp')
  if (productName !== null) return productName
  const [firstItem] = items
  if (!firstItem) return t('account.payments.other')
  const charges = items.filter(({ purpose }) => purpose === 'charge')
  const [first] = charges
  if (!first)
    return firstItem.bookingStatus === 'no_show'
      ? t('myBookings.detail.noShowFee')
      : t('myBookings.detail.cancellationFee')
  const { activityName, resourceName } = first
  if (activityName === null || resourceName === null) return t('account.payments.other')
  const name = charges.every((charge) => charge.activityName === activityName)
    ? t('myBookings.booking', {
        activity: activityName,
        resource: charges.length > 1 ? t('checkout.courtCount', { count: charges.length }) : resourceName,
      })
    : t('account.payments.severalBookings', { count: charges.length })
  return charges.length < items.length ? t('account.payments.withFee', { name }) : name
}

// All of it is going back as surplus: "returned", and not because it came late.
export const isWholeSurplus = ({ outcome, refunds }: Pick<MyPaymentDto, 'outcome' | 'refunds'>) =>
  outcome === 'returned' && refunds.length > 0 && refunds.every(({ reason }) => reason === 'surplus')

type RefundBadge = { tone: 'neutral' | 'danger'; key: string }

// "Zadáno" only for the gateway: money handed to it has not arrived yet, and nothing here may say it has (§10.3).
export const refundBadge = ({ status, tender }: Pick<MyPaymentRefundDto, 'status' | 'tender'>): RefundBadge => {
  if (status === 'failed') return { tone: 'danger', key: 'account.payments.refund.failed' }
  if (status !== 'accepted') return { tone: 'neutral', key: 'account.payments.refund.sending' }
  return {
    tone: 'neutral',
    key: tender === 'gateway' ? 'account.payments.refund.submitted' : 'account.payments.refund.done',
  }
}
