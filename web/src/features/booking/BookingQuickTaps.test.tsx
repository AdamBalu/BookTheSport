import { Route, useLocation } from 'react-router'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ACTIVITY_ROUTE, CHECKOUT_ROUTE } from 'src/app/routes'
import {
  bookingHandlers,
  dayOf,
  holdHandler,
  KURT,
  priceHandler,
  slotsOf,
  SQUASH_ID,
} from 'src/test/mocks/booking.mock'
import { customerMe, meHandler } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { formatBookingDay } from 'src/utils/bookingFormat'
import { pickerPath } from 'src/utils/bookingPaths'
import { centreToday } from 'src/utils/localTime'

import { BookingView } from './BookingView'

import type { BookingResourceRefDto } from 'src/api/model'

const Search = () => <output aria-label="search">{useLocation().search}</output>
const search = () => new URLSearchParams(screen.getByRole('status', { name: 'search', hidden: true }).textContent)

const today = () => centreToday('Europe/Prague')
const chip = (court: number, time = '18:00 to 19:00') =>
  `Kurt ${String(court)}, ${time}, ${formatBookingDay(today(), 'en')}`
const courts: BookingResourceRefDto[] = [1, 2, 3].map((n) => ({
  id: KURT(n),
  name: `Kurt ${String(n)}`,
  surface: 'clay',
  surfaceName: null,
  indoor: true,
}))
const handlers = () =>
  bookingHandlers({
    slots: (date, minutes) => ({
      ...slotsOf(date, minutes, [
        { resourceIds: [KURT(1), KURT(2), KURT(3)], startsAt: `${date}T18:00:00.000+01:00` },
        { resourceIds: [KURT(1), KURT(2), KURT(3)], startsAt: `${date}T18:30:00.000+01:00` },
      ]),
      resources: courts,
    }),
    day: (date) => dayOf(date, { free: { 2: [1080], 3: [1140] } }),
  })

const renderPicker = (mode: 'calendar' | 'time_slots', extra = '') =>
  renderWithProviders(
    <>
      <Route
        path={BOOK_ACTIVITY_ROUTE}
        element={
          <>
            <BookingView />
            <Search />
          </>
        }
      />
      <Route path={CHECKOUT_ROUTE} element={<p>Checkout page</p>} />
    </>,
    { route: `${pickerPath(SQUASH_ID, undefined, { mode })}${extra}`, signedIn: true, dataRouter: true },
  )

// Taps as a browser delivers them: each its own task, none of them waiting for React to render on its own, which is
// what a tap arriving inside the router's transition sees.
const quickly = (...taps: (() => void)[]) =>
  act(async () => {
    for (const tap of taps) {
      tap()
      await new Promise((resolve) => {
        setTimeout(resolve, 0)
      })
    }
  })
const tap = (name: string | RegExp) => () => {
  fireEvent.click(screen.getByRole('button', { name }))
}
const reveal18 = async () => {
  await userEvent.click(
    await screen.findByRole('button', { name: `3 free courts, 18:00 to 19:00, ${formatBookingDay(today(), 'en')}` }),
  )
  await screen.findByRole('button', { name: chip(1) })
}

describe('BookingView quick taps', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      ...handlers(),
      priceHandler(),
      meHandler(() => customerMe),
    )
  })

  it('keeps three quick chips, in the link, on the chips and in the summary', async () => {
    renderPicker('time_slots')
    await reveal18()

    await quickly(tap(chip(1)), tap(chip(2)), tap(chip(3)))

    for (const court of [1, 2, 3]) {
      expect(search().get('blocks')).toContain(`${KURT(court)}~1080~60`)
      expect(screen.getByRole('button', { name: chip(court) })).toHaveAttribute('aria-pressed', 'true')
    }
    expect(screen.getByRole('region', { name: 'Your booking' })).toBeInTheDocument()
    expect(screen.getByText('Kurt 1 · 18:00–19:00, Kurt 2 · 18:00–19:00, Kurt 3 · 18:00–19:00')).toBeInTheDocument()
  })

  it('holds the court tapped right before "Continue"', async () => {
    const holds: unknown[] = []
    server.use(holdHandler(holds))
    renderPicker('time_slots')
    await reveal18()
    await userEvent.click(screen.getByRole('button', { name: chip(2) }))
    await screen.findByRole('button', { name: 'Continue' })

    await quickly(tap(chip(3)), tap('Continue'))

    expect(await screen.findByText('Checkout page')).toBeInTheDocument()
    expect(holds).toEqual([
      {
        activityId: SQUASH_ID,
        startsAt: `${today()}T18:00:00.000+01:00`,
        minutes: 60,
        resourceIds: [KURT(2), KURT(3)],
      },
    ])
  })

  it('keeps both of two quick map tiles', async () => {
    renderPicker('time_slots')
    await screen.findByRole('button', { name: /^Kurt 1Clay/ })

    await quickly(tap(/^Kurt 1Clay/), tap(/^Kurt 2Clay/))

    expect(search().get('pick')).toBe(`${KURT(1)},${KURT(2)}`)
  })

  it('keeps a court picked on the map right before a chip', async () => {
    renderPicker('time_slots')
    await reveal18()

    await quickly(tap(/^Kurt 2Clay/), tap(chip(2)))

    await waitFor(() => {
      expect(search().get('pick')).toBe(KURT(2))
    })
    expect(search().get('blocks')).toBe(`${KURT(2)}~1080~60`)
  })

  it('keeps both of two quick cells in the calendar', async () => {
    renderPicker('calendar')
    await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ })

    await quickly(tap(/^Free 18:00, Kurt 2$/), tap(/^Free 19:00, Kurt 3$/))

    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByRole('button', { name: 'Remove Kurt 2' })).toBeInTheDocument()
    expect(within(dock).getByRole('button', { name: 'Remove Kurt 3' })).toBeInTheDocument()
  })

  it('keeps the mode when the picks are cleared right after switching it', async () => {
    renderPicker('calendar', `&pick=${KURT(2)}`)
    await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ })

    await quickly(() => {
      fireEvent.click(screen.getByRole('radio', { name: 'Times' }))
    }, tap('Clear selection'))

    await waitFor(() => {
      expect(search().has('pick')).toBe(false)
    })
    expect(search().get('mode')).toBe('time_slots')
  })
})
