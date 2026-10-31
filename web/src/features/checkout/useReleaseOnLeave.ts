import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { bookingsRelease } from 'src/api/endpoints/bookings/bookings'
import { sendOnLeave } from 'src/common/http'
import { invalidateAvailability } from 'src/common/invalidateAvailability'

import { type Checkout, checkoutQuery } from './checkout.queries'

const releases = new Map<string, number>()

// HIGH review fix: an order held for this page is released however the customer leaves it without confirming: the
// browser's or the phone's back button, a link, a closed tab. A reload is not leaving, but pagehide cannot tell the two
// apart, so pagehide asks the api for a deferred release (a keepalive request with the bearer): the hold ends shortly
// unless this page reads the order again, which a reload does and a page restored from the back/forward cache must.
// The release after an unmount waits one task, so a remount of the same order (React's development double mount) keeps it.
// Going to the gateway is not leaving: a page on its way there or with a live payment lets neither exit fire, because
// the server would refuse with PAYMENT_IN_PROGRESS and this page would read that as a lost hold (payments design §10).
export const useReleaseOnLeave = (orderId: string) => {
  const queryClient = useQueryClient()
  useEffect(() => {
    const { queryKey } = checkoutQuery(orderId)
    const queued = releases.get(orderId)
    if (queued !== undefined) window.clearTimeout(queued)
    releases.delete(orderId)
    const open = () => {
      const checkout = queryClient.getQueryData<Checkout>(queryKey)
      return checkout !== undefined && !checkout.confirmed && checkout.deadline > Date.now() ? checkout : null
    }
    const live = () => {
      const checkout = open()
      return checkout !== null && !checkout.paying && checkout.order.pendingPayment === null
    }
    const onPageHide = () => {
      if (live()) sendOnLeave('POST', `/bookings/orders/${encodeURIComponent(orderId)}/hold/deferred-release`)
    }
    const onPageShow = ({ persisted }: PageTransitionEvent) => {
      if (persisted && open()) void queryClient.invalidateQueries({ queryKey })
    }
    window.addEventListener('pagehide', onPageHide)
    window.addEventListener('pageshow', onPageShow)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      window.removeEventListener('pageshow', onPageShow)
      releases.set(
        orderId,
        window.setTimeout(() => {
          releases.delete(orderId)
          if (!live()) return
          queryClient.setQueryData<Checkout>(queryKey, (current) => current && { ...current, deadline: 0 })
          void bookingsRelease(orderId)
            .catch(() => undefined)
            .finally(() => {
              invalidateAvailability(queryClient)
            })
        }),
      )
    }
  }, [orderId, queryClient])
}
