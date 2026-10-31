import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { bookingsRelease } from 'src/api/endpoints/bookings/bookings'
import { sendAfterLeaving, sendOnLeave } from 'src/common/http'
import { invalidateAvailability } from 'src/common/invalidateAvailability'

import { type Checkout, checkoutQuery } from './checkout.queries'

const releases = new Map<string, number>()

const WORKER_SCRIPT = '/hold-release-worker.js'
const WORKER_SCOPE = '/hold-release-worker/'

// HIGH review fix: an order held for this page is released however the customer leaves it without confirming: the
// browser's or the phone's back button, a link, a closed tab. A reload is not leaving, but pagehide cannot tell the two
// apart, so the worker sends that release and first looks for a window back on this checkout. Without a worker (an
// unsupported browser, not yet active) a keepalive request with the bearer goes at once, and a reload gives the hold up.
// The release after an unmount waits one task, so a remount of the same order (React's development double mount) keeps it.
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
    let registration: ServiceWorkerRegistration | null = null
    if ('serviceWorker' in navigator)
      navigator.serviceWorker.register(WORKER_SCRIPT, { scope: WORKER_SCOPE }).then(
        (registered) => {
          registration = registered
        },
        () => undefined,
      )
    const onPageHide = () => {
      if (!live()) return
      const url = `/bookings/orders/${encodeURIComponent(orderId)}/hold`
      if (registration?.active) sendAfterLeaving(registration.active, 'DELETE', url, window.location.pathname)
      else sendOnLeave('DELETE', url)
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
