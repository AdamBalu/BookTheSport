import { http, HttpResponse } from 'msw'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { BOOKING_ID, checkInView, type LookupBody, lookupHandler } from 'src/test/mocks/checkIn.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { block, calendarHandlers, dayOf } from 'src/test/mocks/receptionCalendar.mock'
import { panelBooking, panelHandlers } from 'src/test/mocks/receptionPanel.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { BookingHoverCard } from '../hover/BookingHoverCard'
import { ReceptionCalendarView } from '../ReceptionCalendarView'
import { CalendarCheckInDialog } from './CalendarCheckInDialog'
import { useCheckInDialogStore } from './checkInDialog.store'

import type { BookingHoverDto } from 'src/api/model'

const NOW = '2026-10-30T14:40:00.000Z'
const tomas = block('Tomáš Dvořák', 1, 960, 1020)

const openPanel = (extra: Parameters<typeof panelBooking>[1]) => {
  server.use(
    ...calendarHandlers({ day: () => dayOf({ bookings: [tomas] }) }),
    ...panelHandlers({ get: () => panelBooking(tomas.id, extra) }),
  )
  return renderWithProviders(<ReceptionCalendarView />, { route: `/calendar?booking=${tomas.id}` })
}

const actionsOf = (extra: object) => ({ ...panelBooking(tomas.id).actions, ...extra })

const renderHover = (checkIn: BookingHoverDto['checkIn']) => {
  const summary = {
    bookingId: BOOKING_ID,
    customer: { id: 'c1', name: 'Eva Svobodová', phoneE164: '+420605987654', hasAccount: false },
    groups: [],
    booking: { startMinute: 1080, endMinute: 1140, resourceName: 'Kurt 2', activityName: 'Squash' },
    status: 'confirmed_paid',
    holdExpiresAt: null,
    payment: { state: 'paid', settledMinor: 0, paidMinor: 0, outstandingMinor: 0 },
    benefit: null,
    debtMinor: 0,
    standing: null,
    notes: [],
    noteCount: 0,
    checkIn,
  }
  server.use(
    http.get('http://localhost/api/reception/bookings/:id/summary', () => HttpResponse.json(summary)),
    lookupHandler(() => checkInView({ via: 'manual' })),
  )
  const onDismiss = vi.fn()
  renderWithProviders(
    <>
      <BookingHoverCard
        booking={{ ...tomas, id: BOOKING_ID }}
        resourceName="Kurt 1"
        anchor={document.body}
        flag={null}
        onOpen={vi.fn()}
        onEnter={vi.fn()}
        onLeave={vi.fn()}
        onDismiss={onDismiss}
      />
      <CalendarCheckInDialog />
    </>,
  )
  return onDismiss
}

describe('check-in from the calendar', () => {
  freezeDate(NOW)

  beforeEach(() => {
    mockViewport('desktop')
    server.use(meHandler(() => staffMe('reception')))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    useCheckInDialogStore.getState().close()
  })

  it('opens the dialog from the panel, reading the booking fresh, with "Check-in" the filled action', async () => {
    const lookups: LookupBody[] = []
    server.use(lookupHandler(() => checkInView({ via: 'manual' }), lookups))
    const user = userEvent.setup()
    openPanel({ actions: actionsOf({ checkIn: { allowed: true, reason: null } }) })
    await user.click(await screen.findByRole('button', { name: 'Check-in' }))
    const dialog = await screen.findByRole('dialog', { name: 'Check-in' })
    expect(await within(dialog).findByText('No code')).toBeVisible()
    expect(lookups).toEqual([{ bookingId: tomas.id }])
  })

  it('locks "Check-in" before the window opens, saying when', async () => {
    openPanel({
      startsAt: '2026-10-31T17:00:00.000Z',
      actions: actionsOf({ checkIn: { allowed: false, reason: 'too_early' } }),
    })
    expect(await screen.findByRole('button', { name: 'Check-in' })).toBeDisabled()
    expect(screen.getByText(/^Check-in opens on .* at 17:00$/)).toBeVisible()
  })

  it('hides "Check-in" where it cannot happen', async () => {
    openPanel({ actions: actionsOf({ checkIn: { allowed: false, reason: 'off' } }) })
    expect(await screen.findByRole('button', { name: 'Move' })).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Check-in' })).not.toBeInTheDocument()
  })

  it('offers the undo in the list on a checked-in booking and says the no-show waits for it', async () => {
    openPanel({
      status: 'checked_in',
      actions: actionsOf({
        move: { allowed: false, reason: 'not_active' },
        checkIn: { allowed: false, reason: 'already_checked_in' },
        undoCheckIn: { allowed: true },
        noShow: { ...panelBooking(tomas.id).actions.noShow, reason: 'not_active' },
      }),
      history: [
        {
          kind: 'status_changed',
          fromStatus: 'confirmed_paid',
          toStatus: 'checked_in',
          actorKind: 'staff',
          actorName: 'Petra Kovářová',
          at: '2026-10-30T14:27:00.000Z',
          details: { method: 'desk_manual' },
        },
      ],
    })
    expect(await screen.findByRole('button', { name: /Undo check-in.*Checked in 15:27 · Petra/ })).toBeVisible()
    expect(screen.getByText('Undo the check-in first')).toBeVisible()
    expect(screen.getByText('Check-in · no code')).toBeVisible()
  })

  it('keeps the no-show possible on a booking that closed by itself, and writes its history', async () => {
    openPanel({
      status: 'completed',
      actions: actionsOf({
        move: { allowed: false, reason: 'not_active' },
        cancel: { ...panelBooking(tomas.id).actions.cancel, allowed: false, reason: 'not_active' },
        noShow: { ...panelBooking(tomas.id).actions.noShow, allowed: true, reason: null },
      }),
      history: [
        {
          kind: 'status_changed',
          fromStatus: 'confirmed_paid',
          toStatus: 'completed',
          actorKind: 'system',
          actorName: null,
          at: '2026-10-30T14:27:00.000Z',
          details: { reason: 'ended' },
        },
        {
          kind: 'status_changed',
          fromStatus: 'checked_in',
          toStatus: 'confirmed_paid',
          actorKind: 'staff',
          actorName: 'Petra Kovářová',
          at: '2026-10-30T14:20:00.000Z',
          details: { reason: 'check_in_undone' },
        },
        {
          kind: 'status_changed',
          fromStatus: 'confirmed_paid',
          toStatus: 'checked_in',
          actorKind: 'customer',
          actorName: null,
          at: '2026-10-30T14:10:00.000Z',
          details: { method: 'self_service' },
        },
      ],
    })
    expect(await screen.findByRole('button', { name: /no-show/i })).toBeVisible()
    expect(screen.getByText('Check-in undone')).toBeVisible()
    expect(screen.getByText('Self check-in')).toBeVisible()
    expect(screen.getByText(/^Entrance tablet · /)).toBeVisible()
  })

  it('has "Check-in" on the hover card when it is allowed, and the dialog outlives the card', async () => {
    const onDismiss = renderHover({ allowed: true })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Check-in' }))
    expect(onDismiss).toHaveBeenCalled()
    expect(await screen.findByRole('dialog', { name: 'Check-in' })).toBeVisible()
  })

  it('has no "Check-in" on the hover card otherwise', async () => {
    renderHover({ allowed: false })
    expect(await screen.findByText('Eva Svobodová')).toBeVisible()
    expect(screen.queryByRole('button', { name: 'Check-in' })).not.toBeInTheDocument()
  })
})
