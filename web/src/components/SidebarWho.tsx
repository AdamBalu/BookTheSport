import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { Avatar } from './Avatar'
import { LogoutIcon } from './icons/icons'
import { Who, WhoText } from './SidebarShell.styles'

type SidebarWhoProps = { initials: string; name: string; role: string; onSignOut: () => void; className?: string }

// Mockup .sidebar .who: who is signed in and in which role, then sign-out.
export const SidebarWho = ({ initials, name, role, onSignOut, className }: SidebarWhoProps) => {
  const { t } = useTranslation()
  return (
    <Who className={className}>
      <Avatar aria-hidden>{initials}</Avatar>
      <WhoText>
        <Typography variant="subtitle1" noWrap>
          {name}
        </Typography>
        <Typography variant="caption" component="p" noWrap>
          {role}
        </Typography>
      </WhoText>
      <IconButton aria-label={t('nav.signOut')} onClick={onSignOut}>
        <LogoutIcon />
      </IconButton>
    </Who>
  )
}
