import { useLocation } from 'react-router'
import { http, HttpResponse } from 'msw'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { jihCentre } from 'src/test/fixtures/centre-context'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { newBookingHandlers } from 'src/test/mocks/receptionBooking.mock'
import {
  block,
  calendarHandlers,
  closedDay,
  court,
  dayOf,
  hoverSummary,
  seededBlocks,
  squash,
  SQUASH_ID,
  TODAY,
  weekOf,
} from 'src/test/mocks/receptionCalendar.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ReceptionCalendarView } from './ReceptionCalendarView'

const NOW = '2026-10-30T14:40:00.000Z'
const BELOW_INTENT = 100
const PAST_INTENT = 100
const POLL = 4_000

const LocationProbe = () => {
  const { search } = useLocation()
  return <p data-testid="search">{search}</p>
}

const renderCalendar = (route = '/calendar', centre = jihCentre) =>
  renderWithProviders(
    <>
      <ReceptionCalendarView />
      <LocationProbe />
    </>,
    { route, centre },
  )

const blockNamed = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name},`) })
const useStaff = (role: 'reception' | 'centre_admin' = 'reception') => {
  server.use(meHandler(() => staffMe(role)))
}

describe('the day grid', () => {
  freezeDate(NOW)

  it('shows the courts, the blocks with their states, and the legend', async () => {
    useStaff()
    server.use(...calendarHandlers())
    renderCalendar()

    await blockNamed('Tomáš Dvořák')
    for (const name of ['Kurt 1', 'Kurt 2', 'Kurt 3']) expect(screen.getByText(name)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Ondřej Beneš, 16:30–18:00, Kurt 2, unpaid$/ })).toHaveTextContent('CZK')
    expect(screen.getByRole('button', { name: /^Martin Král, .*, no-show$/ })).toHaveTextContent('✕')
    expect(screen.getByRole('button', { name: /^David Fiala, .*, checked in$/ })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Karel Svoboda, .*, booking online$/ })).toHaveTextContent(
      'Booking online',
    )
    expect(screen.getByRole('button', { name: /^Aleš Bartoš, .*, in closed time$/ })).toBeInTheDocument()
    expect(screen.getByText('Údržba kurtu')).toBeInTheDocument()
    expect(screen.getByRole('list', { name: 'Legend' })).toHaveTextContent('No-show')
    expect(screen.getByRole('button', { name: 'Today' })).toBeDisabled()
  })

  it('shows an archived sport for its past days, marked so, with no new booking (breaker S1)', async () => {
    useStaff()
    server.use(...calendarHandlers({ activities: () => [{ ...squash, archived: true }] }))
    renderCalendar()

    await blockNamed('Tomáš Dvořák')
    expect(screen.getByRole('button', { name: /Squash \(archived\)/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New booking' })).not.toBeInTheDocument()
    // Nor from an empty slot: the grid offers no "+" on it.
    expect(screen.queryAllByRole('button', { name: /^Free / })).toEqual([])
  })

  it("marks an unpaid booking and the legend with the centre's currency", async () => {
    useStaff()
    server.use(...calendarHandlers())
    renderCalendar('/calendar', { ...jihCentre, currency: 'EUR' })

    expect(await blockNamed('Ondřej Beneš')).toHaveTextContent('€')
    const legend = screen.getByRole('list', { name: 'Legend' })
    expect(legend).toHaveTextContent('€')
    expect(legend).not.toHaveTextContent('CZK')
  })

  it('fades what is over and offers "+" only from the slot that contains now on', async () => {
    useStaff()
    server.use(...calendarHandlers())
    renderCalendar()

    expect(await blockNamed('David Fiala')).toHaveClass('past')
    expect(screen.getByRole('button', { name: /^Tomáš Dvořák,/ })).not.toHaveClass('past')
    expect(screen.queryByRole('button', { name: 'Free 15:00, Kurt 2' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Free 15:30, Kurt 2' })).toBeInTheDocument()
    // Taken, closed and under a closure: no "+" either.
    expect(screen.queryByRole('button', { name: 'Free 16:00, Kurt 1' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Free 15:30, Kurt 3' })).not.toBeInTheDocument()
  })

  it('keeps showing a closed day with bookings on it: they are what needs reception (P1)', async () => {
    useStaff()
    const flagged = block('Lucie Marková', 1, 960, 1020, { attention: 'outside_hours' })
    server.use(...calendarHandlers({ day: (date) => closedDay(date, [flagged]) }))
    renderCalendar()

    expect(await blockNamed('Lucie Marková')).toBeInTheDocument()
    expect(screen.getAllByText('Closed').length).toBeGreaterThan(0)
    expect(screen.queryByText(/is closed on/)).not.toBeInTheDocument()
  })

  it('says a closed day is closed and jumps to the next open day', async () => {
    useStaff()
    const sunday = '2026-11-01'
    const monday = '2026-11-02'
    server.use(
      ...calendarHandlers({
        day: (date) => (date === monday ? dayOf({ date: monday, bookings: [] }) : closedDay(date)),
      }),
    )
    const user = userEvent.setup()
    renderCalendar(`/calendar?date=${sunday}`)

    expect(await screen.findByText(/^Squash is closed on Sunday/)).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /^Go to Monday/ }))

    expect(await screen.findByTestId('search')).toHaveTextContent(`date=${monday}`)
  })

  it('opens the staff date picker on the title: past days are ordinary days, "Today" comes back', async () => {
    mockViewport('desktop')
    useStaff()
    server.use(...calendarHandlers({ day: (date) => dayOf({ date }) }))
    const user = userEvent.setup()
    renderCalendar()

    await blockNamed('Tomáš Dvořák')
    await user.click(screen.getByRole('button', { name: /^Pick a day/ }))
    await user.click(await screen.findByRole('gridcell', { name: '12 October' }))

    expect(screen.getByTestId('search')).toHaveTextContent('date=2026-10-12')
    await user.click(await screen.findByRole('button', { name: 'Today' }))
    expect(screen.getByTestId('search')).toHaveTextContent(`date=${TODAY}`)
  })

  it('shows the failed state with a working retry, the date row staying', async () => {
    useStaff()
    let failing = true
    server.use(
      ...calendarHandlers({
        day: () => (failing ? failure(500, 'INTERNAL') : dayOf()),
      }),
    )
    const user = userEvent.setup()
    renderCalendar()

    expect(await screen.findByRole('alert')).toHaveTextContent('The calendar could not be loaded.')
    expect(screen.getByRole('button', { name: 'Next day' })).toBeInTheDocument()
    failing = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(await blockNamed('Tomáš Dvořák')).toBeInTheDocument()
  })

  it('moves by day through the arrows', async () => {
    useStaff()
    const dates: string[] = []
    server.use(
      ...calendarHandlers({
        day: (date) => {
          dates.push(date)
          return dayOf({ date })
        },
      }),
    )
    const user = userEvent.setup()
    renderCalendar()

    await blockNamed('Tomáš Dvořák')
    await user.click(screen.getByRole('button', { name: 'Next day' }))

    expect(screen.getByTestId('search')).toHaveTextContent('date=2026-10-31')
    expect(await screen.findByRole('button', { name: 'Today' })).toBeEnabled()
    await waitFor(() => {
      expect(dates).toEqual(expect.arrayContaining(['2026-10-31', '2026-11-01']))
    })
  })

  it('opens the new booking dialog from a slot with its court and from the header without one', async () => {
    useStaff()
    server.use(...newBookingHandlers({ quotes: [], creates: [] }), ...calendarHandlers())
    const user = userEvent.setup()
    renderCalendar()

    await user.click(await screen.findByRole('button', { name: 'Free 17:00, Kurt 1' }))
    const fromSlot = await screen.findByRole('dialog', { name: 'New booking' })
    expect(within(fromSlot).getByText('Squash · Kurt 1')).toBeInTheDocument()
    await user.click(within(fromSlot).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'New booking' }))
    const fromHeader = await screen.findByRole('dialog', { name: 'New booking' })
    expect(within(fromHeader).queryByText('Squash · Kurt 1')).not.toBeInTheDocument()
  })

  it('opens the header dialog of a past day on today', async () => {
    useStaff()
    server.use(...newBookingHandlers({ quotes: [], creates: [] }), ...calendarHandlers())
    const user = userEvent.setup()
    renderCalendar('/calendar?date=2026-10-12')

    await user.click(await screen.findByRole('button', { name: 'New booking' }))

    const dialog = await screen.findByRole('dialog', { name: 'New booking' })
    expect(within(dialog).getByRole('button', { name: /^Day/ })).toHaveTextContent('30/10/2026')
  })

  it('opens a block by Enter and arrows between cells and blocks; Esc closes the panel', async () => {
    useStaff()
    server.use(...calendarHandlers())
    const user = userEvent.setup()
    renderCalendar()

    const first = await blockNamed('David Fiala')
    first.focus()
    await user.keyboard('{ArrowDown}')
    const next = screen.getByRole('button', { name: 'Free 15:30, Kurt 1' })
    expect(next).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('button', { name: /^Tomáš Dvořák,/ })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('button', { name: 'Free 16:00, Kurt 2' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    const tomas = screen.getByRole('button', { name: /^Tomáš Dvořák,/ })
    expect(tomas).toHaveFocus()

    await user.keyboard('{Enter}')
    expect(screen.getByTestId('search')).toHaveTextContent(`booking=${seededBlocks()[2]?.id ?? ''}`)
    expect(tomas).toHaveClass('open')
    await user.keyboard('{Escape}')
    expect(screen.getByTestId('search')).not.toHaveTextContent('booking=')
  })

  it('has one tab stop in the grid', async () => {
    useStaff()
    server.use(...calendarHandlers())
    renderCalendar()

    await blockNamed('David Fiala')
    const grid = screen.getByRole('group', { name: 'Day schedule: Squash' })
    const stops = within(grid)
      .getAllByRole('button')
      .filter((button) => button.tabIndex === 0)
    expect(stops).toHaveLength(1)
  })
})

describe('a centre with no activity', () => {
  freezeDate(NOW)

  it('leads the centre admin to the settings, and only the centre admin', async () => {
    useStaff('centre_admin')
    server.use(...calendarHandlers({ activities: () => [] }))
    const { unmount } = renderCalendar()

    expect(await screen.findByText('The centre has no sport yet.')).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Set up sports and courts' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New booking' })).not.toBeInTheDocument()
    unmount()

    useStaff('reception')
    renderCalendar()
    expect(await screen.findByText('The centre has no sport yet.')).toBeInTheDocument()
    await screen.findByRole('combobox', { name: 'Search customers' })
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 50)
      })
    })
    expect(screen.queryByRole('link', { name: 'Set up sports and courts' })).not.toBeInTheDocument()
  })
})

describe('the hover card', () => {
  freezeDate(NOW)

  const hover = async (name: string) => {
    const target = await blockNamed(name)
    fireEvent.pointerEnter(target)
    return target
  }
  const wait = (ms: number) =>
    act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, ms)
      })
    })

  it('shows what the block knows at once, without a stand-in, while the summary is on its way', async () => {
    useStaff()
    let answer: () => void = () => undefined
    const pending = new Promise<void>((resolve) => {
      answer = resolve
    })
    server.use(
      http.get('http://localhost/api/reception/bookings/:id/summary', async () => {
        await pending
        return HttpResponse.json(hoverSummary())
      }),
      ...calendarHandlers(),
    )
    renderCalendar()

    await hover('Tomáš Dvořák')
    const card = within(await screen.findByRole('dialog', { name: 'Booking details' }))
    expect(card.getByText('Tomáš Dvořák')).toBeInTheDocument()
    expect(card.getByText('16:00–17:00 · Kurt 1')).toBeInTheDocument()
    expect(card.getByText('Left to pay')).toBeInTheDocument()
    expect(card.queryByRole('link')).not.toBeInTheDocument()

    answer()
    expect(await card.findByRole('link', { name: '+420 732 410 998' })).toBeInTheDocument()
  })

  it('moves an open card to the next block at once, and reads there only if the pointer rests', async () => {
    useStaff()
    const onSummary = vi.fn()
    server.use(...calendarHandlers({ onSummary }))
    renderCalendar()

    const first = await hover('Tomáš Dvořák')
    const card = await screen.findByRole('dialog', { name: 'Booking details' })
    await waitFor(() => {
      expect(onSummary).toHaveBeenCalledTimes(1)
    })

    fireEvent.pointerLeave(first)
    const next = screen.getByRole('button', { name: /^David Fiala,/ })
    fireEvent.pointerEnter(next)
    expect(screen.getByRole('dialog', { name: 'Booking details' })).toBe(card)
    expect(within(card).getByText('David Fiala')).toBeInTheDocument()
    expect(onSummary).toHaveBeenCalledTimes(1)

    fireEvent.pointerLeave(next)
    fireEvent.pointerEnter(first)
    expect(onSummary).toHaveBeenCalledTimes(1)
    await wait(BELOW_INTENT + PAST_INTENT)
    expect(screen.getByRole('dialog', { name: 'Booking details' })).toBe(card)
  })

  it('opens nothing for a finger or a held button, or for the focus a press gives', async () => {
    useStaff()
    const onSummary = vi.fn()
    server.use(...calendarHandlers({ onSummary }))
    renderCalendar()

    const target = await blockNamed('Tomáš Dvořák')
    fireEvent.pointerEnter(target, { pointerType: 'touch' })
    await wait(BELOW_INTENT + PAST_INTENT)
    fireEvent.pointerLeave(target, { pointerType: 'touch' })
    fireEvent.pointerEnter(target, { pointerType: 'mouse', buttons: 1 })
    await wait(BELOW_INTENT + PAST_INTENT)
    fireEvent.pointerLeave(target)
    expect(screen.queryByRole('dialog', { name: 'Booking details' })).not.toBeInTheDocument()
    expect(onSummary).not.toHaveBeenCalled()
  })

  it('asks for nothing under the open delay, and for the summary after it', async () => {
    useStaff()
    const onSummary = vi.fn()
    server.use(...calendarHandlers({ onSummary }))
    renderCalendar()

    const target = await hover('Tomáš Dvořák')
    await wait(BELOW_INTENT)
    fireEvent.pointerLeave(target)
    fireEvent.pointerEnter(screen.getByRole('button', { name: /^David Fiala,/ }))
    await wait(BELOW_INTENT)
    fireEvent.pointerLeave(screen.getByRole('button', { name: /^David Fiala,/ }))
    expect(onSummary).not.toHaveBeenCalled()

    fireEvent.pointerEnter(target)
    await wait(BELOW_INTENT + PAST_INTENT + PAST_INTENT)
    const card = await screen.findByRole('dialog', { name: 'Booking details' })
    expect(onSummary).toHaveBeenCalledTimes(1)
    expect(await within(card).findByText('Tomáš Dvořák')).toBeInTheDocument()
  })

  it('shows who it is, the groups valid on the day, the debt, the money and the newest notes', async () => {
    useStaff()
    server.use(...calendarHandlers())
    renderCalendar()

    await hover('Tomáš Dvořák')
    const card = await screen.findByRole('dialog', { name: 'Booking details' })

    expect(await within(card).findByRole('link', { name: '+420 732 410 998' })).toHaveAttribute(
      'href',
      'tel:+420732410998',
    )
    expect(within(card).getByText(/^Studenti .*2026/)).toBeInTheDocument()
    expect(within(card).getByText(/^Owes/)).toBeInTheDocument()
    expect(within(card).getByText('16:00–17:00 · Kurt 1')).toBeInTheDocument()
    expect(within(card).getByText('Platí vždy hotově')).toBeInTheDocument()
    expect(within(card).getByText('Petra K.')).toBeInTheDocument()
    expect(within(card).getByText('+3 more')).toBeInTheDocument()
    expect(within(card).queryByText(/Credit|MultiSport/)).not.toBeInTheDocument()
  })

  it('closes on Esc and on leaving', async () => {
    useStaff()
    server.use(...calendarHandlers())
    const user = userEvent.setup()
    renderCalendar()

    const target = await hover('Tomáš Dvořák')
    await screen.findByRole('dialog', { name: 'Booking details' })
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('dialog', { name: 'Booking details' })).not.toBeInTheDocument()

    fireEvent.pointerLeave(target)
    fireEvent.pointerEnter(target)
    await screen.findByRole('dialog', { name: 'Booking details' })
    fireEvent.pointerLeave(target)
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Booking details' })).not.toBeInTheDocument()
    })
  })

  it('names the closure over a flagged booking', async () => {
    useStaff()
    server.use(...calendarHandlers())
    renderCalendar()

    await hover('Aleš Bartoš')
    const card = await screen.findByRole('dialog', { name: 'Booking details' })
    expect(await within(card).findByText('The court is closed at that time: Údržba kurtu')).toBeInTheDocument()
  })

  it("shows until when a held booking is held, in the centre's time", async () => {
    useStaff()
    server.use(
      ...calendarHandlers({
        summary: () =>
          hoverSummary({ status: 'held', holdExpiresAt: '2026-10-30T16:52:00.000Z', notes: [], noteCount: 0 }),
      }),
    )
    renderCalendar()

    await hover('Karel Svoboda')
    const card = await screen.findByRole('dialog', { name: 'Booking details' })
    expect(await within(card).findByText('17:52')).toBeInTheDocument()
    expect(within(card).queryByText('Paid')).not.toBeInTheDocument()
  })

  it('opens the panel from "Otevřít"', async () => {
    useStaff()
    server.use(...calendarHandlers())
    const user = userEvent.setup()
    renderCalendar()

    await hover('Tomáš Dvořák')
    const card = await screen.findByRole('dialog', { name: 'Booking details' })
    await user.click(within(card).getByRole('button', { name: 'Open' }))

    expect(screen.getByTestId('search')).toHaveTextContent('booking=')
    expect(screen.queryByRole('dialog', { name: 'Booking details' })).not.toBeInTheDocument()
  })
})

describe('live updates', () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
      shouldAdvanceTime: true,
    })
    vi.setSystemTime(new Date(NOW))
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const poll = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(POLL)
    })

  const arrival = block('Jana Nováková', 2, 1080, 1140)

  // Review Focus 2: a stamp change re-reads the view without stealing focus, closing the card or re-animating blocks.
  it('re-reads the day when the stamp changes; focus and the hover card stay, only the new block enters', async () => {
    useStaff()
    let stamp = 'stamp-1'
    let bookings = seededBlocks()
    server.use(
      ...calendarHandlers({
        stamp: () => stamp,
        day: () => dayOf({ stamp, bookings }),
      }),
    )
    renderCalendar()

    const cell = await screen.findByRole('button', { name: 'Free 17:00, Kurt 1' })
    cell.focus()
    const hovered = screen.getByRole('button', { name: /^Tomáš Dvořák,/ })
    fireEvent.pointerEnter(hovered)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    await screen.findByRole('dialog', { name: 'Booking details' })

    stamp = 'stamp-2'
    bookings = [...seededBlocks(), arrival]
    await poll()

    const arrived = await blockNamed('Jana Nováková')
    expect(arrived).toHaveClass('arrive')
    expect(hovered).not.toHaveClass('arrive')
    expect(screen.getByRole('button', { name: 'Free 17:00, Kurt 1' })).toHaveFocus()
    expect(screen.getByRole('button', { name: 'Free 17:00, Kurt 1' })).toBe(cell)
    expect(screen.getByRole('dialog', { name: 'Booking details' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Tomáš Dvořák,/ })).toBe(hovered)
  })

  it('reads the hover card again on a stamp change only while it is open', async () => {
    useStaff()
    let stamp = 'stamp-1'
    const onSummary = vi.fn()
    server.use(...calendarHandlers({ stamp: () => stamp, day: () => dayOf({ stamp }), onSummary }))
    renderCalendar()

    const hovered = await blockNamed('Tomáš Dvořák')
    stamp = 'stamp-2'
    await poll()
    expect(onSummary).not.toHaveBeenCalled()

    fireEvent.pointerEnter(hovered)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    await screen.findByRole('dialog', { name: 'Booking details' })
    await waitFor(() => {
      expect(onSummary).toHaveBeenCalledTimes(1)
    })

    stamp = 'stamp-3'
    await poll()
    await waitFor(() => {
      expect(onSummary).toHaveBeenCalledTimes(2)
    })

    fireEvent.pointerLeave(hovered)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500)
    })
    stamp = 'stamp-4'
    await poll()
    expect(onSummary).toHaveBeenCalledTimes(2)
  })

  it('leaves the view alone while the stamp stays the same', async () => {
    useStaff()
    const day = vi.fn(() => dayOf())
    server.use(...calendarHandlers({ day }))
    renderCalendar()

    await blockNamed('Tomáš Dvořák')
    const reads = day.mock.calls.length
    await poll()
    await poll()

    expect(day.mock.calls.length).toBe(reads)
  })

  it('animates nothing when the day changes', async () => {
    useStaff()
    server.use(
      ...calendarHandlers({
        day: (date) => (date === TODAY ? dayOf() : dayOf({ date, bookings: [arrival] })),
      }),
    )
    renderCalendar()
    await blockNamed('Tomáš Dvořák')

    fireEvent.click(screen.getByRole('button', { name: 'Next day' }))

    expect(await blockNamed('Jana Nováková')).not.toHaveClass('arrive')
  })

  it('shows "Neaktuální" after three failed polls and clears it on the next good one', async () => {
    useStaff()
    let failing = false
    server.use(
      ...calendarHandlers({
        stamp: () => (failing ? failure(500, 'INTERNAL') : 'stamp-1'),
      }),
    )
    renderCalendar()
    await blockNamed('Tomáš Dvořák')

    failing = true
    await poll()
    await poll()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
    await poll()
    expect(await screen.findByRole('status')).toHaveTextContent('Out of date')

    failing = false
    await poll()
    await waitFor(() => {
      expect(screen.queryByRole('status')).not.toBeInTheDocument()
    })
  })
})

describe('the week', () => {
  freezeDate(NOW)

  const route = `/calendar?view=week&activity=${SQUASH_ID}&resource=${court(1)}`

  it('shows the court over the week, today marked, a closed day as one block', async () => {
    useStaff()
    const bookings = [
      { ...block('Hana Veselá', 1, 480, 540, { status: 'completed' }), date: '2026-10-26' },
      { ...block('Zuzana Krejčí', 1, 1020, 1080), date: TODAY },
    ]
    server.use(...calendarHandlers({ week: () => weekOf(bookings) }))
    renderCalendar(route)

    expect(await blockNamed('Hana Veselá')).toHaveClass('past')
    expect(await blockNamed('Zuzana Krejčí')).not.toHaveClass('past')
    for (const day of ['Mon 26', 'Fri 30', 'Sun 1']) expect(screen.getByText(day)).toBeInTheDocument()
    expect(screen.getByText('Fri 30').closest('.ch')).toHaveClass('today')
    expect(within(screen.getByRole('group', { name: 'Week schedule: Kurt 1' })).getByText('Closed')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'This week' })).toBeDisabled()
    // One "+" per 60-minute slot, from the slot that contains now, on today only.
    expect(screen.queryByRole('button', { name: /^Free 14:00, Fri/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Free 15:00, Fri/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Free 15:30, Fri/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Free 15:00, Mon/ })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Free 15:00, Sat/ })).toBeInTheDocument()
  })

  it('says "Closed" in the striped morning of a day that opens later', async () => {
    useStaff()
    const week = weekOf([])
    const days = week.days.map((day) =>
      day.date === '2026-10-31' ? { ...day, open: [{ startMinute: 480, endMinute: 1320 }] } : day,
    )
    server.use(...calendarHandlers({ week: () => ({ ...week, days, span: { startMinute: 420, endMinute: 1320 } }) }))
    renderCalendar(route)

    const grid = await screen.findByRole('group', { name: 'Week schedule: Kurt 1' })
    expect(within(grid).getAllByText('Closed')).toHaveLength(2)
  })

  it('picks a whole week in the week view: the week across the month is whole, and the picker closes', async () => {
    mockViewport('desktop')
    useStaff()
    server.use(...calendarHandlers({ week: () => weekOf([]) }))
    const user = userEvent.setup()
    renderCalendar(route)

    await screen.findByRole('group', { name: 'Week schedule: Kurt 1' })
    await user.click(screen.getByRole('button', { name: /^Pick a week/ }))
    await user.hover(await screen.findByRole('gridcell', { name: '20 October' }))
    expect(screen.getByRole('gridcell', { name: '1 November' })).toHaveAttribute('data-week-band', 'chosen')
    expect(screen.getByRole('gridcell', { name: '25 October' })).toHaveAttribute('data-week-band', 'preview')
    await user.click(screen.getByRole('gridcell', { name: '20 October' }))

    expect(screen.getByTestId('search')).toHaveTextContent('date=2026-10-20')
    await waitFor(() => {
      expect(screen.queryByRole('gridcell', { name: '20 October' })).not.toBeInTheDocument()
    })
  })

  it('switches between Den and Týden, keeping the day', async () => {
    useStaff()
    server.use(...calendarHandlers())
    const user = userEvent.setup()
    renderCalendar()

    await blockNamed('Tomáš Dvořák')
    await user.click(screen.getByRole('radio', { name: 'Week' }))

    expect(await screen.findByRole('group', { name: 'Week schedule: Kurt 1' })).toBeInTheDocument()
    expect(screen.getByTestId('search')).toHaveTextContent('view=week')
    expect(screen.getByRole('button', { name: /^Court/ })).toBeInTheDocument()
    await user.click(screen.getByRole('radio', { name: 'Day' }))
    expect(await blockNamed('Tomáš Dvořák')).toBeInTheDocument()
  })

  it('moves by a week and offers the way back to this week', async () => {
    useStaff()
    server.use(...calendarHandlers())
    const user = userEvent.setup()
    renderCalendar(route)

    await screen.findByRole('group', { name: 'Week schedule: Kurt 1' })
    await user.click(screen.getByRole('button', { name: 'Next week' }))

    expect(screen.getByTestId('search')).toHaveTextContent('date=2026-11-02')
    expect(await screen.findByRole('button', { name: 'This week' })).toBeEnabled()
  })
})
