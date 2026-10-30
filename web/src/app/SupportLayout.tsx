import { useTranslation } from 'react-i18next'
import { Typography } from '@mui/material'
import { styled } from '@mui/material/styles'

import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { useCentre } from 'src/centre/useCentre'
import { useInstantText } from 'src/common/useInstantText'
import { AdminNote } from 'src/components/AdminNote'
import { ShieldIcon, UsersIcon } from 'src/components/icons/icons'
import { ShellOutlet } from 'src/components/ShellOutlet'
import { Main, Shell, Sidebar, SideNav, SideNavLink } from 'src/components/SidebarShell.styles'
import { SidebarWho } from 'src/components/SidebarWho'
import { StateView } from 'src/components/StateView'
import { initials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

import { CUSTOMERS_ROUTE } from './routes'
import { SidebarLogo } from './StaffLayout.styles'
import { useSupportSessionWatch } from './useSupportSessionWatch'

// Mockup G-S3 .ad-note with align-items:center: the session's one-line banner.
const Banner = styled(AdminNote)({ alignItems: 'center' })

type SupportLayoutProps = { validUntil: string; ended: boolean }

// The centre host for platform support with an active grant (XC-20, G-S3): the customers' search, list and card only,
// read-only under the banner; once the grant ends (revoked or run out) the layout says so instead (G-S3-expired).
export const SupportLayout = ({ validUntil, ended }: SupportLayoutProps) => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const { timezone } = useCentre()
  const when = useInstantText(timezone)
  const me = useMe().data
  useSupportSessionWatch(ended ? null : validUntil)
  const until = when(validUntil, { absolute: true })
  return (
    <Shell>
      <Sidebar>
        <SidebarLogo />
        {!ended && (
          <SideNav aria-label={t('nav.desk')}>
            <SideNavLink to={CUSTOMERS_ROUTE}>
              <UsersIcon />
              {t('nav.customers')}
            </SideNavLink>
          </SideNav>
        )}
        {me && (
          <SidebarWho
            initials={initials(me.account.firstName, me.account.lastName)}
            name={shortName(me.account.firstName, me.account.lastName, me.account.email)}
            role={t('supportSession.role')}
            onSignOut={() => void signOut()}
          />
        )}
      </Sidebar>
      <Main>
        {ended ? (
          <StateView
            inline
            tone="accent"
            icon={<ShieldIcon />}
            title={t('supportSession.ended.title')}
            message={t('supportSession.ended.body', { until })}
          />
        ) : (
          <>
            <Banner tone="accent" role="status">
              <ShieldIcon />
              <Typography variant="inherit" component="p">
                <b>{t('supportSession.banner.title')}</b>
                {t('supportSession.banner.rest', { until })}
              </Typography>
            </Banner>
            <ShellOutlet />
          </>
        )}
      </Main>
    </Shell>
  )
}
