import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'

import { useMyOrdersGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { mockupTokens } from 'src/app/tokens'
import { useCentreModules } from 'src/centre/useCentre'
import { useMoney } from 'src/centre/useMoney'
import { BenefitCardIcon, CalendarIcon, CourtIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { LateSkeleton } from 'src/components/motion/LateSkeleton'
import { useSkeletonHold } from 'src/components/motion/useSkeletonHold'
import { DetailText } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { formatBookingDay, formatBookingWhen } from 'src/utils/bookingFormat'

import { paymentOrderId } from './paymentOrder'
import { ReturnAmount } from './ReturnAmount'

import type { MyPaymentDto } from 'src/api/model'

type ReturnOrderSummaryProps = { payment: MyPaymentDto; stacked?: boolean; hideAmount?: boolean }

// What the payment was for (G-P2): the court, the time and "Platba online 370 Kč"; `stacked` puts it in one row, as the
// returned state draws it, because the money there is going back rather than being paid.
export const ReturnOrderSummary = ({ payment, stacked = false, hideAmount = false }: ReturnOrderSummaryProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const { reservations } = useCentreModules()
  const orderId = reservations ? paymentOrderId(payment) : null
  const order = useMyOrdersGet(orderId ?? '', { query: { enabled: orderId !== null, retry: false } })
  const amount = money(payment.amountMinor)
  const [first] = order.data?.bookings ?? []
  const holding = useSkeletonHold(orderId !== null && !first && !order.isError)
  if (orderId === null) return null
  if (holding || !first)
    return order.isError && !holding ? null : (
      <LateSkeleton>
        <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight * (stacked ? 1 : hideAmount ? 2 : 3)} />
      </LateSkeleton>
    )
  const bookings = order.data?.bookings ?? []
  const shared = bookings.every(
    ({ startMinute, endMinute }) => startMinute === first.startMinute && endMinute === first.endMinute,
  )
  const name = t('checkout.booking', {
    activity: first.activity.name,
    resource: bookings.length > 1 ? t('checkout.courtCount', { count: bookings.length }) : first.resource.name,
  })
  const when = shared
    ? formatBookingWhen(first.date, first.startMinute, first.endMinute, i18n.language)
    : formatBookingDay(first.date, i18n.language)
  if (stacked)
    return (
      <ListSurface>
        <ListRow>
          <DetailText>
            <Typography variant="subtitle1" component="p">
              {name}
            </Typography>
            <Typography variant="caption" component="p">
              {when}
            </Typography>
          </DetailText>
          <ReturnAmount>{amount}</ReturnAmount>
        </ListRow>
      </ListSurface>
    )
  return (
    <ListSurface>
      <ListRow>
        <CourtIcon />
        <DetailText>{name}</DetailText>
      </ListRow>
      <ListRow>
        <CalendarIcon />
        <DetailText>{when}</DetailText>
      </ListRow>
      {!hideAmount && (
        <ListRow>
          <BenefitCardIcon />
          <DetailText>{t('paymentReturn.online')}</DetailText>
          <ReturnAmount>{amount}</ReturnAmount>
        </ListRow>
      )}
    </ListSurface>
  )
}
