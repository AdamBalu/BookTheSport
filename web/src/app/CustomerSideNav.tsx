import { useTranslation } from 'react-i18next'

import { useSignIn } from 'src/auth/useSignIn'
import { useCentre } from 'src/centre/useCentre'
import { Avatar } from 'src/components/Avatar'
import { ChevronLeftIcon, ChevronRightIcon, UserIcon } from 'src/components/icons/icons'
import { initials } from 'src/utils/initials'

import {
  Side,
  SideAccountLink,
  SideButton,
  SideCentreName,
  SideFoot,
  SideHomeLink,
  SideLabel,
  SideLink,
  SideList,
  SideLogo,
} from './CustomerSideNav.styles'
import { HOME_ROUTE, PROFILE_ROUTE } from './routes'
import { useSideNavCollapsed } from './useSideNav'

import type { CustomerNavItem } from './useCustomerNavItems'

type CustomerSideNavProps = {
  items: CustomerNavItem[]
  profile: { firstName: string; lastName: string } | null
  guest: boolean
}

// screen-customer-nav N3 to N5: the wide screens' navigation, in the margin the page leaves empty there.
export const CustomerSideNav = ({ items, profile, guest }: CustomerSideNavProps) => {
  const { t } = useTranslation()
  const centre = useCentre()
  const signIn = useSignIn()
  const [collapsed, toggle] = useSideNavCollapsed()
  return (
    <Side data-collapsed={collapsed}>
      <SideHomeLink to={HOME_ROUTE} aria-label={t('nav.home', { centre: centre.name })}>
        <SideLogo withName={false} />
        <SideCentreName>{centre.name}</SideCentreName>
      </SideHomeLink>
      <SideList aria-label={t('nav.label')}>
        {items.map(({ to, icon, label }) => (
          <SideLink key={to} to={to}>
            {icon}
            <SideLabel>{label}</SideLabel>
          </SideLink>
        ))}
      </SideList>
      <SideFoot>
        {profile && (
          <SideAccountLink to={PROFILE_ROUTE}>
            <Avatar aria-hidden>{initials(profile.firstName, profile.lastName)}</Avatar>
            <SideLabel>{t('nav.account')}</SideLabel>
          </SideAccountLink>
        )}
        {guest && (
          <SideButton onClick={signIn}>
            <UserIcon />
            <SideLabel>{t('auth.signIn')}</SideLabel>
          </SideButton>
        )}
        <SideButton onClick={toggle} aria-expanded={!collapsed}>
          {collapsed ? <ChevronRightIcon /> : <ChevronLeftIcon />}
          <SideLabel>{t(collapsed ? 'nav.expand' : 'nav.collapse')}</SideLabel>
        </SideButton>
      </SideFoot>
    </Side>
  )
}
