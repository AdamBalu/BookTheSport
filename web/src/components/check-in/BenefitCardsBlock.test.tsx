import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { freezeDate } from 'src/test/clock'
import {
  BOOKING_ID,
  checkedInView,
  checkInHandler,
  checkInView,
  lookupHandler,
  SIBLING_ID,
  undoHandler,
} from 'src/test/mocks/checkIn.mock'
import {
  addEntry,
  cardsEntry,
  MULTISPORT_ID,
  offer,
  pendingView,
  siblingOffered,
  STUDENT_ID,
  unpaidReason,
} from 'src/test/mocks/checkInCards.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CheckInDialog } from './CheckInDialog'

import type { CheckInDto, CheckInViewDto } from 'src/api/model'

const NOW = '2026-10-31T16:50:00.000Z'
const money = (amount: number) => new RegExp(`CZK\\s${String(amount)}$`)

const open = (view: CheckInViewDto) => {
  server.use(lookupHandler(() => view))
  renderWithProviders(<CheckInDialog bookingId={BOOKING_ID} onClose={vi.fn()} />)
}

describe('benefit cards at the desk', () => {
  freezeDate(NOW)

  beforeEach(() => {
    mockViewport('desktop')
    server.use(meHandler(() => staffMe('reception')))
  })

  it('starts at the declared cards, says what is left, and sends what was used with "Odbavit"', async () => {
    const seen: CheckInDto[] = []
    server.use(checkInHandler(() => checkedInView(), seen))
    open(pendingView())
    const user = userEvent.setup()

    expect(await screen.findByText('Verify 2× MultiSport')).toBeVisible()
    expect(screen.getByText('Cards and identity documents')).toBeVisible()
    expect(screen.getByText('Cards used: 2 of 2')).toBeVisible()
    expect(screen.getByRole('button', { name: 'More cards' })).toBeDisabled()
    expect(screen.getByText('Left to pay').nextSibling).toHaveTextContent(money(0))

    await user.click(screen.getByRole('button', { name: 'Fewer cards' }))
    expect(screen.getByText('Cards used: 1 of 2')).toBeVisible()
    expect(await screen.findByText(money(225))).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Check in' }))
    await vi.waitFor(() => {
      expect(seen[0]?.benefitCards).toEqual([{ bookingId: BOOKING_ID, providerId: MULTISPORT_ID, cardsUsed: 1 }])
    })
  })

  it('at 0 says the full price applies and still sends the 0', async () => {
    const seen: CheckInDto[] = []
    server.use(checkInHandler(() => checkedInView(), seen))
    open(pendingView())
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Fewer cards' }))
    await user.click(screen.getByRole('button', { name: 'Fewer cards' }))
    expect(screen.getByText('Without a card, the full price applies')).toBeVisible()
    expect(screen.getByRole('button', { name: 'Fewer cards' })).toBeDisabled()
    await user.click(screen.getByRole('button', { name: 'Check in' }))
    await vi.waitFor(() => {
      expect(seen[0]?.benefitCards?.[0]?.cardsUsed).toBe(0)
    })
  })

  it('above the declared cards says what the booking has', async () => {
    open(pendingView({ benefitCards: [cardsEntry({ cardsDeclared: 1 })] }))
    const user = userEvent.setup()
    expect(await screen.findByText('Verify 1× MultiSport')).toBeVisible()
    expect(screen.queryByText('The booking has 1 card')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'More cards' }))
    expect(screen.getByText('Cards used: 2')).toBeVisible()
    expect(screen.getByText('The booking has 1 card')).toBeVisible()
  })

  it('sends no cards at all when none are in play', async () => {
    const seen: CheckInDto[] = []
    server.use(checkInHandler(() => checkedInView(), seen))
    open(checkInView({ via: 'manual' }))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Check in' }))
    await vi.waitFor(() => {
      expect(seen).toHaveLength(1)
    })
    expect(seen[0]).not.toHaveProperty('benefitCards')
  })

  it('shows what was used after "Odbavit" and is back at the declared cards after the undo', async () => {
    const used = checkedInView({
      reasons: [unpaidReason(22500)],
      benefitCards: [cardsEntry({ cardsUsed: 1, outstandingMinor: 22500 })],
    })
    server.use(
      checkInHandler(() => used),
      undoHandler(() => pendingView({ version: 6 })),
    )
    open(pendingView())
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Fewer cards' }))
    await user.click(screen.getByRole('button', { name: 'Check in' }))

    expect(await screen.findByText(/^Used 1 of 2 cards · left to pay CZK\s225$/)).toBeVisible()
    expect(screen.queryByText(/^Unpaid/)).not.toBeInTheDocument()
    expect(screen.queryByText('Check')).not.toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Undo check-in' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Undo check-in?' }))
    await user.click(dialog.getByRole('button', { name: 'Undo check-in' }))
    expect(await screen.findByText('Cards used: 2 of 2')).toBeVisible()
  })

  it('gives each ticked court a stepper with its own remainder; an unticked one leaves', async () => {
    const seen: CheckInDto[] = []
    server.use(checkInHandler(() => checkedInView(), seen))
    open(
      pendingView({
        siblings: [siblingOffered],
        benefitCards: [cardsEntry(), cardsEntry({ bookingId: SIBLING_ID, resourceName: 'Kurt 2' })],
      }),
    )
    const user = userEvent.setup()
    expect(await screen.findByText('Verify 4× MultiSport')).toBeVisible()
    expect(screen.getByRole('group', { name: 'Cards used, Kurt 1' })).toBeVisible()
    await user.click(
      within(screen.getByRole('group', { name: 'Cards used, Kurt 2' })).getByRole('button', { name: 'Fewer cards' }),
    )
    await user.click(screen.getByRole('button', { name: 'Check in' }))
    await vi.waitFor(() => {
      expect(seen[0]?.benefitCards).toEqual([
        { bookingId: BOOKING_ID, providerId: MULTISPORT_ID, cardsUsed: 2 },
        { bookingId: SIBLING_ID, providerId: MULTISPORT_ID, cardsUsed: 1 },
      ])
    })
  })

  it('takes an unticked court out of the block and the request', async () => {
    const seen: CheckInDto[] = []
    server.use(checkInHandler(() => checkedInView(), seen))
    open(
      pendingView({
        siblings: [siblingOffered],
        benefitCards: [cardsEntry(), cardsEntry({ bookingId: SIBLING_ID, resourceName: 'Kurt 2' })],
      }),
    )
    const user = userEvent.setup()
    await user.click(await screen.findByRole('checkbox', { name: 'Also check in Kurt 2' }))
    expect(screen.getByText('Verify 2× MultiSport')).toBeVisible()
    expect(screen.queryByRole('group', { name: 'Cards used, Kurt 2' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Check in' }))
    await vi.waitFor(() => {
      expect(seen[0]?.benefitCards).toEqual([{ bookingId: BOOKING_ID, providerId: MULTISPORT_ID, cardsUsed: 2 }])
    })
  })

  it('lets a court without cards keep its unpaid row and add one', async () => {
    open(
      pendingView({
        siblings: [siblingOffered],
        benefitCards: [cardsEntry(), addEntry({ bookingId: SIBLING_ID, resourceName: 'Kurt 2' })],
      }),
    )
    const user = userEvent.setup()
    expect(await screen.findByText(/^Unpaid CZK\s450 · Kurt 2$/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add a card · Kurt 2' }))
    expect(screen.queryByText(/^Unpaid CZK\s450 · Kurt 2$/)).not.toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Cards used, Kurt 2' })).toBeVisible()
  })

  it('adds a card from one provider, replacing the unpaid row, and − back to 0 takes it away', async () => {
    const seen: CheckInDto[] = []
    server.use(checkInHandler(() => checkedInView(), seen))
    open(checkInView({ reasons: [unpaidReason()], benefitCards: [addEntry()] }))
    const user = userEvent.setup()
    expect(await screen.findByText(/^Unpaid CZK\s450/)).toBeVisible()

    await user.click(screen.getByRole('button', { name: 'Add a card' }))
    expect(screen.getByText('Verify MultiSport')).toBeVisible()
    expect(screen.getByText('Cards used: 1')).toBeVisible()
    expect(screen.queryByText(/^Unpaid/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Fewer cards' }))
    expect(screen.getByRole('button', { name: 'Add a card' })).toBeVisible()
    expect(screen.getByText(/^Unpaid CZK\s450/)).toBeVisible()
    await user.click(screen.getByRole('button', { name: 'Add a card' }))
    await user.click(screen.getByRole('button', { name: 'Check in' }))
    await vi.waitFor(() => {
      expect(seen[0]?.benefitCards).toEqual([{ bookingId: BOOKING_ID, providerId: MULTISPORT_ID, cardsUsed: 1 }])
    })
  })

  it('with several providers asks for the card first, then shows the stepper', async () => {
    const seen: CheckInDto[] = []
    server.use(checkInHandler(() => checkedInView(), seen))
    const student = offer({ providerId: STUDENT_ID, providerName: 'Student passes', minutesPerCard: 60, maxCards: 1 })
    open(checkInView({ reasons: [unpaidReason()], benefitCards: [addEntry({ offers: [offer(), student] })] }))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add a card' }))
    expect(screen.getByText(/^Unpaid CZK\s450/)).toBeVisible()
    expect(screen.queryByRole('group', { name: 'Cards used, Kurt 1' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: /Card/ }))
    await user.click(await screen.findByRole('option', { name: /Student passes/ }))
    expect(await screen.findByText('Cards used: 1')).toBeVisible()
    expect(screen.queryByText(/^Unpaid/)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Check in' }))
    await vi.waitFor(() => {
      expect(seen[0]?.benefitCards).toEqual([{ bookingId: BOOKING_ID, providerId: STUDENT_ID, cardsUsed: 1 }])
    })
  })

  it('surfaces a refused card as a toast and reads the booking again', async () => {
    server.use(checkInHandler(() => failure(409, 'BENEFIT_NOT_APPLICABLE')))
    open(checkInView({ reasons: [unpaidReason()], benefitCards: [addEntry()] }))
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add a card' }))
    await user.click(screen.getByRole('button', { name: 'Check in' }))
    expect(
      await screen.findByText('Something on this booking is already paid, so a card cannot be added.'),
    ).toBeVisible()
  })
})
