import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router'

import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { CentreLogo } from 'src/components/CentreLogo'
import { UserIcon } from 'src/components/icons/icons'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'
import { initials } from 'src/utils/initials'

import { AccountLink, Main, Shell, TabBar, TabLink, TopBar, TopNav, TopNavLink } from './CustomerLayout.styles'
import { PROFILE_ROUTE } from './routes'

// Customer shell (screen-account-profile): desktop top bar, phone bottom tab bar. Later cards add their sections.
export const CustomerLayout = () => {
  const { t } = useTranslation()
  const profile = useMe().data?.profile ?? null
  useApplyProfileLanguage(profile?.language)
  return (
    <Shell>
      <TopBar>
        <CentreLogo />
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
      </TopBar>
      <Main>
        <Outlet />
      </Main>
      <TabBar aria-label={t('nav.label')}>
        <TabLink to={PROFILE_ROUTE}>
          <UserIcon />
          {t('nav.profile')}
        </TabLink>
      </TabBar>
    </Shell>
  )
}
