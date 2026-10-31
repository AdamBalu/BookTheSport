import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { IconButton, MenuItem, Typography } from '@mui/material'

import { RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { mockupTokens } from 'src/app/tokens'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { Avatar } from 'src/components/Avatar'
import { CentreLogo } from 'src/components/CentreLogo'
import { CalendarIcon, LogoutIcon } from 'src/components/icons/icons'
import { ListMenu, ListMenuHead } from 'src/components/ListMenu.styles'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'
import { initials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

import { AppBar, Grow, Page, ScreenName, Title } from './CheckInView.styles'

import type { ReactNode } from 'react'

// G-K12: the drawn appbar at every width (architect's call 8): the logo with the screen's name, the calendar, the avatar
// with who is signed in and sign-out.
export const CheckInShell = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useMe().data
  useApplyProfileLanguage(me?.profile?.language)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const account = me?.account
  const name = account ? shortName(account.firstName, account.lastName, account.email) : ''
  const close = () => {
    setAnchor(null)
  }
  return (
    <Page>
      <AppBar>
        <Title>
          <CentreLogo withName={false} />
          <ScreenName>{t('checkIn.title')}</ScreenName>
        </Title>
        <Grow />
        <IconButton component={Link} to={RECEPTION_CALENDAR_ROUTE} aria-label={t('nav.calendar')}>
          <CalendarIcon />
        </IconButton>
        <IconButton
          aria-label={t('checkIn.shell.account', { name })}
          aria-haspopup="menu"
          aria-expanded={anchor !== null}
          onClick={(event) => {
            setAnchor(event.currentTarget)
          }}
        >
          <Avatar aria-hidden>{account ? initials(account.firstName, account.lastName) : ''}</Avatar>
        </IconButton>
        <ListMenu
          menuWidth={mockupTokens.checkIn.accountMenuWidth}
          anchorEl={anchor}
          open={anchor !== null}
          onClose={close}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          <ListMenuHead role="none">
            <Typography variant="caption" component="p">
              {me?.staff ? `${name} · ${t(`staff.role.${me.staff.role}`)}` : name}
            </Typography>
          </ListMenuHead>
          <MenuItem
            onClick={() => {
              close()
              void signOut()
            }}
          >
            <LogoutIcon />
            {t('nav.signOut')}
          </MenuItem>
        </ListMenu>
      </AppBar>
      {children}
    </Page>
  )
}
