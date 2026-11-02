import { Route, Routes } from 'react-router'
import { cleanup, screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { BOOKING_CONFIRMED_ROUTE } from 'src/app/routes'
import {
  calendarHandler,
  confirmedOrder,
  KURT_2_ID,
  KURT_3_ID,
  myOrderHandler,
  ORDER_ID,
} from 'src/test/mocks/checkout.mock'
import { customerMe, customerProfile, meHandler } from 'src/test/mocks/me.mock'
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { confirmedPath } from './checkout.selection'
import { ConfirmedView } from './ConfirmedView'

import type { MyOrderDto } from 'src/api/model'

const renderConfirmed = (order: MyOrderDto | Response = confirmedOrder(37000)) => {
  const downloads: string[] = []
  server.use(myOrderHandler(order), calendarHandler(downloads))
  const user = userEvent.setup()
  renderWithProviders(
    <Routes>
      <Route path={BOOKING_CONFIRMED_ROUTE} element={<ConfirmedView />} />
    </Routes>,
    { route: confirmedPath(ORDER_ID) },
  )
  return { user, downloads }
}

describe('ConfirmedView', () => {
  it('shows the check-in code, the booking and the payment at the desk', async () => {
    renderConfirmed()

    expect(await screen.findByRole('heading', { name: 'Booked' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Code for the reception' })).toBeInTheDocument()
    expect(screen.getByText('Show this code at the reception')).toBeInTheDocument()
    expect(screen.getByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(screen.getByText('Mon 02/11 · 18:00–19:00')).toBeInTheDocument()
    expect(screen.getByText(/^At the reception · CZK\s370$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'My bookings' })).toHaveAttribute('href', '/bookings')
  })

  describe('the confirmation e-mail line', () => {
    const LINE = "We're sending the confirmation to test-customer@example.com."
    const withProfile = (email: string | null) => {
      server.use(meHandler(() => ({ ...customerMe, profile: { ...customerProfile, email } })))
    }

    it('promises the e-mail when its row was written and the profile has an address', async () => {
      withProfile('test-customer@example.com')
      renderConfirmed()

      expect(await screen.findByText(LINE)).toBeInTheDocument()
    })

    it('stays out when no e-mail row was written', async () => {
      withProfile('test-customer@example.com')
      renderConfirmed({ ...confirmedOrder(37000), emailQueued: false })

      await screen.findByRole('heading', { name: 'Booked' })
      expect(screen.queryByText(LINE)).not.toBeInTheDocument()
    })

    it('stays out when the profile has no address', async () => {
      withProfile(null)
      renderConfirmed()

      await screen.findByRole('heading', { name: 'Booked' })
      expect(screen.queryByText(/sending the confirmation/)).not.toBeInTheDocument()
    })
  })

  describe('the moment', () => {
    const NOW = () => new Date().toISOString()
    const renderArrival = (confirmedAt?: string, order: MyOrderDto = confirmedOrder(37000)) => {
      server.use(myOrderHandler(order))
      return renderWithProviders(
        <Routes>
          <Route path={BOOKING_CONFIRMED_ROUTE} element={<ConfirmedView />} />
        </Routes>,
        { route: { pathname: confirmedPath(ORDER_ID), state: confirmedAt ? { confirmedAt } : null } },
      )
    }
    const moment = async () => {
      await screen.findByRole('heading', { name: 'Booked' })
      return screen.getByTestId('order-mark').dataset.moment
    }

    beforeEach(() => {
      window.sessionStorage.clear()
    })

    it('plays for an order just confirmed, with the code and the way on there at once', async () => {
      renderArrival(NOW())

      expect(await moment()).toBe('play')
      expect(screen.getByRole('img', { name: 'Code for the reception' })).toBeVisible()
      expect(screen.getByRole('link', { name: 'My bookings' })).toBeVisible()
    })

    it('does not replay: back on the page it is the finished mark', async () => {
      const confirmedAt = NOW()
      renderArrival(confirmedAt)
      expect(await moment()).toBe('play')
      cleanup()
      renderArrival(confirmedAt)

      expect(await moment()).toBe('still')
    })

    it('stays still when the confirmation is old', async () => {
      renderArrival('2026-01-01T10:00:00.000Z')

      expect(await moment()).toBe('still')
    })

    it('stays still on an address opened with no confirmation behind it', async () => {
      renderArrival()

      expect(await moment()).toBe('still')
    })

    it('stays still under reduced motion', async () => {
      mockViewport('phone', { reducedMotion: true })
      renderArrival(NOW())

      expect(await moment()).toBe('still')
    })

    it.each(['held', 'cancelled', 'expired'] as const)('celebrates no %s order', async (status) => {
      const order = confirmedOrder(37000)
      renderArrival(NOW(), { ...order, bookings: order.bookings.map((booking) => ({ ...booking, status })) })

      expect(await moment()).toBe('still')
    })
  })

  it('shows one code per court of an order of several courts', async () => {
    renderConfirmed(confirmedOrder(80000, [KURT_2_ID, KURT_3_ID]))

    expect(await screen.findByText('Squash · 2 courts')).toBeInTheDocument()
    expect(screen.getAllByRole('img', { name: 'Code for the reception' })).toHaveLength(2)
    expect(screen.getByRole('heading', { name: 'Kurt 2' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Kurt 3' })).toBeInTheDocument()
    expect(screen.getByText('Each court has its own code for the reception.')).toBeInTheDocument()
    expect(screen.getByText(/^At the reception · CZK\s800$/)).toBeInTheDocument()
  })

  it('downloads the order as one calendar file with the signed-in request', async () => {
    const createObjectURL = vi.fn(() => 'blob:booking')
    Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() })
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined)
    const { user, downloads } = renderConfirmed()

    await user.click(await screen.findByRole('button', { name: 'Add to calendar' }))

    await waitFor(() => {
      expect(click).toHaveBeenCalledTimes(1)
    })
    expect(downloads).toEqual([ORDER_ID])
    expect(createObjectURL).toHaveBeenCalledTimes(1)
  })

  it('is no page for an order that is not the customer’s', async () => {
    renderConfirmed(failure(404, 'NOT_FOUND'))

    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument()
  })

  it('shows the use and what is left instead of the payment (G-B8)', async () => {
    renderConfirmed({
      ...confirmedOrder(37000),
      benefit: {
        providerName: 'MultiSport',
        cardsDeclared: 1,
        cardsUsed: null,
        coveredMinor: 12300,
        remainderMinor: 24700,
      },
    })

    expect(await screen.findByText('MultiSport · 1 card, show it at the reception')).toBeInTheDocument()
    expect(screen.getByText('To pay at the reception')).toBeInTheDocument()
    expect(screen.getByText(/^CZK\s247$/)).toBeInTheDocument()
    expect(screen.queryByText('Payment')).not.toBeInTheDocument()
    expect(screen.queryByText(/^At the reception/)).not.toBeInTheDocument()
  })

  it('shows no amount when the cards cover everything, also summed over two courts (G-B8)', async () => {
    renderConfirmed({
      ...confirmedOrder(74000, [KURT_2_ID, KURT_3_ID]),
      benefit: {
        providerName: 'MultiSport',
        cardsDeclared: 4,
        cardsUsed: null,
        coveredMinor: 74000,
        remainderMinor: 0,
      },
    })

    expect(await screen.findByText('MultiSport · 4 cards, show them at the reception')).toBeInTheDocument()
    expect(screen.queryByText('To pay at the reception')).not.toBeInTheDocument()
  })
})
