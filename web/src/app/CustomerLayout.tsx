import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { matchPath, useLocation } from 'react-router'

import { SignInButton } from 'src/auth/SignInButton'
import { useMe } from 'src/auth/useMe'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { toastFloor } from 'src/components/toastFloor'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'

import { AccountMenu } from './AccountMenu'
import { Main, Shell, TabBar, TabLink, TopBar, TopBarLogo, TopNav, TopNavLink } from './CustomerLayout.styles'
import { CustomerSideNav } from './CustomerSideNav'
import {
  BOOK_ACTIVITY_ROUTE,
  BOOK_ROUTE,
  CHECKOUT_ROUTE,
  CHECKOUT_START_ROUTE,
  HOME_ROUTE,
  PROFILE_ROUTE,
} from './routes'
import { useCustomerNavItems } from './useCustomerNavItems'
import { useSideNavFits } from './useSideNav'

// Customer shell (screen-customer-nav, screen-account-profile): phone bottom tab bar; desktop floating top bar, or the
// side navigation where the page's left margin holds it. A guest (the public pages, screen-public-home) gets
// "Přihlásit se" and no tab bar. The desktop reaches the profile through the account menu alone (owner 2026-11-01); the
// phone keeps its tab.
export const CustomerLayout = () => {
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
  const sideNavFits = useSideNavFits()
  return (
    <Shell>
      {sideNavFits ? (
        <CustomerSideNav items={desktopItems} guest={guest} />
      ) : (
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
          <AccountMenu placement="bar" />
          {guest && <SignInButton />}
        </TopBar>
      )}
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
