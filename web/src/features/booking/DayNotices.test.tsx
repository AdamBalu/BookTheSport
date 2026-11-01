import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { GATEWAY_URL, PAYMENT_ID, walletHandler } from 'src/test/mocks/payments.mock'
import { isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { leavePage } from 'src/utils/leavePage'

import { BlockedCard } from './DayNotices'

import type { ErrorCode } from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))

const API = 'http://localhost/api'
const LIVE = 'd0000000-0000-4000-8000-0000000000aa'
const DEBT = { reason: 'debt', owedMinor: 15000, strikes: null, depositMinor: null } as const

const refusal = (code: ErrorCode, details?: string[]) =>
  HttpResponse.json({ statusCode: 409, code, message: 'x', details }, { status: 409 })

const debtsHandler = (bodies: unknown[], answer: () => Response) =>
  http.post(`${API}/me/debts/payments`, async ({ request }) => {
    if (!isAuthorized(request)) return unauthorized()
    bodies.push(await request.json())
    return answer()
  })

const started = () =>
  HttpResponse.json({ paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, holdExpiresAt: null }, { status: 201 })

const renderNotice = () => {
  renderWithProviders(
    <Routes>
      <Route path="/payment/return/:paymentId" element={<p>Return page</p>} />
      <Route path="*" element={<BlockedCard blocked={DEBT} />} />
    </Routes>,
  )
  return userEvent.setup()
}

describe('the debt notice', () => {
  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
  })

  it('has no action where the centre takes no money online', async () => {
    server.use(walletHandler(false))
    renderNotice()

    expect(await screen.findByText(/at the front desk/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Pay online' })).not.toBeInTheDocument()
  })

  it('pays the debt online where a gateway exists, naming no amount of its own', async () => {
    const bodies: unknown[] = []
    server.use(walletHandler(true), debtsHandler(bodies, started))
    const user = renderNotice()

    await user.click(await screen.findByRole('button', { name: 'Pay online' }))

    await vi.waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(bodies).toEqual([{ channel: 'all' }])
  })

  it('PAYMENT_IN_PROGRESS goes to the live payment', async () => {
    server.use(
      walletHandler(true),
      debtsHandler([], () => refusal('PAYMENT_IN_PROGRESS', [LIVE])),
    )
    const user = renderNotice()

    await user.click(await screen.findByRole('button', { name: 'Pay online' }))

    expect(await screen.findByText('Return page')).toBeInTheDocument()
    expect(leavePage).not.toHaveBeenCalled()
  })

  it.each<[ErrorCode, string]>([
    ['NOTHING_DUE', 'There is nothing left to pay here.'],
    ['BOOKING_BLOCKED', 'Online payment is paused for you right now. You can pay at the front desk.'],
    ['PAYMENT_METHOD_UNAVAILABLE', 'Online payment is not available here right now. You can pay at the front desk.'],
    ['COMPANY_INCOMPLETE', 'Online payment is not available here right now. You can pay at the front desk.'],
  ])('%s says so', async (code, copy) => {
    server.use(
      walletHandler(true),
      debtsHandler([], () => refusal(code)),
    )
    const user = renderNotice()

    await user.click(await screen.findByRole('button', { name: 'Pay online' }))

    expect(await screen.findByText(copy)).toBeInTheDocument()
    expect(leavePage).not.toHaveBeenCalled()
  })
})
