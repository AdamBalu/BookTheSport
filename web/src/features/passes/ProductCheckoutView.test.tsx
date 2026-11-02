import { generatePath, Route, Routes } from 'react-router'
import { HttpResponse } from 'msw'
import { vi } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { PAYMENT_RETURN_ROUTE, PRODUCT_CHECKOUT_ROUTE, WALLET_ROUTE } from 'src/app/routes'
import {
  datesHandler,
  deskShopHandler,
  MIX_ID,
  productOf,
  productOrderHandler,
  shopHandler,
} from 'src/test/mocks/passes.mock'
import { GATEWAY_URL, PAYMENT_ID } from 'src/test/mocks/payments.mock'
import { failure } from 'src/test/mocks/respond'
import { fullWalletHandler, walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { deviceWallet } from 'src/utils/deviceWallet'
import { leavePage } from 'src/utils/leavePage'

import { ProductCheckoutView } from './ProductCheckoutView'

import type { MyShopProductDto } from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))
vi.mock('src/utils/deviceWallet', () => ({ deviceWallet: vi.fn(() => null) }))

const started = () =>
  HttpResponse.json({ paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, fulfilled: false }, { status: 201 })
const done = () => HttpResponse.json({ paymentId: PAYMENT_ID, redirectUrl: null, fulfilled: true }, { status: 201 })

type Body = { clientRequestId: string; channel: string; acceptTermsVersion: number | null; credit?: unknown }

const renderCheckout = (product: MyShopProductDto, answers: (() => Response)[] = [started], debtMinor = 0) => {
  const bodies: Body[] = []
  server.use(shopHandler([product]), fullWalletHandler(walletOf({ debtMinor })), productOrderHandler(answers, bodies))
  const rendered = renderWithProviders(
    <Routes>
      <Route path={PRODUCT_CHECKOUT_ROUTE} element={<ProductCheckoutView />} />
      <Route path={PAYMENT_RETURN_ROUTE} element={<p>The return page</p>} />
    </Routes>,
    { route: generatePath(PRODUCT_CHECKOUT_ROUTE, { productId: MIX_ID }) },
  )
  return { ...rendered, bodies, user: userEvent.setup() }
}

const payButton = (name: RegExp) => screen.findByRole('button', { name })

describe('ProductCheckoutView', () => {
  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
    vi.mocked(deviceWallet).mockReturnValue(null)
  })

  it('shows the pass and goes to the gateway, with no credit unless it is chosen', async () => {
    const { user, bodies } = renderCheckout(productOf({ creditDrawMinor: 124000 }))

    expect(await screen.findByText('5× squash, 3× tenis')).toBeInTheDocument()
    expect(screen.getByText('Valid for 6 months from purchase')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /^Credit · balance/ })).not.toBeChecked()
    await user.click(await payButton(/^Pay CZK.1,800$/))

    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(bodies[0]).toMatchObject({ productId: MIX_ID, channel: 'all', acceptTermsVersion: null })
    expect(bodies[0]).not.toHaveProperty('credit')
  })

  it("credit for a part: the summary and the button follow, and the server's figure is what is sent", async () => {
    const { user, bodies } = renderCheckout(productOf({ creditDrawMinor: 124000 }))

    await user.click(await screen.findByRole('checkbox', { name: /^Credit · balance/ }))
    expect(screen.getByText('Left to pay')).toBeInTheDocument()
    expect(screen.getByText(/^−CZK.1,240$/)).toBeInTheDocument()
    await user.click(await payButton(/^Pay CZK.560$/))

    await waitFor(() => {
      expect(bodies[0]?.credit).toEqual({ expectedMinor: 124000 })
    })
  })

  it('credit for it all: chosen, no other method, and on to the return page with no gateway', async () => {
    const { user, bodies } = renderCheckout(productOf({ priceMinor: 24900, creditDrawMinor: 24900 }), [done])

    expect(await screen.findByRole('checkbox', { name: /^Credit · balance/ })).toBeChecked()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    await user.click(await payButton(/^Pay with credit CZK.249$/))

    expect(await screen.findByText('The return page')).toBeInTheDocument()
    expect(leavePage).not.toHaveBeenCalled()
    expect(bodies[0]?.credit).toEqual({ expectedMinor: 24900 })
  })

  it('a voucher has no credit tile, and says where the PDF will be', async () => {
    renderCheckout(productOf({ kind: 'gift_voucher', name: 'Poukaz 1 000 Kč', items: [], priceMinor: 100000 }))

    expect(await screen.findByText('You will find the PDF in your account after paying')).toBeInTheDocument()
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
  })

  it('a membership shows its dates from the server', async () => {
    renderCheckout(
      productOf({
        kind: 'membership',
        items: [],
        startsOnIfBought: '2026-11-09',
        endsOnIfBought: '2027-11-08',
        grantsGroupName: 'Členové',
        horizonDays: 21,
        freeMinutes: 120,
      }),
    )

    expect(await screen.findByText('Valid from 09/11/2026 to 08/11/2027')).toBeInTheDocument()
    expect(screen.getByText('Členové group prices · booking 21 days ahead · 2 h free')).toBeInTheDocument()
  })

  it('new terms: the consent appears, the button wakes once ticked, and the same purchase is sent again', async () => {
    const { user, bodies } = renderCheckout(productOf(), [() => failure(409, 'TERMS_CONSENT_REQUIRED', ['7']), started])

    await user.click(await payButton(/^Pay CZK.1,800$/))
    const consent = await screen.findByRole('checkbox', { name: /terms/i })
    expect(await payButton(/^Pay CZK.1,800$/)).toBeDisabled()
    await user.click(consent)
    await user.click(await payButton(/^Pay CZK.1,800$/))

    await waitFor(() => {
      expect(bodies[1]?.acceptTermsVersion).toBe(7)
    })
    expect(bodies[1]?.clientRequestId).toBe(bodies[0]?.clientRequestId)
  })

  it('a 502 says so, and the next tap is a new purchase', async () => {
    const { user, bodies } = renderCheckout(productOf(), [() => failure(502, 'GATEWAY_UNAVAILABLE'), started])

    await user.click(await payButton(/^Pay CZK.1,800$/))
    expect(await screen.findByText(/^The payment gateway isn.t answering/)).toBeInTheDocument()
    await user.click(await payButton(/^Pay CZK.1,800$/))

    await waitFor(() => {
      expect(bodies).toHaveLength(2)
    })
    expect(bodies[1]?.clientRequestId).not.toBe(bodies[0]?.clientRequestId)
  })

  it('a double tap is one purchase meant: one id, whatever reaches the server', async () => {
    const { user, bodies } = renderCheckout(productOf())

    await user.dblClick(await payButton(/^Pay CZK.1,800$/))

    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(new Set(bodies.map(({ clientRequestId }) => clientRequestId)).size).toBe(1)
  })

  it('a refusal leaves the id free: the same purchase is sent again', async () => {
    const { user, bodies } = renderCheckout(productOf(), [() => failure(409, 'CREDIT_CHANGED', ['0']), started])

    await user.click(await payButton(/^Pay CZK.1,800$/))
    await waitFor(async () => {
      expect(await payButton(/^Pay CZK.1,800$/)).toBeEnabled()
    })
    await user.click(await payButton(/^Pay CZK.1,800$/))

    await waitFor(() => {
      expect(bodies).toHaveLength(2)
    })
    expect(bodies[1]?.clientRequestId).toBe(bodies[0]?.clientRequestId)
  })

  it('a staff block: the note, the button off', async () => {
    const { user } = renderCheckout(productOf(), [() => failure(409, 'BOOKING_BLOCKED')])

    await user.click(await payButton(/^Pay CZK.1,800$/))

    expect(
      await screen.findByText('Online payment is paused for you right now. You can pay at the front desk.'),
    ).toBeInTheDocument()
    expect(await payButton(/^Pay CZK.1,800$/)).toBeDisabled()
  })

  it('a debt read from the wallet: the note and the way to it before any tap, the button off', async () => {
    const { bodies } = renderCheckout(productOf(), [started], 40000)

    expect(await screen.findByText('You have an unpaid debt. You can buy online once it is paid.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Pay the debt CZK.400$/ })).toHaveAttribute('href', WALLET_ROUTE)
    expect(await payButton(/^Pay CZK.1,800$/)).toBeDisabled()
    expect(bodies).toHaveLength(0)
  })

  it('a debt the page did not know of: the refusal names it, and the button goes off', async () => {
    const { user } = renderCheckout(productOf(), [() => failure(409, 'BOOKING_BLOCKED_DEBT', ['15000'])])

    await user.click(await payButton(/^Pay CZK.1,800$/))

    expect(await screen.findByRole('link', { name: /^Pay the debt CZK.150$/ })).toBeInTheDocument()
    expect(await payButton(/^Pay CZK.1,800$/)).toBeDisabled()
  })

  it("a group already held: the customer's words, not the staff error", async () => {
    const { user } = renderCheckout(productOf(), [() => failure(409, 'GROUP_MEMBERSHIP_OVERLAP')])

    await user.click(await payButton(/^Pay CZK.1,800$/))

    expect(await screen.findByText('You already have a membership in this group.')).toBeInTheDocument()
  })

  it('gone off sale meanwhile: nothing to pay for, and the way back', async () => {
    const { user } = renderCheckout(productOf(), [() => failure(409, 'PRODUCT_NOT_ON_SALE')])

    await user.click(await payButton(/^Pay CZK.1,800$/))

    expect(await screen.findByRole('link', { name: 'Back to passes' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Pay/ })).not.toBeInTheDocument()
  })

  describe('a product that is not in the shop', () => {
    const renderMissing = (atDesk: Parameters<typeof deskShopHandler>[0]) => {
      server.use(shopHandler([]), deskShopHandler(atDesk), fullWalletHandler(walletOf()))
      renderWithProviders(
        <Routes>
          <Route path={PRODUCT_CHECKOUT_ROUTE} element={<ProductCheckoutView />} />
        </Routes>,
        { route: generatePath(PRODUCT_CHECKOUT_ROUTE, { productId: MIX_ID }) },
      )
    }

    it('reads as off sale, with the way back', async () => {
      renderMissing([])

      expect(await screen.findByText('This product is not on sale right now.')).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Back to passes' })).toBeInTheDocument()
    })

    it('says the desk sells it where the home page offered it and no gateway can take the money', async () => {
      renderMissing([productOf()])

      expect(await screen.findByText('Buy at the reception')).toBeInTheDocument()
      expect(screen.queryByText('This product is not on sale right now.')).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Back to passes' })).toBeInTheDocument()
    })
  })

  it('a live payment found instead is shown on its return page', async () => {
    const { user } = renderCheckout(productOf(), [() => failure(409, 'PAYMENT_IN_PROGRESS', [PAYMENT_ID])])

    await user.click(await payButton(/^Pay CZK.1,800$/))

    expect(await screen.findByText('The return page')).toBeInTheDocument()
  })

  describe('"Valid from" (G-V6)', () => {
    const choice = { earliest: '2030-01-10', latest: '2030-04-10' }

    it('has no field where the start cannot be chosen, and sends no day', async () => {
      const { user, bodies } = renderCheckout(productOf())
      await payButton(/^Pay CZK.1,800$/)
      expect(screen.queryByRole('button', { name: /^Valid from/ })).not.toBeInTheDocument()
      await user.click(await payButton(/^Pay CZK.1,800$/))
      await waitFor(() => {
        expect(bodies).toHaveLength(1)
      })
      expect(bodies[0]).not.toHaveProperty('validFrom')
    })

    it('defaults to the first day, reads the dates from the server, and buys from that day', async () => {
      const asked: string[] = []
      server.use(
        datesHandler((validFrom) => ({ startsOn: validFrom, endsOn: '2030-07-09', laterThanChosen: false }), asked),
      )
      const { user, bodies } = renderCheckout(productOf({ startChoice: choice }))

      expect(await screen.findByText('Valid from 10/01/2030 to 09/07/2030')).toBeInTheDocument()
      expect(screen.queryByText('Valid for 6 months from purchase')).not.toBeInTheDocument()
      expect(asked).toContain('2030-01-10')
      await user.click(await payButton(/^Pay CZK.1,800$/))
      await waitFor(() => {
        expect(bodies).toHaveLength(1)
      })
      expect(bodies[0]).toMatchObject({ validFrom: '2030-01-10' })
    })

    it('says so when the membership has to wait for the running one', async () => {
      server.use(datesHandler(() => ({ startsOn: '2030-03-01', endsOn: '2031-02-28', laterThanChosen: true })))
      renderCheckout(productOf({ kind: 'membership', periodMonths: 12, startChoice: choice }))

      expect(await screen.findByText('It starts on 01/03/2030, after the current one ends.')).toBeInTheDocument()
    })
  })
})
