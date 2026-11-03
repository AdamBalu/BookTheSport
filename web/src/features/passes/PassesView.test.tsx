import { generatePath, Route, Routes } from 'react-router'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { PASSES_ROUTE, PRODUCT_CHECKOUT_ROUTE, WALLET_ROUTE } from 'src/app/routes'
import { jihCentre, noOffersCentre, stenaCentre, vouchersOnlyCentre } from 'src/test/fixtures/centre-context'
import {
  deskShopHandler,
  entryCodeHandler,
  holdingsHandler,
  membershipOf,
  MIX_ID,
  passOf,
  productOf,
  shopHandler,
  voucherOf,
} from 'src/test/mocks/passes.mock'
import { failure } from 'src/test/mocks/respond'
import { fullWalletHandler, walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { PassesView } from './PassesView'

import type { HoldingsDto, MyShopProductDto, ShopProductDto } from 'src/api/model'

const renderPasses = (
  holdings: Partial<HoldingsDto> | Response = {},
  shop: MyShopProductDto[] = [],
  atDesk: ShopProductDto[] = [],
  debtMinor = 0,
) => {
  server.use(
    holdingsHandler(holdings),
    shopHandler(shop),
    deskShopHandler(atDesk),
    fullWalletHandler(walletOf({ debtMinor })),
  )
  return renderWithProviders(<PassesView />)
}

describe('PassesView with Rezervace off', () => {
  const renderAt = (centre: typeof stenaCentre, debtMinor = 0, shop: MyShopProductDto[] = []) => {
    server.use(
      holdingsHandler({ passes: [passOf()] }),
      shopHandler(shop),
      deskShopHandler([]),
      fullWalletHandler(walletOf({ debtMinor })),
      entryCodeHandler(),
    )
    return renderWithProviders(
      <Routes>
        <Route path={PASSES_ROUTE} element={<PassesView />} />
        <Route path={WALLET_ROUTE} element={<p>The wallet</p>} />
      </Routes>,
      { centre, route: PASSES_ROUTE },
    )
  }

  it('puts the entry code above what the customer holds', async () => {
    renderAt(stenaCentre)

    const code = await screen.findByRole('button', { name: 'Enlarge the entry code' })
    const pass = await screen.findByText('Mix 8')
    expect(code.compareDocumentPosition(pass)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('has no way to the wallet from the debt note, as there is none with Kredit off', async () => {
    renderAt(stenaCentre, 18500, [productOf()])

    expect(await screen.findByRole('status')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /185/u })).not.toBeInTheDocument()
  })

  it('stays on the page with Kredit off where nothing is on offer and nothing held', async () => {
    const empty = {
      ...stenaCentre,
      offers: { ...stenaCentre.offers, passes: false, memberships: false },
    }
    server.use(
      entryCodeHandler(),
      holdingsHandler({}),
      shopHandler([]),
      deskShopHandler([]),
      fullWalletHandler(walletOf()),
    )
    renderWithProviders(
      <Routes>
        <Route path={PASSES_ROUTE} element={<PassesView />} />
        <Route path={WALLET_ROUTE} element={<p>The wallet</p>} />
      </Routes>,
      { centre: empty, route: PASSES_ROUTE },
    )

    expect(await screen.findByRole('heading', { name: 'Vouchers' })).toBeInTheDocument()
    expect(screen.queryByText('The wallet')).not.toBeInTheDocument()
  })
})

describe('PassesView at a centre that offers none of it', () => {
  const renderAt = (holdings: Partial<HoldingsDto> | Response, shop: MyShopProductDto[] = []) => {
    server.use(holdingsHandler(holdings), shopHandler(shop), deskShopHandler([]), fullWalletHandler(walletOf()))
    return renderWithProviders(
      <Routes>
        <Route path={PASSES_ROUTE} element={<PassesView />} />
        <Route path={WALLET_ROUTE} element={<p>The wallet</p>} />
      </Routes>,
      { centre: noOffersCentre, route: PASSES_ROUTE },
    )
  }

  it('sends a customer who never held anything to the wallet', async () => {
    renderAt({})

    expect(await screen.findByText('The wallet')).toBeInTheDocument()
  })

  it('keeps the page and the tab for a customer holding a pass', async () => {
    renderAt({ passes: [passOf()] })

    expect(await screen.findByRole('progressbar', { name: 'Squash' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Credit' })).toHaveAttribute('href', WALLET_ROUTE)
    expect(screen.queryByText('The wallet')).not.toBeInTheDocument()
  })

  it('keeps them for what has ended, too: a pass, a membership or a voucher', async () => {
    renderAt({ vouchers: [voucherOf({ state: 'expired' })] })

    expect(await screen.findByRole('link', { name: 'Credit' })).toBeInTheDocument()
    expect(screen.queryByText('The wallet')).not.toBeInTheDocument()
  })

  it('says it could not load rather than leaving the page, when the holdings fail', async () => {
    renderAt(failure(500, 'NOT_FOUND'))

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByText('The wallet')).not.toBeInTheDocument()
  })
})

describe('PassesView with one kind of holding switched off', () => {
  const off = (module: 'passes' | 'vouchers') => ({ ...jihCentre, modules: { ...jihCentre.modules, [module]: false } })
  const renderOff = (centre: typeof jihCentre, holdings: Partial<HoldingsDto>) => {
    server.use(holdingsHandler(holdings), shopHandler([]), deskShopHandler([]), fullWalletHandler(walletOf()))
    return renderWithProviders(<PassesView />, { centre, route: PASSES_ROUTE })
  }
  const pdf = () => screen.queryByRole('button', { name: 'Download PDF' })

  it('Poukazy off: a voucher still says what is left, with no PDF to ask for', async () => {
    renderOff(off('vouchers'), { passes: [passOf()], vouchers: [voucherOf()] })

    expect(await screen.findByText('Poukaz 1 000 Kč')).toBeInTheDocument()
    expect(screen.getByText(/800/u)).toBeInTheDocument()
    expect(pdf()).not.toBeInTheDocument()
  })

  it('Poukazy on: the PDF is there', async () => {
    renderOff(off('passes'), { vouchers: [voucherOf()] })

    await screen.findByText('Poukaz 1 000 Kč')
    expect(pdf()).toBeInTheDocument()
  })

  it('Permanentky off: a pass and a membership read as held, with nothing to press', async () => {
    renderOff(off('passes'), { passes: [passOf()], memberships: [membershipOf()] })

    expect(await screen.findByText('Mix 8')).toBeInTheDocument()
    expect(screen.getByText('Členství roční')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Renew/u })).not.toBeInTheDocument()
    expect(screen.queryByRole('button')).not.toBeInTheDocument()
  })
})

describe('PassesView at a centre selling only vouchers', () => {
  const renderAt = (holdings: Partial<HoldingsDto>) => {
    server.use(holdingsHandler(holdings), shopHandler([]), deskShopHandler([]), fullWalletHandler(walletOf()))
    return renderWithProviders(<PassesView />, { centre: vouchersOnlyCentre, route: PASSES_ROUTE })
  }

  it('names the page and the tab for vouchers, and nothing for passes', async () => {
    renderAt({})

    expect(await screen.findByText('You have nothing here yet.')).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Vouchers' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Vouchers' })).toHaveAttribute('href', PASSES_ROUTE)
    expect(screen.queryByRole('link', { name: 'Passes' })).not.toBeInTheDocument()
  })

  it('stays "Passes" for a customer who holds one there', async () => {
    renderAt({ passes: [passOf()] })

    expect(await screen.findByRole('link', { name: 'Passes' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Passes' })).toBeInTheDocument()
  })
})

describe('PassesView at a centre on offer', () => {
  it('stays with nothing held and nothing to buy online, and shows no section for an empty kind', async () => {
    server.use(holdingsHandler({}), shopHandler([]), deskShopHandler([]), fullWalletHandler(walletOf()))
    renderWithProviders(<PassesView />, { centre: jihCentre })

    expect(await screen.findByText('You have nothing here yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Credit' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'My vouchers' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Buy' })).not.toBeInTheDocument()
  })
})

describe('PassesView', () => {
  it('shows a pass with a row and a bar per service, from the server', async () => {
    renderPasses({ passes: [passOf()] })

    const squash = await screen.findByRole('progressbar', { name: 'Squash' })
    expect(squash).toHaveAttribute('aria-valuenow', '3')
    expect(squash).toHaveAttribute('aria-valuemax', '5')
    expect(screen.getByText('3 of 5')).toBeInTheDocument()
    expect(screen.getByText('until 21/03/2027')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Credit' })).toHaveAttribute('href', WALLET_ROUTE)
  })

  it('reads one service as "Left", and a membership\'s free time by the service\'s name', async () => {
    const [squash] = passOf().allowances
    renderPasses({
      passes: [
        passOf({ name: 'Squash 10×', allowances: squash ? [squash] : [] }),
        passOf({ id: 'free', name: 'Free time', fromMembership: true, allowances: squash ? [squash] : [] }),
      ],
    })

    expect(await screen.findByRole('progressbar', { name: 'Left' })).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Squash' })).toBeInTheDocument()
  })

  it('says a service not booked online is used at reception, under that service alone', async () => {
    const [squash, tennis] = passOf().allowances
    if (!squash || !tennis) throw new Error('The fixture pass has two services.')
    renderPasses({
      passes: [
        passOf({ allowances: [squash, { ...tennis, bookable: false }] }),
        passOf({ id: 'free', name: 'Free time', fromMembership: true, allowances: [{ ...squash, bookable: false }] }),
      ],
    })

    await screen.findByRole('progressbar', { name: 'Tenis' })
    expect(screen.getAllByText('Use it at reception.')).toHaveLength(1)
    expect(screen.getByRole('progressbar', { name: 'Tenis' }).nextElementSibling).toHaveTextContent(
      'Use it at reception.',
    )
  })

  it('offers the PDF only for a voucher that has one, and says when one is being prepared', async () => {
    renderPasses({
      vouchers: [
        voucherOf(),
        voucherOf({ id: 'seeded', name: 'Seeded', last4: '1000', hasPdf: false }),
        voucherOf({ id: 'new', name: 'New', last4: null, state: 'preparing', hasPdf: false }),
      ],
    })

    expect(await screen.findByText('••••3F7K · until 31/03/2027')).toBeInTheDocument()
    expect(screen.getAllByRole('button', { name: 'Download PDF' })).toHaveLength(1)
    expect(screen.getByText('Being prepared')).toBeInTheDocument()
  })

  it('renews a membership on sale, with the price from the shop, and shows the badge in its last 30 days', async () => {
    const renewal = productOf({ id: membershipOf().renewProductId ?? '', kind: 'membership', priceMinor: 480000 })
    renderPasses(
      {
        memberships: [
          membershipOf({ endsOn: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10) }),
          membershipOf({ id: 'next', state: 'upcoming', startsOn: '2099-11-09', endsOn: '2100-11-08' }),
        ],
      },
      [renewal],
    )

    const link = await screen.findByRole('link', { name: /^Renew for a year · CZK.4,800$/ })
    expect(link).toHaveAttribute('href', generatePath(PRODUCT_CHECKOUT_ROUTE, { productId: renewal.id }))
    expect(screen.getAllByRole('link', { name: /^Renew/ })).toHaveLength(1)
    expect(screen.getByText(/^Ends in \d days?$/)).toBeInTheDocument()
    expect(screen.getByText(/valid from 09\/11\/2099 to 08\/11\/2100/)).toBeInTheDocument()
  })

  it('says what the renewal adds: the period on sale now, not the one bought', async () => {
    const renewal = productOf({
      id: membershipOf().renewProductId ?? '',
      kind: 'membership',
      priceMinor: 300000,
      periodMonths: 6,
    })
    renderPasses({ memberships: [membershipOf()] }, [renewal])

    expect(await screen.findByRole('link', { name: /^Renew for 6 months · CZK.3,000$/ })).toBeInTheDocument()
  })

  it('has no renewal when the product is off sale', async () => {
    renderPasses({ memberships: [membershipOf({ renewProductId: null })] })

    expect(await screen.findByText(/Členové group prices/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Renew/ })).not.toBeInTheDocument()
  })

  it('keeps what ended behind one button', async () => {
    const user = userEvent.setup()
    renderPasses({
      passes: [passOf({ state: 'expired', validUntil: '2026-10-31' })],
      vouchers: [voucherOf({ state: 'used_up', remainingMinor: 0, last4: '9C2D' })],
    })

    expect(await screen.findByText('You have nothing here yet.')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Ended (2)' }))
    expect(screen.getByText('Expired on 31/10/2026 · 5 of 7 left')).toBeInTheDocument()
    expect(screen.getByText('••••9C2D · all used')).toBeInTheDocument()
  })

  it('lists what can be bought, each opening its checkout', async () => {
    renderPasses({}, [productOf()])

    const row = await screen.findByRole('link', { name: /^Mix 8/ })
    expect(row).toHaveAttribute('href', generatePath(PRODUCT_CHECKOUT_ROUTE, { productId: MIX_ID }))
    expect(within(row).getByText('8 entries · valid for 6 months')).toBeInTheDocument()
  })

  it('has no "Buy" block when nothing can be bought', async () => {
    renderPasses({ passes: [passOf()] })

    await screen.findByRole('progressbar', { name: 'Squash' })
    expect(screen.queryByText('Buy')).not.toBeInTheDocument()
  })

  it("with no gateway the desk's products are there to read and open nothing", async () => {
    renderPasses({}, [], [productOf({ name: 'Tenis 5×' })])

    expect(await screen.findByText('Buy at the reception')).toBeInTheDocument()
    expect(screen.getByText('Tenis 5×')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Tenis/ })).not.toBeInTheDocument()
  })

  it('a debtor reads the note with the way to the debt; nothing opens a purchase, and no renewal is offered', async () => {
    const renewal = productOf({ id: membershipOf().renewProductId ?? '', kind: 'membership', name: 'Členství' })
    renderPasses({ memberships: [membershipOf()] }, [productOf(), renewal], [], 40000)

    expect(await screen.findByText('You have an unpaid debt. You can buy online once it is paid.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /^Pay the debt CZK.400$/ })).toHaveAttribute('href', WALLET_ROUTE)
    expect(screen.getByText('Mix 8')).toBeInTheDocument()
    expect(screen.getByText('8 entries · valid for 6 months')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Mix 8/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Renew/ })).not.toBeInTheDocument()
  })

  it('says so when the page cannot load, with the way to try again', async () => {
    renderPasses(failure(500, 'NOT_FOUND'))

    expect(await screen.findByText('We could not load your passes.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
  })

  it('a pass that has not started reads "Valid from", and is not among what has ended', async () => {
    renderPasses({ passes: [passOf({ state: 'upcoming', validFrom: '2030-01-10', validUntil: '2030-07-09' })] })

    expect(await screen.findByText('Valid from 10/01/2030')).toBeInTheDocument()
    expect(screen.queryByText('until 09/07/2030')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Ended/ })).not.toBeInTheDocument()
  })
})
