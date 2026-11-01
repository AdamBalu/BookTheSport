import type { TFunction } from 'i18next'
import type { MyBookingSummaryDto } from 'src/api/model'

// The name of what is owed, in the words the customer's bookings use.
export const debtName = ({ status, fee }: Pick<MyBookingSummaryDto, 'status' | 'fee'>, t: TFunction) => {
  if (!fee) return t('wallet.debt.charge')
  return t(status === 'no_show' ? 'myBookings.detail.noShowFee' : 'myBookings.detail.cancellationFee')
}
