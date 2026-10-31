import { Typography } from '@mui/material'

import { AlertIcon } from 'src/components/icons/icons'
import { formatMinute } from 'src/utils/localTime'

import { Between, DebtSurface, Grow, IconRow } from './CustomerCardView.styles'
import { useCardCopy } from './useCardCopy'

import type { CustomerDebtDto, DebtItemDto } from 'src/api/model'

// G-C4: what the customer owes, on the warning tint: the total, each item (its amount once there are several), and
// that online booking waits for the payment (BKG-13). "Zaplatit" comes with payments (D6); no debt, no card.
export const DebtCard = ({ debt, bookable = true }: { debt: CustomerDebtDto; bookable?: boolean }) => {
  const copy = useCardCopy()
  const { t } = copy
  if (debt.owedMinor <= 0) return null
  const several = debt.items.length > 1
  const caption = (item: DebtItemDto) => {
    const booking = item.booking
    if (!booking) return copy.instantDate(item.dueAt)
    return copy.join(
      item.kind === 'cancellation_fee' && t('customerCard.debt.lateCancel'),
      copy.day(booking.date),
      `${formatMinute(booking.startMinute)} ${booking.resourceName}`,
      booking.payLater && t('customerCard.debt.payLater'),
    )
  }
  return (
    <DebtSurface component="section" aria-label={t('customerCard.debt.title')}>
      <IconRow>
        <AlertIcon className="alert" />
        <Typography variant="subtitle1" className="grow">
          {t('customerCard.debt.title')}
        </Typography>
        <Typography variant="subtitle1" className="tnum">
          {copy.money(debt.owedMinor)}
        </Typography>
      </IconRow>
      {debt.items.map((item) => (
        <Between key={`${item.orderId}-${item.kind}-${item.dueAt}`}>
          <Grow>
            <Typography variant="body1">{copy.debtTitle(item)}</Typography>
            <Typography variant="caption" component="p">
              {caption(item)}
            </Typography>
          </Grow>
          {several && (
            <Typography variant="body1" className="tnum">
              {copy.money(item.outstandingMinor)}
            </Typography>
          )}
        </Between>
      ))}
      {bookable && (
        <Typography variant="caption" component="p">
          {t('customerCard.debt.caption')}
        </Typography>
      )}
    </DebtSurface>
  )
}
