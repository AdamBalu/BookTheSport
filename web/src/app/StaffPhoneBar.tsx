import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { IconButton } from '@mui/material'

import { CentreHomeLink } from 'src/components/CentreHomeLink'
import { MenuIcon } from 'src/components/icons/icons'
import { ResponsiveSurface } from 'src/components/surface/ResponsiveSurface'

import { PhoneBar, PhoneMenuColumn, PhoneMenuWho } from './StaffLayout.styles'
import { StaffNav } from './StaffNav'

// Staff shell on a phone: the logo and a menu button; the sidebar's links and who is signed in open in a bottom sheet.
export const StaffPhoneBar = () => {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  // Remembers the page it was opened on, so any navigation closes it, the browser's back included.
  const [openedOn, setOpenedOn] = useState<string | null>(null)
  const open = openedOn === pathname
  const close = () => {
    setOpenedOn(null)
  }
  return (
    <PhoneBar>
      <CentreHomeLink />
      <IconButton
        aria-label={t('nav.menu')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpenedOn(pathname)
        }}
      >
        <MenuIcon />
      </IconButton>
      <ResponsiveSurface open={open} onClose={close} anchorEl={null} title={t('nav.menu')}>
        <PhoneMenuColumn>
          <StaffNav onNavigate={close} />
          <PhoneMenuWho />
        </PhoneMenuColumn>
      </ResponsiveSurface>
    </PhoneBar>
  )
}
