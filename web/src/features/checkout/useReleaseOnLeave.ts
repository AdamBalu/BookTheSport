import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { bookingsRelease } from 'src/api/endpoints/bookings/bookings'
import { sendOnLeave } from 'src/common/http'
import { invalidateAvailability } from 'src/common/invalidateAvailability'

import { type Checkout, checkoutQuery } from './checkout.queries'

const releases = new Map<string, number>()

// HIGH review fix: an order held for this page is released however the customer leaves it without confirming: the
// browser's or the phone's back button, a link, a closed tab (pagehide, a keepalive request with the bearer). The
// release after an unmount waits one task, so a remount of the same order (React's development double mount) keeps it.
export const useReleaseOnLeave = (orderId: string) => {
  const queryClient = useQueryClient()
  useEffect(() => {
    const { queryKey } = checkoutQuery(orderId)
    const queued = releases.get(orderId)
    if (queued !== undefined) window.clearTimeout(queued)
    releases.delete(orderId)
    const live = () => {
      const checkout = queryClient.getQueryData<Checkout>(queryKey)
      return checkout !== undefined && !checkout.confirmed && checkout.deadline > Date.now()
    }
    const onPageHide = () => {
      if (live()) sendOnLeave('DELETE', `/bookings/orders/${encodeURIComponent(orderId)}/hold`)
    }
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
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
