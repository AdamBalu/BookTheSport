import { useTranslation } from 'react-i18next'
import { generatePath, Link } from 'react-router'
import { Skeleton } from '@mui/material'

import { useBookingsGetOrder } from 'src/api/endpoints/bookings/bookings'
import { BOOK_ROUTE, CHECKOUT_ROUTE, MY_BOOKINGS_ROUTE, MY_PAYMENTS_ROUTE } from 'src/app/routes'
import { mockupTokens } from 'src/app/tokens'
import { useCentreModules } from 'src/centre/useCentre'
import { Button } from 'src/components/Button'
import { HoldCountdown } from 'src/components/hold/HoldCountdown'
import { useHoldClock } from 'src/components/hold/useHoldClock'
import { AlertIcon, CloseIcon } from 'src/components/icons/icons'
import { LoadSwap } from 'src/components/motion/LoadSwap'

import { ReturnLayout } from './ReturnLayout'
import { ReturnOrderSummary } from './ReturnOrderSummary'

import type { HeldOrderDto, MyPaymentDto } from 'src/api/model'

type OpenOutcomeProps = { payment: MyPaymentDto; outcome: 'cancelled' | 'failed' }

const HeldCountdown = ({ order, answeredAt }: { order: HeldOrderDto; answeredAt: number }) => {
  const deadline = answeredAt + Date.parse(order.holdExpiresAt) - Date.parse(order.serverNow)
  return <HoldCountdown left={useHoldClock(deadline)} courts={order.bookings.length} />
}

// Cancelled at the gateway or failed (G-P2): no money moved, so the page says so and shows the way back to checkout
// with the hold's own countdown, on the server's clock as checkout counts it. Where nothing is held any more, the way
// back is a new booking; a later payment, which never had a hold, goes back to the bookings it came from. With Rezervace
// off none of those is there: no money moved, and the way on is the customer's payments.
export const OpenOutcome = ({ payment, outcome }: OpenOutcomeProps) => {
  const { t } = useTranslation()
  const orderId = payment.heldOrderId
  const { reservations } = useCentreModules()
  const held = reservations && orderId !== null && payment.holdExpiresAt !== null
  const order = useBookingsGetOrder(orderId ?? '', { query: { enabled: held, retry: false } })
  const live = held && !order.isError
  const stale = orderId === null ? 'paymentReturn.laterPayment' : 'paymentReturn.holdGone'
  const unlive = reservations ? t(stale) : t('paymentReturn.noMoneyMoved')
  const message = live ? t(`paymentReturn.${outcome}.body`) : unlive
  const button = () => {
    if (!reservations)
      return (
        <Button component={Link} to={MY_PAYMENTS_ROUTE}>
          {t('paymentReturn.myPayments')}
        </Button>
      )
    if (live)
      return (
        <Button component={Link} to={generatePath(CHECKOUT_ROUTE, { orderId })}>
          {t(`paymentReturn.${outcome}.action`)}
        </Button>
      )
    if (orderId === null)
      return (
        <Button component={Link} to={MY_BOOKINGS_ROUTE}>
          {t('checkout.confirmed.myBookings')}
        </Button>
      )
    return (
      <Button component={Link} to={BOOK_ROUTE}>
        {t('paymentReturn.bookAgain')}
      </Button>
    )
  }
  return (
    <ReturnLayout
      tone={outcome === 'cancelled' ? 'warning' : 'danger'}
      icon={outcome === 'cancelled' ? <CloseIcon /> : <AlertIcon />}
      title={t(`paymentReturn.${outcome}.title`)}
      message={message}
      actions={button()}
    >
      {live && (
        <LoadSwap
          loading={!order.data}
          skeleton={<Skeleton variant="rounded" height={mockupTokens.space.listItemHeight} />}
        >
          {order.data && <HeldCountdown order={order.data} answeredAt={order.dataUpdatedAt} />}
        </LoadSwap>
      )}
      <ReturnOrderSummary payment={payment} hideAmount />
    </ReturnLayout>
  )
}
