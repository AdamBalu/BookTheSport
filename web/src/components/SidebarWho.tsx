import { useTranslation } from 'react-i18next'
import { IconButton, Tooltip, Typography } from '@mui/material'

import { Avatar } from './Avatar'
import { LogoutIcon } from './icons/icons'
import { Who, WhoText } from './SidebarShell.styles'

type SidebarWhoProps = {
  initials: string
  name: string
  role: string
  onSignOut: () => void
  className?: string
  compact?: boolean
}

// Mockup .sidebar .who: who is signed in and in which role, then sign-out; in the collapsed staff sidebar, the two
// targets one above the other, their words in tooltips.
export const SidebarWho = ({ initials, name, role, onSignOut, className, compact = false }: SidebarWhoProps) => {
  const { t } = useTranslation()
  return (
    <Who className={className} compact={compact}>
      <Tooltip title={compact ? `${name} · ${role}` : ''} placement="right">
        <Avatar aria-hidden>{initials}</Avatar>
      </Tooltip>
      <WhoText compact={compact}>
        <Typography variant="subtitle1" noWrap>
          {name}
        </Typography>
        <Typography variant="caption" component="p" noWrap>
          {role}
        </Typography>
      </WhoText>
      <Tooltip title={compact ? t('nav.signOut') : ''} placement="right">
        <IconButton aria-label={t('nav.signOut')} onClick={onSignOut}>
          <LogoutIcon />
        </IconButton>
      </Tooltip>
    </Who>
  )
}
