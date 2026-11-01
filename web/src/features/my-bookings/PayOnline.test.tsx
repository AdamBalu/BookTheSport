import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { myBooking, summaryOf } from 'src/test/mocks/myBookings.mock'
import { GATEWAY_URL, PAYMENT_ID } from 'src/test/mocks/payments.mock'
import { isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { leavePage } from 'src/utils/leavePage'

import { BookingCard } from './BookingCard'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))

const API = 'http://localhost/api'

const started = () =>
  HttpResponse.json({ paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, holdExpiresAt: null }, { status: 201 })

describe('an upcoming unpaid booking', () => {
  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
  })

  const unpaid = summaryOf(
    myBooking({
      status: 'confirmed_unpaid',
      endsAt: '2099-01-01T10:00:00.000Z',
      payment: { state: 'unpaid', payLater: true, settledMinor: 0, outstandingMinor: 32000 },
    }),
  )

  it('pays its order from the card, and the card still opens the booking', async () => {
    const orders: string[] = []
    server.use(
      http.post(`${API}/me/orders/:orderId/payments`, ({ params, request }) => {
        if (!isAuthorized(request)) return unauthorized()
        orders.push(String(params.orderId))
        return started()
      }),
    )
    renderWithProviders(<BookingCard booking={unpaid} online />)
    const user = userEvent.setup()

    expect(screen.getByRole('link', { name: /Squash/ })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Pay online' }))

    await vi.waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(orders).toEqual([unpaid.orderId])
  })

  it('has no action without a gateway, once paid, or with cards to settle at the desk', () => {
    const { unmount } = renderWithProviders(<BookingCard booking={unpaid} online={false} />)
    expect(screen.queryByRole('button', { name: 'Pay online' })).not.toBeInTheDocument()
    unmount()

    const settled = {
      ...unpaid,
      status: 'confirmed_paid' as const,
      payment: { state: 'paid' as const, payLater: false, settledMinor: 32000, outstandingMinor: 0 },
    }
    renderWithProviders(<BookingCard booking={settled} online />)
    expect(screen.queryByRole('button', { name: 'Pay online' })).not.toBeInTheDocument()
  })

  it('has no action when its own outstanding stands above what the order can be charged', () => {
    renderWithProviders(<BookingCard booking={{ ...unpaid, orderPayableMinor: 0 }} online />)

    expect(screen.getByRole('link', { name: /Squash/ })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pay online' })).not.toBeInTheDocument()
  })
})
