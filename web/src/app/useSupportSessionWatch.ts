import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import { getMeGetQueryKey } from 'src/api/endpoints/me/me'
import { apiErrorStatus } from 'src/utils/apiError'

const NOT_FOUND = 404

// A support session ends on the api's side (revoked, or past `validUntil`): from then on every read answers the
// unknown-route 404. Any 404, and the end time itself, re-read GET /me, whose `support` then turns null.
export const useSupportSessionWatch = (validUntil: string | null) => {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (validUntil === null) return
    const recheck = () => void queryClient.invalidateQueries({ queryKey: getMeGetQueryKey() })
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'updated' && event.action.type === 'error' && apiErrorStatus(event.action.error) === NOT_FOUND)
        recheck()
    })
    const timer = setTimeout(recheck, Math.max(0, Date.parse(validUntil) - Date.now()))
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [queryClient, validUntil])
}
