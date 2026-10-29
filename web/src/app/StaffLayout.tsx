import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router'
import { IconButton, Typography } from '@mui/material'

import { hasStaffRole } from 'src/auth/staffRole'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { LogoutIcon, UserIcon } from 'src/components/icons/icons'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'
import { initials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

import { ADMIN_STAFF_ROUTE } from './routes'
import { Main, Shell, Sidebar, SidebarLogo, SideNavLink, Who, WhoText } from './StaffLayout.styles'

// Staff shell (screen-admin-staff): sidebar with the sections the role may open, who is signed in, sign-out.
export const StaffLayout = () => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useMe().data
  useApplyProfileLanguage(me?.profile?.language)
  const staff = me?.staff ?? null
  return (
    <Shell>
      <Sidebar>
        <SidebarLogo />
        {staff && hasStaffRole(staff.role, 'centre_admin') && (
          <nav aria-label={t('nav.label')}>
            <SideNavLink to={ADMIN_STAFF_ROUTE}>
              <UserIcon />
              {t('nav.staff')}
            </SideNavLink>
          </nav>
        )}
        {me && staff && (
          <Who>
            <Avatar aria-hidden>{initials(me.account.firstName, me.account.lastName)}</Avatar>
            <WhoText>
              <Typography variant="subtitle1" noWrap>
                {shortName(me.account.firstName, me.account.lastName, me.account.email)}
              </Typography>
              <Typography variant="caption" component="p" noWrap>
                {t(`staff.role.${staff.role}`)}
              </Typography>
            </WhoText>
            <IconButton aria-label={t('nav.signOut')} onClick={() => void signOut()}>
              <LogoutIcon />
            </IconButton>
          </Who>
        )}
      </Sidebar>
      <Main>
        <Outlet />
      </Main>
    </Shell>
  )
}
