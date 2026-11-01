import { Route, Routes } from 'react-router'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { jihCentre } from 'src/test/fixtures/centre-context'
import { customerMe, customerProfile, meHandler, staffMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CustomerLayout } from './CustomerLayout'
import { HOME_ROUTE, MY_BOOKINGS_ROUTE, PROFILE_ROUTE, STAFF_HOME_ROUTE, START_ROUTE } from './routes'
import { SIDE_NAV_FROM } from './useSideNav'

const scriptName = 'Sportcentrum <script>alert(1)</script>'

describe('CustomerLayout', () => {
  beforeEach(() => {
    server.use(meHandler(() => ({ ...customerMe, profile: { ...customerProfile, language: 'en' } })))
  })

  it('shows the centre and the profile section', async () => {
    renderWithProviders(<CustomerLayout />)

    expect(screen.getByText(jihCentre.name)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Profile' })).not.toHaveLength(0)
    // The desktop top bar is hidden at jsdom's width; its account menu still renders.
    expect(await screen.findByRole('button', { name: /^Account/, hidden: true })).toBeInTheDocument()
    // One text link to the profile, the phone's tab: the desktop bar has only the account menu.
    expect(screen.getAllByRole('link', { name: 'Profile', hidden: true })).toHaveLength(1)
  })

  it('renders a centre name with markup as literal text (XC-19)', () => {
    const { container } = renderWithProviders(<CustomerLayout />, { centre: { ...jihCentre, name: scriptName } })

    expect(screen.getByText(scriptName)).toBeInTheDocument()
    expect(container.querySelector('script')).toBeNull()
  })

  it('applies the profile language once the profile has loaded', async () => {
    server.use(meHandler(() => customerMe))
    renderWithProviders(<CustomerLayout />)

    expect(await screen.findAllByRole('link', { name: 'Profil' })).not.toHaveLength(0)
    expect(window.localStorage.getItem('bts-language')).toBe('cs')
  })

  it('gives a guest the sign-in instead of the account and the tab bar, and a signed-in user the reverse', async () => {
    const { auth, unmount } = renderWithProviders(<CustomerLayout />, { signedIn: false })

    // jsdom renders the phone layout: the desktop top bar (with its nav and sign-in) is hidden, not absent.
    const navigations = screen.getAllByRole('navigation', { name: 'Main navigation', hidden: true })
    expect(navigations).toHaveLength(1)
    expect(navigations[0]?.closest('header')).not.toBeNull()
    expect(screen.queryByRole('navigation', { name: 'Main navigation' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Account/, hidden: true })).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in', hidden: true }))
    expect(auth.signinRedirect).toHaveBeenCalledWith(expect.objectContaining({ state: { returnTo: START_ROUTE } }))
    unmount()

    renderWithProviders(<CustomerLayout />)
    expect(await screen.findByRole('button', { name: /^Account/, hidden: true })).toBeInTheDocument()
    const tabBar = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(tabBar.closest('header')).toBeNull()
    expect(within(tabBar).getByRole('link', { name: 'Profile' })).toHaveAttribute('href', PROFILE_ROUTE)
    expect(screen.queryByRole('button', { name: 'Sign in', hidden: true })).not.toBeInTheDocument()
  })

  it('gives a customer "My bookings" and staff without a profile here none', async () => {
    const { unmount } = renderWithProviders(<CustomerLayout />)

    const tabBar = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(await within(tabBar).findByRole('link', { name: 'Bookings' })).toHaveAttribute('href', MY_BOOKINGS_ROUTE)
    expect(screen.getByRole('link', { name: 'My bookings', hidden: true })).toHaveAttribute('href', MY_BOOKINGS_ROUTE)
    unmount()

    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<CustomerLayout />)
    expect(await screen.findAllByRole('link', { name: 'Admin', hidden: true })).toHaveLength(2)
    expect(screen.queryByRole('link', { name: /bookings/i, hidden: true })).not.toBeInTheDocument()
  })

  it('gives staff the way back to the staff shell and never the customer onboarding', async () => {
    server.use(meHandler(() => staffMe('reception')))
    renderWithProviders(<CustomerLayout />)

    const tabBar = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(await within(tabBar).findByRole('link', { name: 'Admin' })).toHaveAttribute('href', STAFF_HOME_ROUTE)
    expect(within(tabBar).queryByRole('link', { name: 'Profile' })).not.toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Admin', hidden: true })).toHaveLength(2)
  })

  it('keeps the profile for staff who are customers here as well, and no admin link for a customer', async () => {
    server.use(meHandler(() => ({ ...staffMe('centre_admin'), profile: customerProfile })))
    const { unmount } = renderWithProviders(<CustomerLayout />)

    const tabBar = screen.getByRole('navigation', { name: 'Main navigation' })
    expect(await within(tabBar).findByRole('link', { name: 'Správa' })).toBeInTheDocument()
    expect(within(tabBar).getByRole('link', { name: 'Profil' })).toBeInTheDocument()
    unmount()

    server.use(meHandler(() => customerMe))
    renderWithProviders(<CustomerLayout />)
    expect(await screen.findByRole('button', { name: /^Účet/, hidden: true })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Správa', hidden: true })).not.toBeInTheDocument()
  })

  describe('on a wide screen', () => {
    const stubWindow = (width: number) => {
      vi.spyOn(window, 'matchMedia').mockImplementation(
        (query: string) =>
          ({
            matches: Number(/min-width: (\d+)px/.exec(query)?.[1] ?? Infinity) <= width,
            media: query,
            onchange: null,
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            dispatchEvent: vi.fn(),
            // MUI's useMediaQuery still subscribes through the legacy listener pair.
            ...Object.fromEntries(['addListener', 'removeListener'].map((name) => [name, vi.fn()])),
          }) as unknown as MediaQueryList,
      )
    }

    beforeEach(() => {
      window.localStorage.clear()
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    it("draws the side navigation only where the calendar's left margin holds it", async () => {
      // 2080 px cap, 24 px page inset, 16 + 208 + 16 px of card and gaps, 17 px of classic scrollbar.
      expect(SIDE_NAV_FROM).toBe(2529)
      stubWindow(SIDE_NAV_FROM - 1)
      const { unmount } = renderWithProviders(<CustomerLayout />)
      expect(await screen.findByRole('button', { name: /^Account/, hidden: true })).toBeInTheDocument()
      expect(screen.queryByRole('button', { name: 'Collapse menu', hidden: true })).not.toBeInTheDocument()
      unmount()

      stubWindow(SIDE_NAV_FROM)
      renderWithProviders(<CustomerLayout />)
      expect(await screen.findByRole('button', { name: 'Collapse menu', hidden: true })).toBeInTheDocument()
    })

    it('drives the side navigation from the same list as the tabs, with the profile behind the account', async () => {
      stubWindow(SIDE_NAV_FROM)
      renderWithProviders(<CustomerLayout />, { route: MY_BOOKINGS_ROUTE })

      const banner = screen.getByRole('banner', { hidden: true })
      const side = within(banner).getByRole('navigation', { name: 'Main navigation', hidden: true })
      expect(await within(side).findByRole('link', { name: 'My bookings', hidden: true })).toHaveAttribute(
        'aria-current',
        'page',
      )
      expect(within(side).getByRole('link', { name: 'Book', hidden: true })).toBeInTheDocument()
      expect(within(side).getByRole('link', { name: 'Credit', hidden: true })).toBeInTheDocument()
      expect(within(side).queryByRole('link', { name: 'Profile', hidden: true })).not.toBeInTheDocument()
      expect(await within(banner).findByRole('button', { name: /^Account/, hidden: true })).toHaveAttribute(
        'aria-haspopup',
        'menu',
      )
    })

    it('gives a guest the sign-in in place of the account', async () => {
      stubWindow(SIDE_NAV_FROM)
      const { auth } = renderWithProviders(<CustomerLayout />, { signedIn: false })

      expect(screen.queryByRole('button', { name: /^Account/, hidden: true })).not.toBeInTheDocument()
      await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in', hidden: true }))
      expect(auth.signinRedirect).toHaveBeenCalledWith(expect.objectContaining({ state: { returnTo: START_ROUTE } }))
    })

    it('opens expanded, collapses, and remembers the choice on this device', async () => {
      stubWindow(SIDE_NAV_FROM)
      const user = userEvent.setup()
      const { unmount } = renderWithProviders(<CustomerLayout />)

      const collapse = await screen.findByRole('button', { name: 'Collapse menu', hidden: true })
      expect(collapse).toHaveAttribute('aria-expanded', 'true')
      await user.click(collapse)
      expect(screen.getByRole('button', { name: 'Expand menu', hidden: true })).toHaveAttribute(
        'aria-expanded',
        'false',
      )
      unmount()

      const remembered = renderWithProviders(<CustomerLayout />)
      await user.click(await screen.findByRole('button', { name: 'Expand menu', hidden: true }))
      expect(screen.getByRole('button', { name: 'Collapse menu', hidden: true })).toBeInTheDocument()
      remembered.unmount()

      renderWithProviders(<CustomerLayout />)
      expect(await screen.findByRole('button', { name: 'Collapse menu', hidden: true })).toBeInTheDocument()
    })

    it('still opens and collapses when the device refuses its storage', async () => {
      stubWindow(SIDE_NAV_FROM)
      const blocked = () => {
        throw new Error('blocked')
      }
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
      renderWithProviders(<CustomerLayout />)

      await userEvent.setup().click(await screen.findByRole('button', { name: 'Collapse menu', hidden: true }))
      expect(screen.getByRole('button', { name: 'Expand menu', hidden: true })).toBeInTheDocument()
    })

    it('keeps each name in its rail entry for focus to reveal, never as a browser title', async () => {
      stubWindow(SIDE_NAV_FROM)
      const user = userEvent.setup()
      renderWithProviders(<CustomerLayout />)
      await user.click(await screen.findByRole('button', { name: 'Collapse menu', hidden: true }))

      const banner = screen.getByRole('banner', { hidden: true })
      const credit = within(banner).getByRole('link', { name: 'Credit', hidden: true })
      expect(within(credit).getByText('Credit')).toBeInTheDocument()
      expect(banner.querySelector('[title]')).toBeNull()
      credit.focus()
      expect(credit).toHaveFocus()
    })
  })

  const renderAt = (route: string) =>
    renderWithProviders(
      <Routes>
        <Route path={HOME_ROUTE} element={<p>Centre home</p>} />
        <Route path={STAFF_HOME_ROUTE} element={<p>Staff home</p>} />
        <Route element={<CustomerLayout />}>
          <Route path={PROFILE_ROUTE} element={<p>Profile page</p>} />
        </Route>
      </Routes>,
      { route },
    )

  it('takes the user from the profile back to the centre home with the logo', async () => {
    const user = userEvent.setup()
    renderAt(PROFILE_ROUTE)

    const logo = screen.getByRole('link', { name: `${jihCentre.name} – home page`, hidden: true })
    expect(logo).toHaveAttribute('href', HOME_ROUTE)
    await user.click(logo)
    expect(await screen.findByText('Centre home')).toBeInTheDocument()
  })

  it('takes staff from a customer page to the staff shell', async () => {
    server.use(meHandler(() => staffMe('centre_admin')))
    const user = userEvent.setup()
    renderAt(PROFILE_ROUTE)

    const tabBar = screen.getByRole('navigation', { name: 'Main navigation' })
    await user.click(await within(tabBar).findByRole('link', { name: 'Admin' }))
    expect(await screen.findByText('Staff home')).toBeInTheDocument()
  })
})
