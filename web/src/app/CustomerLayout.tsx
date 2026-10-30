import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'

import { SignInButton } from 'src/auth/SignInButton'
import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { SettingsIcon, UserIcon } from 'src/components/icons/icons'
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
import { PROFILE_ROUTE, STAFF_HOME_ROUTE } from './routes'

// Customer shell (screen-account-profile): desktop top bar, phone bottom tab bar. Later cards add their sections.
// A guest (the public pages, screen-public-home) gets "Přihlásit se" in the top bar and no tab bar. Staff get their way
// back to the staff shell, and the customer profile only when they have one (never customer onboarding).
export const CustomerLayout = () => {
  const { t } = useTranslation()
  const auth = useAuth()
  const guest = !auth.isLoading && !auth.isAuthenticated
  const me = useMe().data
  const profile = me?.profile ?? null
  const isStaff = (me?.staff ?? null) !== null
  useApplyProfileLanguage(profile?.language)
  const sections = [
    ...(!isStaff || profile ? [{ to: PROFILE_ROUTE, icon: <UserIcon />, label: t('nav.profile') }] : []),
    ...(isStaff ? [{ to: STAFF_HOME_ROUTE, icon: <SettingsIcon />, label: t('nav.admin') }] : []),
  ]
  return (
    <Shell>
      <TopBar>
        <TopBarLogo />
        <TopNav aria-label={t('nav.label')}>
          {sections.map(({ to, icon, label }) => (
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
      <Main>
        <ShellOutlet />
      </Main>
      {auth.isAuthenticated && (
        <TabBar ref={toastFloor} aria-label={t('nav.label')}>
          {sections.map(({ to, icon, label }) => (
            <TabLink key={to} to={to}>
              {icon}
              {label}
            </TabLink>
          ))}
        </TabBar>
      )}
    </Shell>
  )
}
