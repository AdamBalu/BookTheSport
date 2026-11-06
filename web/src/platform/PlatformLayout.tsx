import { useTranslation } from 'react-i18next'

import { useAuthActions } from 'src/auth/useAuthActions'
import { BrandWordmark } from 'src/components/BrandWordmark'
import { Mark, Name } from 'src/components/CentreLogo.styles'
import { BuildingIcon, ShieldIcon } from 'src/components/icons/icons'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { Main, Shell, Sidebar, SideNav, SideNavLink } from 'src/components/SidebarShell.styles'
import { SidebarWho } from 'src/components/SidebarWho'
import { personInitials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

import { BrandLogo } from './PlatformLayout.styles'
import { PLATFORM_CENTRES_ROUTE, PLATFORM_SUPPORT_REQUESTS_ROUTE } from './platformRoutes'
import { usePlatformMe } from './usePlatformMe'

// The platform console's own minimal sidebar (screen-platform-centres, G-S2): the product mark, Centra, Moje žádosti,
// who is signed in.
export const PlatformLayout = () => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = usePlatformMe().data
  return (
    <Shell>
      <Sidebar>
        <BrandLogo>
          <Mark aria-hidden>{t('platform.brandMark')}</Mark>
          <Name>
            <BrandWordmark name={t('platform.brand')} />
          </Name>
        </BrandLogo>
        <SideNav aria-label={t('platform.nav.label')}>
          <SideNavLink to={PLATFORM_CENTRES_ROUTE}>
            <BuildingIcon />
            {t('platform.nav.centres')}
          </SideNavLink>
          <SideNavLink to={PLATFORM_SUPPORT_REQUESTS_ROUTE}>
            <ShieldIcon />
            {t('platform.nav.supportRequests')}
          </SideNavLink>
        </SideNav>
        {me && (
          <SidebarWho
            initials={personInitials(me.firstName, me.lastName, me.email)}
            name={shortName(me.firstName, me.lastName, me.email)}
            role={t('platform.role')}
            onSignOut={() => void signOut()}
          />
        )}
      </Sidebar>
      <Main>
        <ShellOutlet />
      </Main>
    </Shell>
  )
}
