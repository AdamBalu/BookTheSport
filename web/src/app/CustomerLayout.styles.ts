import { NavLink } from 'react-router'
import { styled } from '@mui/material/styles'

import { navItem } from 'src/app/navItem'
import { focusRing, layout } from 'src/app/theme'
import { mockupTokens, tokens } from 'src/app/tokens'
import { CentreHomeLink } from 'src/components/CentreHomeLink'

const { space, type } = mockupTokens

export const Shell = styled('div')(({ theme }) => ({
  minHeight: '100dvh',
  display: 'flex',
  flexDirection: 'column',
  backgroundColor: theme.vars.palette.background.default,
}))

// Desktop top bar (mockup .cd-top); the phone uses the bottom tab bar instead.
export const TopBar = styled('header')(({ theme }) => ({
  display: 'none',
  [theme.breakpoints.up('md')]: {
    display: 'flex',
    alignItems: 'center',
    gap: theme.spacing(layout.gap),
    padding: theme.spacing(layout.gap, 12),
    backgroundColor: theme.vars.palette.background.paper,
    boxShadow: `0 ${String(space.hairline)}px 0 ${theme.vars.palette.divider}`,
  },
}))

export const TopBarLogo = styled(CentreHomeLink)(({ theme }) => ({ marginRight: theme.spacing(9) }))

export const TopNav = styled('nav')(({ theme }) => ({ display: 'flex', gap: theme.spacing(2), flex: 1 }))

export const TopNavLink = styled(NavLink)(({ theme }) => ({
  ...navItem(theme),
  gap: theme.spacing(4),
  padding: theme.spacing(0, 7),
  ...focusRing(theme),
}))

export const AccountLink = styled(NavLink)(({ theme }) => ({
  width: tokens.space.minTarget,
  height: tokens.space.minTarget,
  borderRadius: space.controlRadius,
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  textDecoration: 'none',
  ...focusRing(theme),
}))

// The booking picker breaks out of the 1120 px customer column up to 2080 px, centred (screen-booking-calendar C9).
export const Main = styled('main', { shouldForwardProp: (prop) => prop !== 'wide' })<{ wide: boolean }>(
  ({ theme, wide }) => ({
    flex: 1,
    width: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: theme.spacing(layout.section),
    padding: theme.spacing(2, layout.card, layout.section),
    [theme.breakpoints.up('md')]: {
      maxWidth: wide ? mockupTokens.calendar.pageMaxWidth : space.contentMaxWidth,
      margin: '0 auto',
      padding: theme.spacing(14, 12, 18),
    },
  }),
)

// Phone bottom tab bar (mockup .tabbar), sticky so it stays within thumb reach.
export const TabBar = styled('nav')(({ theme }) => ({
  position: 'sticky',
  bottom: 0,
  display: 'grid',
  gridAutoFlow: 'column',
  gridAutoColumns: '1fr',
  padding: theme.spacing(4, 4, 9),
  backgroundColor: theme.vars.palette.background.paper,
  boxShadow: `0 -${String(space.hairline)}px 0 ${theme.vars.palette.divider}`,
  [theme.breakpoints.up('md')]: { display: 'none' },
}))

export const TabLink = styled(NavLink)(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'center',
  gap: theme.spacing(1),
  minHeight: tokens.space.minTarget,
  padding: theme.spacing(3, 0),
  borderRadius: space.dayRadius,
  fontSize: type.tabLabel.size,
  fontWeight: type.tabLabel.weight,
  lineHeight: type.tabLabel.lineHeight,
  color: theme.vars.palette.text.secondary,
  textDecoration: 'none',
  '&.active': { color: theme.vars.palette.accentInk },
  ...focusRing(theme),
}))
