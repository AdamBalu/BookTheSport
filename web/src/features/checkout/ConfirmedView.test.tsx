import { Route, Routes } from 'react-router'
import { screen, waitFor } from '@testing-library/react'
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
import { failure } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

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
  it('shows the check-in code, the booking and the payment at the desk, without promising an e-mail', async () => {
    renderConfirmed()

    expect(await screen.findByRole('heading', { name: 'Booked' })).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Code for the reception' })).toBeInTheDocument()
    expect(screen.getByText('Show this code at the reception')).toBeInTheDocument()
    expect(screen.getByText('Squash · Kurt 2')).toBeInTheDocument()
    expect(screen.getByText('Mon 02/11 · 18:00–19:00')).toBeInTheDocument()
    expect(screen.getByText(/^At the reception · CZK\s370$/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'My bookings' })).toHaveAttribute('href', '/bookings')
    expect(screen.queryByText(/sent/)).not.toBeInTheDocument()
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
})
