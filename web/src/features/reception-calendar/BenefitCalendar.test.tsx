import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'

import { freezeDate } from 'src/test/clock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { block, calendarHandlers, dayOf, hoverSummary } from 'src/test/mocks/receptionCalendar.mock'
import { panelBooking, panelHandlers } from 'src/test/mocks/receptionPanel.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { BookingHoverCard } from './hover/BookingHoverCard'
import { ReceptionCalendarView } from './ReceptionCalendarView'

import type { BookingHoverDto, ReceptionBookingDto } from 'src/api/model'

const NOW = '2026-10-30T14:40:00.000Z'
const benefit = {
  providerName: 'MultiSport',
  cardsDeclared: 1,
  cardsUsed: null,
  coveredMinor: 18500,
  remainderMinor: 18500,
}

const openPanel = (extra: Partial<ReceptionBookingDto>) => {
  const tomas = block('Tomáš Dvořák', 1, 960, 1020)
  server.use(
    ...calendarHandlers({ day: () => dayOf({ bookings: [tomas] }) }),
    ...panelHandlers({ get: () => panelBooking(tomas.id, extra) }),
  )
  renderWithProviders(<ReceptionCalendarView />, { route: `/calendar?booking=${tomas.id}` })
}

const hover = async (summary: Partial<BookingHoverDto>) => {
  server.use(
    http.get('http://localhost/api/reception/bookings/:id/summary', () => HttpResponse.json(hoverSummary(summary))),
  )
  renderWithProviders(
    <BookingHoverCard
      booking={block('Tomáš Dvořák', 1, 960, 1020)}
      resourceName="Kurt 1"
      anchor={document.body}
      flag={null}
      onOpen={vi.fn()}
      onEnter={vi.fn()}
      onLeave={vi.fn()}
      onDismiss={vi.fn()}
    />,
  )
  const card = within(await screen.findByRole('dialog', { name: 'Booking details' }))
  await card.findByText('Left to pay')
  return card
}

const rowValue = (card: Awaited<ReturnType<typeof hover>>, label: string) => card.getByText(label).nextSibling

describe('benefit cards in the calendar', () => {
  freezeDate(NOW)

  beforeEach(() => {
    mockViewport('desktop')
    server.use(meHandler(() => staffMe('reception')))
  })

  it('marks a waiting block with the provider, and keeps a past one unfaded', async () => {
    const past = block('Jana Nováková', 1, 480, 540, { attention: 'verify_benefit', benefitMark: 'MS' })
    const ended = block('Eva Horáková', 2, 480, 540)
    const flagged = block('Radek Beneš', 3, 480, 540, { attention: 'closure', benefitMark: 'FB' })
    server.use(...calendarHandlers({ day: () => dayOf({ bookings: [past, ended, flagged] }) }))
    renderWithProviders(<ReceptionCalendarView />)

    const waiting = await screen.findByRole('button', { name: /Jana Nováková/ })
    expect(waiting).toHaveClass('benefit')
    expect(waiting).not.toHaveClass('past')
    expect(within(waiting).getByText('MS')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Eva Horáková/ })).toHaveClass('past')

    const closed = screen.getByRole('button', { name: /Radek Beneš/ })
    expect(closed).toHaveClass('flag')
    expect(closed).not.toHaveClass('past')
    expect(within(closed).getByText('FB')).toBeInTheDocument()
    expect(screen.getByText('Cards to verify')).toBeVisible()
  })

  it('hovers a waiting booking with the remainder at the declared cards', async () => {
    const card = await hover({
      status: 'confirmed_unpaid',
      benefit,
      payment: {
        state: 'unpaid',
        totalMinor: 37000,
        settledMinor: 0,
        paidMinor: 0,
        outstandingMinor: 37000,
        payLater: true,
      },
    })
    expect(rowValue(card, 'MultiSport')).toHaveTextContent('1 card to verify')
    expect(rowValue(card, 'Paid')).toHaveTextContent(/CZK\s0$/)
    expect(rowValue(card, 'Left to pay')).toHaveTextContent(/CZK\s185$/)
  })

  it('hovers a checked-in booking with what was covered and only what was paid', async () => {
    const card = await hover({
      status: 'checked_in',
      benefit: { ...benefit, cardsDeclared: 2, cardsUsed: 1 },
      payment: {
        state: 'partly_paid',
        totalMinor: 37000,
        settledMinor: 18500,
        paidMinor: 0,
        outstandingMinor: 18500,
        payLater: true,
      },
    })
    expect(rowValue(card, 'MultiSport')).toHaveTextContent(/used 1 of 2 · CZK\s185$/)
    expect(rowValue(card, 'Paid')).toHaveTextContent(/CZK\s0$/)
    expect(rowValue(card, 'Left to pay')).toHaveTextContent(/CZK\s185$/)
  })

  it('shows the waiting cards in the panel with its badge, and the remainder as what is left', async () => {
    openPanel({ benefit })
    expect(await screen.findByText('MultiSport · 1 card to verify')).toBeVisible()
    expect(screen.getByText('Cards to verify', { selector: 'span' })).toBeVisible()
    expect(screen.getByText(/^−CZK\s185$/)).toBeVisible()
    expect(screen.getByText('Left to pay').nextSibling).toHaveTextContent(/CZK\s185$/)
  })

  it('gives a no-show only the provider and the count, never a covered amount', async () => {
    openPanel({ status: 'no_show', benefit: { ...benefit, cardsDeclared: 2 } })
    expect(await screen.findByText('MultiSport · 2 cards not verified')).toBeVisible()
    expect(screen.queryByText(/^−/)).not.toBeInTheDocument()
  })

  it('reads the history of the cards', async () => {
    const row = (entry: object) => ({
      at: '2026-10-30T10:00:00.000Z',
      actorKind: 'staff',
      actorName: 'Petra K.',
      fromStatus: null,
      toStatus: null,
      kind: 'status_changed',
      details: {},
      ...entry,
    })
    openPanel({
      benefit: { ...benefit, cardsDeclared: 2 },
      status: 'no_show',
      history: [
        row({ kind: 'status_changed', toStatus: 'no_show', at: '2026-10-30T14:00:00.000Z' }),
        row({
          kind: 'moved',
          at: '2026-10-30T13:00:00.000Z',
          details: { benefit: { providerName: 'MultiSport', fromCards: 3, toCards: 2, minutes: 60 } },
        }),
        row({
          kind: 'status_changed',
          at: '2026-10-30T12:00:00.000Z',
          details: { reason: 'check_in_undone', benefit: { providerName: 'MultiSport', cardsUsed: null } },
        }),
        row({
          kind: 'status_changed',
          toStatus: 'checked_in',
          at: '2026-10-30T11:00:00.000Z',
          details: { method: 'desk_scan', benefit: { providerName: 'MultiSport', cardsDeclared: 2, cardsUsed: 1 } },
        }),
        row({
          kind: 'status_changed',
          toStatus: 'checked_in',
          at: '2026-10-30T10:30:00.000Z',
          details: { method: 'desk_manual', benefit: { providerName: 'MultiSport', cardsDeclared: 0, cardsUsed: 1 } },
        }),
        row({
          kind: 'status_changed',
          fromStatus: 'held',
          toStatus: 'confirmed_unpaid',
          at: '2026-10-30T10:00:00.000Z',
          actorKind: 'customer',
          details: { benefit: { providerName: 'MultiSport', cardsDeclared: 2 } },
        }),
      ],
    } as Partial<ReceptionBookingDto>)
    expect(await screen.findByText('No-show · 2× MultiSport not verified')).toBeVisible()
    expect(screen.getByText('Moved to 60 min · 2 cards instead of 3')).toBeVisible()
    expect(screen.getByText('Check-in undone · the cards will be verified again')).toBeVisible()
    expect(screen.getByText('Used 1 of 2 MultiSport cards')).toBeVisible()
    expect(screen.getByText('Check-in · QR code')).toBeVisible()
    expect(screen.getByText('Card added at the desk · used 1 MultiSport')).toBeVisible()
    expect(screen.getByText('Confirmed · 2× MultiSport')).toBeVisible()
  })
})
