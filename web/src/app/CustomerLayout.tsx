import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { matchPath, useLocation } from 'react-router'

import { SignInButton } from 'src/auth/SignInButton'
import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { CalendarIcon, SettingsIcon, TicketIcon, UserIcon, WalletIcon } from 'src/components/icons/icons'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { toastFloor } from 'src/components/toastFloor'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'
import { initials } from 'src/utils/initials'

import {
  AccountLink,
  Main,
  Shell,
  TabBar,
  TabLink,
  TopBar,
  TopBarLogo,
  TopNav,
  TopNavLink,
} from './CustomerLayout.styles'
import {
  BOOK_ACTIVITY_ROUTE,
  BOOK_ROUTE,
  CHECKOUT_ROUTE,
  CHECKOUT_START_ROUTE,
  HOME_ROUTE,
  MY_BOOKINGS_ROUTE,
  PROFILE_ROUTE,
  STAFF_HOME_ROUTE,
  WALLET_ROUTE,
} from './routes'

// Customer shell (screen-account-profile): desktop top bar, phone bottom tab bar. Later cards add their sections.
// A guest (the public pages, screen-public-home) gets "Přihlásit se" in the top bar and no tab bar. Staff get their way
// back to the staff shell, and the customer profile only when they have one (never customer onboarding).
// The desktop bar reaches the profile through the avatar alone (owner 2026-10-31); the phone keeps its tab.
export const CustomerLayout = () => {
  const { t } = useTranslation()
  const auth = useAuth()
  const guest = !auth.isLoading && !auth.isAuthenticated
  const me = useMe().data
  // Checkout is a focused flow: the phone draws it without the tab bar (screen-booking-checkout).
  const { pathname } = useLocation()
  const focused = [CHECKOUT_START_ROUTE, CHECKOUT_ROUTE].some((route) => matchPath(route, pathname) !== null)
  const wide = !focused && [BOOK_ROUTE, BOOK_ACTIVITY_ROUTE].some((route) => matchPath(route, pathname) !== null)
  const page = matchPath(HOME_ROUTE, pathname) ? 'home' : wide ? 'wide' : 'column'
  const profile = me?.profile ?? null
  const isStaff = (me?.staff ?? null) !== null
  useApplyProfileLanguage(profile?.language)
  const sections = [
    { to: BOOK_ROUTE, icon: <CalendarIcon />, label: t('nav.book') },
    ...(!isStaff || profile
      ? [
          { to: MY_BOOKINGS_ROUTE, icon: <TicketIcon />, label: t('nav.myBookings'), tab: t('nav.myBookingsTab') },
          { to: WALLET_ROUTE, icon: <WalletIcon />, label: t('nav.wallet') },
          { to: PROFILE_ROUTE, icon: <UserIcon />, label: t('nav.profile') },
        ]
      : []),
    ...(isStaff ? [{ to: STAFF_HOME_ROUTE, icon: <SettingsIcon />, label: t('nav.admin') }] : []),
  ]
  return (
    <Shell>
      <TopBar>
        <TopBarLogo />
        <TopNav aria-label={t('nav.label')}>
          {sections
            .filter(({ to }) => to !== PROFILE_ROUTE)
            .map(({ to, icon, label }) => (
              <TopNavLink key={to} to={to}>
                {icon}
                {label}
              </TopNavLink>
            ))}
        </TopNav>
        {profile && (
          <AccountLink to={PROFILE_ROUTE} aria-label={t('nav.account')}>
            <Avatar aria-hidden>{initials(profile.firstName, profile.lastName)}</Avatar>
          </AccountLink>
        )}
        {guest && <SignInButton />}
      </TopBar>
      <Main page={page}>
        <ShellOutlet />
      </Main>
      {auth.isAuthenticated && !focused && (
        <TabBar ref={toastFloor} aria-label={t('nav.label')}>
          {sections.map(({ to, icon, label, tab }) => (
            <TabLink key={to} to={to}>
              {icon}
              {tab ?? label}
            </TabLink>
          ))}
        </TabBar>
      )}
    </Shell>
  )
}
