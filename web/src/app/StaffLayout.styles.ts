import { styled } from '@mui/material/styles'

import { CentreHomeLink } from 'src/components/CentreHomeLink'
import { Sidebar } from 'src/components/SidebarShell.styles'

import { StaffWho } from './StaffWho'
import { layout } from './theme'

export const SidebarLogo = styled(CentreHomeLink)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { margin: theme.spacing(0, 3, 9) },
}))

// Mockup .ad-navcap: the "Nastavení" group label, in the desktop sidebar and the phone menu, not in the wrapping bar.
export const NavCaption = styled('p')(({ theme }) => ({
  margin: 0,
  ...theme.typography.groupLabel,
  color: theme.vars.palette.text.secondary,
  padding: theme.spacing(0, 6, 2),
  [theme.breakpoints.between('sm', 'md')]: { display: 'none' },
}))

// One row on a phone: only the centre's name gives way, so the menu button stays on screen with any name.
export const PhoneBar = styled(Sidebar)({
  flexWrap: 'nowrap',
  justifyContent: 'space-between',
  '& > button': { flex: '0 0 auto' },
})

// The phone menu's sidebar column: the links one per row, who is signed in below them.
export const PhoneMenuColumn = styled('div')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.gap),
  '& nav': { flexDirection: 'column', flexWrap: 'nowrap' },
}))

export const PhoneMenuWho = styled(StaffWho)({ marginLeft: 0 })
