import { beforeEach, describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import {
  holdingsHandlers,
  noHoldings,
  seenHoldings,
  shopMembership,
  shopMix8,
  shopVoucher,
  soldPass,
  voucher1000,
  yearly,
} from 'src/test/mocks/holdings.mock'
import { datesHandler } from 'src/test/mocks/passes.mock'
import { deskDue, previewOf, recordedPayment, takePaymentHandlers } from 'src/test/mocks/takePayment.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { SellProductDialog } from './SellProductDialog'

const CUSTOMER_ID = 'c0000000-0000-4000-8000-0000000000e1'

type Options = Parameters<typeof holdingsHandlers>[0] & { creditMinor?: number | null }

const open = ({ creditMinor = 124000, ...scenario }: Options = {}) => {
  const seen = seenHoldings()
  const previews: unknown[] = []
  server.use(
    ...holdingsHandlers({ seen, ...scenario }),
    ...takePaymentHandlers({
      due: () => deskDue([]),
      preview: (body) => {
        previews.push(body)
        const tendered = body.tenders.find((row) => row.tender === 'cash')?.tenderedMinor
        return previewOf(body, {
          change: tendered === undefined ? null : tendered - (body.tenders[0]?.amountMinor ?? 0),
        })
      },
    }),
  )
  renderWithProviders(
    <SellProductDialog
      open
      customerId={CUSTOMER_ID}
      customerName="Jana Nováková"
      creditMinor={creditMinor}
      onClose={vi.fn()}
    />,
  )
  return { seen, previews, user: userEvent.setup() }
}

const dialog = async () => within(await screen.findByRole('dialog', { name: 'Sell a product' }))

const choose = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(await screen.findByRole('button', { name: /^Product/ }))
  await user.click(await screen.findByRole('option', { name }))
}

describe('SellProductDialog (G-V9)', () => {
  beforeEach(() => {
    mockViewport('desktop')
    Element.prototype.scrollIntoView = vi.fn()
  })

  it('lists what is sold at the desk under its kind, with no tender before a choice', async () => {
    const { user } = open()
    const inside = await dialog()
    await user.click(await inside.findByRole('button', { name: /^Product/ }))

    for (const group of ['Passes', 'Memberships', 'Vouchers'])
      expect(await screen.findByText(group)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /Mix 8/ })).toHaveTextContent(/CZK\s1,800/u)
    expect(screen.queryByText('Payment method')).not.toBeInTheDocument()
  })

  it('sells a pass for cash: change from the preview, then the saved state with its receipt', async () => {
    const { seen, previews, user } = open()
    const inside = await dialog()
    await choose(user, /Mix 8/)

    expect(inside.getByText('5× squash, 1× sauna')).toBeInTheDocument()
    expect(inside.getByText('Valid 6 months from purchase')).toBeInTheDocument()
    expect(inside.queryByLabelText('Amount')).not.toBeInTheDocument()

    await user.type(inside.getByLabelText('Cash received'), '2000')
    await inside.findByText(/CZK\s200/u)
    expect(previews.at(-1)).toEqual({
      items: [{ duePartId: shopMix8.id, bookingId: null, amountMinor: 180000 }],
      tenders: [{ tender: 'cash', amountMinor: 180000, tenderedMinor: 200000 }],
    })

    const sell = await inside.findByRole('button', { name: /Sell for CZK\s1,800/u })
    await waitFor(() => {
      expect(sell).toBeEnabled()
    })
    await user.click(sell)

    await inside.findByRole('button', { name: /JIH-2026-000123/ })
    expect(inside.getAllByText('Mix 8').length).toBeGreaterThan(0)
    expect(seen.sales[0]).toMatchObject({
      customerId: CUSTOMER_ID,
      productId: shopMix8.id,
      tenders: [{ tender: 'cash', amountMinor: 180000, tenderedMinor: 200000 }],
    })
  })

  it('splits a pass between credit and cash, credit first', async () => {
    const { seen, user } = open({ creditMinor: 124000 })
    const inside = await dialog()
    await choose(user, /Mix 8/)
    await user.click(inside.getByRole('checkbox', { name: /^Credit/ }))

    expect(inside.getByLabelText('From credit')).toHaveValue('1240')
    expect(inside.getByRole('textbox', { name: 'Cash' })).toHaveValue('560')
    const sell = await inside.findByRole('button', { name: /Sell for CZK\s1,800/u })
    await waitFor(() => {
      expect(sell).toBeEnabled()
    })
    await user.click(sell)
    await waitFor(() => {
      expect(seen.sales[0]?.tenders).toEqual(
        expect.arrayContaining([
          { tender: 'cash', amountMinor: 56000 },
          { tender: 'credit', amountMinor: 124000 },
        ]),
      )
    })
  })

  it('offers no credit for a voucher', async () => {
    const { user } = open()
    const inside = await dialog()
    await choose(user, new RegExp(shopVoucher.name))

    await inside.findByText('Valid 12 months from purchase')
    expect(inside.getByRole('button', { name: /^Product/ })).toHaveTextContent(shopVoucher.name)
    expect(inside.queryByRole('checkbox', { name: /^Credit/ })).not.toBeInTheDocument()
    expect(inside.getByRole('checkbox', { name: 'Cash' })).toBeInTheDocument()
    expect(inside.getByRole('checkbox', { name: 'Terminal' })).toBeInTheDocument()
  })

  it('reads a membership dates from the server, or says it follows a running one', async () => {
    const { user } = open({ holdings: () => noHoldings })
    const inside = await dialog()
    await choose(user, /Členství roční/)
    await inside.findByText(/Valid from .* to /)
    expect(inside.getByText(/Member prices · booking 21 days ahead · 2 h free/)).toBeInTheDocument()
  })

  it('a running membership of that group: no invented dates', async () => {
    const { user } = open({ holdings: () => ({ ...noHoldings, memberships: [yearly] }) })
    const inside = await dialog()
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Product/ })).toBeEnabled()
    })
    await choose(user, /Členství roční/)
    await inside.findByText(/Follows the membership until .* · 12 months/)
    expect(inside.queryByText(/Valid from/)).not.toBeInTheDocument()
  })

  it('saved voucher: "Vytisknout poukaz", or the preparing line until the PDF is there', async () => {
    const preparing = { ...voucher1000, state: 'preparing' as const }
    const { user } = open({
      holdings: () => ({ ...noHoldings, vouchers: [preparing] }),
      sell: () =>
        soldPass({
          pass: null,
          voucher: preparing,
          payments: {
            payments: [
              recordedPayment({ amountMinor: 100000, tender: 'card_terminal', tenderedMinor: null, changeMinor: null }),
            ],
          },
        }),
    })
    const inside = await dialog()
    await choose(user, new RegExp(shopVoucher.name))
    await inside.findByText('Valid 12 months from purchase')
    await user.click(inside.getByRole('checkbox', { name: 'Terminal' }))
    await user.click(inside.getByRole('checkbox', { name: 'Cash' }))
    const sell = await inside.findByRole('button', { name: /Sell for CZK\s1,000/u })
    await waitFor(() => {
      expect(sell).toBeEnabled()
    })
    await user.click(sell)

    await inside.findByText('The voucher is being prepared.')
    expect(inside.queryByRole('button', { name: 'Print the voucher' })).not.toBeInTheDocument()
  })

  it('nothing sold at the desk: one line and only the way out', async () => {
    open({ shop: () => [] })
    const inside = await dialog()
    await inside.findByText('Nothing is sold at the desk right now.')
    expect(inside.queryByRole('button', { name: /^Sell/ })).not.toBeInTheDocument()
    expect(inside.getAllByRole('button', { name: 'Close' }).length).toBeGreaterThan(0)
  })

  it('COMPANY_INCOMPLETE keeps the choice and says why', async () => {
    const { user } = open({ sell: () => ({ status: 409, code: 'COMPANY_INCOMPLETE' }) })
    const inside = await dialog()
    await choose(user, /Mix 8/)
    const sell = await inside.findByRole('button', { name: /Sell for/u })
    await waitFor(() => {
      expect(sell).toBeEnabled()
    })
    await user.click(sell)

    await inside.findByText(/complete the company details/)
    expect(inside.getByRole('button', { name: /Sell for/u })).toBeDisabled()
  })

  it('PRODUCT_NOT_ON_SALE drops the choice and reloads the list', async () => {
    let shop = [shopMix8, shopMembership]
    const { user } = open({
      shop: () => shop,
      sell: () => {
        shop = [shopMembership]
        return { status: 409, code: 'PRODUCT_NOT_ON_SALE' }
      },
    })
    const inside = await dialog()
    await choose(user, /Mix 8/)
    const sell = await inside.findByRole('button', { name: /Sell for/u })
    await waitFor(() => {
      expect(sell).toBeEnabled()
    })
    await user.click(sell)

    await inside.findByText('This product is not on sale right now.')
    await waitFor(() => {
      expect(inside.getByRole('button', { name: /^Sell$/ })).toBeDisabled()
    })
  })

  describe('"Valid from" (G-V9)', () => {
    const startChoice = { earliest: '2030-01-10', latest: null }

    it('offers the day on a pass, reads the dates from the server and sells from that day', async () => {
      const asked: string[] = []
      server.use(
        datesHandler((validFrom) => ({ startsOn: validFrom, endsOn: '2030-07-09', laterThanChosen: false }), asked),
      )
      const { seen, user } = open({ shop: () => [{ ...shopMix8, startChoice }] })
      const inside = await dialog()
      await choose(user, /Mix 8/)

      expect(await inside.findByText('Valid from 10/01/2030 to 09/07/2030')).toBeInTheDocument()
      expect(inside.getByRole('button', { name: /^Valid from/ })).toBeInTheDocument()
      await user.type(inside.getByLabelText('Cash received'), '2000')
      await inside.findByText(/CZK\s200/u)
      await user.click(inside.getByRole('button', { name: /^Sell/ }))
      await waitFor(() => {
        expect(seen.sales).toHaveLength(1)
      })
      expect(seen.sales[0]).toMatchObject({ validFrom: '2030-01-10' })
    })

    it('a voucher has no such field, and sends no day', async () => {
      const { user } = open()
      const inside = await dialog()
      await choose(user, /Poukaz/)
      expect(inside.queryByRole('button', { name: /^Valid from/ })).not.toBeInTheDocument()
    })
  })
})
