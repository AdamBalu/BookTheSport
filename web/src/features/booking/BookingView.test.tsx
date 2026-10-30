import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ACTIVITY_ROUTE, BOOK_ROUTE, CHECKOUT_ROUTE, PROFILE_COMPLETE_ROUTE } from 'src/app/routes'
import {
  BADMINTON_ID,
  bookingHandlers,
  dayOf,
  holdHandler,
  KURT,
  priceHandler,
  slotsOf,
  SQUASH_ID,
  watchHandler,
} from 'src/test/mocks/booking.mock'
import { customerMe, meHandler, newcomerMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { pickerPath } from 'src/utils/bookingPaths'
import { centreToday } from 'src/utils/localTime'

import { BookingView } from './BookingView'

import type { ErrorCode } from 'src/api/model'

const today = () => centreToday('Europe/Prague')
const FREE_1830 = /^Free 18:30, Kurt 6$/
const space = (text: string) => new RegExp(text.replace(/\s/g, '\\s'))

const renderPicker = ({ route = pickerPath(SQUASH_ID), signedIn = true } = {}) =>
  renderWithProviders(
    <Routes>
      <Route path={BOOK_ROUTE} element={<BookingView />} />
      <Route path={BOOK_ACTIVITY_ROUTE} element={<BookingView />} />
      <Route path={CHECKOUT_ROUTE} element={<p>Checkout page</p>} />
      <Route path={PROFILE_COMPLETE_ROUTE} element={<p>Onboarding page</p>} />
    </Routes>,
    { route, signedIn },
  )

const pickKurt6 = async () => {
  await userEvent.click(await screen.findByRole('button', { name: FREE_1830 }))
  return screen.findByRole('region', { name: 'Your booking' })
}

describe('BookingView', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      ...bookingHandlers(),
      priceHandler(),
      meHandler(() => customerMe),
    )
  })

  it('opens the first activity in its default calendar mode with the seeded free band', async () => {
    renderPicker({ route: BOOK_ROUTE })
    const cell = await screen.findByRole('button', { name: FREE_1830 })
    expect(cell).toHaveAttribute('title', expect.stringMatching(space('18:30 · Kurt 6 · CZK 200 / 30 min')))
    expect(screen.getByRole('heading', { name: 'Squash' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Calendar' })).toHaveAttribute('aria-checked', 'true')
  })

  it('lets a guest pick, shows the default price and signs in back to the same selection (G1)', async () => {
    const { auth } = renderPicker({ signedIn: false })
    const dock = await pickKurt6()
    expect(within(dock).getByText('18:30–19:00 · Kurt 6')).toBeInTheDocument()
    expect(await within(dock).findByText(space('CZK 200'))).toBeInTheDocument()
    await userEvent.click(within(dock).getByRole('button', { name: 'Sign in and continue' }))
    const [[options]] = auth.signinRedirect.mock.calls as unknown as [[{ state: { returnTo: string } }]]
    const state = options
    expect(state.state.returnTo).toContain(`resources=${KURT(6)}`)
    expect(state.state.returnTo).toContain('start=1110')
    expect(state.state.returnTo).toContain('restored=1')
  })

  it('holds the selection for a customer with the bearer and opens the order checkout', async () => {
    const holds: unknown[] = []
    server.use(holdHandler(holds))
    renderPicker()
    const dock = await pickKurt6()
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Checkout page')).toBeInTheDocument()
    expect(holds).toEqual([expect.objectContaining({ activityId: SQUASH_ID, resourceIds: [KURT(6)], minutes: 30 })])
  })

  it('adds a second court in the start column, prices both and refuses one over the court limit (§18.7)', async () => {
    const prices: unknown[] = []
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080], 3: [1080], 4: [1080] }, courtLimit: 2 }) }),
      priceHandler(prices),
    )
    renderPicker()
    await userEvent.click(await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:00, Kurt 3$/ }))
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByRole('button', { name: 'Remove Kurt 3' })).toBeInTheDocument()
    expect(await within(dock).findByText(space('CZK 400'))).toBeInTheDocument()
    await waitFor(() => {
      expect(prices).toContainEqual(expect.objectContaining({ courts: [expect.anything(), expect.anything()] }))
    })
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:00, Kurt 4$/ }))
    expect(await screen.findByText('You can choose at most 2 courts at once.')).toBeInTheDocument()
  })

  it('toasts when an added court is not free for the whole window (G34)', async () => {
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080, 1110], 5: [1080] }, courtLimit: 4 }) }),
    )
    renderPicker()
    await userEvent.click(await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:30, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:00, Kurt 5$/ }))
    expect(await screen.findByText('Kurt 5 is no longer free at 18:30.')).toBeInTheDocument()
  })

  it('draws chips with too few free courts as taken in place and caps the stepper at the limit (G32)', async () => {
    server.use(
      ...bookingHandlers({
        slots: (date, minutes) =>
          slotsOf(
            date,
            minutes,
            [{ resourceIds: [KURT(1), KURT(2)] }, { resourceIds: [KURT(3)] }, { state: 'none' }],
            2,
          ),
      }),
    )
    renderPicker({ route: pickerPath(SQUASH_ID, undefined, { mode: 'time_slots' }) })
    expect(await screen.findByRole('button', { name: '18:30 to 19:30' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'More courts' }))
    expect(screen.getByRole('button', { name: 'More courts' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: '18:30 to 19:30' })).not.toBeInTheDocument()
    expect(screen.getByText('18:30')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '18:00 to 19:00' }))
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByText('18:00–19:00 · Kurt 1, Kurt 2')).toBeInTheDocument()
  })

  it('shows the sold-out day with its alternatives and saves a watch (BKG-15, BKG-16)', async () => {
    const watches: unknown[] = []
    server.use(...bookingHandlers({ day: (date) => dayOf(date, { state: 'sold_out' }) }), watchHandler(watches))
    renderPicker()
    expect(await screen.findByText('Nearest free times')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Badminton has 4 free times/ })).toHaveAttribute(
      'href',
      expect.stringContaining(BADMINTON_ID),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Evening' }))
    await userEvent.click(screen.getByRole('button', { name: 'Watch for a free time' }))
    await waitFor(() => {
      expect(watches).toEqual([{ activityId: SQUASH_ID, date: today(), part: 'evening' }])
    })
  })

  it('asks a guest to sign in before watching', async () => {
    server.use(...bookingHandlers({ day: (date) => dayOf(date, { state: 'sold_out' }) }))
    renderPicker({ signedIn: false })
    expect(await screen.findByRole('button', { name: 'Sign in to watch' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Watch for a free time' })).not.toBeInTheDocument()
  })

  it('shows the debt card above the grid and keeps "Continue" disabled (G12)', async () => {
    server.use(
      ...bookingHandlers({
        day: (date) =>
          dayOf(date, {
            me: { watch: null, blocked: { reason: 'debt', owedMinor: 15000, strikes: null, depositMinor: null } },
          }),
      }),
    )
    renderPicker()
    expect(await screen.findByText(space('You owe CZK 150'))).toBeInTheDocument()
    const dock = await pickKurt6()
    expect(within(dock).getByRole('button', { name: 'Continue' })).toBeDisabled()
  })

  it('sends a customer without a profile to onboarding (G12)', async () => {
    server.use(meHandler(() => newcomerMe))
    renderPicker()
    const dock = await pickKurt6()
    await userEvent.click(await within(dock).findByRole('button', { name: 'Complete details' }))
    expect(await screen.findByText('Onboarding page')).toBeInTheDocument()
  })

  it('tells a customer who must prepay before any hold (G12)', async () => {
    server.use(priceHandler([], { prepay: true }))
    renderPicker()
    const dock = await pickKurt6()
    expect(await within(dock).findByText(/has to be paid in advance/)).toBeInTheDocument()
    expect(within(dock).getByRole('button', { name: 'Continue' })).toBeDisabled()
  })

  it.each<[ErrorCode, string[], string]>([
    ['SLOT_TAKEN', [KURT(6)], 'Someone has just booked this time. Please choose another.'],
    [
      'HOLD_LIMIT_REACHED',
      ['4'],
      'You can have at most 4 courts in progress at once. Finish or cancel your previous selection.',
    ],
  ])('answers a hold refused with %s', async (code, details, message) => {
    server.use(holdHandler([], [code, details]))
    renderPicker()
    const dock = await pickKurt6()
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText(message)).toBeInTheDocument()
  })
})
