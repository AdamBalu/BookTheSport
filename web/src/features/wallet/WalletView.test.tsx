import { delay, http, HttpResponse } from 'msw'
import { vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { jihCentre, noOffersCentre } from 'src/test/fixtures/centre-context'
import { holdingsHandler, passOf } from 'src/test/mocks/passes.mock'
import { GATEWAY_URL, myPayment, PAYMENT_ID } from 'src/test/mocks/payments.mock'
import { failure, isAuthorized } from 'src/test/mocks/respond'
import {
  debtBooking,
  debtBookingsHandler,
  entryOf,
  fullWalletHandler,
  walletEntriesHandler,
  walletOf,
} from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'
import { deviceWallet } from 'src/utils/deviceWallet'
import { leavePage } from 'src/utils/leavePage'

import { WalletView } from './WalletView'

import type { CreditEntryDto, WalletDto } from 'src/api/model'

vi.mock('src/utils/leavePage', () => ({ leavePage: vi.fn() }))
vi.mock('src/utils/deviceWallet', () => ({ deviceWallet: vi.fn(() => null) }))

const API = 'http://localhost/api'
const SLOW_MS = 500

const renderWallet = (wallet: WalletDto = walletOf(), entries: CreditEntryDto[] = [entryOf()]) => {
  server.use(fullWalletHandler(wallet), walletEntriesHandler(entries))
  return renderWithProviders(<WalletView />)
}

const topUpHandler = (answer: () => Response, bodies: unknown[] = []) =>
  http.post(`${API}/me/wallet/top-ups`, async ({ request }) => {
    if (!isAuthorized(request)) return new HttpResponse(null, { status: 401 })
    bodies.push(await request.json())
    return answer()
  })

const started = () =>
  HttpResponse.json({ paymentId: PAYMENT_ID, redirectUrl: GATEWAY_URL, holdExpiresAt: null }, { status: 201 })

const customField = () => screen.findByLabelText('Other amount')

describe('WalletView with Kredit off', () => {
  const kreditOff = { ...jihCentre, modules: { ...jihCentre.modules, credit: false } }

  const renderOff = (change: Partial<WalletDto>) => {
    let entriesAsked = false
    server.use(
      fullWalletHandler(walletOf({ debtMinor: 18500, ...change })),
      debtBookingsHandler([debtBooking()]),
      http.get(`${API}/me/wallet/entries`, () => {
        entriesAsked = true
        return HttpResponse.json({ data: [], total: 0, pageNumber: 0, pageSize: 10, pageCount: 0 })
      }),
    )
    renderWithProviders(<WalletView />, { centre: kreditOff })
    return () => entriesAsked
  }

  it('shows the debt and the online payment: no balance, no credit button, no entries asked', async () => {
    const entriesAsked = renderOff({})

    expect(await screen.findByRole('button', { name: /^Pay CZK\s185$/ })).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/You owe CZK\s185/u)
    expect(screen.queryByText(/^Balance at/u)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pay from credit/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Passes' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Activity' })).not.toBeInTheDocument()
    expect(entriesAsked()).toBe(false)
  })

  it('with no online payment either it sends the customer to reception, whatever the balance', async () => {
    const { topUp } = walletOf()
    renderOff({ topUp: { ...topUp, online: false } })

    expect(await screen.findByText(/at the front desk\.$/u)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pay/ })).not.toBeInTheDocument()
  })
})

describe('WalletView with Online platby off', () => {
  it('keeps "Top up" at the desk', async () => {
    const { topUp } = walletOf()
    renderWallet(walletOf({ topUp: { ...topUp, online: false } }))

    expect(await screen.findByText('You can top up your credit at reception.')).toBeInTheDocument()
    expect(screen.queryByLabelText('Other amount')).not.toBeInTheDocument()
  })
})

describe('WalletView, the switch to the passes', () => {
  const TAB = { name: 'Passes' }
  const atNoOffers = (holdings: Parameters<typeof holdingsHandler>[0]) => {
    server.use(holdingsHandler(holdings), fullWalletHandler(walletOf()), walletEntriesHandler([entryOf()]))
    return renderWithProviders(<WalletView />, { centre: noOffersCentre })
  }

  it('is there at a centre with something on offer, asking nothing of the customer', async () => {
    let asked = false
    server.use(
      http.get(`${API}/me/holdings`, () => {
        asked = true
        return HttpResponse.json({ passes: [], memberships: [], vouchers: [] })
      }),
    )
    renderWallet()

    expect(screen.getByRole('link', TAB)).toBeInTheDocument()
    await screen.findByLabelText('Other amount')
    expect(asked).toBe(false)
  })

  it('is gone at a centre with nothing on offer and nothing held: just the wallet', async () => {
    atNoOffers({})

    await screen.findByLabelText('Other amount')
    expect(screen.queryByRole('link', TAB)).not.toBeInTheDocument()
    expect(screen.queryByRole('navigation', { name: 'Credit' })).not.toBeInTheDocument()
  })

  it('stays for a customer who holds something there, and comes with the page', async () => {
    atNoOffers({ passes: [passOf()] })

    expect(screen.queryByLabelText('Other amount')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', TAB)).not.toBeInTheDocument()
    await screen.findByLabelText('Other amount')
    expect(screen.getByRole('link', TAB)).toBeInTheDocument()
  })

  it('leaves the wallet readable when the holdings fail', async () => {
    atNoOffers(failure(500, 'NOT_FOUND'))

    await screen.findByLabelText('Other amount')
    expect(screen.queryByRole('link', TAB)).not.toBeInTheDocument()
  })
})

describe('WalletView', () => {
  beforeEach(() => {
    vi.mocked(leavePage).mockClear()
    vi.mocked(deviceWallet).mockReturnValue(null)
  })

  it('shows the balance and the amounts the server sends, the upper middle one chosen', async () => {
    renderWallet()
    expect(await screen.findByText(/^CZK\s1,240$/)).toBeInTheDocument()
    const chips = within(screen.getByRole('group', { name: 'Top up' })).getAllByRole('button')
    expect(chips.map((chip) => chip.textContent)).toEqual([
      'CZK\u00a0500',
      'CZK\u00a01,000',
      'CZK\u00a02,000',
      'CZK\u00a05,000',
    ])
    expect(screen.getByRole('button', { name: /^CZK\s2,000$/ })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: /^Top up CZK\s2,000$/ })).toBeEnabled()
  })

  it('hides the custom amount when the centre allows none', async () => {
    renderWallet(walletOf({ topUp: { presetsMinor: [50000], custom: null, online: true } }))
    expect(await screen.findByRole('button', { name: /^Top up CZK\s500$/ })).toBeInTheDocument()
    expect(screen.queryByLabelText('Other amount')).not.toBeInTheDocument()
  })

  it('takes whole digits only: a paste keeps its number and refuses anything else', async () => {
    const user = userEvent.setup()
    renderWallet()
    const field = await customField()
    await user.click(field)
    await user.paste('750 CZK')
    expect(field).toHaveValue('750')
    await user.clear(field)
    await user.paste('12,5')
    expect(field).toHaveValue('')
    await user.keyboard('7a5')
    expect(field).toHaveValue('75')
  })

  it('on the desktop, shows the range and leaves the button off for an amount outside it, until a valid one', async () => {
    mockViewport('desktop')
    const user = userEvent.setup()
    renderWallet()
    const field = await customField()
    expect(screen.getByText(/^From CZK\s100 to CZK\s20,000$/)).toBeInTheDocument()
    await user.type(field, '50')
    expect(field).toHaveAttribute('aria-invalid', 'false')
    await user.tab()
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Top up' })).toBeDisabled()
    expect(screen.queryByRole('button', { name: /^CZK\s2,000$/, pressed: true })).not.toBeInTheDocument()

    await user.type(field, '0')
    expect(field).toHaveAttribute('aria-invalid', 'false')
    expect(screen.getByRole('button', { name: /^Top up CZK\s500$/ })).toBeEnabled()

    await user.clear(field)
    await user.type(field, '30000')
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByRole('button', { name: 'Top up' })).toBeDisabled()
  })

  it('on the phone, with no amount the row is one action that goes to the field', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    const user = userEvent.setup()
    renderWallet(
      walletOf({ topUp: { presetsMinor: [], custom: { minMinor: 10000, maxMinor: 2000000 }, online: true } }),
    )
    const field = await customField()
    expect(screen.queryByText(/^new balance/)).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Top up' }))
    expect(field).toHaveFocus()
    await user.type(field, '750')
    expect(screen.getByRole('button', { name: /^Top up CZK\s750$/ })).toBeEnabled()
    expect(screen.getByText(/^new balance/)).toBeInTheDocument()
  })

  it('names the device wallet on the button and sends its channel, then goes to the gateway', async () => {
    vi.mocked(deviceWallet).mockReturnValue('google_pay')
    const bodies: unknown[] = []
    server.use(topUpHandler(started, bodies))
    const user = userEvent.setup()
    renderWallet()
    await user.click(await screen.findByRole('button', { name: 'Top up with Google Pay' }))
    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(bodies).toEqual([{ amountMinor: 200000, channel: 'google_pay' }])
    expect(screen.getByRole('button', { name: 'Top up with Google Pay' })).toHaveTextContent(/^Google Pay/)
    expect(screen.getByText("You pay on the payment gateway's secure page.")).toBeInTheDocument()
  })

  it('names the top-up a simulated payment at a test gateway, and still goes to the gateway', async () => {
    const bodies: unknown[] = []
    server.use(fullWalletHandler(walletOf()), walletEntriesHandler([entryOf()]), topUpHandler(started, bodies))
    const user = userEvent.setup()
    renderWithProviders(<WalletView />, { centre: { ...jihCentre, paymentsTestMode: true } })
    const button = await screen.findByRole('button', { name: /^Simulate payment CZK\s2,000$/ })
    expect(button).toHaveTextContent(/^Simulate payment$/)
    expect(screen.getByText('Test payment — nothing is charged and no card is needed.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Top up CZK/ })).not.toBeInTheDocument()
    await user.click(button)
    await waitFor(() => {
      expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)
    })
    expect(bodies).toEqual([{ amountMinor: 200000, channel: 'all' }])
  })

  it('names the amount where the device has no wallet and sends the typed amount', async () => {
    const bodies: unknown[] = []
    server.use(topUpHandler(started, bodies))
    const user = userEvent.setup()
    renderWallet()
    await user.type(await customField(), '750')
    await user.click(screen.getByRole('button', { name: /^Top up CZK\s750$/ }))
    await waitFor(() => {
      expect(bodies).toEqual([{ amountMinor: 75000, channel: 'all' }])
    })
    await waitFor(() => {
      expect(screen.getByText('new balance', { exact: false })).toHaveTextContent(/CZK\s1,990$/)
    })
  })

  it('without a gateway the amounts are to read, it says where to top up, and there is no dock', async () => {
    renderWallet(walletOf({ topUp: { presetsMinor: [1000, 2000, 5000], custom: null, online: false } }))
    expect(await screen.findByText('You can top up your credit at reception.')).toBeInTheDocument()
    expect(screen.getByText(/^CZK\s10$/)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^CZK\s10$/ })).not.toBeInTheDocument()
    expect(screen.queryByText("on the payment gateway's secure page")).not.toBeInTheDocument()
    expect(screen.queryByText('new balance', { exact: false })).not.toBeInTheDocument()
  })

  it('has no top-up block when the centre offers none, and keeps the balance and the entries', async () => {
    renderWallet(walletOf({ topUp: { presetsMinor: [], custom: null, online: true } }))
    expect(await screen.findByText(/^CZK\s1,240$/)).toBeInTheDocument()
    expect(await screen.findByText('Top-up · Google Pay')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Top up' })).not.toBeInTheDocument()
    expect(screen.queryByText('You can top up your credit at reception.')).not.toBeInTheDocument()
  })

  it('says what a live payment holds, from the available figure', async () => {
    renderWallet(walletOf({ balanceMinor: 124000, availableMinor: 94000 }))
    expect(await screen.findByText(/We use CZK\s300 of credit once the payment goes through\./u)).toBeInTheDocument()
  })

  it('says nothing of the kind when nothing is held', async () => {
    renderWallet(walletOf({ balanceMinor: 124000, availableMinor: 124000 }))
    await screen.findByText(/Credit can only|We pay out/u)
    expect(screen.queryByText(/once the payment goes through/u)).not.toBeInTheDocument()
  })

  it.each([
    [{ expiryMonths: null, payoutAllowed: false }, null, "Credit can only be used for the centre's services."],
    [{ expiryMonths: null, payoutAllowed: true }, null, 'We pay out unused credit at reception.'],
    [
      { expiryMonths: 12, expiresOn: '2027-10-30', payoutAllowed: false },
      'Credit expires 12 months after your last visit or credit movement, currently',
      "Credit can only be used for the centre's services.",
    ],
    [
      { expiryMonths: 12, expiresOn: '2027-10-30', payoutAllowed: true },
      'We will e-mail you 30 days before.',
      'We pay out unused credit at reception.',
    ],
    [
      { expiryMonths: 1, expiresOn: null, payoutAllowed: true },
      'Credit expires 1 month after your last visit or credit movement. We will',
      'We pay out unused credit at reception.',
    ],
  ])('says only what the settings make true: %j', async (settings, expiry, payout) => {
    renderWallet(walletOf(settings))
    const caption = await screen.findByText(payout, { exact: false })
    if (expiry) expect(caption).toHaveTextContent(expiry)
    else expect(caption).not.toHaveTextContent('expires')
    const other = payout.startsWith('We pay') ? "centre's services" : 'pay out'
    expect(caption).not.toHaveTextContent(other)
  })

  it('adds the deposit line while the limit applies', async () => {
    renderWallet(walletOf({ depositMinor: 20000 }))
    expect(await screen.findByText(/To book online, keep at least CZK\s200 on your credit\./)).toBeInTheDocument()
  })

  it.each<[Partial<CreditEntryDto>, string, RegExp]>([
    [{ kind: 'top_up', method: 'google_pay', amountMinor: 200000 }, 'Top-up · Google Pay', /^\+CZK\s2,000$/],
    [{ kind: 'top_up', method: 'apple_pay', amountMinor: 100000 }, 'Top-up · Apple Pay', /^\+CZK\s1,000$/],
    [{ kind: 'top_up', method: 'gateway', amountMinor: 50000 }, 'Top-up · online', /^\+CZK\s500$/],
    [{ kind: 'top_up', method: 'cash', amountMinor: 100000 }, 'Top-up · cash', /^\+CZK\s1,000$/],
    [{ kind: 'top_up', method: 'card_terminal', amountMinor: 50000 }, 'Top-up · terminal', /^\+CZK\s500$/],
    [{ kind: 'top_up_corrected', method: 'cash', amountMinor: -50000 }, 'Top-up correction', /^−CZK\s500$/],
    [
      {
        kind: 'booking',
        method: null,
        amountMinor: -37000,
        booking: { activityName: 'Squash', resourceName: 'Kurt 2', startsAt: '2026-10-30T10:00:00.000Z' },
      },
      'Squash · Kurt 2',
      /^−CZK\s370$/,
    ],
    [
      {
        kind: 'fee',
        method: null,
        amountMinor: -18500,
        booking: { activityName: 'Squash', resourceName: 'Kurt 2', startsAt: '2026-10-30T10:00:00.000Z' },
      },
      'Fee · Squash',
      /^−CZK\s185$/,
    ],
    [
      { kind: 'product', method: null, amountMinor: -90000, product: { kind: 'pass', name: 'Squash 10×' } },
      'Pass Squash 10×',
      /^−CZK\s900$/,
    ],
    [
      { kind: 'product', method: null, amountMinor: -50000, product: { kind: 'membership', name: 'Členství Zlaté' } },
      'Členství Zlaté',
      /^−CZK\s500$/,
    ],
    [
      {
        kind: 'refund',
        method: null,
        amountMinor: 37000,
        booking: { activityName: 'Squash', resourceName: 'Kurt 2', startsAt: '2026-10-30T10:00:00.000Z' },
      },
      'Refund · Squash · Kurt 2',
      /^\+CZK\s370$/,
    ],
    [{ kind: 'refund', method: null, amountMinor: 37000 }, 'Refund', /^\+CZK\s370$/],
    [{ kind: 'cancellation_refund', method: null, amountMinor: 18500 }, 'Cancellation refund', /^\+CZK\s185$/],
    [{ kind: 'expiry', method: null, amountMinor: -50000 }, 'Expired credit', /^−CZK\s500$/],
    [{ kind: 'expiry_restored', method: null, amountMinor: 50000 }, 'Expired credit restored', /^\+CZK\s500$/],
    [{ kind: 'payout', method: 'cash', amountMinor: -124000 }, 'Credit payout · cash', /^−CZK\s1,240$/],
    [{ kind: 'merge', method: null, amountMinor: 30000 }, 'Transfer from a merged account', /^\+CZK\s300$/],
    [{ kind: 'opening', method: null, amountMinor: 80000 }, 'Balance from the previous system', /^\+CZK\s800$/],
  ])('writes an entry %j', async (entry, label, amount) => {
    renderWallet(walletOf(), [entryOf(entry)])
    expect(await screen.findByText(label)).toBeInTheDocument()
    expect(screen.getByText(amount)).toBeInTheDocument()
  })

  it('links the document of a payout', async () => {
    const document = {
      id: 'e0000000-0000-4000-8000-000000000009',
      number: 'O2026-0012',
      kind: 'credit_note',
      issuedAt: '2026-10-15T10:00:00.000Z',
      totalMinor: 124000,
      currency: 'CZK',
      testMode: false,
      ready: true,
    } as const
    renderWallet(walletOf(), [entryOf({ kind: 'payout', method: 'cash', amountMinor: -124000, document })])
    expect(await screen.findByRole('button', { name: 'O2026-0012' })).toBeInTheDocument()
  })

  it('says so when there are no entries', async () => {
    renderWallet(walletOf({ balanceMinor: 0, availableMinor: 0 }), [])
    expect(await screen.findByText('There are no entries yet.')).toBeInTheDocument()
  })

  it('loads more entries on request', async () => {
    const many = Array.from({ length: 21 }, (_, index) =>
      entryOf({ kind: 'expiry', amountMinor: -(index + 1) * 100, method: null }),
    )
    const user = userEvent.setup()
    renderWallet(walletOf(), many)
    await screen.findAllByText('Expired credit')
    expect(screen.getAllByText('Expired credit')).toHaveLength(10)
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => {
      expect(screen.getAllByText('Expired credit')).toHaveLength(20)
    })
    await user.click(screen.getByRole('button', { name: 'Load more' }))
    await waitFor(() => {
      expect(screen.getAllByText('Expired credit')).toHaveLength(21)
    })
    expect(screen.queryByRole('button', { name: 'Load more' })).not.toBeInTheDocument()
  })

  it('goes to the live payment as in G-P1 when one is found, with resume and cancel; a cancel brings the amounts back', async () => {
    const live = myPayment({ topUp: true, heldOrderId: null, holdExpiresAt: null, redirectUrl: GATEWAY_URL })
    server.use(
      topUpHandler(() => failure(409, 'PAYMENT_IN_PROGRESS', [PAYMENT_ID])),
      http.get(`${API}/me/payments/${PAYMENT_ID}`, () => HttpResponse.json(live)),
      http.post(`${API}/me/payments/${PAYMENT_ID}/cancel`, () =>
        HttpResponse.json({ ...live, status: 'cancelled', outcome: 'cancelled' }),
      ),
    )
    const user = userEvent.setup()
    renderWallet()
    await user.click(await screen.findByRole('button', { name: /^Top up CZK\s2,000$/ }))
    expect(await screen.findByText('A payment is already in progress')).toBeInTheDocument()
    expect(await screen.findByText(/CZK\s370/)).toBeInTheDocument()
    expect(screen.queryByRole('group', { name: 'Top up' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Continue the payment' }))
    expect(leavePage).toHaveBeenCalledWith(GATEWAY_URL)

    await user.click(screen.getByRole('button', { name: 'Cancel the payment' }))
    expect(await screen.findByRole('group', { name: 'Top up' })).toBeInTheDocument()
  })

  it.each([
    [409, 'CREDIT_TOP_UP_OFF', 'Credit top-ups are off'],
    [409, 'PAYMENT_METHOD_UNAVAILABLE', 'Online payment is not available here right now'],
    [502, 'GATEWAY_UNAVAILABLE', 'not answering'],
  ] as const)('shows a refusal %s %s and moves nothing', async (status, code, copy) => {
    server.use(topUpHandler(() => failure(status, code)))
    const user = userEvent.setup()
    renderWallet()
    await user.click(await screen.findByRole('button', { name: /^Top up CZK\s2,000$/ }))
    expect(await screen.findByText(new RegExp(copy, 'i'))).toBeInTheDocument()
    expect(leavePage).not.toHaveBeenCalled()
  })

  describe('with a debt', () => {
    const renderDebt = (wallet: Partial<WalletDto>, bookings = [debtBooking()]) => {
      server.use(debtBookingsHandler(bookings))
      return renderWallet(walletOf({ debtMinor: 18500, ...wallet }))
    }

    it('replaces "Dobít" with the debt, and draws what the server has: all of it', async () => {
      renderDebt({})
      expect(
        await screen.findByText(/^You owe CZK\s185\. You can book online again once it is paid\.$/),
      ).toBeInTheDocument()
      expect(screen.queryByRole('group', { name: 'Top up' })).not.toBeInTheDocument()
      expect(screen.queryByText("on the payment gateway's secure page")).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Pay from credit CZK\s185$/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Pay online CZK\s185$/ })).toBeInTheDocument()
      expect(screen.getByText('You can also pay at reception.')).toBeInTheDocument()
      expect(await screen.findByText('Cancellation fee · unpaid')).toBeInTheDocument()
      expect(screen.getByText(/Squash · .* · cancellation fee CZK\s185/)).toBeInTheDocument()
    })

    it('names what is left of a fee partly written off, not the whole of it', async () => {
      renderDebt({ debtMinor: 10000 }, [
        debtBooking({ fee: { amountMinor: 18500, outstandingMinor: 10000, waivedMinor: 8500 } }),
      ])
      expect(await screen.findByText(/Squash · .* · cancellation fee CZK\s100/)).toBeInTheDocument()
    })

    it('names a charge debt on a played booking, fee null: the rows sum to the total', async () => {
      renderDebt({ debtMinor: 5000 }, [
        debtBooking({
          status: 'completed',
          fee: null,
          owedMinor: 5000,
          payment: { state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor: 5000 },
        }),
      ])
      expect(await screen.findByText(/Squash · .* · unpaid booking CZK\s50/)).toBeInTheDocument()
      expect(screen.getByText('Unpaid booking · unpaid')).toBeInTheDocument()
    })

    it('a fee and a charge on one booking: their sum, under the name that holds for both', async () => {
      renderDebt({ debtMinor: 7000 }, [
        debtBooking({
          status: 'no_show',
          fee: { amountMinor: 2000, outstandingMinor: 2000, waivedMinor: 0 },
          owedMinor: 7000,
        }),
      ])
      expect(await screen.findByText(/Squash · .* · unpaid booking CZK\s70/)).toBeInTheDocument()
    })

    it('leaves out a booking that owes nothing past due, whatever its payment says', async () => {
      renderDebt({ debtMinor: 18500 }, [
        debtBooking(),
        debtBooking({
          id: 'b00c0000-0000-4000-8000-000000010014',
          status: 'completed',
          fee: null,
          owedMinor: 0,
          payment: { state: 'unpaid', payLater: false, settledMinor: 0, outstandingMinor: 5000 },
        }),
      ])
      await screen.findByText(/Squash · .* · cancellation fee CZK\s185/)
      expect(screen.queryByText(/unpaid booking/)).not.toBeInTheDocument()
    })

    it('draws part of it and says what stays owed', async () => {
      renderDebt({ debtMinor: 40000, balanceMinor: 10000, availableMinor: 10000 })
      expect(await screen.findByRole('button', { name: /^Pay from credit CZK\s100$/ })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: /^Pay online CZK\s400$/ })).toBeInTheDocument()
      expect(screen.getByText(/After paying from credit, CZK\s300 is left to pay\./)).toBeInTheDocument()
    })

    it('counts what a live payment holds back: the draw is the available figure, not the balance', async () => {
      renderDebt({ debtMinor: 40000, balanceMinor: 50000, availableMinor: 15000 })
      expect(await screen.findByRole('button', { name: /^Pay from credit CZK\s150$/ })).toBeInTheDocument()
    })

    it('offers the online payment as the filled button when there is no credit', async () => {
      renderDebt({ balanceMinor: 0, availableMinor: 0 })
      expect(await screen.findByRole('button', { name: /^Pay CZK\s185$/ })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Pay from credit/ })).not.toBeInTheDocument()
    })

    it('with no credit and no gateway it says reception, and offers nothing', async () => {
      const { topUp } = walletOf()
      renderDebt({ balanceMinor: 0, availableMinor: 0, topUp: { ...topUp, online: false } })
      expect(
        await screen.findByText(/^You owe CZK\s185\. You can book online again once it is paid at the front desk\.$/),
      ).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: /Pay/ })).not.toBeInTheDocument()
    })

    it('sends the figure it showed, reads the wallet again and says what was paid', async () => {
      const bodies: unknown[] = []
      let paid = false
      server.use(
        debtBookingsHandler([debtBooking()]),
        http.post(`${API}/me/debts/credit-spend`, async ({ request }) => {
          bodies.push(await request.json())
          paid = true
          return HttpResponse.json(
            [myPayment({ status: 'paid', outcome: 'paid', amountMinor: 18500, tender: 'credit' })],
            {
              status: 201,
            },
          )
        }),
        fullWalletHandler(() =>
          paid ? walletOf({ balanceMinor: 105500, availableMinor: 105500 }) : walletOf({ debtMinor: 18500 }),
        ),
        walletEntriesHandler([]),
      )
      const user = userEvent.setup()
      renderWithProviders(<WalletView />)
      await user.click(await screen.findByRole('button', { name: /^Pay from credit CZK\s185$/ }))
      expect(await screen.findByText(/^We paid CZK\s185 from your credit\.$/)).toBeInTheDocument()
      expect(bodies).toEqual([{ expectedMinor: 18500 }])
      expect(await screen.findByRole('group', { name: 'Top up' })).toBeInTheDocument()
      await waitFor(() => {
        expect(screen.getByText(/^CZK\s1,055$/)).toBeInTheDocument()
      })
    })

    it('on CREDIT_CHANGED moves nothing and shows the new figure', async () => {
      let changed = false
      server.use(
        debtBookingsHandler([debtBooking()]),
        http.post(`${API}/me/debts/credit-spend`, () => {
          changed = true
          return failure(409, 'CREDIT_CHANGED', ['5000'])
        }),
        fullWalletHandler(() =>
          walletOf({ debtMinor: 18500, ...(changed && { balanceMinor: 5000, availableMinor: 5000 }) }),
        ),
        walletEntriesHandler([]),
      )
      const user = userEvent.setup()
      renderWithProviders(<WalletView />)
      await user.click(await screen.findByRole('button', { name: /^Pay from credit CZK\s185$/ }))
      expect(await screen.findByText(/credit balance has changed/i)).toBeInTheDocument()
      expect(await screen.findByRole('button', { name: /^Pay from credit CZK\s50$/ })).toBeInTheDocument()
    })
  })

  it('gives a skeleton shaped like the page while it loads, then the page', async () => {
    server.use(
      http.get(`${API}/me/wallet`, async () => {
        await delay(SLOW_MS)
        return HttpResponse.json(walletOf())
      }),
      walletEntriesHandler([]),
    )
    renderWithProviders(<WalletView />)
    expect(await screen.findByRole('status', { name: 'Loading your credit' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Credit' })).toBeInTheDocument()
    expect(await screen.findByText(/^CZK\s1,240$/)).toBeInTheDocument()
  })

  it('names the error when the wallet cannot be read', async () => {
    server.use(
      fullWalletHandler(() => failure(409, 'PROFILE_NOT_FOUND')),
      walletEntriesHandler([]),
    )
    renderWithProviders(<WalletView />)
    expect(await screen.findByText('We could not load your credit.')).toBeInTheDocument()
  })

  it('accepts a drop of digits in the amount field', async () => {
    renderWallet()
    const field = await customField()
    fireEvent.change(field, { target: { value: 'x75y0' } })
    expect(field).toHaveValue('750')
  })
})
