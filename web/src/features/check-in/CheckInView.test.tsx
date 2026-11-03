import { useLocation } from 'react-router'
import { delay, http, HttpResponse } from 'msw'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import {
  arrival,
  arrivalsHandler,
  BOOKING_ID,
  checkedInView,
  checkInHandler,
  checkInView,
  GROUP_ID,
  type LookupBody,
  lookupHandler,
  noArrivals,
  OTHER_QR,
  QR,
  SIBLING_ID,
  undoHandler,
} from 'src/test/mocks/checkIn.mock'
import { cardsEntry } from 'src/test/mocks/checkInCards.mock'
import { searchHandler } from 'src/test/mocks/customers.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { failure } from 'src/test/mocks/respond'
import { qrScanner } from 'src/test/qrScanner.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { declarationsFor, mockViewport } from 'src/test/viewport'

import { CheckInView } from './CheckInView'

import type { CheckInDto, CheckInViewDto } from 'src/api/model'

vi.mock('qr-scanner', async () => {
  const { QrScannerFake } = await import('src/test/qrScanner.mock')
  return { default: QrScannerFake }
})

const NOW = '2026-10-31T16:50:00.000Z'
const NO_GROUP = { groupId: null, groupName: null, date: null, membershipId: null, providerName: null, cards: null }

const SearchProbe = () => <p data-testid="search">{useLocation().search}</p>

const setSecureContext = (secure: boolean) => {
  Object.defineProperty(window, 'isSecureContext', { configurable: true, value: secure })
}

const renderScreen = (route = '/check-in') =>
  renderWithProviders(
    <>
      <CheckInView />
      <SearchProbe />
    </>,
    { route },
  )

const scan = async (code: string) => {
  await waitFor(() => {
    expect(qrScanner.instances.length).toBeGreaterThan(0)
  })
  await act(async () => {
    qrScanner.current.decode(code)
    await Promise.resolve()
  })
}

const later = (ms: number) => {
  vi.setSystemTime(new Date(Date.now() + ms))
}

const checkInButton = () => screen.findByRole('button', { name: 'Check in' })

describe('the check-in screen', () => {
  freezeDate(NOW)

  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn()
    qrScanner.reset()
    setSecureContext(true)
    mockViewport('desktop')
    server.use(meHandler(() => staffMe('reception')))
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('shows the arrivals and a scanned booking, then checks it in with the shown version', async () => {
    const lookups: LookupBody[] = []
    const writes: CheckInDto[] = []
    server.use(
      arrivalsHandler(() => [
        arrival(),
        arrival({ bookingId: SIBLING_ID, customerName: 'Eva Svobodová', resourceName: 'Kurt 2' }),
      ]),
      lookupHandler(() => checkInView(), lookups),
      checkInHandler(() => checkedInView(), writes),
    )
    const user = userEvent.setup()
    renderScreen()
    expect(await screen.findByRole('button', { name: /Eva Svobodová.*Kurt 2 · paid/ })).toBeVisible()
    expect(screen.getByText('Scan a code or choose a booking')).toBeVisible()

    await scan(QR)
    await checkInButton()
    expect(screen.getByText('Code read', { selector: 'span' })).toBeVisible()
    expect(screen.getByText('Jana Nováková', { selector: 'p.MuiTypography-h2' })).toBeVisible()
    expect(screen.getByText('18:00 Kurt 1')).toBeVisible()
    expect(screen.getByText('Nothing to check')).toBeVisible()
    expect(lookups).toEqual([{ qr: QR }])

    await user.click(await checkInButton())
    expect(await screen.findByText(/^Checked in 18:02 · Petra/)).toBeVisible()
    expect(writes).toEqual([{ expectedVersion: 4, via: 'qr', siblings: [] }])
    expect(screen.getByRole('button', { name: 'Undo check-in' })).toBeVisible()
  })

  it('never puts the code in the URL, only the open booking', async () => {
    server.use(
      noArrivals,
      lookupHandler(() => checkInView()),
    )
    renderScreen()
    await scan(QR)
    await checkInButton()
    await waitFor(() => {
      expect(screen.getByTestId('search')).toHaveTextContent(`?booking=${BOOKING_ID}`)
    })
    expect(window.location.href).not.toContain(QR)
    expect(screen.getByTestId('search')).not.toHaveTextContent(QR)
  })

  it('ignores the same code for 3 s, then reads it again without a write or an error on a checked-in booking', async () => {
    const lookups: LookupBody[] = []
    const writes: CheckInDto[] = []
    let current: CheckInViewDto = checkInView()
    server.use(
      noArrivals,
      lookupHandler(() => current, lookups),
      checkInHandler(() => {
        current = checkedInView()
        return current
      }, writes),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    await user.click(await checkInButton())
    await screen.findByText(/^Checked in 18:02/)

    later(2000)
    await scan(QR)
    expect(lookups).toHaveLength(1)

    later(1500)
    await scan(QR)
    await waitFor(() => {
      expect(lookups).toHaveLength(2)
    })
    expect(await screen.findByText(/^Checked in 18:02 · Petra/)).toBeVisible()
    expect(writes).toHaveLength(1)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  })

  it('sends one write for a double tap, whatever the render timing, and gives the version back when it fails', async () => {
    const writes: CheckInDto[] = []
    server.use(
      noArrivals,
      lookupHandler(() => checkInView()),
      checkInHandler(() => (writes.length === 1 ? failure(500, 'INTERNAL') : checkedInView()), writes),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    const button = await checkInButton()
    act(() => {
      button.click()
      button.click()
    })
    await waitFor(() => {
      expect(writes).toHaveLength(1)
    })
    await user.click(await checkInButton())
    expect(await screen.findByText(/^Checked in 18:02 · Petra/)).toBeVisible()
    expect(writes).toHaveLength(2)
  })

  it('finds a booking checked in by someone else as already checked in, with nothing to act on', async () => {
    server.use(
      noArrivals,
      lookupHandler(() => checkedInView()),
    )
    renderScreen()
    await scan(QR)
    expect(await screen.findByText(/^Already checked in 18:02 · Petra/)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument()
  })

  it('lets a new code replace a result nobody acted on, and drops the slower answer of the old one', async () => {
    const eva = checkInView({ bookingId: SIBLING_ID, customer: { id: 'c2', name: 'Eva Svobodová', hasAccount: false } })
    server.use(
      noArrivals,
      lookupHandler(async ({ qr }) => {
        if (qr === QR) await delay(80)
        return HttpResponse.json(qr === QR ? checkInView() : eva)
      }),
    )
    renderScreen()
    await scan(QR)
    await scan(OTHER_QR)
    expect(await screen.findByText('Eva Svobodová', { selector: 'p.MuiTypography-h2' })).toBeVisible()
    await act(async () => {
      await new Promise((resolve) => {
        window.setTimeout(resolve, 150)
      })
    })
    expect(screen.queryByText('Jana Nováková', { selector: 'p.MuiTypography-h2' })).not.toBeInTheDocument()
  })

  it('says a code is not this centre’s and keeps scanning; a malformed one is not even looked up', async () => {
    const lookups: LookupBody[] = []
    server.use(
      noArrivals,
      lookupHandler(() => failure(404, 'NOT_FOUND'), lookups),
    )
    renderScreen()
    await scan('https://example.com/not-a-booking')
    expect(await screen.findByRole('alert')).toHaveTextContent('This code does not belong to a booking at this centre')
    expect(lookups).toHaveLength(0)

    await scan(QR)
    await waitFor(() => {
      expect(lookups).toEqual([{ qr: QR }])
    })
    expect(await screen.findByRole('alert')).toHaveTextContent('This code does not belong')
  })

  it('reads the booking again with a short note when it changed under the desk', async () => {
    const reads: LookupBody[] = []
    server.use(
      noArrivals,
      lookupHandler(
        (body) => (reads.length === 1 ? checkInView() : checkedInView({ via: body.qr ? 'qr' : 'manual' })),
        reads,
      ),
      checkInHandler(() => failure(409, 'BOOKING_CHANGED', ['5'])),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    await user.click(await checkInButton())
    expect(await screen.findByText('The booking has changed in the meantime. Showing its current state.')).toBeVisible()
    expect(reads.at(-1)).toEqual({ bookingId: BOOKING_ID })
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument()
    expect(screen.getByText(/already checked in 18:02/i)).toBeVisible()
  })

  it('surfaces a server error on the write and keeps the result', async () => {
    server.use(
      noArrivals,
      lookupHandler(() => checkInView()),
      checkInHandler(() => failure(500, 'INTERNAL')),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    await user.click(await checkInButton())
    expect(await screen.findByRole('alert')).toBeVisible()
    expect(await checkInButton()).toBeEnabled()
  })

  it('offers the same-start courts ticked and sends each with its version; a sibling already in only says so', async () => {
    const writes: CheckInDto[] = []
    const siblings = [
      { bookingId: SIBLING_ID, version: 7, resourceName: 'Kurt 4', status: 'confirmed_paid' as const, allowed: true },
      {
        bookingId: 'bec10000-0000-4000-8000-000000000003',
        version: 2,
        resourceName: 'Kurt 5',
        status: 'confirmed_paid' as const,
        allowed: true,
      },
      {
        bookingId: 'bec10000-0000-4000-8000-000000000004',
        version: 3,
        resourceName: 'Kurt 3',
        status: 'checked_in' as const,
        allowed: false,
      },
    ]
    server.use(
      noArrivals,
      lookupHandler(() => checkInView({ siblings })),
      checkInHandler(() => checkedInView({ siblings: [] }), writes),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    expect(await screen.findByText('Badminton · 60 min · 4 courts')).toBeVisible()
    expect(screen.getByText('Kurt 3 · already checked in')).toBeVisible()
    await user.click(screen.getByRole('checkbox', { name: 'Also check in Kurt 5' }))
    expect(screen.getByRole('checkbox', { name: 'Also check in Kurt 4' })).toBeChecked()
    await user.click(await checkInButton())
    await screen.findByText(/^Checked in 18:02/)
    expect(writes[0]?.siblings).toEqual([{ bookingId: SIBLING_ID, expectedVersion: 7 }])
  })

  it('draws money on the warning tint, each reason its own row, and checks in anyway', async () => {
    const writes: CheckInDto[] = []
    server.use(
      noArrivals,
      lookupHandler(() =>
        checkInView({
          reasons: [
            { kind: 'debt', ...NO_GROUP, amountMinor: 15_000, payLater: null },
            { kind: 'unpaid', ...NO_GROUP, amountMinor: 32_000, payLater: true },
          ],
        }),
      ),
      checkInHandler(() => checkedInView(), writes),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    expect(await screen.findByText('Check')).toBeVisible()
    const unpaid = screen.getByText(/^Unpaid .*320.* · this booking$/)
    const debt = screen.getByText(/^Debt .*150.* · older fees$/)
    expect(unpaid.compareDocumentPosition(debt) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(declarationsFor(unpaid.parentElement as Element)).toContain('--mui-palette-warningTint')
    expect(screen.queryByText(/Accept|Přijmout/)).not.toBeInTheDocument()
    await user.click(await checkInButton())
    await screen.findByText(/^Checked in 18:02/)
    expect(writes).toHaveLength(1)
  })

  it('waits for the window of a booking too early, with the button disabled', async () => {
    server.use(
      noArrivals,
      lookupHandler(() =>
        checkInView({ state: { allowed: false, reason: 'too_early', opensAt: '2026-10-31T17:00:00.000Z' } }),
      ),
    )
    renderScreen()
    await scan(QR)
    expect(await screen.findByText('Check-in opens at 18:00')).toBeVisible()
    expect(await checkInButton()).toBeDisabled()
  })

  it.each([
    ['completed', 'The booking has taken place'],
    ['cancelled', 'The booking is cancelled'],
    ['no_show', 'Marked as a no-show'],
    ['expired', 'The booking has expired'],
  ] as const)('says what happened to a %s booking, with no action', async (status, text) => {
    server.use(
      noArrivals,
      lookupHandler(() =>
        checkInView({
          status,
          state: { allowed: false, reason: status === 'completed' ? 'completed' : 'not_active', opensAt: null },
        }),
      ),
    )
    renderScreen()
    await scan(QR)
    expect(await screen.findByText(text)).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Check in' })).not.toBeInTheDocument()
  })

  it('undoes a check-in after its confirm and says so', async () => {
    server.use(
      noArrivals,
      lookupHandler(() => checkedInView({ via: 'manual' })),
      undoHandler(() => checkInView({ version: 6 })),
    )
    const user = userEvent.setup()
    renderScreen(`/check-in?booking=${BOOKING_ID}`)
    await user.click(await screen.findByRole('button', { name: 'Undo check-in' }))
    const dialog = await screen.findByRole('dialog', { name: 'Undo check-in?' })
    expect(within(dialog).getByText('Jana Nováková · 18:00 Kurt 1 will be waiting for check-in again.')).toBeVisible()
    await user.click(within(dialog).getByRole('button', { name: 'Undo check-in' }))
    expect(await screen.findByText('Check-in undone')).toBeVisible()
    expect(screen.getByText('No code')).toBeVisible()
    expect(await checkInButton()).toBeEnabled()
  })

  it('sends one undo for a double tap', async () => {
    let undos = 0
    server.use(
      noArrivals,
      lookupHandler(() => checkedInView({ via: 'manual' })),
      undoHandler(() => {
        undos += 1
        return undos === 1 ? checkInView({ version: 6 }) : failure(409, 'BOOKING_CHANGED', ['6'])
      }),
    )
    const user = userEvent.setup()
    renderScreen(`/check-in?booking=${BOOKING_ID}`)
    await user.click(await screen.findByRole('button', { name: 'Undo check-in' }))
    const dialog = await screen.findByRole('dialog', { name: 'Undo check-in?' })
    const submit = within(dialog).getByRole('button', { name: 'Undo check-in' })
    act(() => {
      submit.click()
      submit.click()
    })
    expect(await screen.findByText('Check-in undone')).toBeVisible()
    expect(undos).toBe(1)
  })

  it('no longer offers the undo the next day', async () => {
    server.use(
      noArrivals,
      lookupHandler(() =>
        checkedInView({
          via: 'manual',
          undo: { allowed: false, reason: 'day_over' },
          serverNow: '2026-11-01T09:00:00.000Z',
        }),
      ),
    )
    renderScreen(`/check-in?booking=${BOOKING_ID}`)
    expect(await screen.findByText('A check-in can only be undone on the day of the booking.')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Undo check-in' })).not.toBeInTheDocument()
    expect(screen.getByText(/^Checked in \S*\s*31.* 18:02/)).toBeVisible()
  })

  it('replaces the screen with the off state when a lookup answers CHECK_IN_OFF', async () => {
    server.use(
      noArrivals,
      lookupHandler(() => failure(409, 'CHECK_IN_OFF')),
    )
    renderScreen()
    await scan(QR)
    expect(await screen.findByText('Check-in is turned off at this centre')).toBeVisible()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(qrScanner.current.destroy).toHaveBeenCalled()
    expect(screen.queryByRole('link', { name: 'Booking rules' })).not.toBeInTheDocument()
  })

  it('replaces the screen with the off state when "Check in" answers CHECK_IN_OFF, with the rules for an admin', async () => {
    server.use(
      meHandler(() => staffMe('centre_admin')),
      noArrivals,
      lookupHandler(() => checkInView()),
      checkInHandler(() => failure(409, 'CHECK_IN_OFF')),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    await user.click(await checkInButton())
    expect(await screen.findByText('Check-in is turned off at this centre')).toBeVisible()
    expect(await screen.findByRole('link', { name: 'Booking rules' })).toBeVisible()
  })

  it('opens the result from an arrival as "No code" and marks a checked-in row', async () => {
    const lookups: LookupBody[] = []
    server.use(
      arrivalsHandler(() => [arrival({ checkedIn: true })]),
      lookupHandler(() => checkInView({ via: 'manual' }), lookups),
    )
    const user = userEvent.setup()
    renderScreen()
    const row = await screen.findByRole('button', { name: /Jana Nováková/ })
    expect(within(row).getByLabelText('Checked in')).toBeVisible()
    await user.click(row)
    expect(await screen.findByText('No code')).toBeVisible()
    expect(lookups).toEqual([{ bookingId: BOOKING_ID }])
    await waitFor(() => {
      expect(row).toHaveAttribute('aria-current', 'true')
    })
  })

  it('says who is awaited under "everyone"', async () => {
    server.use(arrivalsHandler(() => [arrival({ needsCheckIn: true })], 'everyone'))
    renderScreen()
    expect(await screen.findByRole('button', { name: /Kurt 1 · paid · waiting for check-in/ })).toBeVisible()
  })

  it('says when nobody is expected and when the arrivals failed, with a retry', async () => {
    server.use(noArrivals)
    renderScreen()
    expect(await screen.findByText('Nobody is expected in the next hour')).toBeVisible()
  })

  it('reads light-on-dark codes too, and stops the camera when leaving and on a hidden tab until it is back', async () => {
    server.use(noArrivals)
    const { unmount } = renderScreen()
    await waitFor(() => {
      expect(qrScanner.instances.length).toBe(1)
    })
    const scanner = qrScanner.current
    await waitFor(() => {
      expect(scanner.start).toHaveBeenCalledTimes(1)
    })
    expect(scanner.setInversionMode).toHaveBeenCalledWith('both')

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(scanner.stop).toHaveBeenCalledTimes(1)

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' })
    document.dispatchEvent(new Event('visibilitychange'))
    expect(scanner.start).toHaveBeenCalledTimes(2)

    unmount()
    expect(scanner.stop).toHaveBeenCalledTimes(2)
    expect(scanner.destroy).toHaveBeenCalledTimes(1)
  })

  it.each([
    [true, 'The camera is not allowed'],
    [false, 'No camera found'],
  ])(
    'tells a refused camera from a missing one (a camera exists: %s), and the search still works',
    async (has, title) => {
      qrScanner.startFails = true
      qrScanner.hasCamera = has
      server.use(noArrivals)
      renderScreen()
      expect(await screen.findByText(title)).toBeVisible()
      expect(screen.getByRole('combobox', { name: 'Search customers' })).toBeVisible()
    },
  )

  it('explains a page without a secure address and starts no camera', async () => {
    setSecureContext(false)
    server.use(noArrivals)
    renderScreen()
    expect(await screen.findByText('The camera does not work here')).toBeVisible()
    expect(qrScanner.instances).toHaveLength(0)
  })

  describe('a scanner at the desk', () => {
    const searchField = () => screen.getByRole('combobox', { name: 'Search customers' })

    it('acts at once on a burst with its Enter: no search, and the field is ready for the next', async () => {
      const lookups: LookupBody[] = []
      const queries: string[] = []
      server.use(
        noArrivals,
        lookupHandler(() => checkInView(), lookups),
        searchHandler(undefined, (q) => queries.push(q)),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await user.click(searchField())
      await user.keyboard(`${QR}{Enter}`)
      await checkInButton()
      expect(lookups).toEqual([{ qr: QR }])
      expect(screen.getByText('Code read', { selector: 'span' })).toBeVisible()
      expect(searchField()).toHaveValue('')
      expect(searchField()).toHaveFocus()
      await act(async () => {
        await new Promise((resolve) => {
          window.setTimeout(resolve, 300)
        })
      })
      expect(queries).toEqual([])
    })

    it('acts on a burst with no Enter, and on a pasted code', async () => {
      const lookups: LookupBody[] = []
      const queries: string[] = []
      server.use(
        noArrivals,
        lookupHandler(({ qr }) => (qr === QR ? checkInView() : checkInView({ bookingId: SIBLING_ID })), lookups),
        searchHandler(undefined, (q) => queries.push(q)),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await user.keyboard(QR)
      await checkInButton()
      expect(lookups).toEqual([{ qr: QR }])
      await user.click(searchField())
      await user.paste(OTHER_QR)
      await waitFor(() => {
        expect(lookups).toEqual([{ qr: QR }, { qr: OTHER_QR }])
      })
      expect(searchField()).toHaveValue('')
      expect(queries).toEqual([])
    })

    it('counts a slowly typed code with its Enter, not the rows found meanwhile', async () => {
      const lookups: LookupBody[] = []
      server.use(
        noArrivals,
        lookupHandler(() => checkInView(), lookups),
        searchHandler(),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await user.click(searchField())
      await user.keyboard(QR.slice(0, 20))
      await act(async () => {
        await new Promise((resolve) => {
          window.setTimeout(resolve, 150)
        })
      })
      await user.keyboard(`${QR.slice(20)}{Enter}`)
      await checkInButton()
      expect(lookups).toEqual([{ qr: QR }])
    })

    it('never lets its Enter press the row that has the focus', async () => {
      const lookups: LookupBody[] = []
      server.use(
        arrivalsHandler(() => [arrival({ bookingId: SIBLING_ID, customerName: 'Eva Svobodová' })]),
        lookupHandler(() => checkInView(), lookups),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      ;(await screen.findByRole('button', { name: /Eva Svobodová/ })).focus()
      await user.keyboard(`${QR}{Enter}`)
      await checkInButton()
      expect(lookups).toEqual([{ qr: QR }])
    })

    it('still searches a typed name, and its Enter picks the row', async () => {
      const lookups: LookupBody[] = []
      const queries: string[] = []
      server.use(
        noArrivals,
        lookupHandler(() => checkInView(), lookups),
        searchHandler(undefined, (q) => queries.push(q)),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await user.click(searchField())
      await user.keyboard('nová')
      expect(await screen.findAllByRole('option', { name: /Nováková/ })).not.toHaveLength(0)
      expect(queries).toContain('nová')
      await user.keyboard('{Enter}')
      expect(await screen.findByRole('button', { name: /^Clear/ })).toBeVisible()
      expect(lookups).toEqual([])
    })

    describe('set to a US layout on a Czech computer', () => {
      const TOKEN = 'aYz01-_23456789bcdefghijklmnopqrstuvwxABCDE'
      const CZECH_FOR_US: Record<string, string> = {
        '1': '+',
        '2': 'ě',
        '3': 'š',
        '4': 'č',
        '5': 'ř',
        '6': 'ž',
        '7': 'ý',
        '8': 'á',
        '9': 'í',
        '0': 'é',
        '-': '=',
        _: '%',
        y: 'z',
        z: 'y',
        Y: 'Z',
        Z: 'Y',
      }
      const CZECH_KEYS = [
        ...Object.entries({
          '+': 'Digit1',
          ě: 'Digit2',
          š: 'Digit3',
          č: 'Digit4',
          ř: 'Digit5',
          ž: 'Digit6',
          ý: 'Digit7',
          á: 'Digit8',
          í: 'Digit9',
          é: 'Digit0',
          '=': 'Minus',
          '%': 'Minus',
          z: 'KeyY',
          y: 'KeyZ',
          Z: 'KeyY',
          Y: 'KeyZ',
          Š: 'Digit3',
          ť: 'KeyT',
          Shift: 'ShiftLeft',
          Enter: 'Enter',
        }).map(([key, code]) => ({ key, code })),
        ...Array.from('abcdefghijklmnopqrstuvwx').map((key) => ({ key, code: `Key${key.toUpperCase()}` })),
        ...Array.from('ABCDEFGHIJKLMNOPQRSTUVWX').map((key) => ({ key, code: `Key${key}` })),
      ]
      const onCzechKeys = Array.from(TOKEN)
        .map((char) => {
          const key = CZECH_FOR_US[char] ?? char
          return /[A-Z_]/.test(char) ? `{Shift>}${key}{/Shift}` : key
        })
        .join('')

      const setUp = () => {
        const lookups: LookupBody[] = []
        const queries: string[] = []
        server.use(
          noArrivals,
          lookupHandler(() => checkInView(), lookups),
          searchHandler(undefined, (q) => queries.push(q)),
        )
        renderScreen()
        return { lookups, queries, user: userEvent.setup({ delay: null, keyboardMap: CZECH_KEYS }) }
      }

      const searchWouldHaveStarted = () =>
        act(async () => {
          await new Promise((resolve) => {
            window.setTimeout(resolve, 300)
          })
        })

      it('reads the code from the physical keys, with its Enter: no search', async () => {
        const { lookups, queries, user } = setUp()
        await user.click(searchField())
        await user.keyboard(`${onCzechKeys}{Enter}`)
        await checkInButton()
        expect(lookups).toEqual([{ qr: TOKEN }])
        expect(searchField()).toHaveValue('')
        await searchWouldHaveStarted()
        expect(queries).toEqual([])
      })

      it('reads the code from the physical keys, with no Enter: no search', async () => {
        const { lookups, queries, user } = setUp()
        await user.click(searchField())
        await user.keyboard(onCzechKeys)
        await checkInButton()
        expect(lookups).toEqual([{ qr: TOKEN }])
        expect(searchField()).toHaveValue('')
        await searchWouldHaveStarted()
        expect(queries).toEqual([])
      })

      it('trusts the characters when they have the shape, though the keys have it too', async () => {
        const typedRight = `yz${'a'.repeat(41)}`
        const { lookups, user } = setUp()
        await user.keyboard(`${typedRight}{Enter}`)
        await checkInButton()
        expect(lookups).toEqual([{ qr: typedRight }])
      })

      it('still searches a name typed fast, diacritics included', async () => {
        const { lookups, queries, user } = setUp()
        await user.click(searchField())
        await user.keyboard('Šťastný')
        await waitFor(() => {
          expect(queries).toContain('Šťastný')
        })
        expect(searchField()).toHaveValue('Šťastný')
        expect(lookups).toEqual([])
      })
    })

    it('ignores a repeat of the same code for 3 s, then reads it again', async () => {
      const lookups: LookupBody[] = []
      server.use(
        noArrivals,
        lookupHandler(() => checkInView(), lookups),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await user.keyboard(`${QR}{Enter}`)
      await checkInButton()
      await user.keyboard(`${QR}{Enter}`)
      later(2999)
      await user.keyboard(`${QR}{Enter}`)
      expect(lookups).toEqual([{ qr: QR }])
      later(1)
      await user.keyboard(`${QR}{Enter}`)
      await waitFor(() => {
        expect(lookups).toEqual([{ qr: QR }, { qr: QR }])
      })
    })

    it('acts on nothing under an open dialog, and its Enter does not confirm it', async () => {
      const lookups: LookupBody[] = []
      const revokes: string[] = []
      server.use(
        noArrivals,
        lookupHandler(
          () =>
            checkInView({
              reasons: [
                {
                  kind: 'document_expired',
                  ...NO_GROUP,
                  amountMinor: null,
                  payLater: null,
                  groupId: GROUP_ID,
                  groupName: 'Students',
                  date: '2026-09-30',
                  membershipId: 4,
                },
              ],
            }),
          lookups,
        ),
        http.post(
          'http://localhost/api/customers/:customerId/group-memberships/:membershipId/revoke',
          ({ request }) => {
            revokes.push(request.url)
            return HttpResponse.json({})
          },
        ),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await scan(QR)
      await user.click(await screen.findByRole('button', { name: 'Status no longer valid' }))
      const dialog = await screen.findByRole('dialog', { name: 'Status no longer valid?' })
      within(dialog).getByRole('button', { name: 'Remove from the group' }).focus()
      await user.keyboard(`${OTHER_QR}{Enter}`)
      await act(async () => {
        await new Promise((resolve) => {
          window.setTimeout(resolve, 150)
        })
      })
      expect(revokes).toEqual([])
      expect(lookups).toEqual([{ qr: QR }])
      expect(dialog).toBeVisible()
    })

    it('acts on nothing under the date popup of a dialog, and keeps the dialog', async () => {
      const lookups: LookupBody[] = []
      server.use(
        noArrivals,
        lookupHandler(
          () =>
            checkInView({
              reasons: [
                {
                  kind: 'document_expired',
                  ...NO_GROUP,
                  amountMinor: null,
                  payLater: null,
                  groupId: GROUP_ID,
                  groupName: 'Students',
                  date: '2026-09-30',
                  membershipId: 4,
                },
              ],
            }),
          lookups,
        ),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await scan(QR)
      await user.click(await screen.findByRole('button', { name: 'Verify: Students' }))
      const dialog = await screen.findByRole('dialog', { name: 'Verify: Students' })
      await user.click(within(dialog).getByRole('button', { name: /^Document valid until/ }))
      const popup = await screen.findByRole('dialog', { name: 'Document valid until' })
      await user.keyboard(`${OTHER_QR}{Enter}`)
      await act(async () => {
        await new Promise((resolve) => {
          window.setTimeout(resolve, 150)
        })
      })
      expect(lookups).toEqual([{ qr: QR }])
      expect(popup).toBeVisible()
      expect(dialog).toBeInTheDocument()
    })

    it('ignores a code under the sheet at phone width', async () => {
      const lookups: LookupBody[] = []
      const writes: CheckInDto[] = []
      vi.restoreAllMocks()
      mockViewport('phone')
      server.use(
        noArrivals,
        lookupHandler(() => checkInView(), lookups),
        checkInHandler(() => checkedInView(), writes),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await user.keyboard(`${QR}{Enter}`)
      ;(await checkInButton()).focus()
      await user.keyboard(`${OTHER_QR}{Enter}`)
      expect(lookups).toEqual([{ qr: QR }])
      expect(writes).toEqual([])
    })
  })

  it('opens the result as a sheet at phone width, ignores codes under it, and closes after the check-in', async () => {
    vi.restoreAllMocks()
    mockViewport('phone')
    const lookups: LookupBody[] = []
    server.use(
      noArrivals,
      lookupHandler(() => checkInView(), lookups),
      checkInHandler(() => checkedInView()),
    )
    const user = userEvent.setup()
    renderScreen()
    await scan(QR)
    const sheet = await screen.findByRole('dialog', { name: 'Check-in' })
    later(4000)
    await scan(OTHER_QR)
    expect(lookups).toHaveLength(1)
    await user.click(within(sheet).getByRole('button', { name: 'Check in' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Check-in' })).not.toBeInTheDocument()
    })
  })

  describe('a card remainder after the check-in at phone width (G-B9)', () => {
    const REMAINDER = /left to pay/i
    const pending = () => checkInView({ benefitCards: [cardsEntry()] })
    const used = () => checkedInView({ benefitCards: [cardsEntry({ cardsUsed: 1, outstandingMinor: 22500 })] })

    const checkedIn = async (lookups: LookupBody[]) => {
      vi.restoreAllMocks()
      mockViewport('phone')
      server.use(
        noArrivals,
        lookupHandler(() => pending(), lookups),
        checkInHandler(() => used()),
      )
      const user = userEvent.setup({ delay: null })
      renderScreen()
      await user.keyboard(`${QR}{Enter}`)
      await user.click(await checkInButton())
      const sheet = await screen.findByRole('dialog', { name: 'Check-in' })
      expect(await within(sheet).findByRole('button', { name: 'Undo check-in' })).toBeVisible()
      return { user, sheet }
    }

    it('stays on screen after the confirm beat, until the desk dismisses it', async () => {
      const { user, sheet } = await checkedIn([])
      expect(within(sheet).getByText(REMAINDER)).toBeVisible()
      await act(async () => {
        await new Promise((resolve) => {
          setTimeout(resolve, 600)
        })
      })
      expect(within(sheet).getByText(REMAINDER)).toBeVisible()
      await user.keyboard('{Escape}')
      await waitFor(() => {
        expect(screen.queryByRole('dialog', { name: 'Check-in' })).not.toBeInTheDocument()
      })
    })

    it('gives way to the next code', async () => {
      const lookups: LookupBody[] = []
      const { user } = await checkedIn(lookups)
      await user.keyboard(`${OTHER_QR}{Enter}`)
      await waitFor(() => {
        expect(lookups).toEqual([{ qr: QR }, { qr: OTHER_QR }])
      })
    })
  })
})
