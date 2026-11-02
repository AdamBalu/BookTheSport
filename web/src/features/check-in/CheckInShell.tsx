import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { Divider, IconButton, MenuItem, Typography } from '@mui/material'

import { useBookingRulesGet } from 'src/api/endpoints/booking-rules/booking-rules'
import { CUSTOMERS_ROUTE, RECEPTION_CALENDAR_ROUTE } from 'src/app/routes'
import { mockupTokens } from 'src/app/tokens'
import { useAuthActions } from 'src/auth/useAuthActions'
import { useMe } from 'src/auth/useMe'
import { useCentreModules } from 'src/centre/useCentre'
import { Avatar } from 'src/components/Avatar'
import { CentreLogo } from 'src/components/CentreLogo'
import { CalendarIcon, LogoutIcon, ScanIcon, UsersIcon } from 'src/components/icons/icons'
import { ListMenu, ListMenuHead } from 'src/components/ListMenu.styles'
import { useApplyProfileLanguage } from 'src/i18n/useApplyProfileLanguage'
import { initials } from 'src/utils/initials'
import { shortName } from 'src/utils/shortName'

import { AppBar, Grow, Page, ScreenName, Title } from './CheckInView.styles'
import { StartKioskDialog } from './kiosk/StartKioskDialog'

import type { ReactNode } from 'react'

// G-K12: the drawn appbar at every width (architect's call 8): the logo with the screen's name, the calendar, the avatar
// with who is signed in, the switch to self check-in while the centre has it on, and sign-out. With Rezervace off (G-CM8)
// the screen is "Vstupy", the calendar's place is the customers, and there is no self check-in.
export const CheckInShell = ({ children }: { children: ReactNode }) => {
  const { t } = useTranslation()
  const { signOut } = useAuthActions()
  const me = useMe().data
  useApplyProfileLanguage(me?.profile?.language)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const [kioskOpen, setKioskOpen] = useState(false)
  const [kioskOpenings, setKioskOpenings] = useState(0)
  const { reservations } = useCentreModules()
  const selfCheckIn =
    useBookingRulesGet({ query: { enabled: reservations, retry: false } }).data?.checkIn.selfCheckIn === true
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
          <ScreenName>{t(reservations ? 'checkIn.title' : 'entries.desk.title')}</ScreenName>
        </Title>
        <Grow />
        {reservations ? (
          <IconButton component={Link} to={RECEPTION_CALENDAR_ROUTE} aria-label={t('nav.calendar')}>
            <CalendarIcon />
          </IconButton>
        ) : (
          <IconButton component={Link} to={CUSTOMERS_ROUTE} aria-label={t('nav.customers')}>
            <UsersIcon />
          </IconButton>
        )}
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
          {selfCheckIn && (
            <MenuItem
              onClick={() => {
                close()
                setKioskOpenings(kioskOpenings + 1)
                setKioskOpen(true)
              }}
            >
              <ScanIcon />
              {t('selfCheckIn.start.menu')}
            </MenuItem>
          )}
          {selfCheckIn && <Divider />}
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
      {kioskOpenings > 0 && (
        <StartKioskDialog
          key={kioskOpenings}
          open={kioskOpen}
          onClose={() => {
            setKioskOpen(false)
          }}
        />
      )}
      {children}
    </Page>
  )
}
