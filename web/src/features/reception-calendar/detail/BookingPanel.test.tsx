import { getI18n } from 'react-i18next'
import { useLocation } from 'react-router'
import { http, HttpResponse } from 'msw'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { block, calendarHandlers, court, dayOf } from 'src/test/mocks/receptionCalendar.mock'
import { CUSTOMER_ID, panelBooking, panelHandlers, startedNoShow, strike } from 'src/test/mocks/receptionPanel.mock'
import { failure } from 'src/test/mocks/respond'
import { bookingItem, deskDue, takePaymentHandlers } from 'src/test/mocks/takePayment.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ReceptionCalendarView } from '../ReceptionCalendarView'

import type { ReceptionBookingDto } from 'src/api/model'

const NOW = '2026-10-30T14:40:00.000Z'
const API_URL = 'http://localhost/api'
const tomas = block('Tomáš Dvořák', 1, 960, 1020)
const ID = tomas.id

const SearchProbe = () => {
  const { search } = useLocation()
  return <p data-testid="search">{search}</p>
}

const open = (booking: () => ReceptionBookingDto, extra: Partial<Parameters<typeof panelHandlers>[0]> = {}) => {
  server.use(
    meHandler(() => staffMe('reception')),
    ...calendarHandlers({ day: () => dayOf({ bookings: [tomas] }) }),
    ...panelHandlers({ get: booking, ...extra }),
  )
  return renderWithProviders(
    <>
      <ReceptionCalendarView />
      <SearchProbe />
    </>,
    { route: `/calendar?booking=${ID}` },
  )
}

const panel = async () => within(await screen.findByRole('complementary', { name: 'Booking' }))
const action = (name: RegExp) => screen.findByRole('button', { name })

const started = (extra: Partial<ReceptionBookingDto> = {}) => {
  const base = panelBooking(ID, extra)
  return {
    ...base,
    actions: {
      ...base.actions,
      noShow: startedNoShow(),
      move: { allowed: false, reason: 'ended' as const },
      cancel: { ...base.actions.cancel, allowed: false, reason: 'started' as const, feeMinor: 0 },
    },
  }
}

describe('the payments on a booking', () => {
  freezeDate(NOW)

  const receipt = {
    id: 'd0000000-0000-4000-8000-000000000001',
    number: 'JIH-2026-000127',
    kind: 'receipt' as const,
    issuedAt: '2026-10-20T10:00:00.000Z',
    totalMinor: 30000,
    currency: 'CZK',
    testMode: false,
    ready: true,
  }

  it('lists each with the amount, the method and the document, whatever day it was paid', async () => {
    open(() =>
      panelBooking(ID, {
        payments: [
          {
            id: 'c3000000-0000-4000-8000-000000000001',
            tender: 'cash',
            amountMinor: 30000,
            paidAt: '2026-10-20T10:00:00.000Z',
            documents: [receipt],
          },
        ],
      }),
    )
    const inside = await panel()

    expect(await inside.findByRole('heading', { name: 'Payments' })).toBeInTheDocument()
    expect(inside.getByText(/cash$/)).toBeInTheDocument()
    expect(inside.getByRole('button', { name: 'JIH-2026-000127' })).toBeInTheDocument()
  })

  it('has no block with no payment', async () => {
    open(() => panelBooking(ID))
    const inside = await panel()

    expect(await inside.findByText('Tomáš Dvořák')).toBeInTheDocument()
    expect(inside.queryByRole('heading', { name: 'Payments' })).not.toBeInTheDocument()
  })
})

describe('the booking panel', () => {
  freezeDate(NOW)
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('names the credit a customer holds on the customer line, and nothing at 0 (G-KC6)', async () => {
    const withCredit = panelBooking(ID)
    open(() => ({ ...withCredit, customer: { ...withCredit.customer, creditMinor: 24000 } }))
    const inPanel = await panel()

    expect(await inPanel.findByRole('link', { name: /Tomáš Dvořák/u })).toHaveTextContent(/credit CZK.240/u)
  })

  it('says nothing of credit on the customer line at 0', async () => {
    open(() => panelBooking(ID))
    const inPanel = await panel()

    expect(await inPanel.findByRole('link', { name: /Tomáš Dvořák/u })).not.toHaveTextContent(/credit/u)
  })

  it('shows the customer, the money, the actions and the history (G-R19)', async () => {
    open(() => panelBooking(ID))
    const inPanel = await panel()

    expect(await inPanel.findByText('Tomáš Dvořák')).toBeInTheDocument()
    expect(inPanel.getByRole('link', { name: /Tomáš Dvořák/ })).toHaveAttribute('href', `/customers/${CUSTOMER_ID}`)
    expect(inPanel.getByText('Unpaid')).toBeInTheDocument()
    expect(inPanel.getByText('Squash · Kurt 1 · 60 min')).toBeInTheDocument()
    expect(inPanel.getByText('Left to pay').parentElement).toHaveTextContent('CZK 370')
    expect(inPanel.getByText(/plus a debt of CZK 185/)).toBeInTheDocument()
    expect(inPanel.getByText('Created at the reception, unpaid')).toBeInTheDocument()
    expect(inPanel.getByRole('button', { name: 'Move' })).toBeEnabled()
    expect(inPanel.getByText('Only after the start of play').closest('[aria-disabled]')).toBeInTheDocument()
    expect(inPanel.getByRole('button', { name: /Cancel booking.*Less than 12 h ahead/ })).toBeInTheDocument()
  })

  it("names the order's other courts, and a name opens that court's panel (the calendar's params stay)", async () => {
    const siblingId = 'b0000000-0000-4000-8000-0000000000c2'
    server.use(
      meHandler(() => staffMe('reception')),
      ...calendarHandlers({ day: () => dayOf({ bookings: [tomas] }) }),
      http.get(`http://localhost/api/reception/bookings/${siblingId}`, () =>
        HttpResponse.json(
          panelBooking(siblingId, {
            resource: { id: court(2), name: 'Kurt 2', surface: null, surfaceName: null, indoor: true },
            siblings: [{ id: ID, resourceName: 'Kurt 1' }],
          }),
        ),
      ),
      ...panelHandlers({
        get: () =>
          panelBooking(ID, {
            siblings: [
              { id: siblingId, resourceName: 'Kurt 2' },
              { id: 'b0000000-0000-4000-8000-0000000000c3', resourceName: 'Kurt 3' },
            ],
          }),
      }),
    )
    renderWithProviders(
      <>
        <ReceptionCalendarView />
        <SearchProbe />
      </>,
      { route: `/calendar?view=day&booking=${ID}` },
    )
    const user = userEvent.setup()
    const inPanel = await panel()

    expect(await inPanel.findByText(/^With/)).toHaveTextContent('With Kurt 2, Kurt 3')
    await user.click(inPanel.getByRole('link', { name: 'Kurt 2' }))

    expect(screen.getByTestId('search')).toHaveTextContent(`?view=day&booking=${siblingId}`)
    const inSibling = await panel()
    expect(await inSibling.findByText('Squash · Kurt 2 · 60 min')).toBeInTheDocument()
    expect(inSibling.queryByRole('link', { name: 'Kurt 2' })).not.toBeInTheDocument()
    expect(inSibling.getByRole('link', { name: 'Kurt 1' })).toBeInTheDocument()
  })

  it('names no other court on a booking of one court', async () => {
    open(() => panelBooking(ID))
    const inPanel = await panel()

    await inPanel.findByText('Tomáš Dvořák')
    expect(inPanel.queryByText(/^With/)).not.toBeInTheDocument()
  })

  it('closes with its button and clears the URL', async () => {
    open(() => panelBooking(ID))
    const user = userEvent.setup()
    const inPanel = await panel()

    await user.click(await inPanel.findByRole('button', { name: 'Close the panel' }))

    expect(screen.getByTestId('search')).not.toHaveTextContent('booking=')
    expect(screen.queryByRole('complementary', { name: 'Booking' })).not.toBeInTheDocument()
  })

  it('stays until its exit has finished, already out of reach while it leaves', async () => {
    open(() => panelBooking(ID))
    const user = userEvent.setup()
    const inPanel = await panel()
    await user.click(await inPanel.findByRole('button', { name: 'Close the panel' }))

    const leaving = screen.getByLabelText('Booking')
    expect(leaving).toHaveAttribute('inert')
    await waitFor(() => {
      expect(leaving).not.toBeInTheDocument()
    })
  })

  it('shows another booking in the same panel, and only after the shown one has left', async () => {
    const other = block('Eva Malá', 2, 960, 1020)
    server.use(
      meHandler(() => staffMe('reception')),
      ...calendarHandlers({ day: () => dayOf({ bookings: [tomas, other] }) }),
      http.get(`${API_URL}/reception/bookings/:bookingId`, ({ params }) =>
        HttpResponse.json(
          params.bookingId === other.id
            ? panelBooking(other.id, { customer: { ...panelBooking(ID).customer, name: 'Eva Malá' } })
            : panelBooking(ID),
        ),
      ),
    )
    renderWithProviders(<ReceptionCalendarView />, { route: `/calendar?booking=${ID}` })
    const user = userEvent.setup()
    const inPanel = await panel()
    await inPanel.findByText('Tomáš Dvořák')
    const shell = screen.getByRole('complementary', { name: 'Booking' })

    await user.click(screen.getByRole('button', { name: /^Eva Malá,/ }))

    expect(inPanel.getByText('Tomáš Dvořák')).toBeInTheDocument()
    expect(await inPanel.findByRole('link', { name: /Eva Malá/ })).toBeInTheDocument()
    expect(inPanel.queryByText('Tomáš Dvořák')).not.toBeInTheDocument()
    expect(screen.getByRole('complementary', { name: 'Booking' })).toBe(shell)
  })

  it('offers nothing on a booking that is over, and shows its fee as debt', async () => {
    open(() =>
      panelBooking(ID, {
        status: 'cancelled',
        attention: null,
        lines: panelBooking(ID).lines.map((line) => ({
          ...line,
          kind: 'cancellation_fee' as const,
          amountMinor: 18500,
        })),
        payment: { state: 'unpaid', settledMinor: 0, outstandingMinor: 18500 },
        actions: {
          ...panelBooking(ID).actions,
          move: { allowed: false, reason: 'not_active' },
        },
        history: [
          {
            kind: 'status_changed',
            fromStatus: 'confirmed_unpaid',
            toStatus: 'cancelled',
            actorKind: 'staff',
            actorName: 'Petra K.',
            at: NOW,
            details: { feeMinor: 18500 },
          },
        ],
      }),
    )
    const inPanel = await panel()

    expect(await inPanel.findByText('Cancelled at the reception · fee CZK 185')).toBeInTheDocument()
    expect(inPanel.getByText('Cancellation fee')).toBeInTheDocument()
    expect(inPanel.getByText("The fee is a debt on the customer's card")).toBeInTheDocument()
    expect(inPanel.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument()
    expect(inPanel.queryByText('Cancel booking')).not.toBeInTheDocument()
  })

  it('names where a move came from and went to, newest first (G-R25)', async () => {
    const moved = (fromMinute: number, fromName: string, at: string) => ({
      kind: 'moved' as const,
      fromStatus: null,
      toStatus: null,
      actorKind: 'staff' as const,
      actorName: 'Petra K.',
      at,
      details: { fromResourceName: fromName, fromStartMinute: fromMinute, fromDate: '2026-10-30' },
    })
    open(() =>
      panelBooking(ID, { history: [moved(1020, 'Kurt 3', NOW), moved(540, 'Kurt 5', '2026-10-30T13:00:00.000Z')] }),
    )
    const inPanel = await panel()

    expect(await inPanel.findByText('Moved from Kurt 3 · 17:00 to Kurt 1 · 16:00')).toBeInTheDocument()
    expect(inPanel.getByText('Moved from Kurt 5 · 9:00 to Kurt 3 · 17:00')).toBeInTheDocument()
  })

  it('asks a closure-flagged booking to move or cancel free (G-R24), and cancels it with no strike', async () => {
    const flagged = panelBooking(ID, {
      attention: 'closure',
      flags: { closure: { closureId: 'c1', reasonKind: 'repair', reason: 'Údržba kurtu' }, outsideHours: false },
    })
    const booking = {
      ...flagged,
      actions: {
        ...flagged.actions,
        cancel: {
          ...flagged.actions.cancel,
          feeMinor: 0,
          debtMinor: 0,
          tierBeforeStartMinutes: null,
          free: 'closure' as const,
          strike: { ...strike, adds: false, strikesAfter: 0 },
        },
      },
    }
    const seen: Record<string, unknown[]> = {}
    open(() => booking, { seen, cancel: () => ({ ...booking, status: 'cancelled' }) })
    const user = userEvent.setup()
    const inPanel = await panel()

    expect(
      await inPanel.findByText(/The court is closed at that time: Údržba kurtu\. Move the booking/),
    ).toBeInTheDocument()
    await user.click(await action(/Cancel booking.*The court is closed · no fee/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel booking' }))

    expect(dialog.getByText(/It does not count as a strike/)).toBeInTheDocument()
    expect(dialog.queryByText(/^Strike/)).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Cancel booking' }))

    await waitFor(() => {
      expect(seen.cancel).toEqual([{ expectedFeeMinor: 0, expectedVersion: 3 }])
    })
  })

  it('offers "Take payment" while something is owed, opened on this booking (G-P3)', async () => {
    const seen = { previews: [], records: [], dueQueries: [] as string[] }
    server.use(...takePaymentHandlers({ due: () => deskDue([bookingItem]), seen }))
    open(() => panelBooking(ID))
    const inPanel = await panel()

    await userEvent.setup().click(await inPanel.findByRole('button', { name: 'Take payment' }))

    expect(await screen.findByRole('dialog', { name: 'Take payment' })).toBeInTheDocument()
    await waitFor(() => {
      expect(seen.dueQueries).toEqual([`?bookingId=${ID}`])
    })
  })

  it('offers no "Take payment" on a paid booking of a customer who owes nothing', async () => {
    open(() =>
      panelBooking(ID, { payment: { state: 'paid', settledMinor: 30000, outstandingMinor: 0 }, customerDebtMinor: 0 }),
    )
    const inPanel = await panel()

    expect(await inPanel.findByText('Tomáš Dvořák')).toBeInTheDocument()
    expect(inPanel.queryByRole('button', { name: 'Take payment' })).not.toBeInTheDocument()
  })

  it('names the debt on the button when this booking has nothing left to pay', async () => {
    open(() =>
      panelBooking(ID, {
        payment: { state: 'paid', settledMinor: 30000, outstandingMinor: 0 },
        customerDebtMinor: 36000,
        customerOtherDebtMinor: 36000,
      }),
    )
    const inPanel = await panel()

    expect(await inPanel.findByRole('button', { name: /^Pay the debt of CZK.360$/ })).toBeInTheDocument()
    expect(inPanel.queryByRole('button', { name: 'Take payment' })).not.toBeInTheDocument()
  })

  it('keeps "Take payment" when this booking owes, with other debt or without', async () => {
    open(() => panelBooking(ID, { customerDebtMinor: 55500, customerOtherDebtMinor: 18500 }))
    const inPanel = await panel()

    expect(await inPanel.findByRole('button', { name: 'Take payment' })).toBeInTheDocument()
    expect(inPanel.queryByRole('button', { name: /Pay the debt/ })).not.toBeInTheDocument()
  })

  it('names a refund this viewer may not make, and its dialog says why (G-P3)', async () => {
    const paid = panelBooking(ID, { payment: { state: 'paid', settledMinor: 30000, outstandingMinor: 0 } })
    open(() => ({
      ...paid,
      actions: { ...paid.actions, cancel: { ...paid.actions.cancel, feeMinor: 0, debtMinor: 0, refundMinor: 30000 } },
    }))
    const inPanel = await panel()

    expect(await inPanel.findByText(/returning CZK 300 needs the Refunds permission/)).toBeInTheDocument()
    await userEvent.setup().click(inPanel.getByRole('button', { name: /Cancel booking/ }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel booking' }))
    expect(dialog.getByText(/someone with the Refunds permission/)).toBeInTheDocument()
    expect(dialog.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument()
  })
})

describe('what the old system holds (G-M4)', () => {
  const importedLine = {
    kind: 'imported',
    label: null,
    amountMinor: 148000,
    quantity: 1,
    addOnId: null,
    startsAt: null,
  }
  const line = 'Paid in the old system for the order'
  const history = (paidInSourceMinor: number | null) =>
    panelBooking(ID, {
      origin: 'imported_history',
      status: 'completed',
      paidInSourceMinor,
      lines: [importedLine],
    } as Partial<ReceptionBookingDto>)

  it("names the order, because the sum is the whole order's, not this booking's", async () => {
    open(() => history(148000))

    const shown = await panel()
    expect((await shown.findByText(line)).nextElementSibling).toHaveTextContent(/CZK.1,480/u)
    expect(shown.getByText('Price from the previous system')).toBeInTheDocument()
  })

  it('reads in Czech', async () => {
    await act(() => getI18n().changeLanguage('cs'))
    open(() => history(148000))

    const shown = within(await screen.findByRole('complementary', { name: 'Rezervace' }))
    expect(await shown.findByText('Zaplaceno ve starém systému za objednávku')).toBeInTheDocument()
    await act(() => getI18n().changeLanguage('en'))
  })

  it('shows a payment and its refund as 0', async () => {
    open(() => history(0))

    expect((await (await panel()).findByText(line)).nextElementSibling).toHaveTextContent(/CZK.0/u)
  })

  it('has no line without a record in the source', async () => {
    open(() => history(null))

    const shown = await panel()
    await shown.findByText('Price from the previous system')
    expect(shown.queryByText(line)).not.toBeInTheDocument()
  })

  it('names an imported line on a future booking by what it is, without a label of its own', async () => {
    open(() => panelBooking(ID, { lines: [importedLine] } as Partial<ReceptionBookingDto>))

    expect(await (await panel()).findByText('Price from the previous system')).toBeInTheDocument()
  })
})

describe('below 1100 px', () => {
  freezeDate(NOW)

  it('opens as a right drawer (G-R9)', async () => {
    mockViewport('phone')
    open(() => panelBooking(ID))
    const inPanel = await panel()

    expect(await inPanel.findByText('Tomáš Dvořák')).toBeInTheDocument()
    expect(document.querySelector('.MuiDrawer-paper')).toContainElement(screen.getByRole('complementary'))
  })

  it('keeps a dialog open when the panel moves into its drawer and back', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    let wide = true
    const listeners = new Set<() => void>()
    const base = window.matchMedia.bind(window)
    vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => {
      const list = base(query)
      if (query.includes('prefers-reduced-motion')) return list
      return Object.defineProperties(list, {
        matches: { get: () => wide },
        addEventListener: { value: (_type: string, listener: () => void) => listeners.add(listener) },
        removeEventListener: { value: (_type: string, listener: () => void) => listeners.delete(listener) },
      })
    })
    const resize = (next: boolean) => {
      act(() => {
        wide = next
        listeners.forEach((listener) => {
          listener()
        })
      })
    }
    open(() => panelBooking(ID))
    const inPanel = await panel()

    await userEvent.setup().click(await inPanel.findByRole('button', { name: /Cancel booking/ }))
    expect(await screen.findByRole('dialog', { name: 'Cancel booking' })).toBeInTheDocument()

    resize(false)
    expect(await screen.findByRole('dialog', { name: 'Cancel booking' })).toBeInTheDocument()
    expect(document.querySelector('.MuiDrawer-paper')).toBeInTheDocument()

    resize(true)
    expect(await screen.findByRole('dialog', { name: 'Cancel booking' })).toBeInTheDocument()
    expect(document.querySelector('.MuiDrawer-paper')).not.toBeInTheDocument()
  })
})

describe('the money caption', () => {
  freezeDate(NOW)
  beforeEach(() => {
    mockViewport('desktop')
  })

  it("names only what is owed besides this booking, never this booking's own sum again", async () => {
    open(() => panelBooking(ID, { customerDebtMinor: 37000, customerOtherDebtMinor: 0 }))
    const inPanel = await panel()

    expect(await inPanel.findByText('Tomáš Dvořák')).toBeInTheDocument()
    expect(inPanel.queryByText(/plus a debt of/)).not.toBeInTheDocument()
  })

  it('names the rest when there is some', async () => {
    open(() => panelBooking(ID, { customerDebtMinor: 55500, customerOtherDebtMinor: 18500 }))
    const inPanel = await panel()

    expect(await inPanel.findByText(/plus a debt of CZK\s185 on the customer's card/)).toBeInTheDocument()
  })
})

describe('marking a no-show', () => {
  freezeDate(NOW)
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('shows the fee, the debt and the strike, then sends the shown fee and version', async () => {
    const seen: Record<string, unknown[]> = {}
    open(() => started(), { seen, noShow: () => ({ ...started(), status: 'no_show', version: 4 }) })
    const user = userEvent.setup()

    await user.click(await action(/Mark no-show.*Fee 100\s%.*CZK\s370 as a debt.*Strike 1 of 2/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Mark no-show' }))

    expect(dialog.getByText(/^No-show fee 100\s%$/)).toBeInTheDocument()
    expect(dialog.getByText("CZK 370 is recorded as the customer's debt.")).toBeInTheDocument()
    expect(dialog.getByText('Strike 1 of 2')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Mark no-show' }))

    await waitFor(() => {
      expect(seen['no-show']).toEqual([{ expectedFeeMinor: 37000, expectedVersion: 3 }])
    })
    await waitFor(
      () => {
        expect(screen.queryByRole('dialog', { name: 'Mark no-show' })).not.toBeInTheDocument()
      },
      { timeout: 3000 },
    )
    expect(await (await panel()).findByText('No-show')).toBeInTheDocument()
  })

  it('counts the strike even with no fee (G-R21)', async () => {
    const base = started()
    open(() => ({
      ...base,
      actions: { ...base.actions, noShow: startedNoShow({ feeValue: 0, feeMinor: 0, debtMinor: 0 }) },
    }))
    const user = userEvent.setup()

    await user.click(await action(/Mark no-show/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Mark no-show' }))

    expect(dialog.getByText('No no-show fee')).toBeInTheDocument()
    expect(dialog.getByText('The strike counts even without a fee')).toBeInTheDocument()
  })

  it('on BOOKING_CHANGED closes the dialog over a refreshed panel with a note; the next try sends the new version', async () => {
    const seen: Record<string, unknown[]> = {}
    let version = 3
    let answers = 0
    open(() => started({ version }), {
      seen,
      noShow: () => {
        answers += 1
        return answers === 1 ? failure(409, 'BOOKING_CHANGED', ['4']) : { ...started({ version }), status: 'no_show' }
      },
    })
    const user = userEvent.setup()

    await user.click(await action(/Mark no-show/))
    const dialog = await screen.findByRole('dialog', { name: 'Mark no-show' })
    version = 4
    await user.click(within(dialog).getByRole('button', { name: 'Mark no-show' }))

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Mark no-show' })).not.toBeInTheDocument()
    })
    expect(await (await panel()).findByText(/Someone else has just changed this booking/)).toBeInTheDocument()

    await user.click(await action(/Mark no-show/))
    const again = await screen.findByRole('dialog', { name: 'Mark no-show' })
    await user.click(within(again).getByRole('button', { name: 'Mark no-show' }))

    await waitFor(() => {
      expect(seen['no-show']).toEqual([
        { expectedFeeMinor: 37000, expectedVersion: 3 },
        { expectedFeeMinor: 37000, expectedVersion: 4 },
      ])
    })
  })
})

describe('cancelling at the desk', () => {
  freezeDate(NOW)
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('shows the tier fee, the debt and the strike', async () => {
    open(() => panelBooking(ID))
    const user = userEvent.setup()

    await user.click(await action(/Cancel booking/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel booking' }))

    expect(dialog.getByText('Less than 12 h ahead')).toBeInTheDocument()
    expect(dialog.getByText("CZK 185 is recorded as the customer's debt.")).toBeInTheDocument()
    expect(dialog.getByText('Strike 1 of 2')).toBeInTheDocument()
  })

  it('offers the waiver only when the api says the viewer may waive; waiving drops the fee and the strike', async () => {
    const base = panelBooking(ID)
    const waivable = { ...base, actions: { ...base.actions, cancel: { ...base.actions.cancel, waivable: true } } }
    const seen: Record<string, unknown[]> = {}
    open(() => waivable, { seen, cancel: () => ({ ...waivable, status: 'cancelled' }) })
    const user = userEvent.setup()

    await user.click(await action(/Cancel booking/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel booking' }))
    await user.click(dialog.getByRole('switch', { name: 'Waive the fee' }))

    expect(dialog.queryByText('Strike 1 of 2')).not.toBeInTheDocument()
    expect(dialog.queryByText(/recorded as the customer's debt/)).not.toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Cancel booking' }))

    await waitFor(() => {
      expect(seen.cancel).toEqual([{ expectedFeeMinor: 18500, expectedVersion: 3, waiveFee: true }])
    })
  })

  it('has no waiver without the permission', async () => {
    open(() => panelBooking(ID))
    const user = userEvent.setup()

    await user.click(await action(/Cancel booking/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel booking' }))

    expect(dialog.queryByRole('switch', { name: 'Waive the fee' })).not.toBeInTheDocument()
  })

  it('on FEE_CHANGED stays open with the new fee to confirm again (G-R23)', async () => {
    const seen: Record<string, unknown[]> = {}
    let fee = 18500
    let answers = 0
    const current = () => {
      const base = panelBooking(ID)
      return {
        ...base,
        actions: { ...base.actions, cancel: { ...base.actions.cancel, feeMinor: fee, debtMinor: fee } },
      }
    }
    open(current, {
      seen,
      cancel: () => {
        answers += 1
        if (answers > 1) return { ...current(), status: 'cancelled' }
        fee = 37000
        return failure(409, 'FEE_CHANGED', ['37000'])
      },
    })
    const user = userEvent.setup()

    await user.click(await action(/Cancel booking/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel booking' }))
    await user.click(dialog.getByRole('button', { name: 'Cancel booking' }))

    expect(await dialog.findByText(/The fee has changed to CZK 370 in the meantime/)).toBeInTheDocument()
    await waitFor(() => {
      expect(dialog.getByRole('button', { name: 'Cancel booking' })).toBeEnabled()
    })
    await user.click(dialog.getByRole('button', { name: 'Cancel booking' }))

    await waitFor(() => {
      expect(seen.cancel?.at(-1)).toEqual({ expectedFeeMinor: 37000, expectedVersion: 3 })
    })
  })

  it('on BOOKING_CHANGED closes the dialog and shows the note', async () => {
    open(() => panelBooking(ID), { cancel: () => failure(409, 'BOOKING_CHANGED', ['4']) })
    const user = userEvent.setup()

    await user.click(await action(/Cancel booking/))
    const dialog = await screen.findByRole('dialog', { name: 'Cancel booking' })
    await user.click(within(dialog).getByRole('button', { name: 'Cancel booking' }))

    expect(await (await panel()).findByText(/Someone else has just changed this booking/)).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Cancel booking' })).not.toBeInTheDocument()
    })
  })

  it('on REFUND_UNAVAILABLE locks the dialog with why', async () => {
    const base = panelBooking(ID, { payment: { state: 'paid', settledMinor: 30000, outstandingMinor: 0 } })
    const booking = {
      ...base,
      actions: {
        ...base.actions,
        cancel: { ...base.actions.cancel, feeMinor: 0, debtMinor: 0, refundMinor: 30000, refundAllowed: true },
      },
    }
    open(() => booking, { cancel: () => failure(409, 'REFUND_UNAVAILABLE') })
    const user = userEvent.setup()

    await user.click(await action(/Cancel booking/))
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel booking' }))
    Element.prototype.scrollIntoView = vi.fn()
    await user.click(dialog.getByRole('button', { name: /Reason/ }))
    await user.click(await screen.findByRole('option', { name: 'Customer request' }))
    await user.click(await dialog.findByRole('button', { name: 'Cancel booking' }))

    expect(await dialog.findByText(/CZK 300 would have to go back to the customer/)).toBeInTheDocument()
    expect(dialog.queryByRole('button', { name: 'Cancel booking' })).not.toBeInTheDocument()
  })
})
