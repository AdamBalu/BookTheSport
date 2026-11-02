import { useTranslation } from 'react-i18next'
import { Navigate, useParams } from 'react-router'
import { useQueryClient } from '@tanstack/react-query'

import { useBookingsRelease } from 'src/api/endpoints/bookings/bookings'
import { useMyOrdersGet } from 'src/api/endpoints/my-bookings/my-bookings'
import { BOOK_ROUTE } from 'src/app/routes'
import { invalidateAvailability } from 'src/common/invalidateAvailability'
import { LoadSwap } from 'src/components/motion/LoadSwap'
import { Page } from 'src/components/payment/Checkout.styles'
import { CheckoutTitle } from 'src/components/payment/CheckoutTitle'
import { apiErrorCode, errorMessageKey } from 'src/utils/apiError'

import { useCheckout } from './checkout.queries'
import { confirmedPath, pickerPath } from './checkout.selection'
import { CheckoutForm } from './CheckoutForm'
import { CheckoutResume } from './CheckoutResume'
import { CheckoutSkeleton } from './CheckoutSkeleton'
import { CheckoutStateCard } from './CheckoutStateCard'
import { useReleaseOnLeave } from './useReleaseOnLeave'

// A booking the customer really has: paid or confirmed, so the checkout is behind it rather than lost.
const PLACED = new Set<string>(['confirmed_paid', 'confirmed_unpaid', 'checked_in', 'completed'])

// screen-booking-checkout for one held order (§18.3: `GET /bookings/orders/:orderId` on a reload). An order that is
// no longer held shows why, with the way back to the picker; one that was paid or confirmed goes to its confirmation.
export const CheckoutView = () => {
  const { t } = useTranslation()
  const { orderId = '' } = useParams()
  const queryClient = useQueryClient()
  const { checkout, settle } = useCheckout(orderId)
  const notHeld = checkout.isError && apiErrorCode(checkout.error) === 'BOOKING_NOT_HELD'
  const placed = useMyOrdersGet(orderId, { query: { enabled: notHeld, retry: false } })
  useReleaseOnLeave(orderId)
  const release = useBookingsRelease({
    mutation: {
      onSettled: () => {
        invalidateAvailability(queryClient)
      },
    },
  })

  const loading = (notHeld && placed.isPending) || (!checkout.data && !checkout.isError)
  const content = () => {
    if (loading) return null
    if (notHeld && placed.data?.bookings.some(({ status }) => PLACED.has(status)))
      return <Navigate to={confirmedPath(orderId)} replace />
    if (checkout.isError) {
      const code = apiErrorCode(checkout.error)
      const ended = code === 'HOLD_EXPIRED' || code === 'BOOKING_NOT_HELD'
      return (
        <Page>
          <CheckoutTitle to={BOOK_ROUTE} />
          <CheckoutStateCard
            title={t(ended ? 'checkout.expiredTitle' : 'checkout.refusedTitle')}
            message={t(errorMessageKey(checkout.error, 'common.error.retryLater'))}
            to={BOOK_ROUTE}
          />
        </Page>
      )
    }
    const { order, deadline, confirmedAt, paying } = checkout.data
    if (confirmedAt !== null) return <Navigate to={confirmedPath(order.orderId)} state={{ confirmedAt }} replace />

    const pickerTo = pickerPath(order.activity.id, order.date)
    // A live payment keeps its courts: leaving the page leaves it running, and the way back resumes it (G-P1).
    if (order.pendingPayment)
      return <CheckoutResume checkout={checkout.data} pending={order.pendingPayment} pickerTo={pickerTo} />

    // Leaving checkout gives the courts back at once instead of at the hold's end (design §9).
    const leave = () => {
      if (paying) return
      if (deadline > Date.now()) release.mutate({ orderId: order.orderId })
      settle({ deadline: 0 })
    }
    return <CheckoutForm checkout={checkout.data} pickerTo={pickerTo} onSettle={settle} onLeave={leave} />
  }
  return (
    <LoadSwap loading={loading} skeleton={<CheckoutSkeleton pickerTo={BOOK_ROUTE} />}>
      {content()}
    </LoadSwap>
  )
}
