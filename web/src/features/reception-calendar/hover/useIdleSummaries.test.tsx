import { useRef, useState } from 'react'
import { http, HttpResponse } from 'msw'
import { useQueryClient } from '@tanstack/react-query'
import { act, fireEvent, waitFor } from '@testing-library/react'

import { getReceptionBookingsSummaryQueryKey } from 'src/api/endpoints/reception-bookings/reception-bookings'
import { block, hoverSummary } from 'src/test/mocks/receptionCalendar.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { bookingNavKey } from '../grid/useGridKeyboard'
import { useIdleSummaries } from './useIdleSummaries'

import type { GridColumn } from '../grid/gridLayout'
import type { QueryClient } from '@tanstack/react-query'
import type { BookingSummariesDto, CalendarBookingDto } from 'src/api/model'

const SUMMARIES_URL = 'http://localhost/api/reception/bookings/summaries'
const SETTLE_AND_SOME = 1_300
const MANY = 45

const columnOf = (bookings: readonly CalendarBookingDto[]) =>
  [{ items: bookings.map((booking) => ({ kind: 'booking', booking })) }] as unknown as GridColumn[]

let client: QueryClient | undefined

const Grid = ({ bookings, paused = false }: { bookings: readonly CalendarBookingDto[]; paused?: boolean }) => {
  const root = useRef<HTMLDivElement>(null)
  client = useQueryClient()
  useIdleSummaries({ columns: columnOf(bookings), root, paused })
  return (
    <div>
      <div ref={root}>
        {bookings.map((booking) => (
          <button key={booking.id} type="button" className="bk" data-nav={bookingNavKey(booking.id)} />
        ))}
      </div>
    </div>
  )
}

let refresh: (bookings: readonly CalendarBookingDto[]) => void = () => undefined

const LiveGrid = ({ initial }: { initial: readonly CalendarBookingDto[] }) => {
  const [bookings, setBookings] = useState(initial)
  refresh = setBookings
  return <Grid bookings={bookings} />
}

const asked = () => {
  const batches: string[][] = []
  server.use(
    http.post(SUMMARIES_URL, async ({ request }) => {
      expect(request.headers.get('Authorization')).toMatch(/^Bearer /)
      const { ids } = (await request.json()) as BookingSummariesDto
      batches.push(ids)
      return HttpResponse.json(ids.map((bookingId) => hoverSummary({ bookingId })))
    }),
  )
  return batches
}

const pass = () => new Promise((resolve) => setTimeout(resolve, SETTLE_AND_SOME))

const withHover = (matches: boolean) => {
  const base = window.matchMedia.bind(window)
  vi.spyOn(window, 'matchMedia').mockImplementation((query: string) =>
    query === '(hover: hover)' ? Object.assign(base(query), { matches }) : base(query),
  )
}

const onScreenRects = () => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    top: 10,
    bottom: 20,
    left: 10,
    right: 20,
  } as DOMRect)
}

describe('useIdleSummaries', () => {
  beforeEach(() => {
    onScreenRects()
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('caches the blocks on screen in batches of at most 20, one at a time, marked as not yet viewed', async () => {
    withHover(true)
    const batches = asked()
    const bookings = Array.from({ length: MANY }, (_, n) => block(`Person ${String(n)}`, n + 1, 960, 1020))
    renderWithProviders(<Grid bookings={bookings} />)

    await waitFor(
      () => {
        expect(batches.flat()).toHaveLength(MANY)
      },
      { timeout: 5_000 },
    )
    expect(batches.map((batch) => batch.length)).toEqual([20, 20, 5])
    const first = bookings[0]?.id ?? ''
    const query = client?.getQueryCache().find({ queryKey: getReceptionBookingsSummaryQueryKey(first) })
    expect(query?.state.data).toBeDefined()
    expect(query?.state.dataUpdatedAt).toBe(1)
  })

  it('asks again only for what the live refresh shows changed', async () => {
    withHover(true)
    const batches = asked()
    const one = block('One', 1, 960, 1020)
    const two = block('Two', 2, 1020, 1080)
    renderWithProviders(<LiveGrid initial={[one, two]} />)
    await waitFor(
      () => {
        expect(batches).toHaveLength(1)
      },
      { timeout: 3_000 },
    )

    act(() => {
      refresh([{ ...one, version: one.version + 1 }, two])
    })
    await waitFor(
      () => {
        expect(batches).toHaveLength(2)
      },
      { timeout: 3_000 },
    )
    expect(batches[1]).toEqual([one.id])
  })

  it('skips what is off screen', async () => {
    withHover(true)
    const batches = asked()
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function rect(this: Element) {
      const below = this.getAttribute('data-nav')?.includes(block('Far', 2, 1020, 1080).id)
      return { top: below ? 5_000 : 10, bottom: below ? 5_010 : 20, left: 10, right: 20 } as DOMRect
    })
    const near = block('Near', 1, 960, 1020)
    renderWithProviders(<Grid bookings={[near, block('Far', 2, 1020, 1080)]} />)
    await waitFor(
      () => {
        expect(batches).toEqual([[near.id]])
      },
      { timeout: 3_000 },
    )
  })

  it('waits again after a press', async () => {
    withHover(true)
    const batches = asked()
    renderWithProviders(<Grid bookings={[block('One', 1, 960, 1020)]} />)
    await new Promise((resolve) => setTimeout(resolve, 700))
    fireEvent.pointerDown(window)
    await new Promise((resolve) => setTimeout(resolve, 700))
    expect(batches).toEqual([])
    await waitFor(
      () => {
        expect(batches).toHaveLength(1)
      },
      { timeout: 3_000 },
    )
  })

  it.each([
    ['without hover', false, false, false],
    ['with data saving on', true, true, false],
    ['while moving a booking', true, false, true],
  ])('asks for nothing %s', async (_name, hover, saveData, paused) => {
    withHover(hover)
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { connection: { saveData } }))
    const batches = asked()
    renderWithProviders(<Grid bookings={[block('One', 1, 960, 1020)]} paused={paused} />)
    await pass()
    expect(batches).toEqual([])
    vi.unstubAllGlobals()
  })
})
