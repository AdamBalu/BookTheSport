import { useTranslation } from 'react-i18next'
import { Skeleton, Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { useMyOrdersGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { useMoney } from 'src/centre/useMoney'
import { BenefitCardIcon, CalendarIcon, CourtIcon } from 'src/components/icons/icons'
import { ListRow, ListSurface } from 'src/components/ListSurface.styles'
import { DetailText } from 'src/components/order-confirmation/OrderConfirmation.styles'
import { formatBookingDay, formatBookingWhen } from 'src/utils/bookingFormat'

import { paymentOrderId } from './paymentOrder'

import type { MyPaymentDto } from 'src/api/model'

const ROW_END = 2

// A row ends flush for a badge or a control; a bare figure keeps the card's padding.
const Amount = styled('span')(({ theme }) => ({
  ...theme.typography.subtitle1,
  fontVariantNumeric: 'tabular-nums',
  paddingRight: theme.spacing(layout.card - ROW_END),
}))

type ReturnOrderSummaryProps = { payment: MyPaymentDto; stacked?: boolean; hideAmount?: boolean }

// What the payment was for (G-P2): the court, the time and "Platba online 370 Kč"; `stacked` puts it in one row, as the
// returned state draws it, because the money there is going back rather than being paid.
export const ReturnOrderSummary = ({ payment, stacked = false, hideAmount = false }: ReturnOrderSummaryProps) => {
  const { t, i18n } = useTranslation()
  const money = useMoney()
  const orderId = paymentOrderId(payment)
  const order = useMyOrdersGet(orderId ?? '', { query: { enabled: orderId !== null, retry: false } })
  const amount = money(payment.amountMinor)
  if (orderId === null) return null
  const [first] = order.data?.bookings ?? []
  if (!first)
    return order.isError ? null : (
      <Skeleton variant="rounded" height={mockupTokens.space.listItemHeight * (stacked ? 1 : hideAmount ? 2 : 3)} />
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
          <Amount>{amount}</Amount>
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
          <Amount>{amount}</Amount>
        </ListRow>
      )}
    </ListSurface>
  )
}
