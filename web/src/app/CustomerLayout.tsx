import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { matchPath, useLocation } from 'react-router'

import { isSignInCallback } from 'src/auth/returnTo'
import { SignInButton } from 'src/auth/SignInButton'
import { useMe } from 'src/auth/useMe'
import { CentrePreliveView } from 'src/centre/CentrePreliveView'
import { useCentre } from 'src/centre/useCentre'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { toastFloor } from 'src/components/toastFloor'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'

import { AccountLink } from './AccountLink'
import { Main, Shell, TabBar, TabLink, TopBar, TopBarLogo, TopNav, TopNavLink } from './CustomerLayout.styles'
import { PlatformAdminLine } from './PlatformAdminLine'
import {
  BOOK_ACTIVITY_ROUTE,
  BOOK_ROUTE,
  CHECKOUT_ROUTE,
  CHECKOUT_START_ROUTE,
  HOME_ROUTE,
  PROFILE_ROUTE,
} from './routes'
import { TrialRibbon } from './TrialRibbon'
import { useCustomerNavItems } from './useCustomerNavItems'

// Customer shell (screen-customer-nav, screen-account-profile): phone bottom tab bar; desktop floating top bar at every
// width. A guest (the public pages, screen-public-home) gets "Přihlásit se" and no tab bar. The desktop reaches the
// profile through the account link alone (owner 2026-11-01); the phone keeps its tab.
const CustomerShell = () => {
  const { t } = useTranslation()
  const auth = useAuth()
  const guest = !auth.isLoading && !auth.isAuthenticated
  const profile = useMe().data?.profile ?? null
  // Checkout is a focused flow: the phone draws it without the tab bar (screen-booking-checkout).
  const { pathname } = useLocation()
  const focused = [CHECKOUT_START_ROUTE, CHECKOUT_ROUTE].some((route) => matchPath(route, pathname) !== null)
  const wide = !focused && [BOOK_ROUTE, BOOK_ACTIVITY_ROUTE].some((route) => matchPath(route, pathname) !== null)
  const page = matchPath(HOME_ROUTE, pathname) ? 'home' : wide ? 'wide' : 'column'
  useApplyProfileLanguage(profile?.language)
  const items = useCustomerNavItems()
  const desktopItems = items.filter(({ to }) => to !== PROFILE_ROUTE)
  return (
    <Shell>
      <TrialRibbon />
      <PlatformAdminLine />
      <TopBar>
        <TopBarLogo />
        <TopNav aria-label={t('nav.label')}>
          {desktopItems.map(({ to, icon, label }) => (
            <TopNavLink key={to} to={to}>
              {icon}
              {label}
            </TopNavLink>
          ))}
        </TopNav>
        <AccountLink />
        {guest && <SignInButton />}
      </TopBar>
      <Main page={page}>
        <ShellOutlet />
      </Main>
      {auth.isAuthenticated && !focused && (
        <TabBar ref={toastFloor} aria-label={t('nav.label')}>
          {items.map(({ to, icon, label, tab }) => (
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

// Before opening (G-M1) the whole shell gives way to one page. A sign-in answer still reaches HomeRoute, which moves it on.
export const CustomerLayout = () => {
  const { prelive } = useCentre()
  const { search, hash } = useLocation()
  return prelive && !isSignInCallback(search, hash) ? <CentrePreliveView /> : <CustomerShell />
}
