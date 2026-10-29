import { useTranslation } from 'react-i18next'
import { useAuth } from 'react-oidc-context'
import { Outlet } from 'react-router'

import { SignInButton } from 'src/auth/SignInButton'
import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { UserIcon } from 'src/components/icons/icons'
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
import { PROFILE_ROUTE } from './routes'

// Customer shell (screen-account-profile): desktop top bar, phone bottom tab bar. Later cards add their sections.
// A guest (the public pages, screen-public-home) gets "Přihlásit se" in the top bar and no tab bar.
export const CustomerLayout = () => {
  const { t } = useTranslation()
  const auth = useAuth()
  const guest = !auth.isLoading && !auth.isAuthenticated
  const profile = useMe().data?.profile ?? null
  useApplyProfileLanguage(profile?.language)
  return (
    <Shell>
      <TopBar>
        <TopBarLogo />
        <TopNav aria-label={t('nav.label')}>
          <TopNavLink to={PROFILE_ROUTE}>
            <UserIcon />
            {t('nav.profile')}
          </TopNavLink>
        </TopNav>
        {profile && (
          <AccountLink to={PROFILE_ROUTE} aria-label={t('nav.account')}>
            <Avatar aria-hidden>{initials(profile.firstName, profile.lastName)}</Avatar>
          </AccountLink>
        )}
        {guest && <SignInButton />}
      </TopBar>
      <Main>
        <Outlet />
      </Main>
      {auth.isAuthenticated && (
        <TabBar aria-label={t('nav.label')}>
          <TabLink to={PROFILE_ROUTE}>
            <UserIcon />
            {t('nav.profile')}
          </TabLink>
        </TabBar>
      )}
    </Shell>
  )
}
