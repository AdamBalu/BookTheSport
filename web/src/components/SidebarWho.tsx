import { useTranslation } from 'react-i18next'
import { IconButton, Typography } from '@mui/material'

import { mockupTokens } from 'src/app/tokens'

import { Avatar } from './Avatar'
import { LogoutIcon } from './icons/icons'
import { useRailGrowTarget } from './rail/useRailGrowTarget'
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
// targets one above the other, their words growing out of them.
export const SidebarWho = ({ initials, name, role, onSignOut, className, compact = false }: SidebarWhoProps) => {
  const { t } = useTranslation()
  const words = (
    <>
      <Typography variant="subtitle1" component="span">
        {name}
      </Typography>
      <Typography variant="caption" component="span">
        {role}
      </Typography>
    </>
  )
  const growWho = useRailGrowTarget({
    label: words,
    icon: <Avatar>{initials}</Avatar>,
    iconWidth: mockupTokens.space.avatar,
  })
  const growSignOut = useRailGrowTarget({ label: t('nav.signOut'), icon: <LogoutIcon />, onClick: onSignOut })
  return (
    <Who className={className} compact={compact}>
      <Avatar aria-hidden {...growWho}>
        {initials}
      </Avatar>
      <WhoText compact={compact}>
        <Typography variant="subtitle1" noWrap>
          {name}
        </Typography>
        <Typography variant="caption" component="p" noWrap>
          {role}
        </Typography>
      </WhoText>
      <IconButton aria-label={t('nav.signOut')} onClick={onSignOut} {...growSignOut}>
        <LogoutIcon />
      </IconButton>
    </Who>
  )
}
