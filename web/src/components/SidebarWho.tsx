import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MenuItem, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import { Avatar } from './Avatar'
import { LogoutIcon } from './icons/icons'
import { ListMenu } from './ListMenu.styles'
import { useRailGrowTarget } from './rail/useRailGrowTarget'
import { Who, WhoButton, WhoText } from './SidebarShell.styles'

type SidebarWhoProps = {
  initials: string
  name: string
  role: string
  onSignOut: () => void
  className?: string
  compact?: boolean
}

// Mockup .sidebar .who: who is signed in and in which role. One button, so that sign-out takes a deliberate second
// click in its menu (owner, 2026-11-02); on the collapsed staff sidebar it grows like the links around it.
export const SidebarWho = ({ initials, name, role, onSignOut, className, compact = false }: SidebarWhoProps) => {
  const { t } = useTranslation()
  const button = useRef<HTMLButtonElement>(null)
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const open = () => {
    setAnchor(button.current)
  }
  const close = () => {
    setAnchor(null)
  }
  const words = (
    <>
      <Typography variant="subtitle1" component="span" noWrap>
        {name}
      </Typography>
      <Typography variant="caption" component="span" noWrap>
        {role}
      </Typography>
    </>
  )
  const grow = useRailGrowTarget({
    label: words,
    icon: <Avatar>{initials}</Avatar>,
    iconWidth: mockupTokens.space.avatar,
    onClick: open,
  })
  return (
    <Who className={className}>
      <WhoButton
        ref={button}
        compact={compact}
        aria-haspopup="menu"
        aria-expanded={anchor !== null}
        onClick={open}
        {...grow}
      >
        <Avatar aria-hidden>{initials}</Avatar>
        <WhoText compact={compact}>{words}</WhoText>
      </WhoButton>
      <ListMenu
        menuWidth={mockupTokens.space.popoverMinWidth}
        anchorEl={anchor}
        open={anchor !== null}
        onClose={close}
        anchorOrigin={{ vertical: 'top', horizontal: compact ? 'right' : 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <MenuItem
          onClick={() => {
            close()
            onSignOut()
          }}
        >
          <LogoutIcon />
          {t('nav.signOut')}
        </MenuItem>
      </ListMenu>
    </Who>
  )
}
