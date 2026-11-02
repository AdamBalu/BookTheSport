import { useTranslation } from 'react-i18next'
import { useLocation, useParams } from 'react-router'

import { useMyOrdersGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { ErrorView } from 'src/components/ErrorView'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { NotFoundView } from 'src/components/NotFoundView'
import { ConfirmationSkeleton } from 'src/components/order-confirmation/ConfirmationSkeleton'
import { OrderConfirmation } from 'src/components/order-confirmation/OrderConfirmation'
import { apiErrorStatus } from 'src/utils/apiError'

const NOT_FOUND = 404

// screen-booking-confirmed for an order confirmed without the gateway. The confirmation's answer seeds
// `GET /me/orders/:orderId`. The order carries no time of its own (the api clears its hold's on confirming), so the time
// is when checkout got that answer, passed with the navigation; an address opened any other way has none.
export const ConfirmedView = () => {
  const { t } = useTranslation()
  const { orderId = '' } = useParams()
  const order = useMyOrdersGet(orderId)
  const { state } = useLocation() as { state: { confirmedAt?: string } | null }
  if (order.isError) return apiErrorStatus(order.error) === NOT_FOUND ? <NotFoundView /> : <ErrorView />
  const [first] = order.data?.bookings ?? []
  return (
    <LoadSwap loading={!order.data || !first} skeleton={<ConfirmationSkeleton />}>
      {order.data && first && (
        <OrderConfirmation
          order={order.data}
          first={first}
          title={t('checkout.confirmed.title')}
          paymentLabel={t('checkout.confirmed.payment')}
          confirmedAt={state?.confirmedAt ?? null}
        />
      )}
    </LoadSwap>
  )
}
