import { Route, Routes } from 'react-router'
import { screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { ADMIN_CREDIT_ROUTE, ADMIN_PRODUCTS_HOME_ROUTE, ADMIN_PRODUCTS_ROUTE } from 'src/app/routes'
import { CreateRefundDialog } from 'src/components/payment/CreateRefundDialog'
import { TakePaymentDialog } from 'src/components/payment/TakePaymentDialog'
import { SellProductDialog } from 'src/components/product-sale/SellProductDialog'
import { ProductsHomeRedirect } from 'src/components/product-tabs/ProductsHomeRedirect'
import { ProductTabs } from 'src/components/product-tabs/ProductTabs'
import { jihCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { catalogueStore } from 'src/test/mocks/catalogue.mock'
import { companyStore } from 'src/test/mocks/company.mock'
import { groupsStore } from 'src/test/mocks/customerGroups.mock'
import { row } from 'src/test/mocks/customersList.mock'
import { deskPayment, deskPaymentHandlers } from 'src/test/mocks/dailyPayments.mock'
import { holdingsHandlers, shopMembership, shopMix8, shopVoucher } from 'src/test/mocks/holdings.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { refusedRoutes } from 'src/test/mocks/moduleOff.mock'
import { hoursStore } from 'src/test/mocks/openingHours.mock'
import { productsStore } from 'src/test/mocks/products.mock'
import { bookingItem, deskDue, previewOf, takePaymentHandlers } from 'src/test/mocks/takePayment.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { mockViewport } from 'src/test/viewport'

import { CompanyView } from './company/CompanyView'
import { CustomerGroupsView } from './customer-groups/CustomerGroupsView'
import { CustomersTable } from './customers/list/CustomersTable'
import { OpeningHoursView } from './opening-hours/OpeningHoursView'
import { ProductsView } from './products/ProductsView'

import type { CentreContextDto, CentreModulesDto } from 'src/api/model'

const centreWith = (off: Partial<CentreModulesDto>): CentreContextDto => ({
  ...jihCentre,
  modules: { ...jihCentre.modules, ...off },
})

beforeEach(() => {
  mockViewport('desktop')
  Element.prototype.scrollIntoView = vi.fn()
  server.use(meHandler(() => staffMe('centre_admin')))
})

describe('Produkty (§9.5)', () => {
  const renderProducts = (tab: string, centre: CentreContextDto, path = `/admin/products/${tab}`) => {
    const refused = refusedRoutes('/discount-codes')
    server.use(
      ...refused.handlers,
      ...productsStore().handlers,
      ...catalogueStore().handlers,
      ...groupsStore().handlers,
    )
    renderWithProviders(
      <Routes>
        <Route path={ADMIN_PRODUCTS_HOME_ROUTE} element={<ProductsHomeRedirect />} />
        <Route path={ADMIN_PRODUCTS_ROUTE} element={<ProductsView />} />
      </Routes>,
      { route: path, centre },
    )
    return refused.asked
  }
  const tabs = async () => {
    const nav = within(await screen.findByRole('navigation', { name: 'Products' }))
    return nav.getAllByRole('link').map((link) => link.textContent)
  }

  it('every module on: every tab', async () => {
    renderProducts('passes', jihCentre)

    expect(await tabs()).toEqual(['Passes', 'Memberships', 'Vouchers', 'Discount codes', 'Credit'])
  })

  it('stena: passes and memberships; a credit tab that would lead to not-found is gone', async () => {
    renderProducts('passes', stenaCentre)

    expect(await tabs()).toEqual(['Passes', 'Memberships'])
  })

  it.each([
    ['vouchers', stenaCentre, 'Passes'],
    ['codes', stenaCentre, 'Passes'],
    ['passes', centreWith({ passes: false, benefitCards: false }), 'Vouchers'],
    ['memberships', centreWith({ passes: false, benefitCards: false }), 'Vouchers'],
  ])('a direct link to the off tab %s goes to the first on tab', async (tab, centre, first) => {
    const asked = renderProducts(tab, centre)

    await waitFor(async () => {
      const nav = within(await screen.findByRole('navigation', { name: 'Products' }))
      expect(nav.getByRole('link', { name: first })).toHaveAttribute('aria-current', 'page')
    })
    expect(asked).toEqual([])
  })

  it('"Produkty" opens on the first tab this centre has', async () => {
    renderProducts('', centreWith({ passes: false, benefitCards: false }), '/admin/products')

    const nav = within(await screen.findByRole('navigation', { name: 'Products' }))
    expect(nav.getByRole('link', { name: 'Vouchers' })).toHaveAttribute('aria-current', 'page')
  })

  it('credit alone draws no tab bar', () => {
    renderWithProviders(<ProductTabs />, {
      centre: centreWith({ passes: false, vouchers: false, reservations: true }),
      route: ADMIN_CREDIT_ROUTE,
    })

    expect(screen.queryByRole('navigation', { name: 'Products' })).not.toBeInTheDocument()
  })

  it('stena: a pass says nothing of credit or of how long a booking takes', async () => {
    renderProducts('passes', stenaCentre)

    expect(await screen.findByText('The customer buys it in their account and pays by card')).toBeInTheDocument()
    expect(screen.queryByText(/shortest booking/)).not.toBeInTheDocument()
  })

  it('stena: a membership has no booking horizon and no free hours', async () => {
    renderProducts('memberships', stenaCentre)

    await screen.findByRole('radiogroup', { name: 'Products' })
    await screen.findAllByLabelText('Name')
    expect(screen.queryByLabelText('Book ahead')).not.toBeInTheDocument()
    expect(screen.queryByText('Free hours')).not.toBeInTheDocument()
  })

  it('with Online platby off, nothing offers selling online', async () => {
    renderProducts('passes', centreWith({ onlinePayments: false }))

    await screen.findAllByLabelText('Name')
    expect(screen.queryByRole('switch', { name: 'Sell online' })).not.toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Sell at reception' })).toBeInTheDocument()
  })
})

describe('OpeningHoursView (§9.5)', () => {
  it('Rezervace off: the week and the exceptions; no closures, no courts asked, no scope', async () => {
    const refused = refusedRoutes('/catalogue/resources', '/catalogue/activities', '/resource-closures')
    server.use(...refused.handlers, ...hoursStore().handlers)
    renderWithProviders(<OpeningHoursView />, { centre: stenaCentre })

    expect(await screen.findByRole('form', { name: 'Weekly schedule' })).toBeInTheDocument()
    expect(await screen.findByRole('region', { name: 'Exceptions' })).toBeInTheDocument()
    expect(screen.queryByRole('region', { name: 'Court closures' })).not.toBeInTheDocument()
    expect(screen.queryByText(/bookings/i)).not.toBeInTheDocument()
    expect(refused.asked).toEqual([])
  })
})

describe('CustomerGroupsView (§9.5)', () => {
  const openNew = async (centre: CentreContextDto) => {
    server.use(...groupsStore().handlers)
    renderWithProviders(<CustomerGroupsView />, { centre })
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'New group' }))
    return { user, dialog: screen.getByRole('dialog') }
  }
  const kinds = async (user: ReturnType<typeof userEvent.setup>, dialog: HTMLElement) => {
    await user.click(within(dialog).getByRole('radio', { name: /Verified at reception/ }))
    await user.click(within(dialog).getByRole('button', { name: /^Group membership validity/ }))
    return screen.findAllByRole('option')
  }

  it('Studentský status off: no document option', async () => {
    const { user, dialog } = await openNew(centreWith({ studentStatus: false }))

    const options = await kinds(user, dialog)
    expect(options.map((option) => option.textContent)).not.toContain('Until the document expires')
  })

  it('Studentský status on: the document option', async () => {
    const { user, dialog } = await openNew(jihCentre)

    const options = await kinds(user, dialog)
    expect(options.map((option) => option.textContent)).toContain('Until the document expires')
  })

  it('Rezervace off: nothing speaks of price lists', async () => {
    const { dialog } = await openNew(stenaCentre)

    expect(screen.queryByText(/price list/i)).not.toBeInTheDocument()
    expect(within(dialog).queryByText(/price list/i)).not.toBeInTheDocument()
  })

  it('Permanentky off: no group by membership to create', async () => {
    const { dialog } = await openNew(centreWith({ passes: false, benefitCards: false }))

    expect(within(dialog).queryByRole('radio', { name: /By membership/ })).not.toBeInTheDocument()
  })
})

describe('CompanyView (§9.5)', () => {
  it('Online platby off: the documents alone, no gateway asked', async () => {
    const refused = refusedRoutes('/payment-gateway')
    const store = companyStore()
    server.use(...refused.handlers, ...store.handlers)
    renderWithProviders(<CompanyView />, { centre: centreWith({ onlinePayments: false }) })

    expect(await screen.findByRole('region', { name: 'Company details' })).toBeInTheDocument()
    expect(screen.queryByText('Comgate payment gateway')).not.toBeInTheDocument()
    expect(screen.getByText('What the documents print')).toBeInTheDocument()
    expect(refused.asked).toEqual([])
  })
})

describe('the customers list', () => {
  const renderList = (centre: CentreContextDto) => {
    renderWithProviders(<CustomersTable rows={[row('1', {})]} busy={false} />, { centre })
  }

  it('every module on: the Credit and Bookings columns', () => {
    renderList(jihCentre)

    expect(screen.getByRole('columnheader', { name: 'Credit' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Bookings' })).toBeInTheDocument()
  })

  it('stena: neither', () => {
    renderList(stenaCentre)

    expect(screen.queryByRole('columnheader', { name: 'Credit' })).not.toBeInTheDocument()
    expect(screen.queryByRole('columnheader', { name: 'Bookings' })).not.toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Last visit' })).toBeInTheDocument()
  })

  it('on a phone: no credit figure with Kredit off', () => {
    vi.restoreAllMocks()
    mockViewport('phone')
    renderWithProviders(<CustomersTable rows={[row('1', { creditMinor: 12300 })]} busy={false} />, {
      centre: stenaCentre,
    })

    expect(screen.queryByText(/123/)).not.toBeInTheDocument()
  })
})

describe('the money dialogs (§9.5)', () => {
  describe('TakePaymentDialog', () => {
    const open = (centre: CentreContextDto) => {
      server.use(...takePaymentHandlers({ due: () => deskDue([bookingItem]), preview: (body) => previewOf(body) }))
      renderWithProviders(<TakePaymentDialog query={{ bookingId: bookingItem.bookingId ?? '' }} onClose={vi.fn()} />, {
        centre,
      })
      return screen.findByRole('dialog', { name: 'Take payment' })
    }

    it('every module on: credit and voucher tiles', async () => {
      const inside = within(await open(jihCentre))

      await inside.findByRole('checkbox', { name: 'Cash' })
      expect(inside.getByRole('checkbox', { name: 'Voucher' })).toBeInTheDocument()
    })

    it.each([
      ['Kredit', { credit: false }, /^Credit/],
      ['Poukazy', { vouchers: false }, /^Voucher/],
    ])('%s off: no such tile', async (_module, off, name) => {
      const inside = within(await open(centreWith(off)))

      await inside.findByRole('checkbox', { name: 'Cash' })
      expect(inside.queryByRole('checkbox', { name })).not.toBeInTheDocument()
    })

    it('Permanentky off: an item naming a booking asks for no pass', async () => {
      const refused = refusedRoutes('/reception/bookings/:id/pass-options')
      server.use(...refused.handlers)
      const inside = within(await open(centreWith({ passes: false, benefitCards: false })))

      await inside.findByRole('checkbox', { name: 'Cash' })
      expect(refused.asked).toEqual([])
    })
  })

  describe('CreateRefundDialog', () => {
    const open = (centre: CentreContextDto) => {
      server.use(...deskPaymentHandlers({ seen: { refunds: [] } }))
      renderWithProviders(<CreateRefundDialog request={{ paymentId: deskPayment().id }} onClose={vi.fn()} />, {
        centre,
      })
      return screen.findByRole('dialog', { name: 'Refund a payment' })
    }

    it('every module on: the target can be credit', async () => {
      const inside = within(await open(jihCentre))

      expect(await inside.findByText('Where it goes')).toBeInTheDocument()
    })

    it('Kredit off: no target to choose', async () => {
      const inside = within(await open(centreWith({ credit: false })))

      await inside.findByLabelText('Amount')
      expect(inside.queryByText('Where it goes')).not.toBeInTheDocument()
    })
  })

  describe('SellProductDialog', () => {
    const open = async (centre: CentreContextDto, creditMinor: number | null = 124000) => {
      server.use(
        ...holdingsHandlers({ shop: () => [shopMix8, shopMembership, shopVoucher] }),
        ...takePaymentHandlers({ due: () => deskDue([]) }),
      )
      renderWithProviders(
        <SellProductDialog
          open
          customerId={bookingItem.duePartId}
          customerName="Jana"
          creditMinor={creditMinor}
          onClose={vi.fn()}
        />,
        { centre },
      )
      const user = userEvent.setup()
      const inside = within(await screen.findByRole('dialog', { name: 'Sell a product' }))
      await user.click(await inside.findByRole('button', { name: /^Product/ }))
      return { user, inside }
    }

    it('lists only the kinds that are on', async () => {
      await open(centreWith({ vouchers: false }))

      expect(await screen.findByRole('option', { name: new RegExp(shopMix8.name) })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: new RegExp(shopVoucher.name) })).not.toBeInTheDocument()
    })

    it('no credit tile with Kredit off, even with a figure', async () => {
      const { user, inside } = await open(centreWith({ credit: false }))

      await user.click(await screen.findByRole('option', { name: new RegExp(shopMix8.name) }))
      await inside.findByRole('checkbox', { name: 'Cash' })
      expect(inside.queryByRole('checkbox', { name: /^Credit/ })).not.toBeInTheDocument()
    })
  })
})
