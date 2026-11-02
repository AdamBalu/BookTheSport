import { http, HttpResponse } from 'msw'
import { vi } from 'vitest'
import { screen } from '@testing-library/react'

import { jihCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { customerProfile, meHandler, staffMe } from 'src/test/mocks/me.mock'
import { walletOf } from 'src/test/mocks/wallet.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { appRoutes } from './router'
import {
  ADMIN_BENEFIT_CARDS_ROUTE,
  ADMIN_BOOKING_RULES_ROUTE,
  ADMIN_CREDIT_ROUTE,
  ADMIN_PRICE_LISTS_ROUTE,
  ADMIN_PRODUCTS_HOME_ROUTE,
  ADMIN_PRODUCTS_ROUTE,
  BOOK_ACTIVITY_ROUTE,
  BOOK_ROUTE,
  BOOKING_CONFIRMED_ROUTE,
  CHECK_IN_ROUTE,
  CHECKOUT_ROUTE,
  CHECKOUT_START_ROUTE,
  MY_BOOKING_ROUTE,
  MY_BOOKINGS_ROUTE,
  MY_ORDER_ROUTE,
  PASSES_ROUTE,
  PRODUCT_CHECKOUT_ROUTE,
  RECEPTION_CALENDAR_ROUTE,
  WALLET_ROUTE,
} from './routes'

import type { CentreModulesDto } from 'src/api/model'

// The gated views themselves: this spec is about which route shows one, not what they ask for.
vi.mock('src/features/booking/BookingView', () => ({ BookingView: () => 'the view' }))
vi.mock('src/features/booking-rules/BookingRulesView', () => ({ BookingRulesView: () => 'the view' }))
vi.mock('src/features/benefit-cards/BenefitCardsView', () => ({ BenefitCardsView: () => 'the view' }))
vi.mock('src/features/check-in/CheckInView', () => ({ CheckInView: () => 'the view' }))
vi.mock('src/features/checkout/CheckoutStartView', () => ({ CheckoutStartView: () => 'the view' }))
vi.mock('src/features/checkout/CheckoutView', () => ({ CheckoutView: () => 'the view' }))
vi.mock('src/features/checkout/ConfirmedView', () => ({ ConfirmedView: () => 'the view' }))
vi.mock('src/features/credit-settings/CreditSettingsView', () => ({ CreditSettingsView: () => 'the view' }))
vi.mock('src/features/my-bookings/BookingDetailView', () => ({ BookingDetailView: () => 'the view' }))
vi.mock('src/features/my-bookings/MyBookingsView', () => ({ MyBookingsView: () => 'the view' }))
vi.mock('src/features/my-bookings/MyOrderView', () => ({ MyOrderView: () => 'the view' }))
vi.mock('src/features/passes/PassesView', () => ({ PassesView: () => 'the view' }))
vi.mock('src/features/passes/ProductCheckoutView', () => ({ ProductCheckoutView: () => 'the view' }))
vi.mock('src/features/price-lists/PriceListsView', () => ({ PriceListsView: () => 'the view' }))
vi.mock('src/features/products/ProductsView', () => ({ ProductsView: () => 'the view' }))
vi.mock('src/features/reception-calendar/ReceptionCalendarView', () => ({ ReceptionCalendarView: () => 'the view' }))
vi.mock('src/features/wallet/WalletView', () => ({ WalletView: () => 'the view' }))

const WALLET_URL = 'http://localhost/api/me/wallet'
const NOT_FOUND = 'Page not found'
const FORBIDDEN = 'You do not have access to this page.'

type ModuleName = keyof CentreModulesDto

const off = (...names: ModuleName[]) => ({
  ...jihCentre,
  modules: { ...jihCentre.modules, ...Object.fromEntries(names.map((name) => [name, false])) },
})

const pathOf = (route: string) => route.replace(/:\w+/gu, 'some-id')

// Someone every guard but the module's lets through: a centre admin with a profile.
const renderRoute = (route: string, centre = jihCentre) =>
  renderWithProviders(<></>, { routes: appRoutes, route: pathOf(route), centre })

describe('the routes of a module switched off (design §9.1)', () => {
  beforeEach(() => {
    server.use(meHandler(() => ({ ...staffMe('centre_admin'), profile: { ...customerProfile, language: 'en' } })))
  })

  const gated: [string, ModuleName[]][] = [
    [BOOK_ROUTE, ['reservations']],
    [BOOK_ACTIVITY_ROUTE, ['reservations']],
    [CHECKOUT_START_ROUTE, ['reservations']],
    [CHECKOUT_ROUTE, ['reservations']],
    [BOOKING_CONFIRMED_ROUTE, ['reservations']],
    [MY_BOOKINGS_ROUTE, ['reservations']],
    [MY_BOOKING_ROUTE, ['reservations']],
    [MY_ORDER_ROUTE, ['reservations']],
    [PASSES_ROUTE, ['passes', 'vouchers']],
    [PRODUCT_CHECKOUT_ROUTE, ['passes', 'vouchers']],
    [RECEPTION_CALENDAR_ROUTE, ['reservations']],
    [ADMIN_BOOKING_RULES_ROUTE, ['reservations']],
    [ADMIN_PRICE_LISTS_ROUTE, ['reservations']],
    [ADMIN_CREDIT_ROUTE, ['credit']],
    [ADMIN_PRODUCTS_HOME_ROUTE, ['passes', 'vouchers']],
    [ADMIN_PRODUCTS_ROUTE, ['passes', 'vouchers']],
    [ADMIN_BENEFIT_CARDS_ROUTE, ['benefitCards']],
    [CHECK_IN_ROUTE, ['checkIn']],
  ]

  it.each(gated)('%s is not found with %j off', async (route, names) => {
    renderRoute(route, off(...names))

    expect(await screen.findByRole('heading', { name: NOT_FOUND })).toBeInTheDocument()
    expect(screen.queryByText('the view')).not.toBeInTheDocument()
  })

  it.each(gated)('%s shows its view with every module on', async (route) => {
    renderRoute(route)

    expect(await screen.findByText('the view')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: NOT_FOUND })).not.toBeInTheDocument()
  })

  it.each([
    [PASSES_ROUTE, 'vouchers'],
    [PRODUCT_CHECKOUT_ROUTE, 'passes'],
    [ADMIN_PRODUCTS_ROUTE, 'vouchers'],
  ] as const)('%s stays with only %s off', async (route, name) => {
    renderRoute(route, off(name))

    expect(await screen.findByText('the view')).toBeInTheDocument()
  })

  it('answers a route a customer has no profile for with "not found" before onboarding', async () => {
    server.use(meHandler(() => ({ ...staffMe('reception'), profile: null })))
    renderRoute(MY_BOOKINGS_ROUTE, stenaCentre)

    expect(await screen.findByRole('heading', { name: NOT_FOUND })).toBeInTheDocument()
  })

  it('tells a role too low so before it says anything of the module', async () => {
    server.use(meHandler(() => staffMe('reception')))
    renderRoute(ADMIN_PRICE_LISTS_ROUTE, stenaCentre)

    expect(await screen.findByRole('heading', { name: FORBIDDEN })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: NOT_FOUND })).not.toBeInTheDocument()
  })

  describe('the wallet', () => {
    it('is there with Kredit on, and nothing extra is asked for the gate', async () => {
      renderRoute(WALLET_ROUTE)

      expect(await screen.findByText('the view')).toBeInTheDocument()
    })

    it('stays with Kredit off for someone with a debt', async () => {
      server.use(http.get(WALLET_URL, () => HttpResponse.json(walletOf({ debtMinor: 25000 }))))
      renderRoute(WALLET_ROUTE, off('credit'))

      expect(await screen.findByText('the view')).toBeInTheDocument()
    })

    it('is not found with Kredit off and no debt', async () => {
      server.use(http.get(WALLET_URL, () => HttpResponse.json(walletOf({ debtMinor: 0 }))))
      renderRoute(WALLET_ROUTE, off('credit'))

      expect(await screen.findByRole('heading', { name: NOT_FOUND })).toBeInTheDocument()
    })

    it('shows the way on when the debt is gone, as one paid at the desk ends the page', async () => {
      server.use(http.get(WALLET_URL, () => HttpResponse.json(walletOf({ debtMinor: 0 }))))
      renderRoute(WALLET_ROUTE, off('credit'))

      expect(await screen.findByRole('link', { name: 'My bookings' })).toHaveAttribute('href', MY_BOOKINGS_ROUTE)
    })

    it('is not found at a centre with no reservations and no credit, with nothing asked', async () => {
      const asked = vi.fn()
      server.use(
        http.get(WALLET_URL, () => {
          asked()
          return HttpResponse.json(walletOf({ debtMinor: 25000 }))
        }),
      )
      renderRoute(WALLET_ROUTE, stenaCentre)

      expect(await screen.findByRole('heading', { name: NOT_FOUND })).toBeInTheDocument()
      expect(asked).not.toHaveBeenCalled()
    })
  })
})
