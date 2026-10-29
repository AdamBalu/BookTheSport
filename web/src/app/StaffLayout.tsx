import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router'
import { Typography } from '@mui/material'

import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { UserIcon } from 'src/components/icons/icons'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'
import { initials } from 'src/utils/initials'

import { ADMIN_STAFF_ROUTE } from './routes'
import { Main, Shell, Sidebar, SidebarLogo, SideNavLink, Who } from './StaffLayout.styles'

// Staff shell (screen-admin-staff): sidebar with the implemented sections and who is signed in.
export const StaffLayout = () => {
  const { t } = useTranslation()
  const me = useMe().data
  useApplyProfileLanguage(me?.profile?.language)
  const name = [me?.account.firstName, me?.account.lastName].filter(Boolean).join(' ') || me?.account.email
  return (
    <Shell>
      <Sidebar>
        <SidebarLogo />
        <nav aria-label={t('nav.label')}>
          <SideNavLink to={ADMIN_STAFF_ROUTE}>
            <UserIcon />
            {t('nav.staff')}
          </SideNavLink>
        </nav>
        {me?.staff && (
          <Who>
            <Avatar aria-hidden>{initials(me.account.firstName, me.account.lastName)}</Avatar>
            <div>
              <Typography variant="subtitle1">{name}</Typography>
              <Typography variant="caption" component="p">
                {t(`staff.role.${me.staff.role}`)}
              </Typography>
            </div>
          </Who>
        )}
      </Sidebar>
      <Main>
        <Outlet />
      </Main>
    </Shell>
  )
}
