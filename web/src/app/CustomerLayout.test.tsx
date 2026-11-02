import { Route, Routes } from 'react-router'
import { screen, within } from '@testing-library/react'
import { userEvent } from '@testing-library/user-event'

import { jihCentre, preliveCentre } from 'src/test/fixtures/centre-context'
import { customerMe, customerProfile, meHandler, platformAdminMe, staffMe, supportMe } from 'src/test/mocks/me.mock'
import { renderWithProviders } from 'src/test/render'
import { server } from 'src/test/server'

import { CustomerLayout } from './CustomerLayout'
import { HOME_ROUTE, MY_BOOKINGS_ROUTE, PROFILE_ROUTE, STAFF_HOME_ROUTE, START_ROUTE } from './routes'

const scriptName = 'Sportcentrum <script>alert(1)</script>'

describe('CustomerLayout', () => {
  beforeEach(() => {
    server.use(meHandler(() => ({ ...customerMe, profile: { ...customerProfile, language: 'en' } })))
  })

  it('shows the centre and the profile section', async () => {
    renderWithProviders(<CustomerLayout />)

    expect(screen.getByText(jihCentre.name)).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Profile' })).not.toHaveLength(0)
    // The desktop top bar is hidden at jsdom's width; its account link still renders.
    expect(await screen.findByRole('link', { name: /^Account/, hidden: true })).toBeInTheDocument()
    // One text link to the profile, the phone's tab: the desktop bar has only the account link.
    expect(screen.getAllByRole('link', { name: 'Profile', hidden: true })).toHaveLength(1)
  })

  describe('before opening (G-M1)', () => {
    it('shows a guest the page in place of the whole shell, its link going to the start page', async () => {
      renderWithProviders(
        <Routes>
          <Route element={<CustomerLayout />}>
            <Route index element={<p>Public home</p>} />
          </Route>
        </Routes>,
        { signedIn: false, centre: preliveCentre },
      )

      expect(screen.getByRole('heading', { name: jihCentre.name, level: 1 })).toBeInTheDocument()
      expect(screen.getByText('Bookings are opening here soon.')).toBeInTheDocument()
      expect(await screen.findByRole('link', { name: 'Sign in' })).toHaveAttribute('href', START_ROUTE)
      expect(screen.queryByText('Public home')).not.toBeInTheDocument()
      expect(screen.queryByRole('navigation')).not.toBeInTheDocument()
    })

    it('lets a sign-in answer through, or the sign-in would never reach the start page', () => {
      renderWithProviders(
        <Routes>
          <Route element={<CustomerLayout />}>
            <Route index element={<p>Sign-in answer handled</p>} />
          </Route>
        </Routes>,
        { signedIn: false, centre: preliveCentre, route: '/?code=abc&state=xyz' },
      )

      expect(screen.getByText('Sign-in answer handled')).toBeInTheDocument()
    })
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
    expect(screen.queryByRole('link', { name: /^Account/, hidden: true })).not.toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Sign in', hidden: true }))
    expect(auth.signinRedirect).toHaveBeenCalledWith(expect.objectContaining({ state: { returnTo: START_ROUTE } }))
    unmount()

    renderWithProviders(<CustomerLayout />)
    expect(await screen.findByRole('link', { name: /^Account/, hidden: true })).toBeInTheDocument()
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
    expect(await screen.findByRole('link', { name: /^Účet/, hidden: true })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Správa', hidden: true })).not.toBeInTheDocument()
  })

  describe('the platform admin line', () => {
    const NOTE = /^You are signed in as a platform admin/

    it('tells a platform admin with no role here who they are and links to the console', async () => {
      server.use(meHandler(() => ({ ...platformAdminMe, profile: { ...customerProfile, language: 'en' } })))
      renderWithProviders(<CustomerLayout />)

      expect(await screen.findByText(NOTE)).toBeInTheDocument()
      const link = screen.getByRole('link', { name: 'Open the console' })
      expect(new URL(link.getAttribute('href') ?? '').hostname).toBe('platform.bookthesport.test')
      expect(new URL(link.getAttribute('href') ?? '').port).toBe(window.location.port)
    })

    it.each([
      ['a customer', customerMe],
      ['staff who are platform admins here', { ...staffMe('centre_admin'), platformAdmin: true }],
      ['a platform admin with a support grant', supportMe],
    ])('stays away from %s', async (_who, me) => {
      server.use(meHandler(() => ({ ...me, profile: { ...customerProfile, language: 'en' } })))
      renderWithProviders(<CustomerLayout />)

      expect(await screen.findByRole('link', { name: /^Account/, hidden: true })).toBeInTheDocument()
      expect(screen.queryByText(NOTE)).not.toBeInTheDocument()
      expect(screen.queryByRole('link', { name: 'Open the console' })).not.toBeInTheDocument()
    })

    it('stays away from a guest', () => {
      renderWithProviders(<CustomerLayout />, { signedIn: false })

      expect(screen.queryByRole('link', { name: 'Open the console' })).not.toBeInTheDocument()
    })
  })

  it('drives the top bar from the same list as the tabs, with the profile behind the account', async () => {
    renderWithProviders(<CustomerLayout />, { route: MY_BOOKINGS_ROUTE })

    const banner = screen.getByRole('banner', { hidden: true })
    const nav = within(banner).getByRole('navigation', { name: 'Main navigation', hidden: true })
    expect(await within(nav).findByRole('link', { name: 'My bookings', hidden: true })).toHaveAttribute(
      'aria-current',
      'page',
    )
    expect(within(nav).getByRole('link', { name: 'Book', hidden: true })).toBeInTheDocument()
    expect(within(nav).getByRole('link', { name: 'Credit', hidden: true })).toBeInTheDocument()
    expect(within(nav).queryByRole('link', { name: 'Profile', hidden: true })).not.toBeInTheDocument()
    expect(await within(banner).findByRole('link', { name: /^Account/, hidden: true })).toHaveAttribute(
      'href',
      PROFILE_ROUTE,
    )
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
