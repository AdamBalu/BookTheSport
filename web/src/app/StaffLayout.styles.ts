import { NavLink } from 'react-router'
import { styled } from '@mui/material/styles'

import { navItem } from 'src/app/navItem'
import { focusRing, layout } from 'src/app/theme'
import { mockupTokens } from 'src/app/tokens'
import { CentreLogo } from 'src/components/CentreLogo'

const { space } = mockupTokens

export const Shell = styled('div')(({ theme }) => ({
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  backgroundColor: theme.vars.palette.background.default,
  [theme.breakpoints.up('md')]: {
    display: 'grid',
    gridTemplateColumns: `${String(space.sidebarWidth)}px minmax(0, 1fr)`,
  },
}))

// Mockup .sidebar: a column on desktop, a wrapping bar above the content on smaller screens.
export const Sidebar = styled('aside')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: theme.spacing(2),
  padding: theme.spacing(layout.gap, layout.card),
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `0 ${String(space.hairline)}px 0 ${theme.vars.palette.divider}`,
  [theme.breakpoints.up('md')]: {
    flexDirection: 'column',
    flexWrap: 'nowrap',
    alignItems: 'stretch',
    padding: theme.spacing(layout.section, 7),
    boxShadow: `${String(space.hairline)}px 0 0 ${theme.vars.palette.divider}`,
  },
}))

export const SidebarLogo = styled(CentreLogo)(({ theme }) => ({
  [theme.breakpoints.up('md')]: { margin: theme.spacing(0, 3, 9) },
}))

export const SideNav = styled('nav')(({ theme }) => ({
  display: 'flex',
  flexWrap: 'wrap',
  gap: theme.spacing(2),
  [theme.breakpoints.up('md')]: { flexDirection: 'column', flexWrap: 'nowrap' },
}))

// Mockup .ad-navcap: the "Nastavení" group label, shown in the desktop sidebar only.
export const NavCaption = styled('p')(({ theme }) => ({
  display: 'none',
  margin: 0,
  ...theme.typography.groupLabel,
  color: theme.vars.palette.text.secondary,
  padding: theme.spacing(0, 6, 2),
  [theme.breakpoints.up('md')]: { display: 'block' },
}))

export const SideNavLink = styled(NavLink)(({ theme }) => ({
  ...navItem(theme),
  gap: theme.spacing(6),
  padding: theme.spacing(0, 6),
  ...focusRing(theme),
}))

export const Who = styled('div')(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  gap: theme.spacing(layout.gap),
  marginLeft: 'auto',
  padding: theme.spacing(layout.gap, 4),
  [theme.breakpoints.up('md')]: { marginLeft: 0, marginTop: 'auto' },
  '& > button': { flex: '0 0 auto' },
}))

export const WhoText = styled('div')({ flex: 1, minWidth: 0 })

export const Main = styled('main')(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: theme.spacing(layout.section),
  minWidth: 0,
  padding: theme.spacing(layout.section, layout.card),
  [theme.breakpoints.up('md')]: { padding: theme.spacing(layout.section, 12, 14) },
}))
