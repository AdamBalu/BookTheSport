import { getI18n } from 'react-i18next'
import { Route, Routes } from 'react-router'
import { http, HttpResponse } from 'msw'
import { vi } from 'vitest'
import { act, screen, waitFor, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { CustomerSearchField } from 'src/components/customer-search/CustomerSearchField'
import { jihCentre, preliveCentre, stenaCentre } from 'src/test/fixtures/centre-context'
import { jihRules } from 'src/test/mocks/bookingRules.mock'
import { meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'
import { signOutFromSidebar } from 'src/test/signOut'
import { mockViewport } from 'src/test/viewport'

import {
  ADMIN_AUDIT_LOG_ROUTE,
  ADMIN_BENEFIT_CARDS_ROUTE,
  ADMIN_BOOKING_RULES_ROUTE,
  ADMIN_COMPANY_ROUTE,
  ADMIN_CREDIT_ROUTE,
  ADMIN_CUSTOMER_GROUPS_ROUTE,
  ADMIN_LOOK_ROUTE,
  ADMIN_OPENING_HOURS_ROUTE,
  ADMIN_PRICE_LISTS_ROUTE,
  ADMIN_PRODUCTS_HOME_ROUTE,
  ADMIN_RESOURCES_ROUTE,
  ADMIN_STAFF_ROUTE,
  ADMIN_SUPPORT_ACCESS_ROUTE,
  CHECK_IN_ROUTE,
  CUSTOMERS_ROUTE,
  HOME_ROUTE,
  RECEPTION_CALENDAR_ROUTE,
  RECEPTION_PAYMENTS_ROUTE,
  REFUNDS_ROUTE,
  STAFF_HOME_ROUTE,
} from './routes'
import { StaffLayout } from './StaffLayout'
import { mockupTokens } from './tokens'
import { STAFF_RAIL_KEY } from './useStaffRail'

const grown = () => document.querySelector<HTMLElement>('body > [aria-hidden="true"][data-focus]')

const grownLink = () => {
  const link = grown()?.querySelector('a')
  if (!link) throw new Error('Nothing has grown')
  return link
}

describe('StaffLayout', () => {
  beforeEach(() => {
    mockViewport('desktop')
  })

  describe('the note before opening (G-M2)', () => {
    it('sits above the page of a centre that has not opened, and the page still renders', async () => {
      server.use(meHandler(() => staffMe('reception')))
      renderWithProviders(
        <Routes>
          <Route element={<StaffLayout />}>
            <Route index element={<p>The staff page</p>} />
          </Route>
        </Routes>,
        { centre: preliveCentre },
      )

      const note = await screen.findByRole('status')
      expect(note).toHaveTextContent(
        'This centre has not opened yet. Customers cannot get in here and no e-mails go out.',
      )
      expect(note.compareDocumentPosition(screen.getByText('The staff page'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    })

    it('reads in Czech', async () => {
      await act(() => getI18n().changeLanguage('cs'))
      server.use(meHandler(() => staffMe('reception')))
      renderWithProviders(<StaffLayout />, { centre: preliveCentre })

      expect(
        await screen.findByText(
          'Centrum ještě není spuštěné. Zákazníci sem nemají přístup a neodcházejí žádné e-maily.',
        ),
      ).toBeInTheDocument()
      await act(() => getI18n().changeLanguage('en'))
    })

    it('is not there once the centre is open', async () => {
      server.use(meHandler(() => staffMe('reception')))
      renderWithProviders(<StaffLayout />)

      expect(await screen.findByRole('link', { name: 'Customers' })).toBeInTheDocument()
      expect(screen.queryByText(/has not opened yet/)).not.toBeInTheDocument()
    })
  })

  it('shows who is signed in and signs out from the sidebar', async () => {
    server.use(meHandler(() => staffMe('centre_admin')))
    const user = userEvent.setup()
    const { auth, queryClient } = renderWithProviders(<StaffLayout />)

    expect(await screen.findByText('Martin S.')).toBeInTheDocument()
    expect(screen.getByText('Centre admin')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Staff' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Support access' })).toHaveAttribute('href', ADMIN_SUPPORT_ACCESS_ROUTE)
    expect(screen.getByRole('link', { name: 'Audit log' })).toHaveAttribute('href', ADMIN_AUDIT_LOG_ROUTE)
    expect(screen.getByRole('link', { name: 'Look' })).toHaveAttribute('href', '/admin/look')
    expect(screen.getByRole('link', { name: 'Sports and courts' })).toHaveAttribute('href', '/admin/resources')
    expect(screen.getByRole('link', { name: 'Customer groups' })).toHaveAttribute('href', ADMIN_CUSTOMER_GROUPS_ROUTE)
    expect(screen.getByRole('link', { name: 'Booking rules' })).toHaveAttribute('href', ADMIN_BOOKING_RULES_ROUTE)
    expect(screen.getByRole('link', { name: 'Benefit cards' })).toHaveAttribute('href', ADMIN_BENEFIT_CARDS_ROUTE)
    expect(screen.getByRole('link', { name: 'Company and payments' })).toHaveAttribute('href', ADMIN_COMPANY_ROUTE)
    await signOutFromSidebar(user, auth, queryClient)
  })

  describe('the collapsed sidebar', () => {
    afterEach(() => {
      window.localStorage.removeItem(STAFF_RAIL_KEY)
    })

    it('starts expanded, and remembers the choice on this device across a new visit', async () => {
      server.use(meHandler(() => staffMe('centre_admin')))
      const user = userEvent.setup()
      const first = renderWithProviders(<StaffLayout />)

      expect(await screen.findByText('Martin S.')).toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: 'Collapse menu' }))
      expect(screen.getByRole('button', { name: 'Expand menu' })).toBeInTheDocument()
      first.unmount()

      renderWithProviders(<StaffLayout />)
      expect(await screen.findByRole('button', { name: 'Expand menu' })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Collapse menu' })).not.toBeInTheDocument()
    })

    it('keeps every name for assistive technology and grows the focused link to show it', async () => {
      window.localStorage.setItem(STAFF_RAIL_KEY, 'collapsed')
      server.use(meHandler(() => staffMe('centre_admin')))
      const user = userEvent.setup()
      renderWithProviders(<StaffLayout />)

      expect(await screen.findByRole('link', { name: 'Audit log' })).toHaveAttribute('href', ADMIN_AUDIT_LOG_ROUTE)
      expect(screen.queryByRole('button', { name: 'Sign out' })).not.toBeInTheDocument()
      expect(screen.getByText('Martin S.')).toBeInTheDocument()

      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
      await user.tab()
      await user.tab()
      expect(screen.getByRole('link', { name: 'Calendar' })).toHaveFocus()
      expect(grown()).toHaveTextContent('Calendar')
      await user.keyboard('{Escape}')
      expect(grown()).not.toBeInTheDocument()
    })

    it('grows the hovered link, swaps to the next at once and stays open on the label', async () => {
      window.localStorage.setItem(STAFF_RAIL_KEY, 'collapsed')
      server.use(meHandler(() => staffMe('centre_admin')))
      const user = userEvent.setup()
      renderWithProviders(<StaffLayout />)

      await user.hover(await screen.findByRole('link', { name: 'Audit log' }))
      expect(grown()).toHaveTextContent('Audit log')
      await user.hover(screen.getByRole('link', { name: 'Staff' }))
      expect(grown()).toHaveTextContent('Staff')
      const label = grownLink()
      expect(label).toHaveAttribute('href', ADMIN_STAFF_ROUTE)
      await user.hover(label)
      expect(grown()).toHaveTextContent('Staff')
    })

    it('shows the toggle on the rail and no grown item once expanded', async () => {
      window.localStorage.setItem(STAFF_RAIL_KEY, 'collapsed')
      server.use(meHandler(() => staffMe('centre_admin')))
      const user = userEvent.setup()
      renderWithProviders(<StaffLayout />)

      const toggle = await screen.findByRole('button', { name: 'Expand menu' })
      await user.hover(toggle)
      expect(grown()).toHaveTextContent('Expand menu')
      await user.click(toggle)
      expect(grown()).not.toBeInTheDocument()
    })

    it('scrolls the active link clear of the edge once the links have loaded', async () => {
      window.localStorage.setItem(STAFF_RAIL_KEY, 'collapsed')
      server.use(meHandler(() => staffMe('centre_admin')))
      const box = { top: 0, bottom: 400 }
      const offset = 600
      const rect = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function rectOf(
        this: HTMLElement,
      ) {
        const active = this.getAttribute('aria-current') === 'page'
        return active ? new DOMRect(0, offset, 44, 44) : new DOMRect(0, box.top, 44, box.bottom - box.top)
      })
      renderWithProviders(<StaffLayout />, { route: ADMIN_AUDIT_LOG_ROUTE })

      const active = await screen.findByRole('link', { name: 'Audit log' })
      const links = active.closest('nav')?.parentElement
      expect(active).toHaveAttribute('aria-current', 'page')
      expect(links?.scrollTop).toBe(offset + 44 - box.bottom + mockupTokens.space.sidebarRailFade)
      rect.mockRestore()
    })

    it('grows the profile button too, and its menu opens from the grown part', async () => {
      window.localStorage.setItem(STAFF_RAIL_KEY, 'collapsed')
      server.use(meHandler(() => staffMe('centre_admin')))
      const user = userEvent.setup()
      renderWithProviders(<StaffLayout />)

      await user.hover(await screen.findByRole('button', { name: /Martin S\./ }))
      expect(grown()).toHaveTextContent('Martin S.')
      expect(grown()).toHaveTextContent('Centre admin')
      await user.click(screen.getByRole('button', { name: /Martin S\./ }))
      expect(screen.getByRole('menuitem', { name: 'Sign out' })).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('menuitem', { name: 'Sign out' })).not.toBeInTheDocument()
    })

    it('expands again and remembers that too', async () => {
      window.localStorage.setItem(STAFF_RAIL_KEY, 'collapsed')
      server.use(meHandler(() => staffMe('reception')))
      const user = userEvent.setup()
      renderWithProviders(<StaffLayout />)

      await user.click(await screen.findByRole('button', { name: 'Expand menu' }))
      expect(screen.getByRole('button', { name: 'Collapse menu' })).toBeInTheDocument()
      expect(window.localStorage.getItem(STAFF_RAIL_KEY)).toBe('expanded')
    })
  })

  it('shows reception no staff-administration link', async () => {
    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<StaffLayout />)

    expect(await screen.findByText(/^Reception/u)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Calendar' })).toHaveAttribute('href', RECEPTION_CALENDAR_ROUTE)
    expect(screen.getByRole('link', { name: 'Customers' })).toHaveAttribute('href', CUSTOMERS_ROUTE)
    expect(screen.queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Look' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Sports and courts' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Customer groups' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Booking rules' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Benefit cards' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Support access' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Audit log' })).not.toBeInTheDocument()
  })

  it('opens the customer search with "/" from a screen without one, and focuses it where it is mounted', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const user = userEvent.setup()
    renderWithProviders(
      <Routes>
        <Route element={<StaffLayout />}>
          <Route path={STAFF_HOME_ROUTE} element={<p>No search here</p>} />
          <Route path={CUSTOMERS_ROUTE} element={<CustomerSearchField />} />
        </Route>
      </Routes>,
      { route: STAFF_HOME_ROUTE },
    )
    await screen.findByText(/^Reception/u)

    await user.keyboard('/')
    const field = await screen.findByRole('combobox', { name: 'Search customers' })
    await user.click(screen.getByRole('link', { name: 'Customers' }))
    await user.keyboard('/')

    expect(field).toHaveFocus()
    expect(field).toHaveValue('')
  })

  it('has "Check-in" after "Customers" until the centre turns it off', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const { unmount } = renderWithProviders(<StaffLayout />)
    expect(await screen.findByRole('link', { name: 'Check-in' })).toHaveAttribute('href', CHECK_IN_ROUTE)
    const links = screen.getAllByRole('link').map((link) => link.textContent)
    expect(links.indexOf('Check-in')).toBe(links.indexOf('Customers') + 1)
    unmount()

    server.use(
      http.get('http://localhost/api/booking/rules', () =>
        HttpResponse.json({ ...jihRules([], []), checkIn: { mode: 'off', selfCheckIn: false, kiosks: [] } }),
      ),
    )
    renderWithProviders(<StaffLayout />)
    await waitFor(() => {
      expect(screen.queryByRole('link', { name: 'Check-in' })).not.toBeInTheDocument()
    })
  })

  it('leads back to the centre home from the logo', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const user = userEvent.setup()
    renderWithProviders(
      <Routes>
        <Route path={HOME_ROUTE} element={<p>Centre home</p>} />
        <Route path={STAFF_HOME_ROUTE} element={<StaffLayout />} />
      </Routes>,
      { route: STAFF_HOME_ROUTE },
    )

    await user.click(screen.getByRole('link', { name: `${jihCentre.name} – home page` }))
    expect(await screen.findByText('Centre home')).toBeInTheDocument()
  })

  describe("the links follow the centre's modules (design §9.4)", () => {
    const RULES_URL = 'http://localhost/api/booking/rules'
    const deskLinks = () =>
      within(screen.getByRole('navigation', { name: 'Front desk' }))
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
    const adminLinks = () =>
      within(screen.getByRole('navigation', { name: 'Main navigation' }))
        .getAllByRole('link')
        .map((link) => link.getAttribute('href'))
    const off = (...names: ('reservations' | 'passes' | 'vouchers' | 'credit' | 'benefitCards' | 'checkIn')[]) => ({
      ...jihCentre,
      modules: { ...jihCentre.modules, ...Object.fromEntries(names.map((name) => [name, false])) },
    })

    beforeEach(() => {
      server.use(meHandler(() => staffMe('centre_admin')))
    })

    it("has exactly today's links with every module on", async () => {
      renderWithProviders(<StaffLayout />)

      await screen.findByRole('navigation', { name: 'Main navigation' })
      expect(deskLinks()).toEqual([
        RECEPTION_CALENDAR_ROUTE,
        CUSTOMERS_ROUTE,
        CHECK_IN_ROUTE,
        RECEPTION_PAYMENTS_ROUTE,
        REFUNDS_ROUTE,
      ])
      expect(adminLinks()).toEqual([
        ADMIN_RESOURCES_ROUTE,
        ADMIN_OPENING_HOURS_ROUTE,
        ADMIN_PRICE_LISTS_ROUTE,
        ADMIN_CUSTOMER_GROUPS_ROUTE,
        ADMIN_BOOKING_RULES_ROUTE,
        ADMIN_PRODUCTS_HOME_ROUTE,
        ADMIN_BENEFIT_CARDS_ROUTE,
        ADMIN_LOOK_ROUTE,
        ADMIN_COMPANY_ROUTE,
        ADMIN_STAFF_ROUTE,
        ADMIN_SUPPORT_ACCESS_ROUTE,
        ADMIN_AUDIT_LOG_ROUTE,
      ])
      expect(screen.getByRole('link', { name: 'Sports and courts' })).toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Check-in' })).toBeInTheDocument()
    })

    it('draws G-CM8 with Rezervace off, and never asks for the booking rules', async () => {
      const asked = vi.fn()
      server.use(
        http.get(RULES_URL, () => {
          asked()
          return HttpResponse.json(jihRules([], []))
        }),
      )
      renderWithProviders(<StaffLayout />, { centre: stenaCentre })

      await screen.findByRole('navigation', { name: 'Main navigation' })
      expect(screen.queryByRole('link', { name: 'Calendar' })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Price lists' })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Booking rules' })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Benefit cards' })).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Check-in' })).not.toBeInTheDocument()
      expect(screen.getByRole('link', { name: 'Entries' })).toHaveAttribute('href', CHECK_IN_ROUTE)
      expect(screen.getByRole('link', { name: 'Sports' })).toHaveAttribute('href', ADMIN_RESOURCES_ROUTE)
      expect(deskLinks()).toEqual([CUSTOMERS_ROUTE, CHECK_IN_ROUTE, RECEPTION_PAYMENTS_ROUTE, REFUNDS_ROUTE])
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(asked).not.toHaveBeenCalled()
    })

    it.each([
      ['benefitCards', ADMIN_BENEFIT_CARDS_ROUTE],
      ['reservations', ADMIN_PRICE_LISTS_ROUTE],
      ['reservations', ADMIN_BOOKING_RULES_ROUTE],
    ] as const)('drops the link with %s off: %s', async (name, route) => {
      renderWithProviders(<StaffLayout />, { centre: off(name) })

      await screen.findByRole('navigation', { name: 'Main navigation' })
      expect(adminLinks()).not.toContain(route)
    })

    it('has no Check-in with the module off, and asks for no rules', async () => {
      const asked = vi.fn()
      server.use(
        http.get(RULES_URL, () => {
          asked()
          return HttpResponse.json(jihRules([], []))
        }),
      )
      renderWithProviders(<StaffLayout />, { centre: off('checkIn') })

      await screen.findByRole('navigation', { name: 'Main navigation' })
      expect(deskLinks()).not.toContain(CHECK_IN_ROUTE)
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(asked).not.toHaveBeenCalled()
    })

    it('leads "Products" to credit settings with passes and vouchers off, and drops it with credit off too', async () => {
      const { unmount } = renderWithProviders(<StaffLayout />, { centre: off('passes', 'vouchers') })

      expect(await screen.findByRole('link', { name: 'Products' })).toHaveAttribute('href', ADMIN_CREDIT_ROUTE)
      unmount()

      renderWithProviders(<StaffLayout />, { centre: off('passes', 'vouchers', 'credit') })
      await screen.findByRole('navigation', { name: 'Main navigation' })
      expect(screen.queryByRole('link', { name: 'Products' })).not.toBeInTheDocument()
    })
  })
})

describe('StaffLayout on a phone', () => {
  beforeEach(() => {
    mockViewport('phone')
  })

  it('offers no toggle, whatever this device remembers', async () => {
    window.localStorage.setItem(STAFF_RAIL_KEY, 'collapsed')
    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<StaffLayout />)

    expect(await screen.findByRole('button', { name: 'Menu' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /(Expand|Collapse) menu/ })).not.toBeInTheDocument()
    window.localStorage.removeItem(STAFF_RAIL_KEY)
  })

  const openMenu = async (user: ReturnType<typeof userEvent.setup>) => {
    await user.click(await screen.findByRole('button', { name: 'Menu' }))
    return screen.findByRole('dialog', { name: 'Menu' })
  }

  const renderPages = () =>
    renderWithProviders(
      <Routes>
        <Route element={<StaffLayout />}>
          <Route path={RECEPTION_CALENDAR_ROUTE} element={<p>Calendar page</p>} />
          <Route path={CUSTOMERS_ROUTE} element={<p>Customers page</p>} />
        </Route>
      </Routes>,
      { route: RECEPTION_CALENDAR_ROUTE },
    )

  it('keeps the links behind the menu button, marks the current one and closes on navigation', async () => {
    server.use(meHandler(() => staffMe('centre_admin')))
    const user = userEvent.setup()
    renderPages()

    expect(await screen.findByText('Calendar page')).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    const button = screen.getByRole('button', { name: 'Menu' })
    expect(button).toHaveAttribute('aria-expanded', 'false')

    const menu = within(await openMenu(user))
    expect(menu.getByRole('link', { name: 'Calendar' })).toHaveAttribute('aria-current', 'page')
    expect(menu.getByRole('link', { name: 'Customers' })).not.toHaveAttribute('aria-current')
    expect(await menu.findByRole('link', { name: 'Audit log' })).toHaveAttribute('href', ADMIN_AUDIT_LOG_ROUTE)
    expect(menu.getByText('Centre admin')).toBeInTheDocument()

    await user.click(menu.getByRole('link', { name: 'Customers' }))
    expect(await screen.findByText('Customers page')).toBeInTheDocument()
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })
    expect(button).toHaveAttribute('aria-expanded', 'false')
  })

  it('closes on Esc, on the close button and on the link of the page already open', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const user = userEvent.setup()
    renderPages()
    const closed = () =>
      waitFor(() => {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
      })

    await openMenu(user)
    await user.keyboard('{Escape}')
    await closed()
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveFocus()

    await user.click(within(await openMenu(user)).getByRole('button', { name: 'Close' }))
    await closed()

    await user.click(within(await openMenu(user)).getByRole('link', { name: 'Calendar' }))
    await closed()
  })

  it("has the day's payments for reception, and refunds only with the permission", async () => {
    const me = staffMe('reception')
    server.use(meHandler(() => ({ ...me, staff: me.staff && { ...me.staff, canRefund: false } })))
    const user = userEvent.setup()
    renderPages()

    const menu = within(await openMenu(user))
    expect(await menu.findByRole('link', { name: 'Payments of the day' })).toHaveAttribute(
      'href',
      RECEPTION_PAYMENTS_ROUTE,
    )
    expect(menu.queryByRole('link', { name: 'Refunds' })).not.toBeInTheDocument()
    expect(menu.getByText('Reception')).toBeInTheDocument()
  })

  it('offers reception the desk links only, and signs out from the menu', async () => {
    server.use(meHandler(() => staffMe('reception')))
    const user = userEvent.setup()
    const { auth, queryClient } = renderPages()

    const menu = within(await openMenu(user))
    expect(menu.getByRole('link', { name: 'Customers' })).toHaveAttribute('href', CUSTOMERS_ROUTE)
    expect(await menu.findByText(/^Reception/u)).toBeInTheDocument()
    expect(menu.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
    expect(menu.queryByRole('link', { name: 'Staff' })).not.toBeInTheDocument()
    await signOutFromSidebar(user, auth, queryClient)
  })
})
