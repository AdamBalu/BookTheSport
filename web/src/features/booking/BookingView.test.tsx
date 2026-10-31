import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOK_ACTIVITY_ROUTE, BOOK_ROUTE, CHECKOUT_ROUTE, PROFILE_COMPLETE_ROUTE } from 'src/app/routes'
import {
  BADMINTON_ID,
  BENEFIT_OFFER,
  bookingHandlers,
  dayOf,
  holdHandler,
  KURT,
  priceHandler,
  releaseHandler,
  slotsOf,
  SQUASH_ID,
  watchHandler,
  watchStopHandler,
} from 'src/test/mocks/booking.mock'
import { customerMe, meHandler, newcomerMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { pickerPath } from 'src/utils/bookingPaths'
import { addDays, centreToday } from 'src/utils/localTime'

import { useHeldOrderStore } from './booking.store'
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

const slotsRoute = pickerPath(SQUASH_ID, undefined, { mode: 'time_slots' })
const KURT1_1800 = 'Kurt 1, 18:00 to 19:00'
const KURT2_1800 = 'Kurt 2, 18:00 to 19:00'
const KURT3_1800 = 'Kurt 3, 18:00 to 19:00'

// 18:00 on Kurt 1–3, 18:30 on Kurt 2 and 3; Kurt 4 has nothing free. `startsAt` per chip, as the api answers.
const slotsHandlers = (courtLimit = 4) =>
  bookingHandlers({
    slots: (date, minutes) => {
      const slots = slotsOf(
        date,
        minutes,
        [
          { resourceIds: [KURT(1), KURT(2), KURT(3)], startsAt: `${date}T18:00:00.000+01:00` },
          { resourceIds: [KURT(2), KURT(3)], startsAt: `${date}T18:30:00.000+01:00` },
          { state: 'taken', startsAt: `${date}T19:00:00.000+01:00` },
        ],
        courtLimit,
      )
      return {
        ...slots,
        resources: [...slots.resources, { id: KURT(4), name: 'Kurt 4', surface: 'wood', indoor: true }],
      }
    },
  })

const pickKurt6 = async () => {
  await userEvent.click(await screen.findByRole('button', { name: FREE_1830 }))
  return screen.findByRole('region', { name: 'Your booking' })
}

describe('BookingView', () => {
  beforeEach(() => {
    window.localStorage.clear()
    useHeldOrderStore.getState().remember(null)
    server.use(
      ...bookingHandlers(),
      priceHandler(),
      meHandler(() => customerMe),
    )
  })

  it('opens the first activity in its default calendar mode with the seeded free band', async () => {
    renderPicker({ route: BOOK_ROUTE })
    const cell = await screen.findByRole('button', { name: FREE_1830 })
    expect(cell).not.toHaveTextContent('18:30–19:00')
    expect(cell).not.toHaveAttribute('title')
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
    expect(decodeURIComponent(state.state.returnTo)).toContain(`blocks=${KURT(6)}~1110~30`)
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

  it('refuses an extension over a taken half-hour, naming the court and the time (G34)', async () => {
    server.use(...bookingHandlers({ day: (date) => dayOf(date, { free: { 5: [1080, 1140] } }) }))
    renderPicker()
    await userEvent.click(await screen.findByRole('button', { name: /^Free 18:00, Kurt 5$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 19:00, Kurt 5$/ }))
    expect(await screen.findByText('Kurt 5 is no longer free at 18:30.')).toBeInTheDocument()
  })

  it('holds Kurt 2 and Kurt 3 at 18:00, two taps on the two courts, as one time on two courts', async () => {
    const holds: unknown[] = []
    server.use(...slotsHandlers(), holdHandler(holds))
    renderPicker({ route: slotsRoute })
    await userEvent.click(await screen.findByRole('button', { name: KURT2_1800 }))
    await userEvent.click(screen.getByRole('button', { name: KURT3_1800 }))
    expect(screen.getByRole('button', { name: KURT2_1800 })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: KURT3_1800 })).toHaveAttribute('aria-pressed', 'true')
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByText('Kurt 2 · 18:00–19:00')).toBeInTheDocument()
    expect(within(dock).getByText('Kurt 3 · 18:00–19:00')).toBeInTheDocument()
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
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

  it('holds each court at its own time as items, in court order whatever the order of the taps', async () => {
    const holds: unknown[] = []
    server.use(...slotsHandlers(), holdHandler(holds))
    renderPicker({ route: slotsRoute })
    await userEvent.click(await screen.findByRole('button', { name: 'Kurt 3, 18:30 to 19:30' }))
    await userEvent.click(screen.getByRole('button', { name: KURT2_1800 }))
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Checkout page')).toBeInTheDocument()
    expect(holds).toEqual([
      {
        activityId: SQUASH_ID,
        items: [
          { resourceId: KURT(2), startsAt: `${today()}T18:00:00.000+01:00`, minutes: 60 },
          { resourceId: KURT(3), startsAt: `${today()}T18:30:00.000+01:00`, minutes: 60 },
        ],
      },
    ])
  })

  it('lists only free times, one muted line for a full court, and moves or removes a chosen time', async () => {
    server.use(...slotsHandlers())
    renderPicker({ route: slotsRoute })
    const kurt2 = await screen.findByRole('button', { name: KURT2_1800 })
    expect(screen.queryByRole('button', { name: /^Kurt 1, 18:30/ })).not.toBeInTheDocument()
    expect(within(screen.getByRole('region', { name: 'Kurt 4' })).getByText('Full')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Kurt 4,/ })).not.toBeInTheDocument()
    await userEvent.click(kurt2)
    await userEvent.click(screen.getByRole('button', { name: 'Kurt 2, 18:30 to 19:30' }))
    expect(screen.getByRole('button', { name: KURT2_1800 })).toHaveAttribute('aria-pressed', 'false')
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByText('18:30–19:30 · Kurt 2')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Kurt 2, 18:30 to 19:30' }))
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Your booking' })).not.toBeInTheDocument()
    })
  })

  it('disables the other courts at the court limit and says why in the summary (§18.2)', async () => {
    server.use(...slotsHandlers(2))
    renderPicker({ route: slotsRoute })
    await userEvent.click(await screen.findByRole('button', { name: KURT2_1800 }))
    expect(screen.getByRole('button', { name: KURT1_1800 })).toBeEnabled()
    await userEvent.click(screen.getByRole('button', { name: KURT3_1800 }))
    expect(screen.getByRole('button', { name: KURT1_1800 })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Kurt 2, 18:30 to 19:30' })).toBeEnabled()
    expect(await screen.findByText('You can choose at most 2 courts at once.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: KURT3_1800 }))
    expect(screen.getByRole('button', { name: KURT1_1800 })).toBeEnabled()
  })

  it('moves the only selection to another court with a limit of one', async () => {
    server.use(...slotsHandlers(1))
    renderPicker({ route: slotsRoute })
    await userEvent.click(await screen.findByRole('button', { name: KURT2_1800 }))
    await userEvent.click(screen.getByRole('button', { name: KURT3_1800 }))
    expect(screen.getByRole('button', { name: KURT2_1800 })).toHaveAttribute('aria-pressed', 'false')
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByText('18:00–19:00 · Kurt 3')).toBeInTheDocument()
  })

  it('opens a link from before the per-court time slots on the same courts and time', async () => {
    server.use(...slotsHandlers())
    renderPicker({
      route: pickerPath(SQUASH_ID, undefined, {
        mode: 'time_slots',
        minutes: '60',
        courts: '2',
        start: '1080',
        resources: `${KURT(2)},${KURT(3)}`,
      }),
    })
    expect(await screen.findByRole('button', { name: KURT2_1800 })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: KURT3_1800 })).toHaveAttribute('aria-pressed', 'true')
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
    expect(
      screen.getByText("If a time opens up, we'll e-mail you. You can watch after signing in."),
    ).toBeInTheDocument()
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

  it('tells a customer blocked by staff to book at the front desk, without a reason or a count', async () => {
    server.use(
      ...bookingHandlers({
        day: (date) =>
          dayOf(date, {
            me: { watch: null, blocked: { reason: 'staff_block', owedMinor: null, strikes: null, depositMinor: null } },
          }),
      }),
    )
    renderPicker()
    expect(await screen.findByText(/Online booking is not possible right now/)).toBeInTheDocument()
    expect(screen.queryByText(/late cancellation/)).not.toBeInTheDocument()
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

  it('lets a customer who must prepay go on when a card can finish the booking', async () => {
    server.use(priceHandler([], { prepay: true, offers: [BENEFIT_OFFER] }))
    renderPicker()
    const dock = await pickKurt6()
    await waitFor(() => {
      expect(within(dock).getByRole('button', { name: 'Continue' })).toBeEnabled()
    })
    expect(within(dock).queryByText(/has to be paid in advance/)).not.toBeInTheDocument()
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

  it('releases the order it held before holding again (review HIGH 1b)', async () => {
    const released: string[] = []
    const holds: unknown[] = []
    server.use(releaseHandler(released), holdHandler(holds))
    useHeldOrderStore.getState().remember('e0000000-0000-4000-8000-0000000000aa')
    renderPicker()
    const dock = await pickKurt6()
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Checkout page')).toBeInTheDocument()
    expect(released).toEqual(['e0000000-0000-4000-8000-0000000000aa'])
    expect(holds).toHaveLength(1)
    expect(useHeldOrderStore.getState().orderId).toBe('e0000000-0000-4000-8000-000000000001')
  })

  it('takes no taps while a hold is on its way', async () => {
    let answer: () => void = () => undefined
    server.use(
      http.post('http://localhost/api/bookings', async () => {
        await new Promise<void>((resolve) => {
          answer = resolve
        })
        return HttpResponse.json({ orderId: 'e0000000-0000-4000-8000-000000000001' }, { status: 201 })
      }),
    )
    renderPicker()
    const dock = await pickKurt6()
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: FREE_1830 })).toBeDisabled()
    })
    answer()
    expect(await screen.findByText('Checkout page')).toBeInTheDocument()
  })

  it('lists a row per block and drops one with its remove button', async () => {
    server.use(...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080], 3: [1080] } }) }))
    renderPicker()
    await userEvent.click(await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:00, Kurt 3$/ }))
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByText('Kurt 3 · 18:00–18:30')).toBeInTheDocument()
    await userEvent.click(within(dock).getByRole('button', { name: 'Remove Kurt 3' }))
    expect(await screen.findByText('18:00–18:30 · Kurt 2')).toBeInTheDocument()
  })

  it('keeps each court at its own time and holds them as items (one block per court)', async () => {
    const prices: unknown[] = []
    const holds: unknown[] = []
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080, 1110, 1140], 4: [1110] } }) }),
      priceHandler(prices),
      holdHandler(holds),
    )
    renderPicker()
    await userEvent.click(await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 19:00, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:30, Kurt 4$/ }))
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    expect(within(dock).getByText('Kurt 2 · 18:00–19:30')).toBeInTheDocument()
    expect(within(dock).getByText('Kurt 4 · 18:30–19:00')).toBeInTheDocument()
    await waitFor(() => {
      expect(prices.at(-1)).toEqual(
        expect.objectContaining({
          courts: [
            expect.objectContaining({ resourceId: KURT(2), minutes: 90 }),
            expect.objectContaining({ resourceId: KURT(4), minutes: 30 }),
          ],
        }),
      )
    })
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Checkout page')).toBeInTheDocument()
    expect(holds).toEqual([
      {
        activityId: SQUASH_ID,
        items: [
          expect.objectContaining({ resourceId: KURT(2), minutes: 90 }),
          expect.objectContaining({ resourceId: KURT(4), minutes: 30 }),
        ],
      },
    ])
  })

  it('says it brought the customer back after sign-in (G1)', async () => {
    renderPicker({
      route: pickerPath(SQUASH_ID, undefined, { blocks: `${KURT(6)}~1110~30`, restored: '1' }),
    })
    expect(await screen.findByText('We brought you back to the time you chose.')).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Your booking' })).toBeInTheDocument()
  })

  it('names the courts someone took meanwhile on a multi-court hold (G37)', async () => {
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080], 3: [1080] } }) }),
      holdHandler([], ['SLOT_TAKEN', [KURT(3)]]),
    )
    renderPicker()
    await userEvent.click(await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:00, Kurt 3$/ }))
    const dock = await screen.findByRole('region', { name: 'Your booking' })
    await userEvent.click(within(dock).getByRole('button', { name: 'Continue' }))
    expect(await screen.findByText('Someone has just taken Kurt 3. Choose again.')).toBeInTheDocument()
  })

  it('tells the watch limit (G8)', async () => {
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { state: 'sold_out' }) }),
      watchHandler([], 'WATCH_LIMIT_REACHED'),
    )
    renderPicker()
    await userEvent.click(await screen.findByRole('button', { name: 'Watch for a free time' }))
    expect(await screen.findByText(/at most 10 days at once/)).toBeInTheDocument()
  })

  it('stops a watch (G8)', async () => {
    const stopped: string[] = []
    const watch = {
      id: 'f0000000-0000-4000-8000-000000000009',
      activityId: SQUASH_ID,
      date: today(),
      part: 'evening' as const,
      notifiedAt: null,
    }
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { state: 'sold_out', me: { watch, blocked: null } }) }),
      watchStopHandler(stopped),
    )
    renderPicker()
    expect(await screen.findByText(/^Watching .* evening$/)).toBeInTheDocument()
    expect(
      screen.getByText(
        "If a time opens up, we'll e-mail you. Watching does not hold a time: whoever books first plays.",
      ),
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Stop watching' }))
    await waitFor(() => {
      expect(stopped).toEqual([watch.id])
    })
  })

  it('keeps the chips on fixed weeks from today past the first week', async () => {
    const weeks: string[] = []
    server.use(...bookingHandlers({ weeks }))
    renderPicker({ route: pickerPath(SQUASH_ID, addDays(today(), 9)) })
    const tenth = String(Number(addDays(today(), 10).slice(8)))
    await userEvent.click(await screen.findByRole('button', { name: new RegExp(`^\\S+ ${tenth},`) }))
    await waitFor(() => {
      expect(new Set(weeks)).toEqual(new Set([addDays(today(), 7)]))
    })
  })
})

describe('BookingView near midnight in Prague', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    // 00:30 in Prague on 31 October while the test process runs in Los Angeles on the 30th.
    vi.setSystemTime(new Date('2026-10-30T23:30:00Z'))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it("opens the centre's today, not the browser's", async () => {
    const weeks: string[] = []
    const days: string[] = []
    server.use(
      ...bookingHandlers({
        weeks,
        day: (date) => {
          days.push(date)
          return dayOf(date)
        },
      }),
      priceHandler(),
      meHandler(() => customerMe),
    )
    renderPicker()
    await screen.findByRole('button', { name: FREE_1830 })
    expect(weeks[0]).toBe('2026-10-31')
    expect(days[0]).toBe('2026-10-31')
  })
})

describe('BookingView calendar layouts (55af0ab)', () => {
  const desktop = (wide = false) => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) =>
        ({
          matches: query.includes('pointer: fine') && (wide || !query.includes('1800')),
          media: query,
          onchange: null,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
          // MUI's useMediaQuery still subscribes through the legacy listener pair.
          ...Object.fromEntries(['addListener', 'removeListener'].map((name) => [name, vi.fn()])),
        }) as unknown as MediaQueryList,
    )
  }
  const placeOf = (element: Element | null, axis: 'gridColumn' | 'gridRow') =>
    Number.parseInt((element as HTMLElement | null)?.style[axis] ?? '', 10)

  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      ...bookingHandlers(),
      priceHandler(),
      meHandler(() => customerMe),
    )
  })

  it('runs time down with courts as columns on phones and tablets', async () => {
    renderPicker()
    const grid = await screen.findByRole('group', { name: 'Free court times' })
    expect(grid).toHaveAttribute('data-orientation', 'vertical')
    const cell = await screen.findByRole('button', { name: FREE_1830 })
    const label = grid.querySelector('.hh[data-minute="1080"]')
    expect(placeOf(label, 'gridRow') + 1).toBe(placeOf(cell, 'gridRow'))
  })

  it('lays courts out as rows from 1280 px, each hour label on its cell column', async () => {
    desktop()
    renderPicker()
    const grid = await screen.findByRole('group', { name: 'Free court times' })
    expect(grid).toHaveAttribute('data-orientation', 'horizontal')
    const cell = await screen.findByRole('button', { name: /^Free 18:30, Kurt 6$/ })
    const nineteen = grid.querySelector('.hh[data-minute="1140"]')
    expect(placeOf(nineteen, 'gridColumn')).toBe(placeOf(cell, 'gridColumn') + 1)
    expect(grid.querySelector('.hh.end')).toHaveTextContent('22:00')
  })

  it('starts today at the full hour before now and names that range', async () => {
    desktop()
    server.use(...bookingHandlers({ day: (date) => dayOf(date, { nowMinute: 1000 }) }))
    renderPicker()
    expect(await screen.findByRole('heading', { name: /^Today, .* · 16:00–22:00$/ })).toBeInTheDocument()
    const grid = screen.getByRole('group', { name: 'Free court times' })
    expect(grid.querySelector('.hh')).toHaveTextContent('16:00')
  })

  it('floats the summary as a bottom-centre bar: a pill until chosen, then every block (owner 2026-10-31)', async () => {
    desktop(true)
    server.use(...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080], 3: [1110] } }) }))
    renderPicker()
    expect(await screen.findByText('Choose a free time')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: /^Free 18:00, Kurt 2$/ }))
    await userEvent.click(screen.getByRole('button', { name: /^Free 18:30, Kurt 3$/ }))
    const card = await screen.findByRole('region', { name: 'Your booking', hidden: true })
    expect(within(card).getByText('Kurt 3 · 18:30–19:00')).toBeInTheDocument()
    expect(within(card).getByText('Total')).toBeInTheDocument()
  })

  it('floats the same summary in time slots, with no side card', async () => {
    desktop()
    server.use(...slotsHandlers())
    renderPicker({ route: slotsRoute })
    expect(await screen.findByText('Choose a free time')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: KURT2_1800 }))
    expect(await screen.findByRole('region', { name: 'Your booking' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Minimise' })).toBeInTheDocument()
    expect(screen.queryByText('Choose a free time')).not.toBeInTheDocument()
  })

  it('folds the floating summary to a pill and opens it again', async () => {
    desktop()
    renderPicker({ route: pickerPath(SQUASH_ID, undefined, { blocks: `${KURT(6)}~1110~30` }) })
    await userEvent.click(await screen.findByRole('button', { name: 'Minimise' }))
    await userEvent.click(await screen.findByRole('button', { name: /1 court · show/ }))
    expect(await screen.findByRole('button', { name: 'Minimise' })).toBeInTheDocument()
  })
})

describe('BookingView mouse gestures (owner 2026-10-30)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    server.use(
      ...bookingHandlers({ day: (date) => dayOf(date, { free: { 2: [1080, 1110, 1140], 3: [1080] } }) }),
      priceHandler(),
      meHandler(() => customerMe),
    )
  })

  const press = (cell: HTMLElement, type: string) => {
    fireEvent(cell, new MouseEvent(type, { bubbles: true, clientX: 1, clientY: 1, button: 0 }))
  }

  it('drags a range along a court, from the release back to the press', async () => {
    renderPicker()
    const late = await screen.findByRole('button', { name: /^Free 19:00, Kurt 2$/ })
    const early = screen.getByRole('button', { name: /^Free 18:00, Kurt 2$/ })
    HTMLElement.prototype.setPointerCapture = vi.fn()
    const under = vi.fn<(x: number, y: number) => Element | null>().mockReturnValue(late)
    Object.defineProperty(document, 'elementFromPoint', { value: under, configurable: true })
    fireEvent.pointerDown(late, { pointerType: 'mouse', button: 0, pointerId: 1 })
    under.mockReturnValue(early)
    fireEvent.pointerMove(early, { pointerType: 'mouse', pointerId: 1, buttons: 1 })
    expect(early).toHaveAttribute('aria-pressed', 'true')
    fireEvent.pointerUp(early, { pointerType: 'mouse', pointerId: 1 })
    // The dragged range stays chosen through the release: no frame falls back to the blocks from before the drag.
    expect(early).toHaveAttribute('aria-pressed', 'true')
    expect(late).toHaveAttribute('aria-pressed', 'true')
    expect(await screen.findByText('18:00–19:30 · Kurt 2')).toBeInTheDocument()
    press(early, 'click')
    expect(screen.getByText('18:00–19:30 · Kurt 2')).toBeInTheDocument()
  })

  it('removes a chosen block on right-click and leaves the menu alone elsewhere', async () => {
    renderPicker()
    const cell = await screen.findByRole('button', { name: /^Free 18:00, Kurt 3$/ })
    const other = screen.getByRole('button', { name: /^Free 18:00, Kurt 2$/ })
    expect(fireEvent.contextMenu(other)).toBe(true)
    await userEvent.click(cell)
    expect(await screen.findByRole('region', { name: 'Your booking' })).toBeInTheDocument()
    expect(fireEvent.contextMenu(cell)).toBe(false)
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Your booking' })).not.toBeInTheDocument()
    })
  })
})
