import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { screen } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { GATEWAY_URL, PAYMENT_ID, walletHandler } from 'src/test/mocks/payments.mock'
import { isAuthorized, unauthorized } from 'src/test/mocks/respond'
import { fullWalletHandler, walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { leavePage } from 'src/utils/leavePage'

import { BlockedCard } from './DayNotices'

import type { ErrorCode } from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))

const API = 'http://localhost/api'
const LIVE = 'd0000000-0000-4000-8000-0000000000aa'
const DEBT = {
  reason: 'debt',
  owedMinor: 15000,
  strikes: null,
  depositMinor: null,
  topUpMode: null,
  requiredMinor: null,
  missingMinor: null,
} as const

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

  describe('with credit', () => {
    const spendHandler = (bodies: unknown[], answer: () => Response) =>
      http.post(`${API}/me/debts/credit-spend`, async ({ request }) => {
        if (!isAuthorized(request)) return unauthorized()
        bodies.push(await request.json())
        return answer()
      })

    it('offers the figure credit can cover beside the online payment, and only a tap draws it', async () => {
      const bodies: unknown[] = []
      server.use(
        fullWalletHandler(() => walletOf({ availableMinor: 10000, balanceMinor: 10000, debtMinor: 15000 })),
        spendHandler(bodies, () => HttpResponse.json([{ id: 'p', amountMinor: 10000 }], { status: 201 })),
      )
      const user = renderNotice()

      expect(await screen.findByRole('button', { name: 'Pay online' })).toBeInTheDocument()
      expect(bodies).toEqual([])
      await user.click(screen.getByRole('button', { name: /^Pay from credit CZK\s100$/ }))

      expect(await screen.findByText(/^We paid CZK\s100 from your credit\.$/)).toBeInTheDocument()
      expect(bodies).toEqual([{ expectedMinor: 10000 }])
    })

    it('draws at most the debt', async () => {
      server.use(fullWalletHandler(() => walletOf({ debtMinor: 15000 })))
      renderNotice()

      expect(await screen.findByRole('button', { name: /^Pay from credit CZK\s150$/ })).toBeInTheDocument()
    })

    it('with credit and no gateway there is only the credit button', async () => {
      server.use(
        fullWalletHandler(() =>
          walletOf({ debtMinor: 15000, topUp: { presetsMinor: [], custom: null, online: false } }),
        ),
      )
      renderNotice()

      expect(await screen.findByRole('button', { name: /^Pay from credit/ })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Pay online' })).not.toBeInTheDocument()
    })

    it('with no credit it stays the online payment alone', async () => {
      server.use(fullWalletHandler(() => walletOf({ availableMinor: 0, balanceMinor: 0, debtMinor: 15000 })))
      renderNotice()

      expect(await screen.findByRole('button', { name: 'Pay online' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /^Pay from credit/ })).not.toBeInTheDocument()
    })
  })

  describe('the limit', () => {
    const LIMIT = {
      reason: 'limit',
      owedMinor: null,
      strikes: 2,
      depositMinor: 100000,
      topUpMode: null,
      requiredMinor: null,
      missingMinor: null,
    } as const

    it('says what to hold, and leads to the top-up', async () => {
      server.use(fullWalletHandler(() => walletOf({ availableMinor: 0, balanceMinor: 0, depositMinor: 100000 })))
      renderWithProviders(<BlockedCard blocked={LIMIT} />)

      expect(await screen.findByRole('link', { name: 'Top up credit' })).toHaveAttribute('href', '/credit')
      expect(screen.getByRole('status')).toHaveTextContent(/2 late cancellations/)
      expect(screen.getByRole('status')).toHaveTextContent(/CZK\s1,000/)
    })

    it('has no way out where top-ups do not run online', async () => {
      server.use(fullWalletHandler(() => walletOf({ topUp: { presetsMinor: [50000], custom: null, online: false } })))
      renderWithProviders(<BlockedCard blocked={LIMIT} />)

      expect(await screen.findByText(/2 late cancellations/)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Top up credit' })).not.toBeInTheDocument()
    })
  })

  describe('the top-up rule (plan §1)', () => {
    const NONE = { owedMinor: null, strikes: null, depositMinor: null } as const
    const FIRST = {
      reason: 'top_up',
      ...NONE,
      topUpMode: 'first_booking',
      requiredMinor: 60000,
      missingMinor: 45000,
    } as const
    const EVERY = {
      reason: 'top_up',
      ...NONE,
      topUpMode: 'every_booking',
      requiredMinor: 50000,
      missingMinor: 20000,
    } as const

    beforeEach(() => {
      window.sessionStorage.clear()
    })

    it('says what the first booking needs and what is missing, and leads to the top-up, remembering this view', async () => {
      server.use(fullWalletHandler(() => walletOf({ availableMinor: 15000, balanceMinor: 15000 })))
      renderWithProviders(
        <Routes>
          <Route path="/credit" element={<p>Wallet</p>} />
          <Route path="*" element={<BlockedCard blocked={FIRST} />} />
        </Routes>,
        { route: '/book/a1?date=2026-11-12' },
      )

      const link = await screen.findByRole('link', { name: 'Top up credit' })
      expect(link).toHaveAttribute('href', '/credit')
      expect(screen.getByRole('status')).toHaveTextContent(
        /^Before your first online booking, top up at least CZK\s600 of credit\. CZK\s450 to go\.Top up credit$/,
      )
      await userEvent.setup().click(link)
      expect(await screen.findByText('Wallet')).toBeInTheDocument()
      expect(JSON.parse(window.sessionStorage.getItem('bts-booking-return') ?? '{}')).toMatchObject({
        path: '/book/a1?date=2026-11-12',
      })
    })

    it('says what every booking needs', async () => {
      server.use(fullWalletHandler(() => walletOf({})))
      renderWithProviders(<BlockedCard blocked={EVERY} />)

      expect(await screen.findByRole('link', { name: 'Top up credit' })).toBeInTheDocument()
      expect(screen.getByRole('status')).toHaveTextContent(
        /^Online booking needs at least CZK\s500 of credit\. CZK\s200 to go\.Top up credit$/,
      )
    })

    it('sends to the front desk where top-ups do not run online, and promises no top-up where there is none', async () => {
      server.use(fullWalletHandler(() => walletOf({ topUp: { presetsMinor: [50000], custom: null, online: false } })))
      const { unmount } = renderWithProviders(<BlockedCard blocked={FIRST} />)
      expect(await screen.findByText(/You can top up at the front desk\.$/)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Top up credit' })).not.toBeInTheDocument()
      unmount()

      server.use(fullWalletHandler(() => walletOf({ topUp: { presetsMinor: [], custom: null, online: true } })))
      renderWithProviders(<BlockedCard blocked={FIRST} />)
      expect(await screen.findByText(/For now, book at the front desk\.$/)).toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Top up credit' })).not.toBeInTheDocument()
    })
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
