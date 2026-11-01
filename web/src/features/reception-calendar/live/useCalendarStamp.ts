import { useEffect, useEffectEvent, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import type { UseQueryResult } from '@tanstack/react-query'
import type { CalendarStampDto, ErrorDto } from 'src/api/model'

// The stamp is polled every 4 s while the tab is visible (§2.7, ADR draft B); a failed poll is not retried, the next
// one is the retry.
export const STAMP_POLL = { refetchInterval: 4_000, refetchIntervalInBackground: false, retry: false } as const
// The view itself refetches in full every 60 s and on focus (names, groups and the catalogue have no stamp).
export const VIEW_REFRESH = { refetchInterval: 60_000, refetchOnWindowFocus: true, staleTime: 30_000 } as const

const STALE_AFTER = 3

const isHoverSummary = (key: unknown) => typeof key === 'string' && /^\/reception\/bookings\/[^/]+\/summary$/u.test(key)

// Live updates (CAL-4, NFR-2): a stamp that differs from the shown view's re-reads the view and outdates the hover
// summaries, which only an open card reads again (a logged view, §2.8); after three failed polls in a row the quiet
// "Neaktuální · obnovit" line shows until the next good poll (G-R8).
export const useCalendarStamp = (
  stamp: UseQueryResult<CalendarStampDto, ErrorDto>,
  shownStamp: string | undefined,
  reload: () => void,
) => {
  const queryClient = useQueryClient()
  const latest = stamp.data?.stamp
  const reread = useEffectEvent(() => {
    reload()
    void queryClient.invalidateQueries({ predicate: ({ queryKey }) => isHoverSummary(queryKey[0]) })
  })
  // Syncs the view with the polled stamp, an outside source the view cannot derive.
  useEffect(() => {
    if (latest !== undefined && shownStamp !== undefined && latest !== shownStamp) reread()
  }, [latest, shownStamp])
  const [base, setBase] = useState({ at: stamp.dataUpdatedAt, errors: stamp.errorUpdateCount })
  if (stamp.dataUpdatedAt !== base.at) setBase({ at: stamp.dataUpdatedAt, errors: stamp.errorUpdateCount })
  return {
    stale: stamp.errorUpdateCount - base.errors >= STALE_AFTER,
    refreshing: stamp.isFetching,
    refresh: () => {
      reload()
      void stamp.refetch()
    },
  }
}
