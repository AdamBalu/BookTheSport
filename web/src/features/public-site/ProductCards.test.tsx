import { getI18n } from 'react-i18next'
import { Route, Routes } from 'react-router'
import { delay, http, HttpResponse } from 'msw'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { PRODUCT_CHECKOUT_ROUTE } from 'src/app/routes'
import { RequireSignIn } from 'src/auth/RequireSignIn'
import { stenaCentre } from 'src/test/fixtures/centre-context'
import { publicProductOf, publicProductsHandler } from 'src/test/mocks/publicSite.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { ProductCards } from './ProductCards'
import { productTileCaption } from './productTile.format'

import type { PublicProductDto } from 'src/api/model'

const PUBLIC_PRODUCTS_URL = 'http://localhost/api/site/public/products'
const MEMBERSHIP: Partial<PublicProductDto> = {
  kind: 'membership',
  name: 'Měsíční členství',
  validityMonths: null,
  periodMonths: 1,
  items: [],
}

const renderCards = (...products: ReturnType<typeof publicProductOf>[]) => {
  server.use(publicProductsHandler(products))
  return renderWithProviders(<ProductCards />, { signedIn: false, centre: stenaCentre })
}

describe('ProductCards', () => {
  it('links a product sold online to its checkout, in the order the API gives', async () => {
    const pass = publicProductOf()
    renderCards(pass, publicProductOf({ ...MEMBERSHIP, id: 'ab100000-0000-4000-8000-000000000011' }))

    const tile = await screen.findByRole('link', { name: 'Buy 10 vstupů' })
    expect(tile).toHaveAttribute('href', `/credit/passes/buy/${pass.id}`)
    expect(tile).toHaveAccessibleDescription(/10 entries · valid for 6 months/u)
    expect(tile).toHaveTextContent(/CZK\s1,900/u)
    const links = screen.getAllByRole('link').map((link) => link.getAttribute('aria-label'))
    expect(links).toEqual(['Buy 10 vstupů', 'Buy Měsíční členství'])
  })

  it('sends a guest following a tile to sign in, and back to that checkout', async () => {
    const pass = publicProductOf()
    server.use(publicProductsHandler([pass]))
    const { auth } = renderWithProviders(
      <Routes>
        <Route path="/" element={<ProductCards />} />
        <Route
          path={PRODUCT_CHECKOUT_ROUTE}
          element={
            <RequireSignIn>
              <p>The checkout</p>
            </RequireSignIn>
          }
        />
      </Routes>,
      { signedIn: false, centre: stenaCentre },
    )

    await userEvent.setup().click(await screen.findByRole('link', { name: 'Buy 10 vstupů' }))

    await waitFor(() => {
      expect(auth.signinRedirect).toHaveBeenCalledWith(
        expect.objectContaining({ state: { returnTo: `/credit/passes/buy/${pass.id}` } }),
      )
    })
  })

  it('gives a product only the desk sells no link, its price and "Buy at reception"', async () => {
    renderCards(publicProductOf({ name: '1 vstup', onlinePurchase: false, priceMinor: 22000 }))

    expect(await screen.findByText('1 vstup')).toBeInTheDocument()
    expect(screen.getByText('Buy at reception')).toBeInTheDocument()
    expect(screen.getByText(/CZK\s220/u)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('groups the products by kind, each with its first four and the rest behind "Show all"', async () => {
    const pass = (n: number) =>
      publicProductOf({ id: `ab100000-0000-4000-8000-00000000010${String(n)}`, name: `Pass ${String(n)}` })
    const membership = publicProductOf({ ...MEMBERSHIP, id: 'ab100000-0000-4000-8000-000000000201' })
    renderCards(pass(1), membership, ...[2, 3, 4, 5, 6].map(pass))
    const user = userEvent.setup()

    const entries = await screen.findByRole('region', { name: 'Entries and passes' })
    const memberships = screen.getByRole('region', { name: 'Memberships' })
    const named = (region: HTMLElement) =>
      within(region)
        .getAllByRole('link')
        .map((link) => link.getAttribute('aria-label'))
    expect(named(entries)).toEqual(['Buy Pass 1', 'Buy Pass 2', 'Buy Pass 3', 'Buy Pass 4'])
    expect(named(memberships)).toEqual(['Buy Měsíční členství'])
    expect(within(memberships).queryByRole('button')).not.toBeInTheDocument()

    const showAll = within(entries).getByRole('button', { name: 'Show all (6)' })
    expect(showAll).toHaveAttribute('aria-expanded', 'false')
    await user.click(showAll)

    expect(named(entries)).toEqual(['Buy Pass 1', 'Buy Pass 2', 'Buy Pass 3', 'Buy Pass 4', 'Buy Pass 5', 'Buy Pass 6'])
    await user.click(within(entries).getByRole('button', { name: 'Show fewer' }))
    expect(named(entries)).toHaveLength(4)
  })

  it('has no kind headings when everything is one kind', async () => {
    renderCards(publicProductOf())

    await screen.findByRole('link', { name: 'Buy 10 vstupů' })
    expect(screen.queryByRole('heading', { name: 'Entries and passes' })).not.toBeInTheDocument()
  })

  it('shows a name with markup as text', async () => {
    renderCards(publicProductOf({ name: '<script>alert(1)</script>', onlinePurchase: false }))

    expect(await screen.findByText('<script>alert(1)</script>')).toBeInTheDocument()
    expect(document.querySelector('section script')).toBeNull()
  })

  it('shows skeleton tiles under the real heading while it loads', async () => {
    server.use(
      http.get(PUBLIC_PRODUCTS_URL, async () => {
        await delay('infinite')
        return HttpResponse.json([])
      }),
    )
    renderWithProviders(<ProductCards />, { signedIn: false, centre: stenaCentre })

    expect(await screen.findByRole('status', { name: 'Loading what is on offer…' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Buy' })).toBeInTheDocument()
  })

  it('has no section when nothing is on sale', async () => {
    let asked = false
    server.use(
      publicProductsHandler([], () => {
        asked = true
      }),
    )
    renderWithProviders(<ProductCards />, { signedIn: false, centre: stenaCentre })

    await waitFor(() => {
      expect(asked).toBe(true)
    })
    await waitFor(() => {
      expect(screen.queryByRole('heading', { name: 'Buy' })).not.toBeInTheDocument()
    })
    expect(screen.queryByText('Student status is verified at reception.')).not.toBeInTheDocument()
  })

  it('has no section when the read fails', async () => {
    server.use(http.get(PUBLIC_PRODUCTS_URL, () => new HttpResponse(null, { status: 500 })))
    renderWithProviders(<ProductCards />, { signedIn: false, centre: stenaCentre })

    await waitFor(
      () => {
        expect(screen.queryByRole('heading', { name: 'Buy' })).not.toBeInTheDocument()
      },
      { timeout: 4000 },
    )
  })

  it('names the student status only where the centre has a document group', async () => {
    renderCards(publicProductOf())

    expect(await screen.findByText('Student status is verified at reception.')).toBeInTheDocument()
  })

  it('leaves the student caption out without a document group', async () => {
    server.use(publicProductsHandler([publicProductOf()]))
    renderWithProviders(<ProductCards />, {
      signedIn: false,
      centre: { ...stenaCentre, offers: { ...stenaCentre.offers, documentGroup: false } },
    })

    await screen.findByRole('link', { name: 'Buy 10 vstupů' })
    expect(screen.queryByText('Student status is verified at reception.')).not.toBeInTheDocument()
  })
})

describe('productTileCaption', () => {
  const caption = (change: Parameters<typeof publicProductOf>[0]) => {
    const { t, language } = getI18n()
    return productTileCaption(publicProductOf(change), language, t)
  }
  const uses = (count: number) => [{ activityName: 'Lezení', uses: count }]

  beforeEach(async () => {
    await act(() => getI18n().changeLanguage('cs'))
  })

  it.each([
    [1, 1, '1 vstup · platí 1 měsíc'],
    [2, 2, '2 vstupy · platí 2 měsíce'],
    [5, 5, '5 vstupů · platí 5 měsíců'],
    [10, 6, '10 vstupů · platí 6 měsíců'],
  ])('a pass of %i entries for %i months', (count, validityMonths, expected) => {
    expect(caption({ items: uses(count), validityMonths })).toBe(expected)
  })

  it('adds up the uses of a pass over several sports', () => {
    expect(
      caption({
        items: [
          { activityName: 'Lezení', uses: 3 },
          { activityName: 'Boulder', uses: 2 },
        ],
      }),
    ).toBe('5 vstupů · platí 6 měsíců')
  })

  it('a fixed end date, and no limit at all', () => {
    expect(caption({ validityMonths: null, validUntilDate: '2027-04-30' })).toBe('10 vstupů · platí do 30. 4. 2027')
    expect(caption({ validityMonths: null })).toBe('10 vstupů')
  })

  it.each([
    [1, 'Členství na 1 měsíc'],
    [3, 'Členství na 3 měsíce'],
    [12, 'Členství na 12 měsíců'],
  ])('a membership of %i months', (periodMonths, expected) => {
    expect(caption({ ...MEMBERSHIP, periodMonths })).toBe(expected)
  })

  it('a voucher says only how long it lasts', () => {
    expect(caption({ kind: 'gift_voucher', items: [], validityMonths: 12 })).toBe('platí 12 měsíců')
    expect(caption({ kind: 'gift_voucher', items: [], validityMonths: null })).toBe('')
  })
})
