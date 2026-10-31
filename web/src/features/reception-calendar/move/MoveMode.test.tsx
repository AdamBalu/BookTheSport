import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import { cardHandler, EVA_ID, evaCard } from 'src/test/mocks/customerCard.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { createHandler, newBookingHandlers } from 'src/test/mocks/receptionBooking.mock'
import { block, calendarHandlers, court, dayOf } from 'src/test/mocks/receptionCalendar.mock'
import { movePreview, panelBooking, panelHandlers } from 'src/test/mocks/receptionPanel.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { ReceptionCalendarView } from '../ReceptionCalendarView'

import type { ReceptionBookingDto } from 'src/api/model'

const NOW = '2026-10-30T14:40:00.000Z'
const tomas = block('Tomáš Dvořák', 1, 960, 1020)
const ID = tomas.id

const open = (
  extra: Partial<Parameters<typeof panelHandlers>[0]> = {},
  booking: () => ReceptionBookingDto = () => panelBooking(ID),
) => {
  let dayReads = 0
  server.use(
    meHandler(() => staffMe('reception')),
    ...calendarHandlers({
      day: () => {
        dayReads += 1
        return dayOf({ bookings: [tomas, block('Karel Svoboda', 2, 1140, 1200)] })
      },
    }),
    ...panelHandlers({ get: booking, preview: () => movePreview(), ...extra }),
  )
  renderWithProviders(<ReceptionCalendarView />, { route: `/calendar?booking=${ID}` })
  return { dayReads: () => dayReads }
}

const startMove = async (user: ReturnType<typeof userEvent.setup>) => {
  const panel = within(await screen.findByRole('complementary', { name: 'Booking' }))
  await user.click(await panel.findByRole('button', { name: 'Move' }))
  return panel
}

const pick18 = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(await screen.findByRole('button', { name: 'Move here: 18:00, Kurt 2' }))
  return within(await screen.findByRole('dialog', { name: 'Move the booking' }))
}

describe('move mode', () => {
  freezeDate(NOW)
  beforeEach(() => {
    mockViewport('desktop')
  })

  it('tints only where the booking fits and swaps the panel for "Pick a new time" (G-R20)', async () => {
    open()
    const user = userEvent.setup()
    const panel = await startMove(user)

    expect(panel.getByText('Pick a new time')).toBeInTheDocument()
    expect(panel.queryByText('History')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Tomáš Dvořák,/ })).toHaveClass('moving')
    expect(screen.getByRole('button', { name: 'Move here: 18:00, Kurt 2' })).toHaveClass('fit')
    // The hour before Karel's 19:00 fits from 18:00, not from 18:30; where it stands now is no target.
    expect(screen.queryByRole('button', { name: 'Move here: 18:30, Kurt 2' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Move here: 16:00, Kurt 1' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Free / })).not.toBeInTheDocument()
  })

  it('ends with "Cancel the move" and with Esc', async () => {
    open()
    const user = userEvent.setup()
    const panel = await startMove(user)

    await user.click(panel.getByRole('button', { name: 'Cancel the move' }))
    expect(panel.queryByText('Pick a new time')).not.toBeInTheDocument()

    await startMove(user)
    await user.keyboard('{Escape}')
    await waitFor(() => {
      expect(panel.queryByText('Pick a new time')).not.toBeInTheDocument()
    })
    expect(screen.getByRole('complementary', { name: 'Booking' })).toBeInTheDocument()
  })

  it('shows the difference before acting and sends the previewed price and the version', async () => {
    const seen: Record<string, unknown[]> = {}
    open({ seen, move: () => panelBooking(ID, { version: 4 }) })
    const user = userEvent.setup()
    await startMove(user)
    const dialog = await pick18(user)

    expect(dialog.getByText('+CZK 100 to pay')).toBeInTheDocument()
    expect(dialog.getByText('Original price').parentElement).toHaveTextContent('CZK 300')
    expect(seen['move-preview']?.[0]).toMatchObject({ resourceId: court(2), minutes: 60 })
    await user.click(dialog.getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(seen.move).toEqual([
        expect.objectContaining({ resourceId: court(2), expectedFingerprint: 'b'.repeat(64), expectedVersion: 3 }),
      ])
    })
    await waitFor(
      () => {
        expect(screen.queryByText('Pick a new time')).not.toBeInTheDocument()
      },
      { timeout: 3000 },
    )
  })

  it('says "same price", and refuses a cheaper move of a paid booking before it is confirmed', async () => {
    open({ preview: () => movePreview({ toTotalMinor: 30000, differenceMinor: 0 }) })
    const user = userEvent.setup()
    await startMove(user)
    const same = await pick18(user)
    expect(same.getByText('same price')).toBeInTheDocument()
    await user.click(same.getByRole('button', { name: 'Back' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Move the booking' })).not.toBeInTheDocument()
    })

    server.use(
      ...panelHandlers({
        get: () => panelBooking(ID),
        preview: () =>
          movePreview({ toTotalMinor: 20000, differenceMinor: -10000, refundMinor: 10000, refundAllowed: false }),
      }),
    )
    const refused = await pick18(user)
    expect(refused.getByText('−CZK 100')).toBeInTheDocument()
    expect(refused.getByText(/The difference of CZK 100 would have to go back/)).toBeInTheDocument()
    expect(refused.queryByRole('button', { name: 'Move' })).not.toBeInTheDocument()
  })

  it('on SLOT_TAKEN springs back, toasts, refetches the day and stays in move mode (Review Focus 4)', async () => {
    const view = open({ move: () => failure(409, 'SLOT_TAKEN') })
    const user = userEvent.setup()
    const panel = await startMove(user)
    const dialog = await pick18(user)
    const before = view.dayReads()

    await user.click(dialog.getByRole('button', { name: 'Move' }))

    expect(await screen.findByText(/Kurt 2 at 18:00/)).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Move the booking' })).not.toBeInTheDocument()
    })
    await waitFor(() => {
      expect(view.dayReads()).toBeGreaterThan(before)
    })
    expect(panel.getByText('Pick a new time')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Tomáš Dvořák,/ })).toHaveClass('moving')
  })

  it('on a taken target in the preview does not open the confirm', async () => {
    open({ preview: () => movePreview({ slotFree: false }) })
    const user = userEvent.setup()
    await startMove(user)

    await user.click(await screen.findByRole('button', { name: 'Move here: 18:00, Kurt 2' }))

    expect(await screen.findByText(/Kurt 2 at 18:00/)).toBeInTheDocument()
    expect(screen.queryByRole('dialog', { name: 'Move the booking' })).not.toBeInTheDocument()
  })

  it('on BOOKING_CHANGED leaves move mode over a refreshed panel with the note; the next try sends the new version (Review Focus 3)', async () => {
    const seen: Record<string, unknown[]> = {}
    let version = 3
    let answers = 0
    open(
      {
        seen,
        move: () => {
          answers += 1
          return answers === 1 ? failure(409, 'BOOKING_CHANGED', ['4']) : panelBooking(ID, { version })
        },
      },
      () => panelBooking(ID, { version }),
    )
    const user = userEvent.setup()
    const panel = await startMove(user)
    const dialog = await pick18(user)
    version = 4

    await user.click(dialog.getByRole('button', { name: 'Move' }))

    expect(await panel.findByText(/Someone else has just changed this booking/)).toBeInTheDocument()
    expect(panel.queryByText('Pick a new time')).not.toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Move the booking' })).not.toBeInTheDocument()
    })

    await waitFor(() => {
      expect(panel.getByRole('button', { name: 'Move' })).toBeEnabled()
    })
    await startMove(user)
    const again = await pick18(user)
    await user.click(again.getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      expect(seen.move?.at(-1)).toMatchObject({ expectedVersion: 4 })
    })
  })

  it('on PRICE_CHANGED asks again and shows the new price to confirm', async () => {
    let preview = movePreview()
    open({
      preview: () => preview,
      move: () => {
        preview = movePreview({ toTotalMinor: 45000, differenceMinor: 15000, fingerprint: 'c'.repeat(64) })
        return failure(409, 'PRICE_CHANGED', ['45000', 'c'.repeat(64)])
      },
    })
    const user = userEvent.setup()
    await startMove(user)
    const dialog = await pick18(user)

    await user.click(dialog.getByRole('button', { name: 'Move' }))

    expect(await dialog.findByText(/The price has changed to CZK 450/)).toBeInTheDocument()
    expect(await dialog.findByText('+CZK 150 to pay')).toBeInTheDocument()
  })
})

describe('a customer preselected from their card (G-R26)', () => {
  freezeDate(NOW)
  beforeEach(() => {
    mockViewport('desktop')
  })

  const openPicked = () => {
    server.use(
      meHandler(() => staffMe('reception')),
      ...newBookingHandlers({ quotes: [], creates: [] }),
      ...calendarHandlers(),
      cardHandler(() => evaCard()),
    )
    renderWithProviders(<ReceptionCalendarView />, {
      route: { pathname: '/calendar', state: { pickCustomerId: EVA_ID } },
    })
  }

  it('names them when a free slot opens the dialog with them picked, and after it is cancelled', async () => {
    openPicked()
    const user = userEvent.setup()

    const line = await screen.findByRole('status')
    await within(line).findByText('Pick a free time · Eva Svobodová')
    await user.click(await screen.findByRole('button', { name: 'Free 18:00, Kurt 2' }))

    const dialog = within(await screen.findByRole('dialog', { name: 'New booking' }))
    expect(await dialog.findByText('Eva Svobodová')).toBeInTheDocument()
    await user.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(screen.getByText('Pick a free time · Eva Svobodová')).toBeInTheDocument()
  })

  it('forgets them once a booking is created for them', async () => {
    server.use(createHandler({ quotes: [], creates: [] }))
    openPicked()
    const user = userEvent.setup()

    await screen.findByText('Pick a free time · Eva Svobodová')
    await user.click(await screen.findByRole('button', { name: 'Free 18:00, Kurt 2' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'New booking' }))
    const create = dialog.getByRole('button', { name: 'Create booking' })
    await waitFor(() => {
      expect(create).toBeEnabled()
    })
    await user.click(create)

    await screen.findByText(/^Booking created/, undefined, { timeout: 3_000 })
    await waitFor(() => {
      expect(screen.queryByText('Pick a free time · Eva Svobodová')).not.toBeInTheDocument()
    })
  })

  it('keeps them across days, and "Cancel" forgets them', async () => {
    openPicked()
    const user = userEvent.setup()

    await screen.findByText('Pick a free time · Eva Svobodová')
    await user.click(screen.getByRole('button', { name: 'Next day' }))
    expect(await screen.findByText('Pick a free time · Eva Svobodová')).toBeInTheDocument()

    await user.click(within(screen.getByRole('status')).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => {
      expect(screen.queryByText('Pick a free time · Eva Svobodová')).not.toBeInTheDocument()
    })
  })
})
