import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'

import { getMyPaymentsRefreshMutationKey, myPaymentsRefresh } from 'src/api/endpoints/payments/payments'
import { apiErrorStatus } from 'src/utils/apiError'

const POLL_MS = 3000
const WAIT_MS = 120_000
const NOT_FOUND = 404

// What the return page asks (payments design §5.4, G-P2): every 3 s for 2 min, then the check goes on in the background.
// The URL carries no authority: only this answer, the gateway's status response on the server, says what happened. The
// read goes over the POST route, and the server answers the stored state within its own limit. The timer is the
// effect's external sync.
export const usePaymentReturn = (paymentId: string) => {
  const [waitedOut, setWaitedOut] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => {
      setWaitedOut(true)
    }, WAIT_MS)
    return () => {
      clearTimeout(timer)
    }
  }, [])
  const payment = useQuery({
    queryKey: [...getMyPaymentsRefreshMutationKey(), paymentId],
    queryFn: () => myPaymentsRefresh(paymentId),
    retry: false,
    staleTime: Infinity,
    refetchInterval: ({ state }) => {
      if (waitedOut || apiErrorStatus(state.error) === NOT_FOUND) return false
      return state.data && state.data.outcome !== 'pending' ? false : POLL_MS
    },
  })
  return { payment, waitedOut }
}
