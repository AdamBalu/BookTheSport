import { type RefObject, useEffect, useEffectEvent, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'

import {
  getReceptionBookingsSummaryQueryKey,
  receptionBookingsSummaries,
} from 'src/api/endpoints/reception-bookings/reception-bookings'

import { bookingNavKey } from '../grid/useGridKeyboard'
import { SUMMARY_FRESH } from './summaryFreshness'

import type { GridColumn } from '../grid/gridLayout'
import type { CalendarBookingDto } from 'src/api/model'

// The route's cap; one batch at a time.
const BATCH = 20
const SETTLE_MS = 1_000
const RECHECK_MS = 30_000
const IDLE_TIMEOUT_MS = 2_000
// Older than any real answer, so the first card to show a prefetched summary reads it again: that read is the logged view.
const NOT_YET_VIEWED = 1

type Connection = { saveData?: boolean }

const mayPrefetch = () =>
  window.matchMedia('(hover: hover)').matches &&
  !(navigator as Navigator & { connection?: Connection }).connection?.saveData

const whenIdle = (run: () => void) => {
  if ('requestIdleCallback' in window) {
    const handle = window.requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
    return () => {
      window.cancelIdleCallback(handle)
    }
  }
  const handle = setTimeout(run, 0)
  return () => {
    clearTimeout(handle)
  }
}

// What the live refresh shows of a booking: when this differs, its summary has changed.
const liveStateOf = (booking: CalendarBookingDto) =>
  [
    booking.version,
    booking.status,
    booking.attention,
    booking.checkedIn,
    booking.payment.state,
    booking.payment.outstandingMinor,
  ].join('|')

const liveStatesOf = (columns: readonly GridColumn[]) =>
  new Map(
    columns.flatMap((column) =>
      column.items.flatMap((item) =>
        item.kind === 'booking' ? [[bookingNavKey(item.booking.id), [item.booking.id, liveStateOf(item.booking)]]] : [],
      ),
    ) as [string, [string, string]][],
  )

const onScreen = (grid: HTMLElement) => {
  const box = grid.parentElement?.getBoundingClientRect()
  const top = Math.max(0, box?.top ?? 0)
  const bottom = Math.min(window.innerHeight, box?.bottom ?? window.innerHeight)
  const left = Math.max(0, box?.left ?? 0)
  const right = Math.min(window.innerWidth, box?.right ?? window.innerWidth)
  return (element: Element) => {
    const rect = element.getBoundingClientRect()
    return rect.bottom > top && rect.top < bottom && rect.right > left && rect.left < right
  }
}

type IdleSummariesOptions = {
  columns: readonly GridColumn[]
  root: RefObject<HTMLElement | null>
  paused: boolean
}

// While the page is idle, the hover cards of the blocks on screen are cached, so resting on one shows it complete at once
// (owner, 2026-10-31). One batch at a time; any press, key, wheel or scroll stops it until the page settles again, and a
// hover's own read never waits for it. A booking is asked for again only when the live refresh shows it changed, or once
// the cache has let it go. Nothing here is a logged view: the card a person sees reads and logs for itself (§2.8).
export const useIdleSummaries = ({ columns, root, paused }: IdleSummariesOptions) => {
  const queryClient = useQueryClient()
  const loaded = useRef(new Map<string, string>())
  const queryOf = (id: string) =>
    queryClient.getQueryCache().find({ queryKey: getReceptionBookingsSummaryQueryKey(id), exact: true })

  const nextBatch = useEffectEvent(() => {
    const grid = root.current
    if (!grid) return []
    const states = liveStatesOf(columns)
    const visible = onScreen(grid)
    const ids: string[] = []
    for (const element of grid.querySelectorAll('.bk[data-nav]')) {
      const live = states.get(element.getAttribute('data-nav') ?? '')
      if (!live || !visible(element)) continue
      const [id, state] = live
      const query = queryOf(id)
      if (query?.getObserversCount()) continue
      if (query?.state.data && !query.state.isInvalidated && query.state.dataUpdatedAt > Date.now() - SUMMARY_FRESH) {
        loaded.current.set(id, state)
        continue
      }
      if (loaded.current.get(id) === state && query?.state.data) continue
      ids.push(id)
      if (ids.length === BATCH) break
    }
    return ids
  })

  const store = useEffectEvent(
    (ids: readonly string[], answers: Awaited<ReturnType<typeof receptionBookingsSummaries>>) => {
      const states = liveStatesOf(columns)
      for (const id of ids) loaded.current.set(id, states.get(bookingNavKey(id))?.[1] ?? '')
      for (const answer of answers) {
        if (queryOf(answer.bookingId)?.getObserversCount()) continue
        queryClient.setQueryData(getReceptionBookingsSummaryQueryKey(answer.bookingId), answer, {
          updatedAt: NOT_YET_VIEWED,
        })
      }
    },
  )

  // A day switch or a live change restarts the pass; the batch asked for the old blocks ends.
  const blocks = [...liveStatesOf(columns).values()].join()

  // Timers and the page's input and visibility events: an outside source the view cannot derive.
  useEffect(() => {
    if (paused || !mayPrefetch()) return
    let timer: ReturnType<typeof setTimeout> | undefined
    let cancelIdle: (() => void) | undefined
    let inFlight: AbortController | undefined
    const stopWaiting = () => {
      clearTimeout(timer)
      cancelIdle?.()
    }
    const run = async () => {
      const ids = document.hidden ? [] : nextBatch()
      if (ids.length === 0) {
        schedule(RECHECK_MS)
        return
      }
      const controller = new AbortController()
      inFlight = controller
      try {
        store(ids, await receptionBookingsSummaries({ ids }, controller.signal))
        schedule(0)
      } catch {
        if (!controller.signal.aborted) schedule(RECHECK_MS)
      }
    }
    const schedule = (delay: number) => {
      stopWaiting()
      timer = setTimeout(() => {
        cancelIdle = whenIdle(() => {
          void run()
        })
      }, delay)
    }
    const interrupt = () => {
      inFlight?.abort()
      schedule(SETTLE_MS)
    }
    const inputs = ['pointerdown', 'keydown', 'wheel', 'scroll'] as const
    for (const input of inputs) window.addEventListener(input, interrupt, { capture: true, passive: true })
    document.addEventListener('visibilitychange', interrupt)
    schedule(SETTLE_MS)
    return () => {
      for (const input of inputs) window.removeEventListener(input, interrupt, { capture: true })
      document.removeEventListener('visibilitychange', interrupt)
      stopWaiting()
      inFlight?.abort()
    }
  }, [blocks, paused])
}
