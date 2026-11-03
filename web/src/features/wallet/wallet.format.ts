import type { TFunction } from 'i18next'
import type { MyBookingSummaryDto } from 'src/api/model'

// The name of what is owed, in the words the customer's bookings use. A fee names it only when the fee is all that is owed.
export const debtName = (
  { status, fee, owedMinor }: Pick<MyBookingSummaryDto, 'status' | 'fee' | 'owedMinor'>,
  t: TFunction,
) => {
  if (fee?.outstandingMinor !== owedMinor) return t('wallet.debt.charge')
  return t(status === 'no_show' ? 'myBookings.detail.noShowFee' : 'myBookings.detail.cancellationFee')
}
